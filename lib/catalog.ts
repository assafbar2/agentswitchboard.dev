/**
 * Catalog data layer — git-as-CMS.
 *
 * Source of truth lives in checked-in files:
 *   content/agents/<slug>.json   one file per agent (source of truth)
 *   content/categories.json      category definitions, ordered
 *   content/icons.json           fetched icons (see lib/icons.ts)
 *   content/site.json            site settings
 *
 * At build time (`scripts/compile-catalog.ts` via `prebuild`), those files are
 * compiled into a single deterministic artifact (`generated/catalog.compiled.json`)
 * so serverless functions, `next build`, and Vitest read one file instead of
 * 1,260+ individual JSON files. Outside production, staleness is checked against
 * `content/` and any missing/stale artifact gracefully falls back to reading
 * `content/agents/*.json` directly.
 *
 * The public API and its semantics are byte-compatible with the previous
 * Contentful layer (lib/contentful.ts, removed in the git-cms migration):
 * same Agent/Category types, same ordering (featured first, then name),
 * same published-status filter. All reads are wrapped in React cache()
 * so a render shares one pass, and a production process loads the catalog
 * once (see `once`).
 *
 * Editing content = editing files + committing. Validation is enforced
 * by scripts/validate-content.ts in CI.
 */

import * as fs from 'fs';
import * as path from 'path';
import { cache } from 'react';
import {
  checkCompiledCatalogFreshness,
  COMPILED_CATALOG_VERSION,
  compiledCatalogPath,
  hydrateAgent,
  hydrateCompiledCatalog,
  isValidCompiledCatalog,
  sortStringsAscii,
  type HydratedCatalog,
  type RawAgentData,
} from './catalog-compile';
import { loadHealthMap } from './health';
import { pickHomepageAgents } from './homepage';
import { type IconRecord } from './icons';
import { groupOfficialAgents, type OfficialGroup, type OfficialVendor } from './official';
import { organicOrder } from './organic';
import { isFeaturedLive, today } from './promoted';
import type { RetiredListing } from './tombstones';
import type { Agent, Category, ChangelogEntry, HomepageAgent, SiteSettings } from './types';

const CONTENT_DIR = path.join(process.cwd(), 'content');

// ── Raw file loading ────────────────────────────────────────────────

/**
 * Most agent files open at once, across the whole process. Used on the
 * direct filesystem fallback path when `generated/catalog.compiled.json` is
 * absent or stale; keeps file descriptors well below the 1,024 serverless cap.
 */
export const MAX_CONCURRENT_READS = 32;

let activeReads = 0;
const waitingReads: (() => void)[] = [];

/** Read one UTF-8 file, never more than MAX_CONCURRENT_READS at once. */
async function readFileBounded(file: string): Promise<string> {
  if (activeReads >= MAX_CONCURRENT_READS) {
    // Woken by a finishing read, which hands its slot straight over.
    await new Promise<void>((resolve) => waitingReads.push(resolve));
  } else {
    activeReads++;
  }
  try {
    return await fs.promises.readFile(file, 'utf8');
  } finally {
    const next = waitingReads.shift();
    if (next) next();
    else activeReads--;
  }
}

function isMissingFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

const loadIconsRaw = cache(async (): Promise<Record<string, IconRecord>> => {
  const raw = await fs.promises.readFile(path.join(CONTENT_DIR, 'icons.json'), 'utf8');
  return JSON.parse(raw) as Record<string, IconRecord>;
});

const loadCategoriesRaw = cache(async (): Promise<Category[]> => {
  const raw = await fs.promises.readFile(path.join(CONTENT_DIR, 'categories.json'), 'utf8');
  return JSON.parse(raw) as Category[];
});

const loadOfficialVendorsRaw = cache(async (): Promise<OfficialVendor[]> => {
  const raw = await fs.promises.readFile(path.join(CONTENT_DIR, 'official-vendors.json'), 'utf8');
  return JSON.parse(raw) as OfficialVendor[];
});

async function loadCompiledCatalog(): Promise<HydratedCatalog | null> {
  let expectedAgentCount: number | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const freshness = checkCompiledCatalogFreshness();
    if (!freshness.fresh) return null;
    expectedAgentCount = freshness.agentFileCount;
  }

  let raw: string;
  try {
    raw = await fs.promises.readFile(compiledCatalogPath(), 'utf8');
  } catch (error) {
    if (isMissingFileError(error)) return null;
    throw error;
  }

  const parsed: unknown = JSON.parse(raw);
  if (!isValidCompiledCatalog(parsed)) return null;
  if (expectedAgentCount !== null && parsed.agents.length !== expectedAgentCount) return null;
  return hydrateCompiledCatalog(parsed);
}

async function loadCatalogFromFs(): Promise<HydratedCatalog> {
  const dir = path.join(CONTENT_DIR, 'agents');
  const files = sortStringsAscii((await fs.promises.readdir(dir)).filter((f) => f.endsWith('.json')));
  // Categories, vendors, icons and automated health checks are shared by every agent: load each once per pass.
  const [categories, officialVendors, icons, health] = await Promise.all([
    loadCategoriesRaw(),
    loadOfficialVendorsRaw(),
    loadIconsRaw(),
    loadHealthMap(),
  ]);
  // categories are stored as slugs; hydrate to Category objects
  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  // Stop queueing new reads after a failure and wait for in-flight reads to
  // release their slots before rejecting so no background reads leak.
  let failed = false;
  const results = await Promise.allSettled(
    files.map(async (f): Promise<Agent | null> => {
      if (failed) return null;
      try {
        const raw = await readFileBounded(path.join(dir, f));
        if (failed) return null;
        const data = JSON.parse(raw) as RawAgentData;
        return hydrateAgent(data, bySlug, officialVendors, icons, health);
      } catch (error) {
        failed = true;
        throw error;
      }
    })
  );
  const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (rejected) throw rejected.reason;
  const agents = results.map((r) => (r as PromiseFulfilledResult<Agent>).value);
  return {
    version: COMPILED_CATALOG_VERSION,
    agents,
    categories,
    officialVendors,
  };
}

/**
 * In production the content files cannot change under the process, so one
 * load serves every render in it. React cache() lasts a single render, and
 * `next build` prerenders thousands of pages and cards that each need the
 * whole catalog. Development loads per render so content edits show up.
 * Callers share the result: never mutate what it returns.
 */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  if (process.env.NODE_ENV !== 'production') return load;
  let loaded: Promise<T> | undefined;
  return () =>
    (loaded ??= load().catch((error) => {
      loaded = undefined;
      throw error;
    }));
}

const loadCatalogBundle = cache(
  once(async (): Promise<HydratedCatalog> => (await loadCompiledCatalog()) ?? (await loadCatalogFromFs()))
);

const loadAllAgentsRaw = cache(async (): Promise<Agent[]> => (await loadCatalogBundle()).agents);

export const loadOfficialVendors = cache(async (): Promise<OfficialVendor[]> => {
  if (process.env.NODE_ENV === 'production') {
    return (await loadCatalogBundle()).officialVendors;
  }
  const compiled = await loadCompiledCatalog();
  if (compiled) return compiled.officialVendors;
  return loadOfficialVendorsRaw();
});

// ── Public API ──────────────────────────────────────────────────────

/** Every published agent, live featured first then A→Z (the canonical order). */
export const getEveryAgent = cache(
  once(async (): Promise<Agent[]> => {
    const agents = await loadAllAgentsRaw();
    const day = today();
    return agents
      .filter((a) => a.status === 'published')
      .sort(
        (a, b) =>
          Number(isFeaturedLive(b, day)) - Number(isFeaturedLive(a, day)) || a.name.localeCompare(b.name)
      );
  })
);

/**
 * Every published agent A→Z, featured or not (lib/organic.ts). The task
 * endpoints and the Operator rank from this, as the MCP server and recommend
 * do, so no placement moves a listing up a task or into a stack, even on a
 * tie. The site's task answers layer lib/promoted.ts on top.
 */
export async function getOrganicAgents(): Promise<Agent[]> {
  return organicOrder(await getEveryAgent());
}

/**
 * Listings the directory had and no longer lists, with archive date, removal
 * reason (from content/changelog.json), and hydrated archived metadata when
 * the file still exists. Powers static tombstone pages at /agents/<slug>.
 */
export const getAllRetiredListings = cache(
  once(async (): Promise<RetiredListing[]> => {
    const [agents, raw] = await Promise.all([
      loadAllAgentsRaw(),
      fs.promises.readFile(path.join(CONTENT_DIR, 'changelog.json'), 'utf8'),
    ]);
    const listed = new Set(agents.filter((a) => a.status === 'published').map((a) => a.slug));
    const archivedBySlug = new Map(agents.filter((a) => a.status === 'archived').map((a) => [a.slug, a]));
    const removalBySlug = new Map<string, ChangelogEntry>();
    for (const entry of JSON.parse(raw) as ChangelogEntry[]) {
      if (entry.action !== 'removed' || listed.has(entry.slug)) continue;
      const prev = removalBySlug.get(entry.slug);
      if (!prev || entry.date > prev.date || (entry.date === prev.date && entry.note && !prev.note)) {
        removalBySlug.set(entry.slug, entry);
      }
    }

    const slugs = new Set<string>([...archivedBySlug.keys(), ...removalBySlug.keys()]);
    const retired: RetiredListing[] = [];
    for (const slug of slugs) {
      if (listed.has(slug)) continue;
      const archived = archivedBySlug.get(slug);
      const removal = removalBySlug.get(slug);
      const note = removal?.note?.trim() || null;
      retired.push({
        slug,
        name: archived?.name ?? removal?.name ?? slug,
        description: archived?.description,
        providerName: archived?.providerName,
        archivedAt: removal?.date ?? archived?.updatedAt?.slice(0, 10) ?? null,
        reason: note,
        categories: archived?.categories ?? [],
        archivedAgent: archived,
      });
    }
    return retired.sort((a, b) => a.slug.localeCompare(b.slug));
  })
);

export async function getRetiredListingBySlug(slug: string): Promise<RetiredListing | null> {
  const retired = await getAllRetiredListings();
  return retired.find((r) => r.slug === slug) ?? null;
}

/**
 * Listings the directory had and no longer lists, slug → name: archived
 * files, and removals in content/changelog.json whose file is gone. Lets an
 * old link say what it pointed at.
 */
export const getRetiredListings = cache(
  once(async (): Promise<Map<string, string>> => {
    const retired = await getAllRetiredListings();
    return new Map(retired.map((r) => [r.slug, r.name]));
  })
);

/**
 * Every listing file's category slugs, archived ones too, so the change log
 * can filter an entry by category after its listing has left.
 */
export const getListingCategories = cache(
  once(
    async (): Promise<Map<string, string[]>> =>
      new Map((await loadAllAgentsRaw()).map((a) => [a.slug, a.categories.map((c) => c.slug)]))
  )
);

export async function getAgentBySlug(slug: string): Promise<Agent | null> {
  const agents = await getEveryAgent();
  return agents.find((a) => a.slug === slug) ?? null;
}

export async function getAllCategories(): Promise<Category[]> {
  const { categories, agents: rawAgents } = await loadCatalogBundle();

  const counts = new Map<string, number>();
  for (const agent of rawAgents) {
    if (agent.status !== 'published') continue;
    for (const cat of agent.categories) {
      counts.set(cat.slug, (counts.get(cat.slug) ?? 0) + 1);
    }
  }

  return [...categories]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((cat) => ({ ...cat, agentCount: counts.get(cat.slug) ?? 0 }));
}

export async function getCategoryBySlug(
  slug: string
): Promise<{ category: Category; agents: Agent[] } | null> {
  const categories = await getAllCategories();
  const category = categories.find((c) => c.slug === slug);
  if (!category) return null;

  const agents = (await getEveryAgent()).filter((a) =>
    a.categories.some((c) => c.slug === slug)
  );
  return { category, agents };
}

/**
 * Homepage slots. Ordered placements come from site.json `homepageFeatured`;
 * without it, unexpired featured agents (newest first). See lib/homepage.ts.
 */
export async function getHomepageAgents(): Promise<HomepageAgent[]> {
  const [agents, settings] = await Promise.all([getEveryAgent(), getSiteSettings()]);
  return pickHomepageAgents(agents, settings?.homepageFeatured, today());
}

/** Official listings grouped by vendor, largest vendor first. */
export async function getOfficialGroups(): Promise<OfficialGroup[]> {
  return groupOfficialAgents(await getEveryAgent());
}

export async function getSiteSettings(): Promise<SiteSettings | null> {
  try {
    const raw = await fs.promises.readFile(path.join(CONTENT_DIR, 'site.json'), 'utf8');
    return JSON.parse(raw) as SiteSettings;
  } catch {
    return null;
  }
}

export async function getAgentCount(): Promise<number> {
  return (await getEveryAgent()).length;
}

export async function getTotalSkillsCount(): Promise<number> {
  const agents = await getEveryAgent();
  return agents.reduce((sum, a) => sum + a.skills.length, 0);
}

export async function getUniqueProviderCount(): Promise<number> {
  const agents = await getEveryAgent();
  return new Set(agents.map((a) => a.providerName)).size;
}
