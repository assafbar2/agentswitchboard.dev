import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from 'next/experimental/testing/server';
import {
  EDGE_LOGGED_HEADER,
  bucketClient,
  logConsumer,
  surfaceFor,
  type ClientBucket,
} from '@/lib/log';
import { config as proxyConfig, proxy } from '@/proxy';

const UA = {
  claudeUser: 'Claude-User (claude-code/1.0.83; +https://support.anthropic.com/)',
  claudeCode: 'claude-code/2.0.14',
  claudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  chatgptUser:
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  openaiMcp: 'openai-mcp/1.0.0',
  oaiSearch: 'Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
  cursor:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Cursor/1.4.2 Chrome/132.0.6834.210 Electron/34.5.1 Safari/537.36',
  windsurf:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Windsurf/1.12.0 Chrome/132.0.6834.210 Electron/34.5.1 Safari/537.36',
  vscode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Code/1.104.0 Chrome/138.0.7204.100 Electron/37.2.3 Safari/537.36',
  mcpRemote: 'mcp-remote/0.1.29',
  httpx: 'python-httpx/0.28.1',
  requests: 'python-requests/2.32.3',
  urllib: 'Python-urllib/3.12',
  node: 'node',
  nodeFetch: 'node-fetch/1.0 (+https://github.com/bitinn/node-fetch)',
  axios: 'axios/1.7.9',
  curl: 'curl/8.7.1',
  chrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0',
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  headless:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/141.0.0.0 Safari/537.36',
  go: 'Go-http-client/2.0',
} as const;

describe('bucketClient', () => {
  it.each<[string, string | null | undefined, ClientBucket]>([
    ['Claude-User', UA.claudeUser, 'claude'],
    ['Claude Code', UA.claudeCode, 'claude'],
    ['ClaudeBot (crawler)', UA.claudeBot, 'crawler'],
    ['ChatGPT-User', UA.chatgptUser, 'chatgpt-openai'],
    ['OpenAI MCP client', UA.openaiMcp, 'chatgpt-openai'],
    ['OAI-SearchBot (crawler)', UA.oaiSearch, 'crawler'],
    ['Grok connector', 'grok-mcp-client/1.0', 'grok'],
    ['xAI API', 'xai-mcp/2.1 (+https://x.ai)', 'grok'],
    ['Cursor', UA.cursor, 'cursor'],
    ['Windsurf', UA.windsurf, 'windsurf'],
    ['VS Code', UA.vscode, 'vscode'],
    ['mcp-remote', UA.mcpRemote, 'mcp-remote'],
    ['httpx', UA.httpx, 'python'],
    ['requests', UA.requests, 'python'],
    ['urllib', UA.urllib, 'python'],
    ['Node fetch (undici)', UA.node, 'node'],
    ['node-fetch', UA.nodeFetch, 'node'],
    ['axios', UA.axios, 'node'],
    ['curl', UA.curl, 'curl'],
    ['Chrome', UA.chrome, 'browser'],
    ['Firefox', UA.firefox, 'browser'],
    ['Googlebot', UA.googlebot, 'crawler'],
    ['PerplexityBot', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', 'crawler'],
    ['GoogleOther', 'Mozilla/5.0 (compatible; GoogleOther)', 'crawler'],
    ['headless Chrome', UA.headless, 'other'],
    ['Go', UA.go, 'other'],
    ['empty', '', 'other'],
    ['null', null, 'other'],
    ['undefined', undefined, 'other'],
  ])('%s → %s', (_name, ua, expected) => {
    expect(bucketClient(ua)).toBe(expected);
  });
});

describe('surfaceFor', () => {
  it.each([
    ['/api/mcp', 'mcp'],
    ['/api/agents', 'rest'],
    ['/api/agents/[slug]', 'rest'],
    ['/api/categories', 'rest'],
    ['/api/compare', 'rest'],
    ['/api/agents/[slug]/alternatives', 'rest'],
    ['/api/bundle', 'rest'],
    ['/agents.json', 'doc'],
    ['/llms.txt', 'doc'],
    ['/', 'doc'],
  ])('%s → %s', (route, expected) => {
    expect(surfaceFor(route)).toBe(expected);
  });
});

let logSpy: MockInstance<typeof console.log>;

function consumerLines(): Record<string, unknown>[] {
  return logSpy.mock.calls
    .map(([arg]) => {
      try {
        return JSON.parse(String(arg)) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((line): line is Record<string, unknown> => line?.asb_consumer === true);
}

function request(headers: Record<string, string> = {}, url = 'https://agentswitchboard.dev/api/mcp'): Request {
  return new Request(url, { headers });
}

beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('logConsumer', () => {
  it('writes the asb_consumer line with the bucketed client', () => {
    logConsumer('/api/agents', request({ 'user-agent': UA.claudeCode, referer: 'https://example.com/' }), {
      q: 'postgres',
    });

    expect(consumerLines()).toEqual([
      {
        asb_consumer: true,
        route: '/api/agents',
        ua: UA.claudeCode,
        client: 'claude',
        referer: 'https://example.com/',
        q: 'postgres',
      },
    ]);
  });

  it('logs ua "unknown" and client "other" when there is no user-agent', () => {
    logConsumer('/api/categories', request());
    expect(consumerLines()).toEqual([
      { asb_consumer: true, route: '/api/categories', ua: 'unknown', client: 'other' },
    ]);
  });

  it('logs MCP session methods and REST calls as structured JSON lines', () => {
    logConsumer('/api/mcp', request({ 'user-agent': UA.node }), { method: 'initialize' });
    logConsumer('/api/mcp', request({ 'user-agent': UA.node }), { method: 'notifications/initialized' });
    logConsumer('/api/mcp', request({ 'user-agent': UA.node }), { method: 'tools/list' });
    logConsumer('/api/agents', request({ 'user-agent': UA.curl }), { q: 'postgres' });

    expect(consumerLines()).toHaveLength(4);
  });

  it('logs rate-limited calls', () => {
    logConsumer('/api/mcp', request({ 'user-agent': UA.node }), { method: 'rate_limited' });
    expect(consumerLines()).toMatchObject([{ route: '/api/mcp', method: 'rate_limited' }]);
  });

  it('logs crawler reads with client "crawler"', () => {
    logConsumer('/api/agents', request({ 'user-agent': UA.claudeBot }));
    expect(consumerLines()).toMatchObject([{ route: '/api/agents', client: 'crawler' }]);
  });

  it('marks our own test traffic in the log', () => {
    logConsumer('/api/mcp', request({ 'user-agent': 'Mozilla/5.0 asb-e2e (live smoke tests)' }), { method: 'tools/list' });
    logConsumer('/api/agents', request({ 'user-agent': UA.curl, 'x-asb-e2e': '1' }));
    expect(consumerLines()).toMatchObject([{ test: true }, { test: true }]);
  });

  it('never throws when the extra fields cannot be serialized', () => {
    expect(() =>
      logConsumer('/api/agents', request({ 'user-agent': UA.curl }), { big: BigInt(1) })
    ).not.toThrow();
  });

  it('does not count a doc request the proxy already counted', () => {
    logConsumer('/agents.json', request({ 'user-agent': UA.curl, [EDGE_LOGGED_HEADER]: '1' }));
    expect(consumerLines()).toHaveLength(0);
  });

  it('ignores the proxy marker on API routes, so it cannot hide API or MCP calls', () => {
    logConsumer('/api/agents', request({ 'user-agent': UA.curl, [EDGE_LOGGED_HEADER]: '1' }));
    logConsumer('/api/mcp', request({ 'user-agent': UA.curl, [EDGE_LOGGED_HEADER]: '1' }));
    expect(consumerLines().map((line) => line.route)).toEqual(['/api/agents', '/api/mcp']);
  });

  it("does not count the site's own router fetches: a <Link> prefetch or a client-side navigation", () => {
    const prefetch = { 'user-agent': UA.chrome, rsc: '1', 'next-router-prefetch': '1' };
    logConsumer('/api/stacks', request(prefetch));
    logConsumer('/api/agents/[slug]', request(prefetch), { slug: 'agentmail' });
    logConsumer('/api/categories', request({ 'user-agent': UA.chrome, rsc: '1' }));
    expect(consumerLines()).toHaveLength(0);

    // The browser then loads a target that is not a page normally: that request counts.
    logConsumer('/api/categories', request({ 'user-agent': UA.chrome }));
    expect(consumerLines()).toMatchObject([{ route: '/api/categories', client: 'browser' }]);
  });
});

describe('proxy', () => {
  function proxyRequest(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
    return new NextRequest(new URL(path, 'https://agentswitchboard.dev'), init);
  }

  it.each([
    '/',
    '/llms.txt',
    '/llms-full.txt',
    '/agents.json',
    '/catalog/3.json',
    '/index.md',
    '/skill.md',
    '/SKILL.md',
    '/openapi.json',
    '/.well-known/agent-card.json',
    '/.well-known/mcp.json',
    '/.well-known/webmcp.json',
  ])('runs for machine doc %s', (url) => {
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url })).toBe(true);
  });

  it('serves a bare /browse from its prerendered copy, and leaves query views alone', () => {
    const bare = proxy(proxyRequest('/browse', { headers: { 'user-agent': UA.chrome } }));
    expect(isRewrite(bare)).toBe(true);
    expect(getRewrittenUrl(bare)).toBe('https://agentswitchboard.dev/browse/all');

    const query = proxy(proxyRequest('/browse?q=postgres', { headers: { 'user-agent': UA.chrome } }));
    expect(isRewrite(query)).toBe(false);
    expect(consumerLines()).toHaveLength(0);
  });

  it.each([
    ['/browse?utm_source=x&fbclid=y', '/browse/all'],
    ['/stack', '/stack/all'],
    ['/operator?gclid=z', '/operator/all'],
  ])('serves %s from its prerendered copy', (url, target) => {
    const res = proxy(proxyRequest(url, { headers: { 'user-agent': UA.chrome } }));
    expect(isRewrite(res)).toBe(true);
    expect(new URL(getRewrittenUrl(res)!).pathname).toBe(target);
  });

  it.each(['/stack?items=agentmail', '/stack?title=x', '/operator?q=send+email'])(
    'renders %s per request',
    (url) => {
      expect(isRewrite(proxy(proxyRequest(url, { headers: { 'user-agent': UA.chrome } })))).toBe(false);
    }
  );

  it('passes non-machine-doc routes straight through without counting them', () => {
    for (const url of ['/compare', '/compare?a=stripe&b=paypal', '/.well-known/does-not-exist.json', '/agents/cursor', '/api/agents', '/api/mcp', '/privacy']) {
      const res = proxy(proxyRequest(url, { headers: { 'user-agent': UA.chrome } }));
      expect(isRewrite(res), url).toBe(false);
      expect(res.headers.get('x-middleware-next'), url).toBe('1');
    }
    expect(consumerLines()).toHaveLength(0);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/compare/stripe-vs-paypal' })).toBe(true);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/_next/static/chunk.js' })).toBe(false);
  });

  it('rejects requests without matching x-asb-origin-secret when CF_ORIGIN_SECRET is set', () => {
    vi.stubEnv('CF_ORIGIN_SECRET', 'super-secret-value');
    for (const url of ['/', '/api/mcp', '/api/agents', '/agents/cursor', '/llms.txt']) {
      expect(proxy(proxyRequest(url)).status, `missing ${url}`).toBe(403);
      expect(proxy(proxyRequest(url, { headers: { 'x-asb-origin-secret': 'wrong' } })).status, `wrong ${url}`).toBe(403);
      const ok = proxy(proxyRequest(url, { headers: { 'x-asb-origin-secret': 'super-secret-value' } }));
      expect(ok.status, `valid ${url}`).not.toBe(403);
    }
  });

  it('rewrites / to /index.md for Accept: text/markdown, sets Vary, and counts it', () => {
    const res = proxy(
      proxyRequest('/', { headers: { accept: 'text/markdown', 'user-agent': UA.claudeUser } })
    );

    expect(isRewrite(res)).toBe(true);
    expect(getRewrittenUrl(res)).toBe('https://agentswitchboard.dev/index.md');
    expect(res.headers.get('vary')).toBe('Accept, Accept-Encoding');
    expect(consumerLines()).toMatchObject([{ route: '/', client: 'claude' }]);
  });

  it('passes HTML requests for / straight through with Vary and does not count them', () => {
    const res = proxy(
      proxyRequest('/', { headers: { accept: 'text/html,text/markdown;q=0.9', 'user-agent': UA.chrome } })
    );

    expect(isRewrite(res)).toBe(false);
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('vary')).toBe('Accept, Accept-Encoding');
    expect(consumerLines()).toHaveLength(0);
  });

  it('counts a machine doc read and leaves the response untouched apart from the upstream marker', () => {
    const res = proxy(proxyRequest('/llms.txt', { headers: { 'user-agent': UA.httpx } }));

    expect(isRewrite(res)).toBe(false);
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('vary')).toBeNull();
    expect(res.headers.get(`x-middleware-request-${EDGE_LOGGED_HEADER}`)).toBe('1');
    expect(consumerLines()).toMatchObject([{ route: '/llms.txt', client: 'python' }]);
  });

  it('counts every catalog page under one route', () => {
    proxy(proxyRequest('/catalog/1.json', { headers: { 'user-agent': UA.curl } }));
    proxy(proxyRequest('/catalog/12.json', { headers: { 'user-agent': UA.curl } }));
    expect(consumerLines().map((l) => l.route)).toEqual(['/catalog/[page].json', '/catalog/[page].json']);
  });

  it('does not count CORS preflights or HEAD checks', () => {
    proxy(proxyRequest('/skill.md', { method: 'OPTIONS' }));
    proxy(proxyRequest('/agents.json', { method: 'HEAD' }));
    expect(consumerLines()).toHaveLength(0);
  });

  it("does not count the site's own router prefetch of a machine doc it links to", () => {
    const res = proxy(
      proxyRequest('/openapi.json', {
        headers: { 'user-agent': UA.chrome, rsc: '1', 'next-router-prefetch': '1' },
      })
    );
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(consumerLines()).toHaveLength(0);
  });
});
