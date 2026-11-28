/**
 * Protocol-level endpoint health prober and classifier.
 *
 * Used by scripts/check-links.ts (weekly GitHub Action, $0 runtime) to verify
 * homepage/providerUrl/quickstartUrl, MCP Streamable HTTP / SSE endpoints
 * (JSON-RPC `initialize` + OAuth 401/403-WWW-Authenticate/405-MCP checks),
 * and REST API base URLs. Pure classification helpers are exported for direct
 * unit testing without network calls.
 */

import type {
  CheckedEndpointKey,
  CheckedEndpoints,
  EndpointCheckResult,
  HealthMap,
  HealthStatus,
} from './types';

export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_CONCURRENCY = 16;

// Browser-like UA for web pages (some docs/marketing sites 403 obvious bot UAs)
// with an explicit AgentSwitchboard identifier.
export const WEB_PROBE_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 AgentSwitchboardLinkCheck/2.0 (+https://agentswitchboard.dev)';

export const PROTOCOL_PROBE_USER_AGENT =
  'AgentSwitchboardHealthCheck/1.0 (+https://agentswitchboard.dev)';

export const MCP_INITIALIZE_REQUEST = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: {
      name: 'agentswitchboard-health-check',
      version: '1.0.0',
    },
  },
} as const;

export type ProbeKind = 'web' | 'mcp' | 'api';
export type FetchLike = typeof fetch;

export interface ProbeListing {
  slug: string;
  homepage?: string | null;
  providerUrl?: string | null;
  mcpEndpoint?: string | null;
  apiBaseUrl?: string | null;
  quickstartUrl?: string | null;
}

export interface EndpointObservation {
  kind: ProbeKind;
  field: CheckedEndpointKey | 'providerUrl';
  url: string;
  slugs: string[];
  result: EndpointCheckResult;
}

export interface ProbeRunOptions {
  concurrency?: number;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  now?: Date;
}

export interface ProbeRunResult {
  checkedAt: string;
  observations: EndpointObservation[];
  health: HealthMap;
}

const DEAD_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_NONAME',
  'ECONNREFUSED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const MAX_SNIPPET_BYTES = 4096;

/** Read a small prefix of a response body and immediately cancel the rest (safe for SSE streams). */
async function readBodySnippet(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (bytes < MAX_SNIPPET_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // Ignore stream cancellation / abort errors after reading what we have.
  } finally {
    await reader.cancel().catch(() => {});
  }
  return text.slice(0, MAX_SNIPPET_BYTES);
}

/** Cancel any unread body so connections don't linger or stall an SSE endpoint. */
async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // ignore
  }
}

export function classifyNetworkError(err: unknown): EndpointCheckResult {
  if (err instanceof Error) {
    const cause = err.cause as { code?: string } | undefined;
    const rawCode = cause?.code ?? err.name;
    if (err.name === 'TimeoutError' || err.name === 'AbortError' || rawCode === 'UND_ERR_HEADERS_TIMEOUT') {
      return { status: 'degraded', code: 'TIMEOUT', detail: 'timeout' };
    }
    if (DEAD_ERROR_CODES.has(rawCode)) {
      return { status: 'dead', code: rawCode, detail: 'unreachable' };
    }
    return { status: 'degraded', code: rawCode || 'NETWORK_ERROR' };
  }
  return { status: 'degraded', code: 'ERR' };
}

function hasHeader(headers: Headers, name: string): boolean {
  const val = headers.get(name);
  return Boolean(val && val.trim().length > 0);
}

function isJsonContentType(headers: Headers): boolean {
  const ct = (headers.get('content-type') ?? '').toLowerCase();
  return ct.includes('application/json') || ct.includes('+json');
}

function isEventStreamContentType(headers: Headers): boolean {
  const ct = (headers.get('content-type') ?? '').toLowerCase();
  return ct.includes('text/event-stream');
}

function looksLikeMcpPayload(headers: Headers, body: string): boolean {
  if (hasHeader(headers, 'mcp-session-id') || hasHeader(headers, 'mcp-protocol-version')) {
    return true;
  }
  if (isEventStreamContentType(headers)) return true;
  if (/"jsonrpc"\s*:\s*"2\.0"/i.test(body)) return true;
  if (/\b(protocolVersion|serverInfo|mcp-session-id|text\/event-stream)\b/i.test(body)) return true;
  return false;
}

/** Classify an HTTP response to an MCP `POST initialize` (or fallback `GET`) probe. */
export function classifyMcpResponse(
  status: number,
  headers: Headers,
  body = ''
): EndpointCheckResult {
  const wwwAuth = hasHeader(headers, 'www-authenticate');

  if (status === 200 || status === 202) {
    if (/"jsonrpc"\s*:\s*"2\.0"/i.test(body)) {
      return { status: 'ok', code: status, detail: 'mcp-jsonrpc' };
    }
    if (isEventStreamContentType(headers) || /^(?:event|data):/m.test(body)) {
      return { status: 'ok', code: status, detail: 'mcp-sse' };
    }
    return { status: 'ok', code: status, detail: 'mcp-live' };
  }

  if (status === 401) {
    return { status: 'ok', code: 401, detail: wwwAuth ? 'oauth-required' : 'auth-required' };
  }

  if (status === 403) {
    if (wwwAuth) {
      return { status: 'ok', code: 403, detail: 'oauth-required' };
    }
    if (looksLikeMcpPayload(headers, body) || isJsonContentType(headers)) {
      return { status: 'ok', code: 403, detail: 'auth-required' };
    }
    return { status: 'degraded', code: 403, detail: 'blocked' };
  }

  if (status === 405) {
    const allow = (headers.get('allow') ?? '').toUpperCase();
    if (looksLikeMcpPayload(headers, body) || allow.includes('GET') || allow.includes('POST')) {
      return { status: 'ok', code: 405, detail: 'mcp-405' };
    }
    return { status: 'degraded', code: 405 };
  }

  if (status === 400 || status === 406 || status === 415 || status === 422) {
    if (looksLikeMcpPayload(headers, body) || isJsonContentType(headers)) {
      return { status: 'ok', code: status, detail: 'mcp-response' };
    }
    return { status: 'degraded', code: status };
  }

  if (status === 404 || status === 410) {
    return { status: 'dead', code: status };
  }

  if (status === 429) {
    return { status: 'degraded', code: 429, detail: 'rate-limited' };
  }

  if (status >= 500) {
    return { status: 'degraded', code: status, detail: 'server-error' };
  }

  if (status >= 300 && status < 400) {
    return { status: 'ok', code: status };
  }

  return { status: 'degraded', code: status };
}

/** Classify an HTTP response to a REST API base URL probe. */
export function classifyApiResponse(status: number, headers: Headers): EndpointCheckResult {
  const wwwAuth = hasHeader(headers, 'www-authenticate');
  const json = isJsonContentType(headers);

  if (status >= 200 && status < 400) {
    return { status: 'ok', code: status };
  }
  if (status === 401) {
    return { status: 'ok', code: 401, detail: wwwAuth ? 'oauth-required' : 'auth-required' };
  }
  if (status === 403) {
    if (wwwAuth || json) {
      return { status: 'ok', code: 403, detail: wwwAuth ? 'oauth-required' : 'auth-required' };
    }
    return { status: 'degraded', code: 403, detail: 'blocked' };
  }
  if (status === 405) {
    return { status: 'ok', code: 405, detail: 'method-not-allowed' };
  }
  if ((status === 400 || status === 422) && json) {
    return { status: 'ok', code: status, detail: 'api-response' };
  }
  if (status === 404) {
    // REST API base URLs (e.g. https://api.anthropic.com, https://api.deepgram.com)
    // routinely return 404 at the bare prefix because resources live on subpaths.
    // Treat a deleted deployment header as dead; otherwise the API host responded over HTTP.
    if (hasHeader(headers, 'x-vercel-error')) {
      return { status: 'dead', code: 404, detail: 'deployment-not-found' };
    }
    return { status: 'ok', code: 404, detail: 'api-base-reachable' };
  }
  if (status === 410) {
    return { status: 'dead', code: 410 };
  }
  if (status === 429) {
    return { status: 'degraded', code: 429, detail: 'rate-limited' };
  }
  if (status >= 500) {
    return { status: 'degraded', code: status, detail: 'server-error' };
  }
  return { status: 'degraded', code: status };
}

/** Classify an HTTP response to a standard web page (homepage, providerUrl, quickstartUrl). */
export function classifyWebResponse(status: number): EndpointCheckResult {
  if (status >= 200 && status < 400) {
    return { status: 'ok', code: status };
  }
  if (status === 404 || status === 410) {
    return { status: 'dead', code: status };
  }
  if (status === 429) {
    return { status: 'degraded', code: 429, detail: 'rate-limited' };
  }
  if (status >= 500) {
    return { status: 'degraded', code: status, detail: 'server-error' };
  }
  return { status: 'degraded', code: status };
}

/** Probe an MCP endpoint using JSON-RPC `initialize`, with a GET fallback on non-MCP 405. */
export async function probeMcpEndpoint(
  url: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike } = {}
): Promise<EndpointCheckResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': PROTOCOL_PROBE_USER_AGENT,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(MCP_INITIALIZE_REQUEST),
    });

    const snippet =
      res.status === 200 ||
      res.status === 202 ||
      res.status === 400 ||
      res.status === 403 ||
      res.status === 405 ||
      res.status === 406 ||
      res.status === 415 ||
      res.status === 422
        ? await readBodySnippet(res)
        : (await discardBody(res), '');

    const result = classifyMcpResponse(res.status, res.headers, snippet);
    if (res.status === 405 && result.status !== 'ok') {
      // Legacy SSE endpoints often reject POST and serve GET text/event-stream.
      try {
        const getRes = await fetchImpl(url, {
          method: 'GET',
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            'User-Agent': PROTOCOL_PROBE_USER_AGENT,
            Accept: 'text/event-stream, application/json',
          },
        });
        const getSnippet =
          getRes.status === 200 || getRes.status === 202 || getRes.status === 403
            ? await readBodySnippet(getRes)
            : (await discardBody(getRes), '');
        return classifyMcpResponse(getRes.status, getRes.headers, getSnippet);
      } catch (getErr) {
        return classifyNetworkError(getErr);
      }
    }

    return result;
  } catch (err) {
    return classifyNetworkError(err);
  }
}

/** Probe a REST API base URL (HEAD then GET fallback on ambiguous status/errors). */
export async function probeApiBaseUrl(
  url: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike } = {}
): Promise<EndpointCheckResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  for (const method of ['HEAD', 'GET'] as const) {
    try {
      const res = await fetchImpl(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': PROTOCOL_PROBE_USER_AGENT,
          Accept: 'application/json, */*;q=0.5',
        },
      });
      await discardBody(res);
      if (method === 'HEAD' && [400, 403, 404, 405, 410, 501].includes(res.status)) {
        continue;
      }
      return classifyApiResponse(res.status, res.headers);
    } catch (err) {
      if (method === 'GET') {
        return classifyNetworkError(err);
      }
    }
  }
  return { status: 'degraded', code: 'ERR' };
}

/** Probe a web URL (homepage, providerUrl, quickstartUrl) with HEAD then GET confirmation. */
export async function probeWebUrl(
  url: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike } = {}
): Promise<EndpointCheckResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  for (const method of ['HEAD', 'GET'] as const) {
    try {
      const res = await fetchImpl(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': WEB_PROBE_USER_AGENT,
          Accept: '*/*',
        },
      });
      await discardBody(res);
      // Some servers reject HEAD (405/501), return 403, or even 404 on HEAD while serving GET fine.
      if (method === 'HEAD' && [403, 404, 405, 410, 501].includes(res.status)) {
        continue;
      }
      return classifyWebResponse(res.status);
    } catch (err) {
      if (method === 'GET') {
        return classifyNetworkError(err);
      }
    }
  }
  return { status: 'degraded', code: 'ERR' };
}

/** Probe one URL using the protocol appropriate to its ProbeKind. */
export async function probeEndpoint(
  kind: ProbeKind,
  url: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike } = {}
): Promise<EndpointCheckResult> {
  if (kind === 'mcp') return probeMcpEndpoint(url, options);
  if (kind === 'api') return probeApiBaseUrl(url, options);
  return probeWebUrl(url, options);
}

/**
 * Roll up per-endpoint check outcomes into one listing-level healthStatus:
 *   - "ok"       when every checked endpoint is ok
 *   - "dead"     when at least one endpoint is dead and none are ok
 *   - "degraded" otherwise (partial failures, timeouts, rate limits, bot-blocks)
 */
export function aggregateHealthStatus(checkedEndpoints: CheckedEndpoints): HealthStatus {
  const statuses = Object.values(checkedEndpoints)
    .filter((v): v is EndpointCheckResult => Boolean(v))
    .map((v) => v.status);
  if (statuses.length === 0) return 'degraded';
  if (statuses.every((s) => s === 'ok')) return 'ok';
  const hasOk = statuses.some((s) => s === 'ok');
  const hasDead = statuses.some((s) => s === 'dead');
  if (hasDead && !hasOk) return 'dead';
  return 'degraded';
}

/** Run async work over `items` with at most `concurrency` promises in flight. */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.trunc(concurrency) || 1, items.length));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function loop() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i]);
    }
  }

  await Promise.all(Array.from({ length: limit }, loop));
  return results;
}

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

/**
 * Probe all unique endpoints across a set of listings with bounded concurrency,
 * returning both per-endpoint observations (for link-rot reporting) and a
 * slug-keyed HealthMap (for content/health.json).
 */
export async function probeListings(
  listings: readonly ProbeListing[],
  options: ProbeRunOptions = {}
): Promise<ProbeRunResult> {
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  // Whole-second ISO timestamp keeps diffs clean.
  const checkedAt = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');

  type TargetKey = string;
  interface Target {
    key: TargetKey;
    kind: ProbeKind;
    url: string;
    refs: { slug: string; field: CheckedEndpointKey | 'providerUrl' }[];
  }

  const targets = new Map<TargetKey, Target>();
  const addTarget = (
    slug: string,
    field: CheckedEndpointKey | 'providerUrl',
    kind: ProbeKind,
    url: string | null | undefined
  ) => {
    if (!isHttpUrl(url)) return;
    const key = `${kind}\0${url}`;
    let target = targets.get(key);
    if (!target) {
      target = { key, kind, url, refs: [] };
      targets.set(key, target);
    }
    target.refs.push({ slug, field });
  };

  for (const a of listings) {
    addTarget(a.slug, 'homepage', 'web', a.homepage);
    addTarget(a.slug, 'providerUrl', 'web', a.providerUrl);
    addTarget(a.slug, 'mcpEndpoint', 'mcp', a.mcpEndpoint);
    addTarget(a.slug, 'apiBaseUrl', 'api', a.apiBaseUrl);
    addTarget(a.slug, 'quickstartUrl', 'web', a.quickstartUrl);
  }

  const targetList = [...targets.values()];
  const probed = await runWithConcurrency(targetList, concurrency, async (target) => ({
    target,
    result: await probeEndpoint(target.kind, target.url, { timeoutMs, fetchImpl }),
  }));

  const endpointsBySlug = new Map<string, CheckedEndpoints>();
  const obsByFieldAndUrl = new Map<string, EndpointObservation>();

  for (const { target, result } of probed) {
    for (const ref of target.refs) {
      if (ref.field !== 'providerUrl') {
        const entry = endpointsBySlug.get(ref.slug) ?? {};
        entry[ref.field] = result;
        endpointsBySlug.set(ref.slug, entry);
      }

      const obsKey = `${ref.field}\0${target.url}`;
      const existing = obsByFieldAndUrl.get(obsKey);
      if (existing) {
        if (!existing.slugs.includes(ref.slug)) existing.slugs.push(ref.slug);
      } else {
        obsByFieldAndUrl.set(obsKey, {
          kind: target.kind,
          field: ref.field,
          url: target.url,
          slugs: [ref.slug],
          result,
        });
      }
    }
  }

  const health: HealthMap = {};
  for (const a of listings) {
    const checkedEndpoints = endpointsBySlug.get(a.slug);
    if (!checkedEndpoints || Object.keys(checkedEndpoints).length === 0) continue;
    health[a.slug] = {
      lastCheckedAt: checkedAt,
      healthStatus: aggregateHealthStatus(checkedEndpoints),
      checkedEndpoints,
    };
  }

  const observations = [...obsByFieldAndUrl.values()].map((o) => ({
    ...o,
    slugs: [...o.slugs].sort((a, b) => a.localeCompare(b)),
  }));

  return { checkedAt, observations, health };
}
