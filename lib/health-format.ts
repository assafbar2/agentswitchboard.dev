/**
 * Browser-safe display helpers and shared descriptions for automated endpoint
 * health checks (content/health.json). No Node/fs imports so client components
 * and WebMCP bundles can import this safely.
 */

import type { HealthStatus } from './types';

export const HEALTH_STATUS_LABELS: Record<HealthStatus, string> = {
  ok: 'Live',
  degraded: 'Degraded',
  dead: 'Unreachable',
};

export const LAST_CHECKED_AT_DESCRIPTION =
  'ISO 8601 UTC timestamp of the latest automated endpoint health probe (homepage, MCP endpoint, API base URL, quickstart); null when not yet probed. Separate from editorial updatedAt.';

export const HEALTH_STATUS_DESCRIPTION =
  'Latest automated endpoint probe result: ok (all probed endpoints live or auth-protected), degraded (partial failure, timeout, rate limit, or bot-block), or dead (unreachable or 404); null when not yet probed.';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Format an ISO 8601 UTC timestamp as "Nov 28, 2026" without timezone shift. */
export function formatHealthDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return iso;
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}
