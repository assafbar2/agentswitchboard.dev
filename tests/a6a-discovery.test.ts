/**
 * Tests for A6a:
 *   1. Static A2A Agent Card (public/.well-known/agent-card.json) schema,
 *      organic-only invariant, and version parity.
 *   2. Accept: text/markdown content negotiation in proxy.ts for /agents/<slug>
 *      and /tasks/<slug> (while keeping browser requests untouched).
 *   3. MCP Resources (resources/list, resources/templates/list, resources/read)
 *      on /api/mcp — valid, unknown, archived slugs, and strict organic invariance.
 */
import * as fs from 'fs';
import * as path from 'path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from 'next/experimental/testing/server';
import { prefersMarkdown } from '@/lib/content-negotiation';
import { config as proxyConfig, proxy } from '@/proxy';

const placement = vi.hoisted(() => ({ on: false }));

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  const AGENT_FILE = /[\\/]content[\\/]agents[\\/]([^\\/]+)\.json$/;
  const COMPILED_FILE = /[\\/]generated[\\/]catalog\.compiled\.json$/;
  let parity = 0;
  const flagged = new Map<string, boolean>();
  const isFlagged = (slug: string) => {
    if (!flagged.has(slug)) flagged.set(slug, parity++ % 2 === 0);
    return flagged.get(slug)!;
  };
  const withPlacement = <T extends Record<string, unknown>>(entry: T): T => ({
    ...entry,
    featured: true,
    featuredUntil: '2999-01-01',
    sponsored: true,
    sponsoredUntil: '2999-01-01',
    sponsorLabel: 'Sponsored',
    tier: 'premium',
  });
  const readFile = (async (file: unknown, ...rest: unknown[]) => {
    const raw = await (actual.promises.readFile as (...a: unknown[]) => Promise<string>)(file, ...rest);
    if (!placement.on || typeof file !== 'string') return raw;
    if (COMPILED_FILE.test(file)) {
      const compiled = JSON.parse(raw) as { agents: Array<Record<string, unknown> & { slug: string }> };
      return JSON.stringify({
        ...compiled,
        agents: compiled.agents.map((a) => (isFlagged(a.slug) ? withPlacement(a) : a)),
      });
    }
    const match = AGENT_FILE.exec(file);
    if (!match || !isFlagged(match[1])) return raw;
    return JSON.stringify(withPlacement(JSON.parse(raw)));
  }) as typeof actual.promises.readFile;
  const promises = { ...actual.promises, readFile };
  return { ...actual, promises, default: { ...actual, promises } };
});

const { POST: mcpPost } = await import('@/app/api/[transport]/route');
const agentMdRoute = await import('@/app/agents/[slug]/md/route');
const taskMdRoute = await import('@/app/tasks/[slug]/md/route');
const llmsTxtRoute = await import('@/app/llms.txt/route');

afterAll(() => {
  placement.on = false;
});

type JsonObject = Record<string, unknown>;

let rpcId = 0;
async function mcpRpc(method: string, params: JsonObject = {}) {
  const res = await mcpPost(
    new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': `198.51.103.${(rpcId % 250) + 1}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    })
  );
  const text = await res.text();
  const data = text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .pop();
  return JSON.parse(data ? data.slice(5) : text);
}

function readJson(relPath: string): JsonObject {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), relPath), 'utf8')) as JsonObject;
}

describe('A2A Agent Card (public/.well-known/agent-card.json)', () => {
  it('declares standards-compliant A2A metadata, skills, references, and stays strictly organic', async () => {
    const card = readJson('public/.well-known/agent-card.json');
    const mcpManifest = readJson('public/.well-known/mcp.json');
    const webmcpManifest = readJson('public/.well-known/webmcp.json');
    const serverJson = readJson('server.json');

    expect(card.name).toBe('Agent Switchboard');
    expect(typeof card.description).toBe('string');
    expect((card.description as string).length).toBeGreaterThan(40);
    expect(card.url).toBe('https://agentswitchboard.dev');
    expect(card.version).toBe('1.14.0');
    expect(card.version).toBe(mcpManifest.version);
    expect(card.version).toBe(webmcpManifest.version);
    expect(card.version).toBe(serverJson.version);

    expect(card.provider).toEqual({
      organization: 'Agent Switchboard',
      url: 'https://agentswitchboard.dev',
    });
    expect(card.capabilities).toEqual({
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
    });
    expect(card.defaultInputModes).toEqual(expect.arrayContaining(['text/plain', 'application/json']));
    expect(card.defaultOutputModes).toEqual(
      expect.arrayContaining(['application/json', 'text/markdown', 'text/plain'])
    );
    expect((card.authentication as JsonObject).schemes).toEqual(['none']);

    const raw = JSON.stringify(card);
    expect(raw).toContain('https://agentswitchboard.dev/api/mcp');
    expect(raw).toContain('https://agentswitchboard.dev/openapi.json');
    expect(raw).toContain('https://agentswitchboard.dev/llms.txt');
    expect(raw).toContain('https://agentswitchboard.dev/llms-full.txt');
    // Strictly organic: zero featured/sponsored boost or placement wording.
    expect(raw).not.toMatch(/\b(featured|sponsored|sponsorLabel)\b/i);

    const skills = card.skills as JsonObject[];
    expect(skills.length).toBeGreaterThanOrEqual(6);
    const skillIds = skills.map((s) => s.id);
    expect(skillIds).toEqual(
      expect.arrayContaining([
        'discover-agents',
        'recommend-tools',
        'compare-agents',
        'connect-bundle',
      ])
    );
    for (const skill of skills) {
      expect(typeof skill.id).toBe('string');
      expect(typeof skill.name).toBe('string');
      expect(typeof skill.description).toBe('string');
      expect(Array.isArray(skill.tags) && (skill.tags as string[]).length).toBeGreaterThan(0);
    }

    const llmsTxt = await (await llmsTxtRoute.GET()).text();
    expect(llmsTxt).toContain('https://agentswitchboard.dev/.well-known/agent-card.json');
  });
});

describe('Accept: text/markdown content negotiation', () => {
  it.each<[string | null | undefined, boolean]>([
    ['text/markdown', true],
    ['TEXT/MARKDOWN', true],
    ['text/markdown; charset=utf-8', true],
    ['text/markdown, text/plain;q=0.9, */*;q=0.8', true],
    ['text/markdown;q=1.0, text/html;q=0.5', true],
    ['text/html;q=0.5, text/markdown;q=0.9', true],
    ['text/html, text/markdown;q=0.9', false],
    ['text/html, text/markdown', false],
    ['text/markdown;q=0', false],
    ['text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', false],
    ['*/*', false],
    ['application/json', false],
    ['', false],
    [null, false],
    [undefined, false],
  ])('prefersMarkdown(%j) === %s', (accept, expected) => {
    expect(prefersMarkdown(accept)).toBe(expected);
  });

  it('matches /agents/<slug> and /tasks/<slug> in proxy matcher only when Accept includes text/markdown', () => {
    const mdHeaders = { accept: 'text/markdown' };
    const upperMdHeaders = { accept: 'TEXT/MARKDOWN, text/plain;q=0.5' };
    const browserHeaders = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/agents/playwright-mcp', headers: mdHeaders })).toBe(true);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/agents/playwright-mcp', headers: upperMdHeaders })).toBe(true);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/tasks/query-a-database', headers: mdHeaders })).toBe(true);

    // Regular browser requests do not even invoke proxy.ts.
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/agents/playwright-mcp', headers: browserHeaders })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/tasks/query-a-database', headers: browserHeaders })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/agents/playwright-mcp' })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/tasks/query-a-database' })).toBe(false);

    // Already-.md, card.png, and nested subroutes are never matched for negotiation.
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/agents/playwright-mcp.md', headers: mdHeaders })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/tasks/query-a-database.md', headers: mdHeaders })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/tasks/card.png', headers: mdHeaders })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: '/agents/playwright-mcp/alternatives', headers: mdHeaders })).toBe(false);
  });

  function proxyReq(pathname: string, accept?: string, method = 'GET') {
    const headers: Record<string, string> = { 'user-agent': 'Claude-User/1.0' };
    if (accept !== undefined) headers.accept = accept;
    return new NextRequest(new URL(pathname, 'https://agentswitchboard.dev'), { method, headers });
  }

  it('rewrites /agents/<slug> and /tasks/<slug> to .md with Vary: Accept when text/markdown is preferred', () => {
    const agentRes = proxy(proxyReq('/agents/playwright-mcp', 'text/markdown'));
    expect(isRewrite(agentRes)).toBe(true);
    expect(getRewrittenUrl(agentRes)).toBe('https://agentswitchboard.dev/agents/playwright-mcp.md');
    expect(agentRes.headers.get('vary')).toContain('Accept');

    const taskRes = proxy(proxyReq('/tasks/query-a-database', 'text/markdown, text/html;q=0.5'));
    expect(isRewrite(taskRes)).toBe(true);
    expect(getRewrittenUrl(taskRes)).toBe('https://agentswitchboard.dev/tasks/query-a-database.md');
    expect(taskRes.headers.get('vary')).toContain('Accept');

    const headRes = proxy(proxyReq('/agents/playwright-mcp', 'text/markdown', 'HEAD'));
    expect(isRewrite(headRes)).toBe(true);
    expect(getRewrittenUrl(headRes)).toBe('https://agentswitchboard.dev/agents/playwright-mcp.md');
    expect(headRes.headers.get('vary')).toContain('Accept');
  });

  it('passes regular browser and HTML-preferring requests straight through untouched', () => {
    for (const accept of [
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'text/html, text/markdown;q=0.9',
      'text/html, text/markdown',
      'text/markdown;q=0',
      undefined,
    ]) {
      for (const pathname of ['/agents/playwright-mcp', '/tasks/query-a-database']) {
        const res = proxy(proxyReq(pathname, accept));
        expect(isRewrite(res), `${pathname} ${accept}`).toBe(false);
        expect(res.headers.get('x-middleware-next'), `${pathname} ${accept}`).toBe('1');
        expect(res.headers.get('vary'), `${pathname} ${accept}`).toBeNull();
      }
    }
  });

  it('never double-rewrites .md, card.png, or POST requests', () => {
    for (const [pathname, method] of [
      ['/agents/playwright-mcp.md', 'GET'],
      ['/tasks/query-a-database.md', 'GET'],
      ['/tasks/card.png', 'GET'],
      ['/agents/playwright-mcp', 'POST'],
    ] as const) {
      const res = proxy(proxyReq(pathname, 'text/markdown', method));
      expect(isRewrite(res), `${method} ${pathname}`).toBe(false);
    }
  });

  it('includes Vary: Accept on /agents/[slug]/md and /tasks/[slug]/md route responses', async () => {
    const agentRes = await agentMdRoute.GET(new Request('http://localhost/agents/playwright-mcp.md'), {
      params: Promise.resolve({ slug: 'playwright-mcp' }),
    });
    expect(agentRes.status).toBe(200);
    expect(agentRes.headers.get('vary')).toContain('Accept');

    const taskRes = await taskMdRoute.GET(new Request('http://localhost/tasks/query-a-database.md'), {
      params: Promise.resolve({ slug: 'query-a-database' }),
    });
    expect(taskRes.status).toBe(200);
    expect(taskRes.headers.get('vary')).toContain('Accept');
  });
});

describe('MCP Resources (/api/mcp)', () => {
  it('advertises resources capability on initialize and lists static resources & templates', async () => {
    const init = await mcpRpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'a6a-test', version: '1.0.0' },
    });
    expect(init.error).toBeUndefined();
    expect(init.result.serverInfo.version).toBe('1.14.0');
    expect(init.result.capabilities.resources).toBeTruthy();

    const list = await mcpRpc('resources/list');
    expect(list.error).toBeUndefined();
    const uris = (list.result.resources as JsonObject[]).map((r) => r.uri);
    expect(uris).toEqual(['switchboard://tasks', 'switchboard://categories']);

    const templates = await mcpRpc('resources/templates/list');
    expect(templates.error).toBeUndefined();
    expect(templates.result.resourceTemplates).toHaveLength(1);
    expect(templates.result.resourceTemplates[0].uriTemplate).toBe('switchboard://agent/{slug}');
  });

  it('reads switchboard://tasks and switchboard://categories with organic-only data', async () => {
    placement.on = false;
    const tasksOrganic = await mcpRpc('resources/read', { uri: 'switchboard://tasks' });
    const catsOrganic = await mcpRpc('resources/read', { uri: 'switchboard://categories' });

    placement.on = true;
    const tasksPlaced = await mcpRpc('resources/read', { uri: 'switchboard://tasks' });
    const catsPlaced = await mcpRpc('resources/read', { uri: 'switchboard://categories' });
    placement.on = false;

    expect(tasksOrganic.error).toBeUndefined();
    expect(tasksPlaced.result).toEqual(tasksOrganic.result);
    const tasksContent = tasksOrganic.result.contents[0];
    expect(tasksContent.uri).toBe('switchboard://tasks');
    expect(tasksContent.mimeType).toBe('application/json');
    const tasksBody = JSON.parse(tasksContent.text) as { total: number; tasks: JsonObject[] };
    expect(tasksBody.total).toBeGreaterThan(20);
    expect(tasksBody.tasks.length).toBe(tasksBody.total);
    expect(tasksContent.text).not.toMatch(/"(featured|featuredUntil|sponsored|sponsoredUntil|sponsorLabel|tier)"/);

    expect(catsOrganic.error).toBeUndefined();
    expect(catsPlaced.result).toEqual(catsOrganic.result);
    const catsContent = catsOrganic.result.contents[0];
    expect(catsContent.uri).toBe('switchboard://categories');
    expect(catsContent.mimeType).toBe('application/json');
    const catsBody = JSON.parse(catsContent.text) as { categories: JsonObject[] };
    expect(catsBody.categories.length).toBeGreaterThan(10);
    expect(catsContent.text).not.toMatch(/"(featured|featuredUntil|sponsored|sponsoredUntil|sponsorLabel|tier)"/);
  });

  it('reads switchboard://agent/{slug} as organic Markdown and rejects unknown/archived slugs cleanly', async () => {
    placement.on = false;
    const pwOrganic = await mcpRpc('resources/read', { uri: 'switchboard://agent/playwright-mcp' });
    const amOrganic = await mcpRpc('resources/read', { uri: 'switchboard://agent/agentmail' });

    placement.on = true;
    const pwPlaced = await mcpRpc('resources/read', { uri: 'switchboard://agent/playwright-mcp' });
    const amPlaced = await mcpRpc('resources/read', { uri: 'switchboard://agent/agentmail' });
    placement.on = false;

    expect(pwOrganic.error).toBeUndefined();
    expect(pwPlaced.result).toEqual(pwOrganic.result);
    const pwContent = pwOrganic.result.contents[0];
    expect(pwContent.uri).toBe('switchboard://agent/playwright-mcp');
    expect(pwContent.mimeType).toBe('text/markdown');
    expect(pwContent.text).toMatch(/^# Playwright MCP/);
    expect(pwContent.text).toContain('## Facts');
    expect(pwContent.text).toContain('## Use it now');
    expect(pwContent.text).toContain('"mcpServers"');

    // Sponsored listing stays strictly organic with zero placement labels.
    expect(amOrganic.error).toBeUndefined();
    expect(amPlaced.result).toEqual(amOrganic.result);
    const amContent = amOrganic.result.contents[0];
    expect(amContent.text).toMatch(/^# AgentMail/);
    expect(amContent.text).not.toMatch(/\b(sponsored|featured|premium)\b/i);

    // Unknown slug returns a clean JSON-RPC InvalidParams error.
    const unknown = await mcpRpc('resources/read', { uri: 'switchboard://agent/does-not-exist-xyz' });
    expect(unknown.error).toBeTruthy();
    expect(unknown.error.code).toBe(-32602);
    expect(unknown.error.message).toContain('does-not-exist-xyz');

    // Archived slug returns a clean JSON-RPC InvalidParams error mentioning archived.
    const archived = await mcpRpc('resources/read', { uri: 'switchboard://agent/midjourney' });
    expect(archived.error).toBeTruthy();
    expect(archived.error.code).toBe(-32602);
    expect(archived.error.message).toMatch(/archived/i);

    // Unknown resource URI returns a clean JSON-RPC error.
    const badUri = await mcpRpc('resources/read', { uri: 'switchboard://unknown' });
    expect(badUri.error).toBeTruthy();
    expect(badUri.error.code).toBe(-32602);
  });
});
