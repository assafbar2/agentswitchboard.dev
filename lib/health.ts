/**
 * Automated endpoint health loader for content/health.json.
 *
 * Keeps automated probe timestamps (lastCheckedAt) and health status
 * (healthStatus) completely separate from editorial updatedAt inside
 * content/agents/<slug>.json. Gracefully handles an absent, empty, or
 * partially malformed health file so builds and requests never fail.
 */

import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import {
  CHECKED_ENDPOINT_KEYS,
  HEALTH_STATUSES,
  type AgentHealth,
  type CheckedEndpointKey,
  type CheckedEndpoints,
  type HealthMap,
} from './types';

export {
  HEALTH_STATUS_DESCRIPTION,
  HEALTH_STATUS_LABELS,
  LAST_CHECKED_AT_DESCRIPTION,
  formatHealthDate,
} from './health-format';

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

export const EndpointCheckResultSchema = z
  .object({
    status: z.enum(HEALTH_STATUSES),
    code: z.union([z.number().int(), z.string().min(1)]),
    detail: z.string().min(1).optional(),
  })
  .strict();

export const CheckedEndpointsSchema = z
  .object({
    homepage: EndpointCheckResultSchema.optional(),
    mcpEndpoint: EndpointCheckResultSchema.optional(),
    apiBaseUrl: EndpointCheckResultSchema.optional(),
    quickstartUrl: EndpointCheckResultSchema.optional(),
  })
  .strict();

export const AgentHealthSchema = z
  .object({
    lastCheckedAt: z
      .string()
      .regex(ISO_TIMESTAMP_RE, 'lastCheckedAt must be an ISO 8601 date or timestamp')
      .refine((v) => !Number.isNaN(Date.parse(v)), 'lastCheckedAt is not a valid date'),
    healthStatus: z.enum(HEALTH_STATUSES),
    checkedEndpoints: CheckedEndpointsSchema,
  })
  .strict();

export const HealthFileSchema = z.record(z.string().min(1), AgentHealthSchema);

export function defaultHealthPath(): string {
  return path.join(process.cwd(), 'content', 'health.json');
}

/**
 * Parse raw content/health.json text into a clean HealthMap.
 * Returns {} on empty input, invalid JSON, or non-object root, and skips
 * individual malformed entries rather than failing the whole map.
 */
export function parseHealthJson(raw: string): HealthMap {
  const trimmed = raw.trim();
  if (!trimmed) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {};
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

  const out: HealthMap = {};
  for (const [slug, entry] of Object.entries(parsed as Record<string, unknown>)) {
    const result = AgentHealthSchema.safeParse(entry);
    if (result.success) {
      out[slug] = result.data;
    }
  }
  return out;
}

/** Load content/health.json asynchronously; returns {} when absent or unreadable. */
export async function loadHealthMap(filePath: string = defaultHealthPath()): Promise<HealthMap> {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    return parseHealthJson(raw);
  } catch {
    return {};
  }
}

/** Synchronous variant for CLI scripts and tooling; returns {} when absent or unreadable. */
export function loadHealthMapSync(filePath: string = defaultHealthPath()): HealthMap {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return parseHealthJson(raw);
  } catch {
    return {};
  }
}

/** Look up automated endpoint health for one slug; returns null when absent. */
export async function getAgentHealth(
  slug: string,
  filePath: string = defaultHealthPath()
): Promise<AgentHealth | null> {
  const map = await loadHealthMap(filePath);
  return map[slug] ?? null;
}

function canonicalEndpoints(endpoints: CheckedEndpoints): CheckedEndpoints {
  const ordered: CheckedEndpoints = {};
  for (const key of CHECKED_ENDPOINT_KEYS as readonly CheckedEndpointKey[]) {
    const val = endpoints[key];
    if (!val) continue;
    ordered[key] = val.detail
      ? { status: val.status, code: val.code, detail: val.detail }
      : { status: val.status, code: val.code };
  }
  return ordered;
}

/**
 * Deterministic, compact, slug-sorted JSON serialization (one entry per line)
 * so weekly automated health refreshes produce minimal, reviewable git diffs.
 */
export function serializeHealthMap(map: HealthMap): string {
  const slugs = Object.keys(map).sort((a, b) => a.localeCompare(b));
  if (slugs.length === 0) return '{}\n';
  const lines = slugs.map((slug) => {
    const entry = map[slug];
    const normalized: AgentHealth = {
      lastCheckedAt: entry.lastCheckedAt,
      healthStatus: entry.healthStatus,
      checkedEndpoints: canonicalEndpoints(entry.checkedEndpoints),
    };
    return `  ${JSON.stringify(slug)}: ${JSON.stringify(normalized)}`;
  });
  return `{\n${lines.join(',\n')}\n}\n`;
}
