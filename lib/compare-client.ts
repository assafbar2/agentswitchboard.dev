/**
 * Pure client-safe helpers for the static /compare shell. Kept free of Node/fs
 * imports so components/CompareClient.tsx stays small and Vitest can test every
 * response state directly without a DOM.
 */

import type { CompareValue } from './compare';
import { COMPARE_MAX, COMPARE_QUERY_KEYS, compareHref } from './compare-link';
import { commandConfig, cursorInstallUrl } from './use-it-now';

export interface CuratedComparisonSummary {
  slug: string;
  items: string[];
  intro: string;
  agents: {
    slug: string;
    name: string;
    iconUrl?: string;
  }[];
}

export interface CompareApiSuggestion {
  name: string;
  slug: string;
  iconUrl: string | null;
}

export interface CompareApiAgent extends CompareApiSuggestion {
  url: string;
  description: string;
  provider: string;
  categories: string[];
  accessMethods: string[];
  verified: boolean;
  official: boolean;
  authType: string;
  lastChecked: string | null;
  setsApart: string[];
}

export interface CompareApiRow {
  key: string;
  label: string;
  same: boolean;
  values: Record<string, CompareValue>;
}

export interface CompareApiSuccess {
  title: string;
  url: string;
  intro: string | null;
  agents: CompareApiAgent[];
  rows: CompareApiRow[];
  notes: string[];
}

export interface CompareApiRefusal {
  error: string;
  message: string;
  notes?: string[];
  suggestions?: CompareApiSuggestion[];
  agent?: CompareApiSuggestion;
}

export type CompareClientState =
  | { kind: 'ready'; data: CompareApiSuccess }
  | { kind: 'single'; agent: CompareApiSuggestion; notes: string[]; suggestions: CompareApiSuggestion[] }
  | { kind: 'empty'; notes: string[] }
  | { kind: 'rate-limited'; message: string }
  | { kind: 'error'; message: string };

/** Non-empty compare slugs from ?a=…&f=…, in column order, capped at 2 * COMPARE_MAX. */
export function extractCompareSlugs(params: Pick<URLSearchParams, 'getAll'>): string[] {
  const slugs: string[] = [];
  for (const key of COMPARE_QUERY_KEYS) {
    for (const raw of params.getAll(key)) {
      const value = raw.trim();
      if (!value) continue;
      slugs.push(value);
      if (slugs.length >= 2 * COMPARE_MAX) return slugs;
    }
  }
  return slugs;
}

/**
 * Normalized `/api/compare?...` URL for the compare keys present in `params`,
 * stripping tracking parameters (utm_*, ref, fbclid) so identical comparisons
 * share the Vercel CDN cache (`s-maxage=300`). Returns null when no non-empty
 * compare slugs are present.
 */
export function buildCompareApiUrl(params: Pick<URLSearchParams, 'getAll'>): string | null {
  const out = new URLSearchParams();
  let count = 0;
  for (const key of COMPARE_QUERY_KEYS) {
    for (const raw of params.getAll(key)) {
      const value = raw.trim();
      if (!value) continue;
      out.append(key, value);
      count++;
      if (count >= 2 * COMPARE_MAX) break;
    }
    if (count >= 2 * COMPARE_MAX) break;
  }
  const query = out.toString();
  return query ? `/api/compare?${query}` : null;
}

/** Convert an API icon URL (`https://.../icons/x.png?v=...`) to a local `/icons/...` path for AgentIcon. */
export function relativeIconUrl(iconUrl: string | null | undefined): string | undefined {
  if (!iconUrl) return undefined;
  if (iconUrl.startsWith('/')) return iconUrl;
  try {
    const parsed = new URL(iconUrl);
    if (parsed.pathname.startsWith('/icons/')) return `${parsed.pathname}${parsed.search}`;
  } catch {
    return iconUrl;
  }
  return iconUrl;
}

/**
 * Derive the Cursor one-click install deeplink directly from the `mcp` row's
 * value in GET /api/compare, matching lib/use-it-now.ts without expanding the
 * REST response schema.
 */
export function cursorInstallUrlFromMcpCell(slug: string, cell: CompareValue | undefined): string | null {
  if (!cell || typeof cell !== 'object' || Array.isArray(cell) || !cell.code) return null;
  if (cell.note === 'Hosted') return cursorInstallUrl(slug, { url: cell.code });
  if (cell.note === 'Runs on your computer') return cursorInstallUrl(slug, commandConfig(cell.code));
  return null;
}

/** Match a set of compared slugs (in any order) to a curated comparison summary. */
export function findCuratedSummary(
  slugs: readonly string[],
  comparisons: readonly CuratedComparisonSummary[]
): CuratedComparisonSummary | null {
  if (slugs.length < 2) return null;
  const key = [...slugs].sort().join(',');
  return comparisons.find((c) => [...c.items].sort().join(',') === key) ?? null;
}

/** Share path for a successful comparison response (relative path). */
export function compareSharePath(data: CompareApiSuccess, curated: CuratedComparisonSummary | null): string {
  if (curated) return `/compare/${curated.slug}`;
  return compareHref(data.agents.map((a) => a.slug));
}

/** Parse a GET /api/compare response into a strongly typed client view state. */
export function parseCompareResponse(status: number, body: unknown): CompareClientState {
  if (status === 429) {
    const msg =
      body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string'
        ? (body as { message: string }).message
        : 'Too many comparison requests right now. Wait a moment and try again.';
    return { kind: 'rate-limited', message: msg };
  }

  if (status === 200 && body && typeof body === 'object') {
    const data = body as Partial<CompareApiSuccess>;
    if (Array.isArray(data.agents) && data.agents.length >= 2 && Array.isArray(data.rows) && typeof data.title === 'string') {
      return {
        kind: 'ready',
        data: {
          title: data.title,
          url: typeof data.url === 'string' ? data.url : '',
          intro: typeof data.intro === 'string' ? data.intro : null,
          agents: data.agents,
          rows: data.rows,
          notes: Array.isArray(data.notes) ? data.notes.filter((n): n is string => typeof n === 'string') : [],
        },
      };
    }
  }

  if (status === 400 && body && typeof body === 'object') {
    const refusal = body as Partial<CompareApiRefusal>;
    const notes = Array.isArray(refusal.notes) ? refusal.notes.filter((n): n is string => typeof n === 'string') : [];
    const suggestions = Array.isArray(refusal.suggestions) ? refusal.suggestions : [];
    if (refusal.agent && typeof refusal.agent.slug === 'string' && typeof refusal.agent.name === 'string') {
      return { kind: 'single', agent: refusal.agent, notes, suggestions };
    }
    return { kind: 'empty', notes };
  }

  const msg =
    body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string'
      ? (body as { message: string }).message
      : 'Could not load this comparison right now.';
  return { kind: 'error', message: msg };
}

/** Plain-text rendering of a CompareValue for the Agent view. */
export function compareValueText(value: CompareValue | undefined): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join(', ') || '—';
  return value.note ? `${value.note}: ${value.code}` : value.code;
}
