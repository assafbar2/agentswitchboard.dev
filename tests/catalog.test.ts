import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAllCategories,
  getAllRetiredListings,
  getEveryAgent,
  getListingCategories,
  getOrganicAgents,
  loadOfficialVendors,
  MAX_CONCURRENT_READS,
} from '@/lib/catalog';
import {
  checkCompiledCatalogFreshness,
  compileCatalog,
  compiledCatalogPath,
  serializeCompiledCatalog,
  writeCompiledCatalog,
} from '@/lib/catalog-compile';
import { loadHealthMapSync } from '@/lib/health';
import { iconPath, type IconRecord } from '@/lib/icons';
import { vendorForUrl, type OfficialVendor } from '@/lib/official';
import { isFeaturedLive, today } from '@/lib/promoted';
import type { Agent, Category } from '@/lib/types';

/**
 * Verifies both catalog loading paths:
 * 1. Pre-compiled single artifact (`generated/catalog.compiled.json`) — 1 read,
 *    0 per-agent file reads, deterministic output, staleness detection outside
 *    production, and 1-to-1 parity with direct `content/agents/*.json` reads.
 * 2. Direct filesystem fallback (`content/agents/*.json`) when the compiled
 *    artifact is missing or stale — bounded concurrency (`MAX_CONCURRENT_READS`)
 *    and clean recovery from EMFILE/read failures.
 */

const CONTENT = path.join(process.cwd(), 'content');
const AGENTS_DIR = path.join(CONTENT, 'agents');
const COMPILED_FILE = compiledCatalogPath();
const realReadFile = fs.promises.readFile;

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

/** The loader's documented semantics, computed independently and synchronously. */
function referenceCatalog(): Agent[] {
  const cats = readJson<Category[]>(path.join(CONTENT, 'categories.json'));
  const vendors = readJson<OfficialVendor[]>(path.join(CONTENT, 'official-vendors.json'));
  const icons = readJson<Record<string, IconRecord>>(path.join(CONTENT, 'icons.json'));
  const health = loadHealthMapSync(path.join(CONTENT, 'health.json'));
  const bySlug = new Map(cats.map((c) => [c.slug, c]));
  const day = today();
  return fs
    .readdirSync(AGENTS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const data = readJson<
        Record<string, unknown> & { slug: string; agentUrl: string; official?: boolean; categories?: string[] }
      >(path.join(AGENTS_DIR, f));
      const vendor = data.official ? vendorForUrl(data.agentUrl, vendors) : null;
      const healthRecord = health[data.slug];
      return {
        ...data,
        categories: (data.categories ?? []).map((slug) => bySlug.get(slug)).filter(Boolean),
        tags: data.tags ?? [],
        skills: data.skills ?? [],
        accessMethods: data.accessMethods ?? [],
        official: !!vendor,
        officialVendor: vendor ? { slug: vendor.slug, name: vendor.name } : undefined,
        iconUrl: icons[data.slug] ? iconPath(data.slug, icons[data.slug]) : undefined,
        ...(healthRecord
          ? {
              lastCheckedAt: healthRecord.lastCheckedAt,
              healthStatus: healthRecord.healthStatus,
            }
          : {}),
      } as Agent;
    })
    .filter((a) => a.status === 'published')
    .sort((a, b) => Number(isFeaturedLive(b, day)) - Number(isFeaturedLive(a, day)) || a.name.localeCompare(b.name));
}

/** Spy on fs.promises.readFile, optionally simulating a missing compiled artifact. */
function watchReads(options: { hideCompiled?: boolean } = {}) {
  const reads = new Map<string, number>();
  let inFlight = 0;
  let peak = 0;
  vi.spyOn(fs.promises, 'readFile').mockImplementation((async (
    file: Parameters<typeof realReadFile>[0],
    readOpts?: Parameters<typeof realReadFile>[1]
  ) => {
    const name = String(file);
    if (options.hideCompiled && name === COMPILED_FILE) {
      throw Object.assign(new Error(`ENOENT: no such file or directory, open '${name}'`), { code: 'ENOENT' });
    }
    reads.set(name, (reads.get(name) ?? 0) + 1);
    const isAgent = name.startsWith(AGENTS_DIR + path.sep);
    if (isAgent) peak = Math.max(peak, ++inFlight);
    try {
      // Yield first so reads overlap as they would on a slow disk.
      await new Promise((resolve) => setImmediate(resolve));
      return await realReadFile(file, readOpts);
    } finally {
      if (isAgent) inFlight--;
    }
  }) as typeof realReadFile);
  return {
    count: (file: string) => reads.get(file) ?? 0,
    agentReads: () => [...reads.keys()].filter((f) => f.startsWith(AGENTS_DIR + path.sep)),
    peak: () => peak,
  };
}

function hideCompiledArtifact() {
  vi.spyOn(fs.promises, 'readFile').mockImplementation((async (
    file: Parameters<typeof realReadFile>[0],
    readOpts?: Parameters<typeof realReadFile>[1]
  ) => {
    if (String(file) === COMPILED_FILE) {
      throw Object.assign(new Error(`ENOENT: no such file or directory, open '${COMPILED_FILE}'`), {
        code: 'ENOENT',
      });
    }
    return realReadFile(file, readOpts);
  }) as typeof realReadFile);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('compiled catalog artifact & parity', () => {
  it('reads only generated/catalog.compiled.json with zero individual agent file reads', async () => {
    const reads = watchReads();
    const agents = await getEveryAgent();
    expect(agents.length).toBeGreaterThan(800);
    expect(reads.count(COMPILED_FILE)).toBe(1);
    expect(reads.agentReads()).toHaveLength(0);
    expect(reads.count(path.join(CONTENT, 'categories.json'))).toBe(0);
    expect(reads.count(path.join(CONTENT, 'official-vendors.json'))).toBe(0);
    expect(reads.count(path.join(CONTENT, 'icons.json'))).toBe(0);
    expect(reads.count(path.join(CONTENT, 'health.json'))).toBe(0);
  });

  it('produces byte-identical deterministic JSON across repeated compilations', () => {
    const first = serializeCompiledCatalog(compileCatalog());
    const second = serializeCompiledCatalog(compileCatalog());
    expect(second).toBe(first);
  });

  it('matches direct content/agents/*.json loading 1-to-1 across every catalog API', async () => {
    // Load through the compiled artifact first.
    const compiledAgents = await getEveryAgent();
    const compiledOrganic = await getOrganicAgents();
    const compiledCategories = await getAllCategories();
    const compiledVendors = await loadOfficialVendors();
    const compiledRetired = await getAllRetiredListings();
    const compiledListingCats = await getListingCategories();

    // Now force the direct filesystem fallback and compare strictly.
    hideCompiledArtifact();
    const directAgents = await getEveryAgent();
    const directOrganic = await getOrganicAgents();
    const directCategories = await getAllCategories();
    const directVendors = await loadOfficialVendors();
    const directRetired = await getAllRetiredListings();
    const directListingCats = await getListingCategories();

    expect(compiledAgents.length).toBe(directAgents.length);
    expect(compiledAgents.map((a) => a.slug)).toEqual(directAgents.map((a) => a.slug));
    expect(compiledAgents).toStrictEqual(directAgents);
    expect(compiledOrganic).toStrictEqual(directOrganic);
    expect(compiledCategories).toStrictEqual(directCategories);
    expect(compiledVendors).toStrictEqual(directVendors);
    expect(compiledRetired).toStrictEqual(directRetired);
    expect([...compiledListingCats.entries()]).toStrictEqual([...directListingCats.entries()]);

    // Also verify against the independent synchronous reference loader.
    const expected = referenceCatalog();
    expect(compiledAgents.map((a) => a.slug)).toEqual(expected.map((a) => a.slug));
    expect(compiledAgents).toEqual(expected);
    // Categories are hydrated objects, never bare slugs.
    expect(compiledAgents.every((a) => a.categories.every((c) => typeof c === 'object' && 'name' in c))).toBe(true);
    // Both published and archived listings exist in the compiled artifact, and archived are filtered from getEveryAgent.
    const compiledRaw = readJson<{ agents: Agent[] }>(COMPILED_FILE);
    const archivedCount = compiledRaw.agents.filter((a) => a.status === 'archived').length;
    expect(archivedCount).toBeGreaterThan(0);
    expect(compiledAgents.every((a) => a.status === 'published')).toBe(true);
  });

  it('detects stale, added, modified, or removed source files in a workspace', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-compile-test-'));
    try {
      const contentDir = path.join(tmp, 'content');
      const agentsDir = path.join(contentDir, 'agents');
      fs.mkdirSync(agentsDir, { recursive: true });
      fs.writeFileSync(
        path.join(contentDir, 'categories.json'),
        JSON.stringify([{ id: 'cat-1', name: 'Dev', slug: 'dev', sortOrder: 1 }])
      );
      fs.writeFileSync(path.join(contentDir, 'official-vendors.json'), JSON.stringify([]));
      fs.writeFileSync(path.join(contentDir, 'icons.json'), JSON.stringify({}));
      const agentA = {
        id: '1',
        name: 'Alpha',
        slug: 'alpha',
        description: 'Alpha tool',
        providerName: 'Alpha Inc',
        providerUrl: 'https://alpha.example',
        agentUrl: 'https://alpha.example',
        categories: ['dev'],
        tags: [],
        skills: [],
        authType: 'none',
        supportsStreaming: false,
        supportsPushNotifications: false,
        status: 'published',
        featured: false,
        verified: false,
        official: false,
        tier: 'free',
        discoveredBy: 'manual',
        accessMethods: ['api'],
      };
      fs.writeFileSync(path.join(agentsDir, 'alpha.json'), JSON.stringify(agentA));

      // Missing artifact is not fresh.
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: false });

      // Fresh right after compiling.
      const written = writeCompiledCatalog(tmp);
      expect(written.agents).toBe(1);
      expect(written.published).toBe(1);
      expect(written.archived).toBe(0);
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: true, agentFileCount: 1 });

      // Editing an existing listing marks the artifact stale.
      const compiledOut = compiledCatalogPath(tmp);
      const older = new Date(Date.now() - 10_000);
      fs.utimesSync(compiledOut, older, older);
      fs.writeFileSync(path.join(agentsDir, 'alpha.json'), JSON.stringify({ ...agentA, name: 'Alpha Updated' }));
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: false });

      // Recompiling restores freshness; adding a temporary fixture marks it stale.
      writeCompiledCatalog(tmp);
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: true, agentFileCount: 1 });
      fs.utimesSync(compiledOut, older, older);
      fs.writeFileSync(
        path.join(agentsDir, 'beta.json'),
        JSON.stringify({ ...agentA, id: '2', name: 'Beta', slug: 'beta' })
      );
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: false });

      // Recompiling picks up the fixture; editing metadata marks it stale.
      const written2 = writeCompiledCatalog(tmp);
      expect(written2.agents).toBe(2);
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: true, agentFileCount: 2 });
      fs.utimesSync(compiledOut, older, older);
      fs.writeFileSync(
        path.join(contentDir, 'categories.json'),
        JSON.stringify([{ id: 'cat-1', name: 'Dev Tools', slug: 'dev', sortOrder: 1 }])
      );
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: false });

      // Removing a listing marks the artifact stale.
      writeCompiledCatalog(tmp);
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: true, agentFileCount: 2 });
      fs.utimesSync(compiledOut, older, older);
      fs.unlinkSync(path.join(agentsDir, 'beta.json'));
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: false });

      // Updating optional content/health.json marks the artifact stale and propagates into compiled output.
      writeCompiledCatalog(tmp);
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: true, agentFileCount: 1 });
      fs.utimesSync(compiledOut, older, older);
      fs.writeFileSync(
        path.join(contentDir, 'health.json'),
        JSON.stringify({
          alpha: {
            lastCheckedAt: '2026-11-28T20:00:00Z',
            healthStatus: 'ok',
            checkedEndpoints: { homepage: { status: 'ok', code: 200 } },
          },
        })
      );
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: false });
      writeCompiledCatalog(tmp);
      expect(checkCompiledCatalogFreshness(tmp)).toEqual({ fresh: true, agentFileCount: 1 });
      const recompiled = readJson<{ agents: Agent[] }>(compiledOut);
      expect(recompiled.agents[0]?.lastCheckedAt).toBe('2026-11-28T20:00:00Z');
      expect(recompiled.agents[0]?.healthStatus).toBe('ok');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('re-reads outside production on every load so edits show up', async () => {
    const reads = watchReads();
    const first = await getEveryAgent();
    const second = await getEveryAgent();
    expect(second).not.toBe(first);
    expect(reads.count(COMPILED_FILE)).toBe(2);
  });
});

describe('catalog direct filesystem fallback (when compiled artifact is missing)', () => {
  it('reads categories.json, official-vendors.json and icons.json once per catalog load', async () => {
    const reads = watchReads({ hideCompiled: true });
    await getEveryAgent();
    expect(reads.count(path.join(CONTENT, 'categories.json'))).toBe(1);
    expect(reads.count(path.join(CONTENT, 'official-vendors.json'))).toBe(1);
    expect(reads.count(path.join(CONTENT, 'icons.json'))).toBe(1);
    expect(reads.count(path.join(CONTENT, 'health.json'))).toBe(1);
  });

  it('reads each agent file exactly once', async () => {
    const reads = watchReads({ hideCompiled: true });
    await getEveryAgent();
    const agentFiles = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.json'));
    expect(reads.agentReads()).toHaveLength(agentFiles.length);
    for (const f of agentFiles) expect(reads.count(path.join(AGENTS_DIR, f))).toBe(1);
  });

  it(`never has more than ${MAX_CONCURRENT_READS} agent files open, even across concurrent loads`, async () => {
    const reads = watchReads({ hideCompiled: true });
    const results = await Promise.all([getEveryAgent(), getEveryAgent(), getEveryAgent(), getAllCategories()]);
    expect(reads.peak()).toBeGreaterThan(1);
    expect(reads.peak()).toBeLessThanOrEqual(MAX_CONCURRENT_READS);
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it('counts category membership over published agents', async () => {
    const expected = referenceCatalog();
    const categories = await getAllCategories();
    for (const cat of categories) {
      const count = expected.filter((a) => a.categories.some((c) => c.slug === cat.slug)).length;
      expect(cat.agentCount, cat.slug).toBe(count);
    }
    const order = categories.map((c) => c.sortOrder);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it('surfaces a failed read instead of hanging', async () => {
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (
      file: Parameters<typeof realReadFile>[0],
      options?: Parameters<typeof realReadFile>[1]
    ) => {
      if (String(file) === COMPILED_FILE) {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      }
      if (String(file).startsWith(AGENTS_DIR + path.sep)) {
        throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
      }
      return realReadFile(file, options);
    }) as typeof realReadFile);
    await expect(getEveryAgent()).rejects.toThrow('EMFILE');
    vi.restoreAllMocks();
    // The read slots were all released: a later load still completes.
    await expect(getEveryAgent()).resolves.toHaveLength(referenceCatalog().length);
  });
});

describe('catalog loading in production', () => {
  async function productionCatalog() {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    return import('@/lib/catalog');
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('loads the compiled catalog once per process across every caller', async () => {
    const catalog = await productionCatalog();
    const reads = watchReads();
    const [first, concurrent, categories, vendors] = await Promise.all([
      catalog.getEveryAgent(),
      catalog.getEveryAgent(),
      catalog.getAllCategories(),
      catalog.loadOfficialVendors(),
    ]);
    const later = await catalog.getEveryAgent();
    expect(concurrent).toBe(first);
    expect(later).toBe(first);
    expect(first).toEqual(referenceCatalog());
    expect(categories.length).toBeGreaterThan(0);
    expect(vendors.length).toBeGreaterThan(0);
    expect(reads.count(COMPILED_FILE)).toBe(1);
    expect(reads.agentReads()).toHaveLength(0);
  });

  it('falls back to content/agents/*.json once per process when the compiled artifact is missing', async () => {
    const catalog = await productionCatalog();
    const reads = watchReads({ hideCompiled: true });
    const [first, concurrent] = await Promise.all([catalog.getEveryAgent(), catalog.getEveryAgent()]);
    const later = await catalog.getEveryAgent();
    expect(concurrent).toBe(first);
    expect(later).toBe(first);
    expect(first).toEqual(referenceCatalog());
    const agentFiles = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.json'));
    expect(reads.agentReads()).toHaveLength(agentFiles.length);
    for (const f of agentFiles) expect(reads.count(path.join(AGENTS_DIR, f))).toBe(1);
  });

  it('loads again after a failed compiled read instead of keeping the failure', async () => {
    const catalog = await productionCatalog();
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (
      file: Parameters<typeof realReadFile>[0],
      options?: Parameters<typeof realReadFile>[1]
    ) => {
      if (String(file) === COMPILED_FILE) {
        throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
      }
      return realReadFile(file, options);
    }) as typeof realReadFile);
    await expect(catalog.getEveryAgent()).rejects.toThrow('EMFILE');
    vi.restoreAllMocks();
    await expect(catalog.getEveryAgent()).resolves.toHaveLength(referenceCatalog().length);
  });
});
