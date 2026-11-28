/**
 * Pre-compiled catalog artifact builder & freshness check.
 *
 * `content/agents/*.json` (along with `categories.json`, `official-vendors.json`,
 * and `icons.json`) remains the single source of truth. Compiling them into a
 * single deterministic JSON file (`generated/catalog.compiled.json`, gitignored)
 * avoids reading 1,260+ individual files on every cold start / test / build and
 * lets Next.js serverless output tracing bundle one file instead of 1,260+.
 */

import * as fs from 'fs';
import * as path from 'path';
import { loadHealthMapSync } from './health';
import { iconPath, type IconRecord } from './icons';
import { vendorForUrl, type OfficialVendor } from './official';
import type { Agent, Category, HealthMap } from './types';

export const COMPILED_CATALOG_VERSION = 1 as const;
export const COMPILED_CATALOG_REL_PATH = path.join('generated', 'catalog.compiled.json');

export interface CompiledAgent extends Omit<Agent, 'categories'> {
  /** Validated category slugs, hydrated from `CompiledCatalog.categories` on load. */
  categories: string[];
}

export interface CompiledCatalog {
  version: typeof COMPILED_CATALOG_VERSION;
  agents: CompiledAgent[];
  categories: Category[];
  officialVendors: OfficialVendor[];
}

export interface HydratedCatalog {
  version: typeof COMPILED_CATALOG_VERSION;
  agents: Agent[];
  categories: Category[];
  officialVendors: OfficialVendor[];
}

export interface RawAgentData extends Record<string, unknown> {
  slug: string;
  agentUrl: string;
  official?: boolean;
  categories?: string[];
  tags?: string[];
  skills?: Agent['skills'];
  accessMethods?: Agent['accessMethods'];
  iconUrl?: string;
  officialVendor?: Agent['officialVendor'];
}

export function compiledCatalogPath(root: string = process.cwd()): string {
  return path.join(root, COMPILED_CATALOG_REL_PATH);
}

/** Deterministic ASCII sort so compiled output is byte-identical across OSes/locales. */
export function sortStringsAscii(values: string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Hydrate one raw listing JSON object with Category objects, official vendor
 * metadata, default array fields, verified local icon path, and optional
 * automated endpoint health metadata from `content/health.json`.
 * Shared by scripts/compile-catalog.ts and lib/catalog.ts's filesystem fallback
 * so both paths produce identical Agent objects.
 */
export function hydrateAgent(
  data: RawAgentData,
  categoriesBySlug: Map<string, Category>,
  vendors: OfficialVendor[],
  icons: Record<string, IconRecord>,
  health: HealthMap = {}
): Agent {
  const vendor = data.official ? vendorForUrl(data.agentUrl, vendors) : null;
  const {
    iconUrl: _rawIconUrl,
    officialVendor: _rawOfficialVendor,
    lastCheckedAt: _rawLastCheckedAt,
    healthStatus: _rawHealthStatus,
    ...rest
  } = data;
  void _rawIconUrl;
  void _rawOfficialVendor;
  void _rawLastCheckedAt;
  void _rawHealthStatus;

  const hydrated: Record<string, unknown> = {
    ...rest,
    categories: (data.categories ?? [])
      .map((slug) => categoriesBySlug.get(slug))
      .filter((c): c is Category => Boolean(c)),
    tags: data.tags ?? [],
    skills: data.skills ?? [],
    accessMethods: data.accessMethods ?? [],
    official: !!vendor,
  };
  if (vendor) {
    hydrated.officialVendor = { slug: vendor.slug, name: vendor.name };
  }
  if (icons[data.slug]) {
    hydrated.iconUrl = iconPath(data.slug, icons[data.slug]);
  }
  const healthRecord = health[data.slug];
  if (healthRecord) {
    hydrated.lastCheckedAt = healthRecord.lastCheckedAt;
    hydrated.healthStatus = healthRecord.healthStatus;
  }
  return hydrated as unknown as Agent;
}

export function isValidCompiledCatalog(value: unknown): value is CompiledCatalog {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CompiledCatalog>;
  return (
    candidate.version === COMPILED_CATALOG_VERSION &&
    Array.isArray(candidate.agents) &&
    Array.isArray(candidate.categories) &&
    Array.isArray(candidate.officialVendors)
  );
}

/**
 * Hydrate a compiled catalog into full `Agent` objects by resolving each
 * agent's category slugs against the shared `categories` table.
 */
export function hydrateCompiledCatalog(compiled: CompiledCatalog): HydratedCatalog {
  const bySlug = new Map(compiled.categories.map((c) => [c.slug, c]));
  const agents = compiled.agents.map((agent) => ({
    ...agent,
    categories: agent.categories
      .map((slug) => bySlug.get(slug))
      .filter((c): c is Category => Boolean(c)),
  }));
  return {
    version: compiled.version,
    agents,
    categories: compiled.categories,
    officialVendors: compiled.officialVendors,
  };
}

/** Compile every listing (published + archived) and shared metadata from `content/`. */
export function compileCatalog(root: string = process.cwd()): CompiledCatalog {
  const contentDir = path.join(root, 'content');
  const agentsDir = path.join(contentDir, 'agents');

  const categories = JSON.parse(
    fs.readFileSync(path.join(contentDir, 'categories.json'), 'utf8')
  ) as Category[];
  const officialVendors = JSON.parse(
    fs.readFileSync(path.join(contentDir, 'official-vendors.json'), 'utf8')
  ) as OfficialVendor[];
  const icons = JSON.parse(
    fs.readFileSync(path.join(contentDir, 'icons.json'), 'utf8')
  ) as Record<string, IconRecord>;
  const health = loadHealthMapSync(path.join(contentDir, 'health.json'));

  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  const files = sortStringsAscii(fs.readdirSync(agentsDir).filter((f) => f.endsWith('.json')));
  const agents: CompiledAgent[] = files.map((file) => {
    const raw = JSON.parse(fs.readFileSync(path.join(agentsDir, file), 'utf8')) as RawAgentData;
    const hydrated = hydrateAgent(raw, bySlug, officialVendors, icons, health);
    return {
      ...hydrated,
      categories: hydrated.categories.map((c) => c.slug),
    };
  });

  return {
    version: COMPILED_CATALOG_VERSION,
    agents,
    categories,
    officialVendors,
  };
}

export function serializeCompiledCatalog(catalog: CompiledCatalog): string {
  return JSON.stringify(catalog);
}

export interface WriteCompiledCatalogResult {
  path: string;
  agents: number;
  published: number;
  archived: number;
  bytes: number;
}

/** Compile and atomically write `generated/catalog.compiled.json`. */
export function writeCompiledCatalog(root: string = process.cwd()): WriteCompiledCatalogResult {
  const catalog = compileCatalog(root);
  const payload = serializeCompiledCatalog(catalog);
  const outPath = compiledCatalogPath(root);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  fs.renameSync(tmpPath, outPath);

  const published = catalog.agents.filter((a) => a.status === 'published').length;
  const archived = catalog.agents.filter((a) => a.status === 'archived').length;
  return {
    path: outPath,
    agents: catalog.agents.length,
    published,
    archived,
    bytes: Buffer.byteLength(payload, 'utf8'),
  };
}

const FRESHNESS_META_FILES = ['categories.json', 'official-vendors.json', 'icons.json'] as const;
const OPTIONAL_FRESHNESS_META_FILES = ['health.json'] as const;

export type FreshnessCheck =
  | { fresh: true; agentFileCount: number }
  | { fresh: false };

/**
 * Check whether `generated/catalog.compiled.json` is newer than every input
 * file under `content/` (agents, categories, official-vendors, icons, and
 * optional health.json) and record the current agent file count so
 * additions/deletions are caught even when filesystem timestamps collide.
 * Used outside production only.
 */
export function checkCompiledCatalogFreshness(root: string = process.cwd()): FreshnessCheck {
  const outPath = compiledCatalogPath(root);
  let compiledMtimeNs: bigint;
  try {
    compiledMtimeNs = fs.statSync(outPath, { bigint: true }).mtimeNs;
  } catch {
    return { fresh: false };
  }

  const contentDir = path.join(root, 'content');
  for (const name of FRESHNESS_META_FILES) {
    try {
      const mtimeNs = fs.statSync(path.join(contentDir, name), { bigint: true }).mtimeNs;
      if (mtimeNs > compiledMtimeNs) return { fresh: false };
    } catch {
      return { fresh: false };
    }
  }
  for (const name of OPTIONAL_FRESHNESS_META_FILES) {
    try {
      const mtimeNs = fs.statSync(path.join(contentDir, name), { bigint: true }).mtimeNs;
      if (mtimeNs > compiledMtimeNs) return { fresh: false };
    } catch {
      // Optional metadata file (e.g. health.json) may be absent in minimal workspaces.
    }
  }

  const agentsDir = path.join(contentDir, 'agents');
  let files: string[];
  try {
    const dirMtimeNs = fs.statSync(agentsDir, { bigint: true }).mtimeNs;
    if (dirMtimeNs > compiledMtimeNs) return { fresh: false };
    files = fs.readdirSync(agentsDir).filter((f) => f.endsWith('.json'));
  } catch {
    return { fresh: false };
  }

  for (const file of files) {
    try {
      const mtimeNs = fs.statSync(path.join(agentsDir, file), { bigint: true }).mtimeNs;
      if (mtimeNs > compiledMtimeNs) return { fresh: false };
    } catch {
      return { fresh: false };
    }
  }

  return { fresh: true, agentFileCount: files.length };
}

/** Compile only when missing, stale, or mismatched in count/schema. */
export function ensureCompiledCatalog(root: string = process.cwd()): {
  rebuilt: boolean;
  path: string;
  agents: number;
  bytes?: number;
} {
  const freshness = checkCompiledCatalogFreshness(root);
  const outPath = compiledCatalogPath(root);
  if (freshness.fresh) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (isValidCompiledCatalog(parsed) && parsed.agents.length === freshness.agentFileCount) {
        return { rebuilt: false, path: outPath, agents: parsed.agents.length };
      }
    } catch {
      // Fall through and rebuild.
    }
  }
  const written = writeCompiledCatalog(root);
  return { rebuilt: true, path: written.path, agents: written.agents, bytes: written.bytes };
}
