/**
 * compile-catalog.ts — build-time catalog compiler.
 *
 * Compiles `content/agents/*.json` + shared metadata (`categories.json`,
 * `official-vendors.json`, `icons.json`) into a single deterministic JSON
 * artifact at `generated/catalog.compiled.json` (gitignored).
 *
 * Run:
 *   npm run compile:catalog
 *   npx tsx scripts/compile-catalog.ts [--if-stale]
 */

import * as path from 'path';
import { performance } from 'perf_hooks';
import { ensureCompiledCatalog, writeCompiledCatalog } from '../lib/catalog-compile';

const ifStale = process.argv.includes('--if-stale');
const t0 = performance.now();

if (ifStale) {
  const result = ensureCompiledCatalog();
  const rel = path.relative(process.cwd(), result.path);
  const ms = Math.round(performance.now() - t0);
  if (result.rebuilt) {
    const mb = ((result.bytes ?? 0) / (1024 * 1024)).toFixed(2);
    console.log(`Compiled ${result.agents} listings → ${rel} (${mb} MB) in ${ms}ms`);
  } else {
    console.log(`Catalog up to date (${result.agents} listings at ${rel}) in ${ms}ms`);
  }
} else {
  const result = writeCompiledCatalog();
  const rel = path.relative(process.cwd(), result.path);
  const mb = (result.bytes / (1024 * 1024)).toFixed(2);
  const ms = Math.round(performance.now() - t0);
  console.log(
    `Compiled ${result.agents} listings (${result.published} published, ${result.archived} archived) → ${rel} (${mb} MB) in ${ms}ms`
  );
}
