/**
 * check-links.ts — protocol-level endpoint health & link-rot sweep.
 *
 * Reads published listings from local content/agents/*.json (or the live
 * /agents.json index with --live) and probes:
 *   - homepage (agentUrl) & providerUrl & quickstartUrl  (HEAD -> GET)
 *   - mcpEndpoint (HTTP POST JSON-RPC initialize; treats 200/202/401/403-WWW-Auth/405-MCP as live)
 *   - apiBaseUrl  (HEAD -> GET; treats 200-399/401/403-auth/405 as live)
 *
 * Usage:
 *   npx tsx scripts/check-links.ts                        # human-readable report
 *   npx tsx scripts/check-links.ts --md                   # markdown report (for CI issue/summary)
 *   npx tsx scripts/check-links.ts --write-health         # write content/health.json (sorted, compact)
 *   npx tsx scripts/check-links.ts --sample 25 --write-health --merge
 *   npx tsx scripts/check-links.ts --slugs playwright-mcp,agentmail
 *   npx tsx scripts/check-links.ts --live                 # read catalog from live agents.json
 *   npx tsx scripts/check-links.ts --concurrency 20 --timeout 8000 --no-fail
 *
 * Exit code: 1 if any DEAD endpoints found (unless --no-fail), else 0.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  defaultHealthPath,
  loadHealthMapSync,
  serializeHealthMap,
} from '../lib/health';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_TIMEOUT_MS,
  WEB_PROBE_USER_AGENT,
  probeListings,
  type EndpointObservation,
  type ProbeListing,
} from '../lib/health-probe';
import type { HealthMap } from '../lib/types';

const CATALOG_URL = 'https://agentswitchboard.dev/agents.json';
const AGENTS_DIR = path.join(process.cwd(), 'content', 'agents');

interface CliOptions {
  md: boolean;
  live: boolean;
  writeHealth: string | null;
  merge: boolean;
  sample: number | null;
  slugs: string[] | null;
  concurrency: number;
  timeoutMs: number;
  noFail: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    md: false,
    live: false,
    writeHealth: null,
    merge: false,
    sample: null,
    slugs: null,
    concurrency: DEFAULT_CONCURRENCY,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    noFail: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--md') {
      opts.md = true;
    } else if (arg === '--live') {
      opts.live = true;
    } else if (arg === '--merge') {
      opts.merge = true;
    } else if (arg === '--no-fail') {
      opts.noFail = true;
    } else if (arg === '--write-health') {
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        opts.writeHealth = path.resolve(process.cwd(), next);
        i++;
      } else {
        opts.writeHealth = defaultHealthPath();
      }
    } else if (arg.startsWith('--write-health=')) {
      const val = arg.slice('--write-health='.length);
      opts.writeHealth = val ? path.resolve(process.cwd(), val) : defaultHealthPath();
    } else if (arg === '--sample' || arg.startsWith('--sample=')) {
      const val = arg === '--sample' ? argv[++i] : arg.slice('--sample='.length);
      const n = Number.parseInt(val ?? '', 10);
      if (Number.isFinite(n) && n > 0) opts.sample = n;
    } else if (arg === '--slugs' || arg.startsWith('--slugs=')) {
      const val = arg === '--slugs' ? argv[++i] : arg.slice('--slugs='.length);
      if (val) {
        opts.slugs = val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
    } else if (arg === '--concurrency' || arg.startsWith('--concurrency=')) {
      const val = arg === '--concurrency' ? argv[++i] : arg.slice('--concurrency='.length);
      const n = Number.parseInt(val ?? '', 10);
      if (Number.isFinite(n) && n > 0) opts.concurrency = Math.min(n, 64);
    } else if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      const val = arg === '--timeout' ? argv[++i] : arg.slice('--timeout='.length);
      const n = Number.parseInt(val ?? '', 10);
      if (Number.isFinite(n) && n >= 500) opts.timeoutMs = Math.min(n, 60_000);
    }
  }

  return opts;
}

function loadLocalListings(): { generated: string; agents: ProbeListing[] } {
  const files = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.json')).sort();
  const agents: ProbeListing[] = [];
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(AGENTS_DIR, file), 'utf8'));
    if (raw.status !== 'published') continue;
    agents.push({
      slug: raw.slug,
      homepage: raw.agentUrl ?? null,
      providerUrl: raw.providerUrl ?? null,
      mcpEndpoint: raw.mcpEndpoint ?? null,
      apiBaseUrl: raw.apiBaseUrl ?? null,
      quickstartUrl: raw.quickstartUrl ?? null,
    });
  }
  return { generated: new Date().toISOString(), agents };
}

/** Load from live /agents.json index + pages. */
async function loadLiveListings(): Promise<{ generated?: string; agents: ProbeListing[] }> {
  const get = async (url: string) => {
    const res = await fetch(url, { headers: { 'User-Agent': WEB_PROBE_USER_AGENT } });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  };
  const index = await get(CATALOG_URL);
  if (Array.isArray(index.agents)) return index;
  const pages: { agents: ProbeListing[] }[] = [];
  for (const url of index.pages as string[]) pages.push(await get(url));
  return { generated: index.generated, agents: pages.flatMap((p) => p.agents) };
}

function selectListings(all: ProbeListing[], opts: CliOptions): ProbeListing[] {
  let list = [...all].sort((a, b) => a.slug.localeCompare(b.slug));
  if (opts.slugs && opts.slugs.length > 0) {
    const wanted = new Set(opts.slugs);
    list = list.filter((a) => wanted.has(a.slug));
  }
  if (opts.sample !== null && list.length > opts.sample) {
    list = list.slice(0, opts.sample);
  }
  return list;
}

function formatCode(obs: EndpointObservation): string {
  return obs.result.detail ? `${obs.result.code} (${obs.result.detail})` : String(obs.result.code);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const catalog = !opts.live && fs.existsSync(AGENTS_DIR) ? loadLocalListings() : await loadLiveListings();
  const agents = selectListings(catalog.agents, opts);

  console.error(
    `Probing endpoints across ${agents.length} listing(s) (concurrency=${opts.concurrency}, timeout=${opts.timeoutMs}ms)...`
  );

  const { checkedAt, observations, health } = await probeListings(agents, {
    concurrency: opts.concurrency,
    timeoutMs: opts.timeoutMs,
  });

  if (opts.writeHealth) {
    let nextHealth: HealthMap = health;
    if (opts.merge || opts.sample !== null || (opts.slugs && opts.slugs.length > 0)) {
      const existing = loadHealthMapSync(opts.writeHealth);
      const publishedSlugs = new Set(catalog.agents.map((a) => a.slug));
      const merged: HealthMap = {};
      for (const [slug, entry] of Object.entries(existing)) {
        if (publishedSlugs.has(slug)) merged[slug] = entry;
      }
      Object.assign(merged, health);
      nextHealth = merged;
    }
    fs.mkdirSync(path.dirname(opts.writeHealth), { recursive: true });
    fs.writeFileSync(opts.writeHealth, serializeHealthMap(nextHealth), 'utf8');
    console.error(`Wrote ${Object.keys(nextHealth).length} entries to ${opts.writeHealth}`);
  }

  const dead = observations.filter((r) => r.result.status === 'dead');
  const degraded = observations.filter((r) => r.result.status === 'degraded');
  const ok = observations.length - dead.length - degraded.length;

  const listingEntries = Object.values(health);
  const listingsOk = listingEntries.filter((h) => h.healthStatus === 'ok').length;
  const listingsDegraded = listingEntries.filter((h) => h.healthStatus === 'degraded').length;
  const listingsDead = listingEntries.filter((h) => h.healthStatus === 'dead').length;

  const byField = new Map<string, { ok: number; degraded: number; dead: number }>();
  for (const obs of observations) {
    const row = byField.get(obs.field) ?? { ok: 0, degraded: 0, dead: 0 };
    row[obs.result.status]++;
    byField.set(obs.field, row);
  }

  if (opts.md) {
    console.log(`## Endpoint health & link-rot report — ${checkedAt}`);
    console.log(
      `\nProbed **${observations.length}** unique endpoint checks across **${agents.length}** published listings ` +
        `(**${listingsOk}** ok, **${listingsDegraded}** degraded, **${listingsDead}** dead).`
    );
    console.log(
      `\n| Endpoint | OK | Degraded | Dead |\n|---|---:|---:|---:|`
    );
    for (const field of ['homepage', 'providerUrl', 'mcpEndpoint', 'apiBaseUrl', 'quickstartUrl']) {
      const row = byField.get(field);
      if (!row) continue;
      console.log(`| \`${field}\` | ${row.ok} | ${row.degraded} | ${row.dead} |`);
    }
    console.log(`| **Total** | **${ok}** | **${degraded.length}** | **${dead.length}** |`);

    if (dead.length) {
      console.log(`\n### Dead endpoints (action needed)\n`);
      console.log(`| Endpoint | URL | Status | Listings |\n|---|---|---|---|`);
      for (const r of dead) {
        console.log(`| \`${r.field}\` | ${r.url} | ${formatCode(r)} | ${r.slugs.join(', ')} |`);
      }
    }
    if (degraded.length) {
      console.log(
        `\n<details><summary>Degraded endpoints (${degraded.length}) — timeouts, 5xx, rate limits, or bot-blocking</summary>\n`
      );
      console.log(`| Endpoint | URL | Status | Listings |\n|---|---|---|---|`);
      for (const r of degraded) {
        console.log(`| \`${r.field}\` | ${r.url} | ${formatCode(r)} | ${r.slugs.join(', ')} |`);
      }
      console.log(`\n</details>`);
    }
  } else {
    console.log(
      `\nEndpoints: OK=${ok}  Degraded=${degraded.length}  Dead=${dead.length}  |  ` +
        `Listings: ok=${listingsOk}  degraded=${listingsDegraded}  dead=${listingsDead}\n`
    );
    for (const r of dead) {
      console.log(`DEAD      [${r.field}] ${formatCode(r)}  ${r.url}  <- ${r.slugs.join(', ')}`);
    }
    for (const r of degraded) {
      console.log(`DEGRADED  [${r.field}] ${formatCode(r)}  ${r.url}  <- ${r.slugs.join(', ')}`);
    }
  }

  process.exit(!opts.noFail && dead.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('link check failed:', err instanceof Error ? err.message : String(err));
  process.exit(2);
});
