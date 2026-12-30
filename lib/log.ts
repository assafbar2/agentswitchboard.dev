/**
 * Structured request logging for machine-consumer endpoints.
 * One JSON line per request → ingested directly into Google Cloud Logging
 * (`jsonPayload.asb_consumer = true`) to see who consumes the catalog, how
 * often, and which MCP tools they call.
 *
 * Machine docs that are served statically (llms.txt, index.md, openapi.json,
 * /.well-known/*, …) never run route code per request, so proxy.ts counts
 * those with logEdgeDoc().
 */

export type Surface = 'mcp' | 'rest' | 'doc';

export type ClientBucket =
  | 'crawler'
  | 'claude'
  | 'cursor'
  | 'chatgpt-openai'
  | 'grok'
  | 'windsurf'
  | 'vscode'
  | 'mcp-remote'
  | 'python'
  | 'node'
  | 'curl'
  | 'browser'
  | 'other';

/**
 * Request header proxy.ts sets on a machine-doc request it has already
 * counted, so a route handler behind it (e.g. /agents.json) does not count
 * the same request twice. Only honoured for doc routes: the proxy always sets
 * it there, so a client cannot use it to hide API or MCP calls.
 */
export const EDGE_LOGGED_HEADER = 'x-asb-edge-logged';

/**
 * Next's client router sends `RSC: 1` on its own fetches: prefetching a
 * <Link> in view, and client-side navigation. Neither is a consumer. When the
 * target is not a page, the browser then loads it normally, and that request
 * is the one counted.
 */
function isRouterFetch(req: Request): boolean {
  return req.headers.get('rsc') === '1';
}

/** First match wins, so specific clients come before generic runtimes. */
const CLIENT_PATTERNS: ReadonlyArray<readonly [ClientBucket, RegExp]> = [
  // Indexing crawlers (ClaudeBot, GPTBot, PerplexityBot, Googlebot…) before the
  // vendor buckets, so "claude" means Claude acting for someone, not its crawler.
  // Assistants fetching for a person (Claude-User, ChatGPT-User) are not bots.
  ['crawler', /[a-z]bot\b|crawl|spider|slurp|GoogleOther|meta-externalagent/i],
  ['claude', /claude|anthropic/i],
  ['chatgpt-openai', /chatgpt|openai|gptbot|oai-searchbot/i],
  ['grok', /grok|\bxai\b/i],
  ['cursor', /cursor/i],
  ['windsurf', /windsurf|codeium/i],
  // VS Code's Electron UA carries `Code/1.x`; capitalised, so `claude-code/` is not it.
  ['vscode', /vscode|visual studio code|\bCode\/\d/],
  ['mcp-remote', /mcp-remote/i],
  ['python', /python|httpx|aiohttp/i],
  ['node', /^node(?:\/|$)|node-fetch|undici|axios/i],
  ['curl', /^curl\//i],
];

/** Crawlers and headless automation also send `Mozilla/5.0`: not a person in a browser. */
const NOT_A_BROWSER = /bot\b|crawl|spider|slurp|headless/i;

/** Buckets a user-agent string into a coarse client type. */
export function bucketClient(userAgent: string | null | undefined): ClientBucket {
  const ua = (userAgent ?? '').trim();
  if (!ua) return 'other';
  for (const [bucket, pattern] of CLIENT_PATTERNS) {
    if (pattern.test(ua)) return bucket;
  }
  if (/^Mozilla\/5\.0/.test(ua) && !NOT_A_BROWSER.test(ua)) return 'browser';
  return 'other';
}

/** Which consumer surface a logged route belongs to. */
export function surfaceFor(route: string): Surface {
  if (route === '/api/mcp' || route.startsWith('/api/mcp/')) return 'mcp';
  if (route.startsWith('/api/')) return 'rest';
  return 'doc';
}

/**
 * Our own checks (the e2e suite in e2e/ and audit scripts) tag their requests.
 * They are logged with `test: true` so weekly reporting excludes them.
 */
export function isOwnTestTraffic(req: Request): boolean {
  return req.headers.has('x-asb-e2e') || /\basb-(?:e2e|audit|verify)\b/i.test(req.headers.get('user-agent') ?? '');
}

function record(
  route: string,
  req: Request,
  extra: Record<string, unknown>
): void {
  const ua = req.headers.get('user-agent');
  const client = bucketClient(ua);
  const test = isOwnTestTraffic(req);

  try {
    console.log(
      JSON.stringify({
        asb_consumer: true,
        route,
        ua: ua ?? 'unknown',
        client,
        referer: req.headers.get('referer') ?? undefined,
        ...(test ? { test: true } : {}),
        ...extra,
      })
    );
  } catch {
    // logging must never break the request
  }
}

/**
 * Logs one machine-consumer request from a route handler. Synchronous for
 * callers and never throws.
 */
export function logConsumer(
  route: string,
  req: Request,
  extra: Record<string, unknown> = {}
): void {
  try {
    if (isRouterFetch(req)) return;
    const surface = surfaceFor(route);
    // proxy.ts already counted this machine-doc request.
    if (surface === 'doc' && req.headers.get(EDGE_LOGGED_HEADER) !== null) return;
    record(route, req, extra);
  } catch {
    // logging must never break the request
  }
}

/**
 * Logs one machine-doc request from proxy.ts, which sees every hit including
 * the ones served from cache. Synchronous and never throws.
 */
export function logEdgeDoc(
  route: string,
  req: Request,
  extra: Record<string, unknown> = {}
): void {
  try {
    if (isRouterFetch(req)) return;
    record(route, req, extra);
  } catch {
    // logging must never break the request
  }
}
