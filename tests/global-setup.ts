/**
 * Vitest globalSetup: ensure `generated/catalog.compiled.json` is freshly
 * compiled once before worker threads start, so tests read one artifact
 * instead of 1,260+ individual `content/agents/*.json` files. Tests that
 * mutate or add temporary fixture files under `content/` still work
 * seamlessly because `lib/catalog.ts` detects staleness outside production
 * and falls back to reading `content/agents/*.json` directly.
 */
import { ensureCompiledCatalog } from '../lib/catalog-compile';

export default function globalSetup() {
  ensureCompiledCatalog();
}
