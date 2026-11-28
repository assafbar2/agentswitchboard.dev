import { CliError, UsageError } from './errors.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://agentswitchboard.dev';
export const DEFAULT_TIMEOUT_MS = 15_000;

export function normalizeBaseUrl(raw) {
  const value = (raw ?? DEFAULT_BASE_URL).trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new UsageError(
      `Invalid base URL: "${value}". Expected an http:// or https:// URL.`
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UsageError(
      `Invalid base URL protocol: "${parsed.protocol}". Expected http: or https:.`
    );
  }
  return value.replace(/\/+$/, '');
}

export function buildRecommendUrl(baseUrl, need) {
  const base = normalizeBaseUrl(baseUrl);
  const url = new URL(`${base}/api/recommend`);
  url.searchParams.set('need', need);
  return url.toString();
}

export function buildSearchUrl(baseUrl, query, options = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const url = new URL(`${base}/api/agents`);
  if (query) url.searchParams.set('q', query);
  if (options.task) url.searchParams.set('task', options.task);
  if (options.category) url.searchParams.set('category', options.category);
  if (options.access) url.searchParams.set('access', options.access);
  if (options.official) url.searchParams.set('official', 'true');
  if (options.verified) url.searchParams.set('verified', 'true');
  if (options.auth) url.searchParams.set('auth', options.auth);
  if (options.since) url.searchParams.set('since', options.since);
  if (options.sort) url.searchParams.set('sort', options.sort);
  if (options.order) url.searchParams.set('order', options.order);
  if (options.limit !== undefined) url.searchParams.set('limit', String(options.limit));
  if (options.offset !== undefined) url.searchParams.set('offset', String(options.offset));
  if (options.page !== undefined) url.searchParams.set('page', String(options.page));
  return url.toString();
}

export function buildAgentUrl(baseUrl, slug, { markdown = false } = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const encoded = encodeURIComponent(slug);
  return markdown ? `${base}/agents/${encoded}.md` : `${base}/api/agents/${encoded}`;
}

export function buildCompareUrl(baseUrl, slugs) {
  const base = normalizeBaseUrl(baseUrl);
  const url = new URL(`${base}/api/compare`);
  const keys = ['a', 'b', 'c'];
  slugs.slice(0, 3).forEach((slug, i) => {
    url.searchParams.set(keys[i], slug);
  });
  return url.toString();
}

export function buildAlternativesUrl(baseUrl, slug, options = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const url = new URL(`${base}/api/agents/${encodeURIComponent(slug)}/alternatives`);
  if (options.limit !== undefined) url.searchParams.set('limit', String(options.limit));
  if (options.order) url.searchParams.set('order', options.order);
  return url.toString();
}

export function buildTasksUrl(baseUrl, slug) {
  const base = normalizeBaseUrl(baseUrl);
  return slug
    ? `${base}/api/tasks/${encodeURIComponent(slug)}`
    : `${base}/api/tasks`;
}

export function buildCategoriesUrl(baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  return `${base}/api/categories`;
}

async function tryParseJson(res) {
  const text = await res.text();
  if (!text) return { data: null, raw: '' };
  try {
    return { data: JSON.parse(text), raw: text };
  } catch {
    return { data: null, raw: text };
  }
}

function parseRetryAfter(res, body) {
  const header = res.headers?.get?.('retry-after');
  if (header && /^\d+$/.test(header.trim())) {
    return Number.parseInt(header.trim(), 10);
  }
  if (body && typeof body.retryAfterSeconds === 'number' && Number.isFinite(body.retryAfterSeconds)) {
    return body.retryAfterSeconds;
  }
  return null;
}

function buildErrorFromResponse(res, body, fallbackNotFound) {
  const status = res.status;
  const serverMessage =
    body && typeof body.message === 'string' && body.message.trim()
      ? body.message.trim()
      : null;
  const code = body && typeof body.error === 'string' ? body.error : null;

  if (status === 429) {
    const retryAfter = parseRetryAfter(res, body);
    const baseMsg =
      serverMessage ??
      `Rate limit exceeded.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ' Wait a moment and try again.'}`;
    const hasRetryHint = /retry after/i.test(baseMsg);
    const fullMsg =
      retryAfter && !hasRetryHint
        ? `Rate limited (HTTP 429): ${baseMsg} Retry after ${retryAfter} seconds.`
        : `Rate limited (HTTP 429): ${baseMsg}`;
    return new CliError(fullMsg, {
      exitCode: 1,
      status,
      code: code ?? 'rate_limited',
      retryAfter,
    });
  }

  if (status === 404) {
    const msg = serverMessage ?? fallbackNotFound ?? 'Resource not found.';
    return new CliError(`Not found (HTTP 404): ${msg}`, {
      exitCode: 1,
      status,
      code: code ?? 'not_found',
    });
  }

  if (status === 400) {
    const msg = serverMessage ?? 'Invalid request.';
    return new CliError(`Bad request (HTTP 400): ${msg}`, {
      exitCode: 1,
      status,
      code: code ?? 'bad_request',
    });
  }

  const msg = serverMessage ?? res.statusText ?? 'Unexpected error.';
  return new CliError(`Request failed (HTTP ${status}): ${msg}`, {
    exitCode: 1,
    status,
    code,
  });
}

async function performFetch(url, { accept, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const headers = {
    Accept: accept,
    'User-Agent': `agentswitchboard-cli/${VERSION} (+https://agentswitchboard.dev)`,
  };
  const init = { method: 'GET', headers };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && timeoutMs > 0) {
    init.signal = AbortSignal.timeout(timeoutMs);
  }

  try {
    return await fetchImpl(url, init);
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new CliError(`Request timed out after ${Math.round(timeoutMs / 1000)}s: ${url}`, {
        exitCode: 1,
        code: 'timeout',
      });
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new CliError(`Network error requesting ${url}: ${detail}`, {
      exitCode: 1,
      code: 'network_error',
    });
  }
}

export async function fetchJson(url, options = {}) {
  const res = await performFetch(url, {
    accept: 'application/json',
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });

  const { data } = await tryParseJson(res);
  if (!res.ok) {
    throw buildErrorFromResponse(res, data, options.fallbackNotFound);
  }
  if (data === null) {
    throw new CliError(`Expected JSON response from ${url}, received non-JSON content.`, {
      exitCode: 1,
      status: res.status,
      code: 'invalid_json',
    });
  }
  return data;
}

export async function fetchMarkdown(url, options = {}) {
  const res = await performFetch(url, {
    accept: 'text/markdown, text/plain;q=0.9',
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });

  if (!res.ok) {
    const { data } = await tryParseJson(res);
    throw buildErrorFromResponse(res, data, options.fallbackNotFound);
  }

  return res.text();
}
