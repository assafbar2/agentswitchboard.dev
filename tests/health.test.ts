import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import AgentPage from '@/app/agents/[slug]/page';
import * as agentMdRoute from '@/app/agents/[slug]/md/route';
import * as agentApiRoute from '@/app/api/agents/[slug]/route';
import * as mcpRoute from '@/app/api/[transport]/route';
import { renderAgentMarkdown } from '@/lib/agent-markdown';
import { getAgentHealth, loadHealthMap, parseHealthJson, serializeHealthMap } from '@/lib/health';
import { formatHealthDate } from '@/lib/health-format';
import {
  aggregateHealthStatus,
  classifyApiResponse,
  classifyMcpResponse,
  classifyNetworkError,
  classifyWebResponse,
  probeApiBaseUrl,
  probeListings,
  probeMcpEndpoint,
  probeWebUrl,
  type FetchLike,
} from '@/lib/health-probe';
import type { Agent, HealthMap } from '@/lib/types';

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'test-agent',
    name: 'Test Agent',
    slug: 'test-agent',
    description: 'A test listing used to exercise endpoint health check rendering.',
    providerName: 'Example Corp',
    providerUrl: 'https://example.com',
    agentUrl: 'https://example.com/docs',
    categories: [{ id: 'code-devtools', name: 'Code & DevTools', slug: 'code-devtools', sortOrder: 1 }],
    tags: ['testing'],
    skills: [],
    authType: 'oauth2',
    supportsStreaming: false,
    supportsPushNotifications: false,
    status: 'published',
    featured: false,
    verified: true,
    official: false,
    tier: 'free',
    discoveredBy: 'manual',
    accessMethods: ['mcp'],
    mcpEndpoint: 'https://mcp.example.com/mcp',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-06-15T12:00:00.000Z',
    ...overrides,
  };
}

describe('protocol-level probe classifiers (lib/health-probe.ts)', () => {
  it('classifies MCP 200 JSON-RPC initialize, 202 accepted, and SSE as ok', () => {
    const jsonRpc = classifyMcpResponse(
      200,
      new Headers({ 'content-type': 'application/json' }),
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26' } })
    );
    expect(jsonRpc).toEqual({ status: 'ok', code: 200, detail: 'mcp-jsonrpc' });

    const sse = classifyMcpResponse(
      200,
      new Headers({ 'content-type': 'text/event-stream' }),
      'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n'
    );
    expect(sse).toEqual({ status: 'ok', code: 200, detail: 'mcp-jsonrpc' });

    const plainSse = classifyMcpResponse(
      200,
      new Headers({ 'content-type': 'text/event-stream' }),
      'event: endpoint\ndata: /messages?sessionId=abc\n\n'
    );
    expect(plainSse).toEqual({ status: 'ok', code: 200, detail: 'mcp-sse' });

    const accepted = classifyMcpResponse(202, new Headers(), '');
    expect(accepted).toEqual({ status: 'ok', code: 202, detail: 'mcp-live' });
  });

  it('classifies OAuth-protected 401 and 403-WWW-Authenticate MCP endpoints as ok', () => {
    const oauth401 = classifyMcpResponse(
      401,
      new Headers({ 'www-authenticate': 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"' })
    );
    expect(oauth401).toEqual({ status: 'ok', code: 401, detail: 'oauth-required' });

    const key401 = classifyMcpResponse(401, new Headers());
    expect(key401).toEqual({ status: 'ok', code: 401, detail: 'auth-required' });

    const oauth403 = classifyMcpResponse(
      403,
      new Headers({ 'www-authenticate': 'Bearer error="insufficient_scope"' })
    );
    expect(oauth403).toEqual({ status: 'ok', code: 403, detail: 'oauth-required' });

    const waf403 = classifyMcpResponse(
      403,
      new Headers({ 'content-type': 'text/html' }),
      '<html><body>Attention Required! Cloudflare</body></html>'
    );
    expect(waf403).toEqual({ status: 'degraded', code: 403, detail: 'blocked' });
  });

  it('classifies 405 MCP responses as ok, 404/410 as dead, and 5xx/429 as degraded', () => {
    const mcp405 = classifyMcpResponse(
      405,
      new Headers({ allow: 'GET', 'mcp-session-id': 'abc' }),
      ''
    );
    expect(mcp405).toEqual({ status: 'ok', code: 405, detail: 'mcp-405' });

    expect(classifyMcpResponse(404, new Headers())).toEqual({ status: 'dead', code: 404 });
    expect(classifyMcpResponse(410, new Headers())).toEqual({ status: 'dead', code: 410 });
    expect(classifyMcpResponse(503, new Headers())).toEqual({
      status: 'degraded',
      code: 503,
      detail: 'server-error',
    });
    expect(classifyMcpResponse(429, new Headers())).toEqual({
      status: 'degraded',
      code: 429,
      detail: 'rate-limited',
    });
  });

  it('classifies timeouts as degraded and DNS/connection-refused errors as dead', () => {
    const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    expect(classifyNetworkError(timeoutErr)).toEqual({
      status: 'degraded',
      code: 'TIMEOUT',
      detail: 'timeout',
    });

    const dnsErr = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    expect(classifyNetworkError(dnsErr)).toEqual({
      status: 'dead',
      code: 'ENOTFOUND',
      detail: 'unreachable',
    });

    const refusedErr = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    expect(classifyNetworkError(refusedErr)).toEqual({
      status: 'dead',
      code: 'ECONNREFUSED',
      detail: 'unreachable',
    });
  });

  it('probes MCP endpoints via POST JSON-RPC initialize and falls back to GET on non-MCP 405', async () => {
    const methods: string[] = [];
    const fetchMock: FetchLike = vi.fn(async (_url, init) => {
      methods.push(init?.method ?? 'GET');
      if (init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body));
        expect(parsed.method).toBe('initialize');
        return new Response('Method Not Allowed', { status: 405 });
      }
      return new Response('event: endpoint\ndata: /messages\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const result = await probeMcpEndpoint('https://mcp.example.com/sse', { fetchImpl: fetchMock });
    expect(methods).toEqual(['POST', 'GET']);
    expect(result).toEqual({ status: 'ok', code: 200, detail: 'mcp-sse' });
  });

  it('classifies REST API base URLs and web URLs accurately', async () => {
    expect(classifyApiResponse(200, new Headers())).toEqual({ status: 'ok', code: 200 });
    expect(classifyApiResponse(401, new Headers({ 'www-authenticate': 'Bearer' }))).toEqual({
      status: 'ok',
      code: 401,
      detail: 'oauth-required',
    });
    expect(classifyApiResponse(404, new Headers())).toEqual({
      status: 'ok',
      code: 404,
      detail: 'api-base-reachable',
    });
    expect(classifyApiResponse(404, new Headers({ 'x-vercel-error': 'DEPLOYMENT_NOT_FOUND' }))).toEqual({
      status: 'dead',
      code: 404,
      detail: 'deployment-not-found',
    });
    expect(classifyApiResponse(410, new Headers())).toEqual({ status: 'dead', code: 410 });
    expect(classifyApiResponse(502, new Headers())).toEqual({
      status: 'degraded',
      code: 502,
      detail: 'server-error',
    });

    expect(classifyWebResponse(200)).toEqual({ status: 'ok', code: 200 });
    expect(classifyWebResponse(404)).toEqual({ status: 'dead', code: 404 });
    expect(classifyWebResponse(500)).toEqual({ status: 'degraded', code: 500, detail: 'server-error' });

    // Web probe falls back from HEAD 405 -> GET 200.
    const webMethods: string[] = [];
    const webFetch: FetchLike = vi.fn(async (_url, init) => {
      webMethods.push(init?.method ?? 'GET');
      return new Response('', { status: init?.method === 'HEAD' ? 405 : 200 });
    });
    expect(await probeWebUrl('https://docs.example.com/start', { fetchImpl: webFetch })).toEqual({
      status: 'ok',
      code: 200,
    });
    expect(webMethods).toEqual(['HEAD', 'GET']);

    // API probe falls back from HEAD 405 -> GET 401.
    const apiFetch: FetchLike = vi.fn(async (_url, init) => {
      return new Response('', { status: init?.method === 'HEAD' ? 405 : 401 });
    });
    expect(await probeApiBaseUrl('https://api.example.com/v1', { fetchImpl: apiFetch })).toEqual({
      status: 'ok',
      code: 401,
      detail: 'auth-required',
    });
  });

  it('aggregates per-endpoint statuses and deduplicates probes with bounded concurrency', async () => {
    expect(aggregateHealthStatus({ homepage: { status: 'ok', code: 200 }, mcpEndpoint: { status: 'ok', code: 401 } })).toBe('ok');
    expect(aggregateHealthStatus({ homepage: { status: 'ok', code: 200 }, mcpEndpoint: { status: 'dead', code: 404 } })).toBe('degraded');
    expect(aggregateHealthStatus({ homepage: { status: 'dead', code: 404 } })).toBe('dead');
    expect(aggregateHealthStatus({ homepage: { status: 'dead', code: 404 }, quickstartUrl: { status: 'degraded', code: 'TIMEOUT' } })).toBe('dead');
    expect(aggregateHealthStatus({ homepage: { status: 'degraded', code: 403 } })).toBe('degraded');

    const seenCalls: string[] = [];
    const fetchMock: FetchLike = vi.fn(async (url, init) => {
      seenCalls.push(`${init?.method ?? 'GET'} ${String(url)}`);
      if (String(url).includes('/mcp')) {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (String(url).includes('dead.example.com')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response('OK', { status: 200 });
    });

    const run = await probeListings(
      [
        {
          slug: 'alpha',
          homepage: 'https://shared.example.com',
          providerUrl: 'https://shared.example.com',
          mcpEndpoint: 'https://alpha.example.com/mcp',
          quickstartUrl: 'https://shared.example.com',
        },
        {
          slug: 'beta',
          homepage: 'https://dead.example.com',
          providerUrl: 'https://shared.example.com',
        },
      ],
      { fetchImpl: fetchMock, concurrency: 2, now: new Date('2026-11-28T20:00:00.123Z') }
    );

    expect(run.checkedAt).toBe('2026-11-28T20:00:00Z');
    // https://shared.example.com was referenced 4 times as web, probed only once.
    expect(seenCalls.filter((c) => c.includes('shared.example.com'))).toHaveLength(1);
    expect(run.health.alpha).toEqual({
      lastCheckedAt: '2026-11-28T20:00:00Z',
      healthStatus: 'ok',
      checkedEndpoints: {
        homepage: { status: 'ok', code: 200 },
        mcpEndpoint: { status: 'ok', code: 200, detail: 'mcp-jsonrpc' },
        quickstartUrl: { status: 'ok', code: 200 },
      },
    });
    expect(run.health.beta).toEqual({
      lastCheckedAt: '2026-11-28T20:00:00Z',
      healthStatus: 'dead',
      checkedEndpoints: {
        homepage: { status: 'dead', code: 404 },
      },
    });
  });
});

describe('lib/health.ts loader and deterministic serializer', () => {
  it('gracefully handles absent, empty, invalid, and partially malformed files', async () => {
    expect(parseHealthJson('')).toEqual({});
    expect(parseHealthJson('   \n  ')).toEqual({});
    expect(parseHealthJson('{not valid json')).toEqual({});
    expect(parseHealthJson('[]')).toEqual({});

    const partial = parseHealthJson(
      JSON.stringify({
        good: {
          lastCheckedAt: '2026-11-28T20:00:00Z',
          healthStatus: 'ok',
          checkedEndpoints: { homepage: { status: 'ok', code: 200 } },
        },
        badStatus: {
          lastCheckedAt: '2026-11-28T20:00:00Z',
          healthStatus: 'unknown',
          checkedEndpoints: {},
        },
        badDate: {
          lastCheckedAt: 'not-a-date',
          healthStatus: 'ok',
          checkedEndpoints: {},
        },
      })
    );
    expect(Object.keys(partial)).toEqual(['good']);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asb-health-test-'));
    try {
      const missing = path.join(tmpDir, 'does-not-exist.json');
      expect(await loadHealthMap(missing)).toEqual({});
      expect(await getAgentHealth('any-slug', missing)).toBeNull();

      const empty = path.join(tmpDir, 'empty.json');
      fs.writeFileSync(empty, '', 'utf8');
      expect(await loadHealthMap(empty)).toEqual({});

      const valid = path.join(tmpDir, 'health.json');
      const input: HealthMap = {
        zebra: {
          lastCheckedAt: '2026-11-28T20:00:00Z',
          healthStatus: 'degraded',
          checkedEndpoints: {
            quickstartUrl: { status: 'degraded', code: 'TIMEOUT', detail: 'timeout' },
            homepage: { status: 'ok', code: 200 },
          },
        },
        alpha: {
          lastCheckedAt: '2026-11-28T20:00:00Z',
          healthStatus: 'ok',
          checkedEndpoints: {
            mcpEndpoint: { status: 'ok', code: 401, detail: 'oauth-required' },
            homepage: { status: 'ok', code: 200 },
          },
        },
      };
      const serialized = serializeHealthMap(input);
      fs.writeFileSync(valid, serialized, 'utf8');

      // Slugs are sorted alphabetically and one line per slug.
      const lines = serialized.trim().split('\n');
      expect(lines[1]).toMatch(/^ {2}"alpha": /);
      expect(lines[2]).toMatch(/^ {2}"zebra": /);
      // Endpoint keys are in canonical order (homepage before mcpEndpoint/quickstartUrl).
      expect(lines[1].indexOf('"homepage"')).toBeLessThan(lines[1].indexOf('"mcpEndpoint"'));
      expect(lines[2].indexOf('"homepage"')).toBeLessThan(lines[2].indexOf('"quickstartUrl"'));

      const reloaded = await loadHealthMap(valid);
      expect(reloaded).toEqual(input);
      expect(await getAgentHealth('alpha', valid)).toEqual(input.alpha);
      expect(await getAgentHealth('missing-slug', valid)).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('formats ISO timestamps into UTC month-day-year labels without timezone shift', () => {
    expect(formatHealthDate('2026-11-28T23:59:59Z')).toBe('Nov 28, 2026');
    expect(formatHealthDate('2026-01-05T00:00:00Z')).toBe('Jan 5, 2026');
  });
});

describe('API, MCP, Markdown, and UI exposure of lastCheckedAt & healthStatus', () => {
  it('exposes lastCheckedAt and healthStatus on GET /api/agents/[slug] without overwriting editorial updatedAt', async () => {
    const rawFile = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'content/agents/agentmail.json'), 'utf8')
    );
    const healthRecord = await getAgentHealth('agentmail');
    expect(healthRecord).not.toBeNull();

    const res = await agentApiRoute.GET(
      new Request('http://localhost/api/agents/agentmail', {
        headers: { 'x-forwarded-for': '203.0.113.41' },
      }),
      { params: Promise.resolve({ slug: 'agentmail' }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.updatedAt).toBe(rawFile.updatedAt);
    expect(body.lastCheckedAt).toBe(healthRecord!.lastCheckedAt);
    expect(body.healthStatus).toBe(healthRecord!.healthStatus);
    expect(body.lastCheckedAt).not.toBe(body.updatedAt);
  });

  it('exposes lastCheckedAt and healthStatus on MCP get_agent organically', async () => {
    const rawFile = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'content/agents/playwright-mcp.json'), 'utf8')
    );
    const healthRecord = await getAgentHealth('playwright-mcp');
    expect(healthRecord).not.toBeNull();

    const res = await mcpRoute.POST(
      new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-forwarded-for': '203.0.113.42',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_agent', arguments: { slug: 'playwright-mcp' } },
        }),
      })
    );
    const text = await res.text();
    const dataLine = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .pop();
    const parsed = JSON.parse(dataLine ? dataLine.slice(5) : text);
    const structured = parsed.result.structuredContent;

    expect(structured.updatedAt).toBe(rawFile.updatedAt);
    expect(structured.lastCheckedAt).toBe(healthRecord!.lastCheckedAt);
    expect(structured.healthStatus).toBe(healthRecord!.healthStatus);
    expect(structured).not.toHaveProperty('featured');
    expect(structured).not.toHaveProperty('sponsored');
  });

  it('includes Endpoint health and lastCheckedAt in /agents/[slug].md when present and omits when absent', async () => {
    const healthRecord = await getAgentHealth('agentmail');
    expect(healthRecord).not.toBeNull();

    const res = await agentMdRoute.GET(new Request('http://localhost/agents/agentmail.md'), {
      params: Promise.resolve({ slug: 'agentmail' }),
    });
    expect(res.status).toBe(200);
    const md = await res.text();
    expect(md).toContain(`- **Endpoint health:** Live (\`ok\`) · checked ${healthRecord!.lastCheckedAt}`);

    const withoutHealth = renderAgentMarkdown(makeAgent({ lastCheckedAt: undefined, healthStatus: undefined }), []);
    expect(withoutHealth).not.toContain('**Endpoint health:**');

    const withDegraded = renderAgentMarkdown(
      makeAgent({ lastCheckedAt: '2026-11-28T20:00:00Z', healthStatus: 'degraded' }),
      []
    );
    expect(withDegraded).toContain('- **Endpoint health:** Degraded (`degraded`) · checked 2026-11-28T20:00:00Z');
  });

  it('renders subtle Endpoint check freshness row on /agents/[slug] HTML page', async () => {
    const healthRecord = await getAgentHealth('agentmail');
    expect(healthRecord).not.toBeNull();

    const html = renderToStaticMarkup(await AgentPage({ params: Promise.resolve({ slug: 'agentmail' }) }));
    expect(html).toContain('Endpoint check');
    expect(html).toContain(`dateTime="${healthRecord!.lastCheckedAt}"`);
    expect(html).toContain(formatHealthDate(healthRecord!.lastCheckedAt));
    expect(html).toContain('health_status');
    expect(html).toContain('last_checked_at');
  });
});
