import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_BASE_URL,
  buildAgentUrl,
  buildAlternativesUrl,
  buildCategoriesUrl,
  buildCompareUrl,
  buildRecommendUrl,
  buildSearchUrl,
  buildTasksUrl,
  normalizeBaseUrl,
} from '../packages/cli/src/api.js';
import { parseArgs } from '../packages/cli/src/args.js';
import { runCli } from '../packages/cli/src/cli.js';
import {
  formatAgent,
  formatAlternatives,
  formatCategories,
  formatCompare,
  formatRecommend,
  formatSearch,
  formatTasks,
} from '../packages/cli/src/format.js';
import { VERSION } from '../packages/cli/src/version.js';

function createBufferStream() {
  let content = '';
  return {
    stream: {
      write(chunk: string) {
        content += chunk;
        return true;
      },
    },
    read: () => content,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function textResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', ...headers },
  });
}

const SAMPLE_RECOMMEND = {
  request: 'query Postgres',
  answer: 'For "query Postgres": Postgres MCP Pro...',
  recommendations: [
    {
      need: 'query Postgres',
      task: {
        slug: 'query-a-database',
        label: 'query a database',
        url: 'https://agentswitchboard.dev/tasks/query-a-database',
      },
      source: 'task',
      pick: {
        name: 'Postgres MCP Pro',
        slug: 'postgres-mcp-pro',
        url: 'https://agentswitchboard.dev/agents/postgres-mcp-pro',
        iconUrl: null,
        description: 'Postgres MCP server for AI agents.',
        provider: 'Crystal DBA',
        categories: ['data-analytics'],
        accessMethods: ['mcp'],
        verified: true,
        official: false,
        authType: 'none',
        lastChecked: '2026-11-20',
      },
      pickedBecause: 'Picked because it mentions "Postgres".',
      why: 'Run read-only SQL queries and inspect schemas.',
      unmet: [],
      nextStep: {
        how: 'config',
        label: 'Add its MCP server to your MCP client',
        url: 'https://github.com/crystaldba/postgres-mcp',
        server: { command: 'npx', args: ['-y', '@crystaldba/postgres-mcp'] },
        note: 'Runs locally via npx.',
      },
      limitations: ['runs locally on your machine'],
      alternatives: [
        {
          name: 'Neon MCP',
          slug: 'neon-mcp',
          url: 'https://agentswitchboard.dev/agents/neon-mcp',
          iconUrl: null,
          description: 'Official Neon MCP server.',
          provider: 'Neon',
          categories: ['data-analytics'],
          accessMethods: ['mcp'],
          verified: true,
          official: true,
          authType: 'oauth2',
          lastChecked: '2026-11-20',
        },
      ],
      fits: 18,
    },
  ],
  unmatched: [],
  stackUrl: null,
  operatorUrl: 'https://agentswitchboard.dev/operator?q=query+Postgres',
  basis: 'Picked by the directory’s own matching rules.',
  notes: [],
};

const SAMPLE_SEARCH = {
  total: 42,
  offset: 0,
  limit: 2,
  next: 'https://agentswitchboard.dev/api/agents?q=browser&limit=2&offset=2',
  agents: [
    {
      name: 'Playwright MCP',
      slug: 'playwright-mcp',
      url: 'https://agentswitchboard.dev/agents/playwright-mcp',
      iconUrl: null,
      description: 'Official Microsoft MCP server for browser automation.',
      provider: 'Microsoft',
      categories: ['browser-computer'],
      accessMethods: ['mcp', 'cli'],
      verified: true,
      official: true,
      featured: true,
      sponsored: false,
    },
  ],
};

const SAMPLE_AGENT = {
  name: 'Playwright MCP',
  slug: 'playwright-mcp',
  url: 'https://agentswitchboard.dev/agents/playwright-mcp',
  iconUrl: null,
  description: 'Official Microsoft MCP server for browser automation.',
  provider: 'Microsoft',
  officialVendor: 'Microsoft',
  homepage: 'https://github.com/microsoft/playwright-mcp',
  providerUrl: 'https://microsoft.com',
  categories: ['browser-computer'],
  accessMethods: ['mcp', 'cli'],
  authType: 'none',
  tags: ['browser', 'playwright'],
  skills: [{ id: 'navigate', name: 'Navigate pages', description: 'Open URLs and inspect snapshots.' }],
  verified: true,
  official: true,
  featured: true,
  sponsored: false,
  pricing: 'open-source',
  pricingUrl: null,
  openSource: true,
  license: 'Apache-2.0',
  deployment: ['local'],
  lifecycle: 'active',
  lifecycleNote: null,
  limitations: ['runs locally on your computer'],
  mcpEndpoint: null,
  mcpCommand: 'npx -y @playwright/mcp@latest',
  install: { type: 'npm', command: 'npx @playwright/mcp@latest' },
  quickstartUrl: 'https://github.com/microsoft/playwright-mcp#readme',
  apiBaseUrl: null,
  updatedAt: '2026-11-28T00:00:00.000Z',
  useItNow: {
    tryThisFirst: null,
    mcp: {
      endpoint: null,
      command: 'npx -y @playwright/mcp@latest',
      clientConfig: { mcpServers: { 'playwright-mcp': { command: 'npx', args: ['-y', '@playwright/mcp@latest'] } } },
      cursorInstallUrl: null,
      claudeConnectorUrl: null,
      claudeCodeCommand: 'claude mcp add playwright-mcp -- npx -y @playwright/mcp@latest',
      setupPrompt: 'Connect Playwright MCP',
      docsUrl: 'https://github.com/microsoft/playwright-mcp#readme',
    },
    cli: {
      install: { type: 'npm', command: 'npx @playwright/mcp@latest' },
      docsUrl: 'https://github.com/microsoft/playwright-mcp#readme',
    },
    api: null,
    extension: null,
  },
};

const SAMPLE_COMPARE = {
  title: 'Deepgram vs AssemblyAI',
  url: 'https://agentswitchboard.dev/compare/deepgram-vs-assemblyai',
  intro: 'Speech-to-text APIs with real-time streaming.',
  agents: [
    { name: 'Deepgram', slug: 'deepgram', setsApart: ['Only one with a CLI'] },
    { name: 'AssemblyAI', slug: 'assemblyai', setsApart: ['Official AssemblyAI listing'] },
  ],
  rows: [
    { key: 'auth', label: 'Auth', same: true, values: { deepgram: 'API key', assemblyai: 'API key' } },
    {
      key: 'cli',
      label: 'CLI install',
      same: false,
      values: {
        deepgram: { code: 'curl -fsSL https://deepgram.com/install.sh | sh', note: 'Install script' },
        assemblyai: 'No CLI',
      },
    },
  ],
  notes: [],
};

const SAMPLE_ALTERNATIVES = {
  agent: { name: 'Deepgram', slug: 'deepgram' },
  total: 2,
  url: 'https://agentswitchboard.dev/agents/deepgram/alternatives',
  compareUrl: 'https://agentswitchboard.dev/compare?a=deepgram&b=assemblyai',
  basis: '2 listings in Voice & Messaging that share a way to connect with Deepgram.',
  alternatives: [
    {
      name: 'AssemblyAI',
      slug: 'assemblyai',
      url: 'https://agentswitchboard.dev/agents/assemblyai',
      verified: true,
      official: false,
      authType: 'apiKey',
      sharedAccess: ['api'],
      inCommon: ['transcription'],
      why: 'Both offer API. In common: transcription.',
    },
  ],
};

const SAMPLE_TASKS = {
  total: 2,
  tasks: [
    {
      slug: 'query-a-database',
      label: 'query a database',
      blurb: 'Run SQL and inspect schemas.',
      count: 46,
      official: 23,
    },
  ],
};

const SAMPLE_CATEGORIES = {
  categories: [
    {
      slug: 'code-devtools',
      name: 'Code & DevTools',
      description: 'Coding, testing, and developer infrastructure.',
      agentCount: 210,
    },
  ],
};

describe('packages/cli package manifest & bin', () => {
  it('declares zero runtime dependencies, Node >= 18 ESM, MIT license, and executable bin', () => {
    const pkgPath = path.resolve(process.cwd(), 'packages/cli/package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

    expect(pkg.name).toBe('@agentswitchboard/cli');
    expect(pkg.type).toBe('module');
    expect(pkg.license).toBe('MIT');
    expect(pkg.publishConfig).toEqual({ access: 'public' });
    expect(pkg.engines?.node).toBe('>=18');
    // Must omit leading "./" so npm's normalizePackageBin does not warn/auto-correct on publish.
    expect(pkg.bin?.agentswitchboard).toBe('bin/agentswitchboard.js');
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.files).toEqual(expect.arrayContaining(['bin/', 'src/', 'LICENSE', 'README.md']));
    expect(pkg.repository?.directory).toBe('packages/cli');
    expect(Array.isArray(pkg.keywords) && pkg.keywords.length).toBeGreaterThan(0);

    const binPath = path.resolve(process.cwd(), 'packages/cli/bin/agentswitchboard.js');
    const stat = statSync(binPath);
    expect((stat.mode & 0o111) !== 0).toBe(true);
    expect(readFileSync(binPath, 'utf8').startsWith('#!/usr/bin/env node')).toBe(true);
  });

  it('executes the bin entrypoint cleanly for --version and --help', () => {
    const binPath = path.resolve(process.cwd(), 'packages/cli/bin/agentswitchboard.js');
    const versionOut = execFileSync(process.execPath, [binPath, '--version'], { encoding: 'utf8' });
    expect(versionOut.trim()).toBe(VERSION);

    const helpOut = execFileSync(process.execPath, [binPath, '--help'], { encoding: 'utf8' });
    expect(helpOut).toContain('agentswitchboard');
    expect(helpOut).toContain('@agentswitchboard/cli');
    expect(helpOut).toContain('recommend <need...>');
  });
});

describe('CLI argument parsing', () => {
  it('parses global flags before or after the command', () => {
    const before = parseArgs(['--json', '--base-url', 'https://example.test', 'categories']);
    expect(before).toEqual({
      kind: 'categories',
      global: { json: true, baseUrl: 'https://example.test', help: false, version: false },
    });

    const after = parseArgs(['categories', '--base-url=https://example.test/', '--json']);
    expect(after).toEqual({
      kind: 'categories',
      global: { json: true, baseUrl: 'https://example.test/', help: false, version: false },
    });
  });

  it('parses recommend with multi-word need', () => {
    const parsed = parseArgs(['recommend', 'query', 'Postgres', 'and', 'send', 'email']);
    expect(parsed.kind).toBe('recommend');
    if (parsed.kind === 'recommend') {
      expect(parsed.need).toBe('query Postgres and send email');
    }
  });

  it('parses search with all filters and repeated --access / --auth flags', () => {
    const parsed = parseArgs([
      'search',
      'browser',
      'automation',
      '--task',
      'automate-a-browser',
      '--category',
      'browser-computer',
      '--access',
      'mcp',
      '--access',
      'cli',
      '--official',
      '--verified',
      '--auth',
      'none,apiKey',
      '--since',
      '7',
      '--sort',
      'newest',
      '--order',
      'organic',
      '--limit',
      '5',
      '--offset',
      '10',
      '--page',
      '2',
    ]);
    expect(parsed.kind).toBe('search');
    if (parsed.kind === 'search') {
      expect(parsed.query).toBe('browser automation');
      expect(parsed.options).toEqual({
        task: 'automate-a-browser',
        category: 'browser-computer',
        access: 'mcp,cli',
        official: true,
        verified: true,
        auth: 'none,apiKey',
        since: '7',
        sort: 'newest',
        order: 'organic',
        limit: 5,
        offset: 10,
        page: 2,
      });
    }
  });

  it('parses get with --markdown and rejects --markdown + --json', () => {
    const md = parseArgs(['get', 'playwright-mcp', '--markdown']);
    expect(md.kind).toBe('get');
    if (md.kind === 'get') {
      expect(md.slug).toBe('playwright-mcp');
      expect(md.markdown).toBe(true);
    }

    expect(() => parseArgs(['get', 'playwright-mcp', '--markdown', '--json'])).toThrow(
      /Cannot combine --markdown and --json/
    );
  });

  it('validates compare slug counts and unknown flags/commands', () => {
    expect(parseArgs(['compare', 'a', 'b']).kind).toBe('compare');
    expect(parseArgs(['compare', 'a', 'b', 'c']).kind).toBe('compare');
    expect(() => parseArgs(['compare', 'only-one'])).toThrow(/Usage: agentswitchboard compare/);
    expect(() => parseArgs(['compare', 'a', 'b', 'c', 'd'])).toThrow(/Usage: agentswitchboard compare/);
    expect(() => parseArgs(['recommend'])).toThrow(/Missing need/);
    expect(() => parseArgs(['search', '--limit', '0'])).toThrow(/Invalid value for --limit/);
    expect(() => parseArgs(['search', '--sort', 'bogus'])).toThrow(/Invalid --sort/);
    expect(() => parseArgs(['search', '--unknown'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['bogus'])).toThrow(/Unknown command/);
  });
});

describe('CLI URL construction', () => {
  it('normalizes base URLs and rejects invalid protocols', () => {
    expect(normalizeBaseUrl(undefined)).toBe(DEFAULT_BASE_URL);
    expect(normalizeBaseUrl('https://agentswitchboard.dev///')).toBe('https://agentswitchboard.dev');
    expect(normalizeBaseUrl('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(() => normalizeBaseUrl('ftp://example.com')).toThrow(/Invalid base URL protocol/);
    expect(() => normalizeBaseUrl('not-a-url')).toThrow(/Invalid base URL/);
  });

  it('builds exact REST and Markdown URLs matching docs/API.md and public/openapi.json', () => {
    const base = 'https://agentswitchboard.dev';
    expect(buildRecommendUrl(base, 'query Postgres')).toBe(
      'https://agentswitchboard.dev/api/recommend?need=query+Postgres'
    );
    expect(
      buildSearchUrl(base, 'email', {
        task: 'send-and-read-email',
        category: 'infrastructure',
        access: 'api,mcp',
        official: true,
        verified: true,
        auth: 'apiKey',
        since: '7',
        sort: 'newest',
        order: 'organic',
        limit: 5,
        offset: 0,
      })
    ).toBe(
      'https://agentswitchboard.dev/api/agents?q=email&task=send-and-read-email&category=infrastructure&access=api%2Cmcp&official=true&verified=true&auth=apiKey&since=7&sort=newest&order=organic&limit=5&offset=0'
    );
    expect(buildAgentUrl(base, 'playwright-mcp')).toBe(
      'https://agentswitchboard.dev/api/agents/playwright-mcp'
    );
    expect(buildAgentUrl(base, 'playwright-mcp', { markdown: true })).toBe(
      'https://agentswitchboard.dev/agents/playwright-mcp.md'
    );
    expect(buildCompareUrl(base, ['deepgram', 'assemblyai', 'elevenlabs'])).toBe(
      'https://agentswitchboard.dev/api/compare?a=deepgram&b=assemblyai&c=elevenlabs'
    );
    expect(buildAlternativesUrl(base, 'deepgram', { limit: 3, order: 'organic' })).toBe(
      'https://agentswitchboard.dev/api/agents/deepgram/alternatives?limit=3&order=organic'
    );
    expect(buildTasksUrl(base)).toBe('https://agentswitchboard.dev/api/tasks');
    expect(buildTasksUrl(base, 'query-a-database')).toBe(
      'https://agentswitchboard.dev/api/tasks/query-a-database'
    );
    expect(buildCategoriesUrl(base)).toBe('https://agentswitchboard.dev/api/categories');
  });
});

describe('CLI formatting', () => {
  it('formats all command outputs cleanly for terminal reading', () => {
    const rec = formatRecommend(SAMPLE_RECOMMEND);
    expect(rec).toContain('For "query Postgres": Postgres MCP Pro (postgres-mcp-pro) [Verified]');
    expect(rec).toContain('MCP command: npx -y @crystaldba/postgres-mcp');
    expect(rec).toContain('Limitations: runs locally on your machine');
    expect(rec).toContain('Alternatives: Neon MCP (neon-mcp)');

    const search = formatSearch(SAMPLE_SEARCH);
    expect(search).toContain('Showing 1-1 of 42 listings:');
    expect(search).toContain('Playwright MCP (playwright-mcp) [Official, Verified]');
    expect(search).toContain('--offset 2 --limit 2');

    const detail = formatAgent(SAMPLE_AGENT);
    expect(detail).toContain('Playwright MCP (playwright-mcp) [Official, Verified]');
    expect(detail).toContain('Pricing: open-source | Open source (Apache-2.0) | Deployment: local | Lifecycle: active');
    expect(detail).toContain('Claude Code: claude mcp add playwright-mcp -- npx -y @playwright/mcp@latest');
    expect(detail).toContain('CLI install: npx @playwright/mcp@latest (npm)');

    const cmp = formatCompare(SAMPLE_COMPARE);
    expect(cmp).toContain('Deepgram vs AssemblyAI');
    expect(cmp).toContain('Only one with a CLI');
    expect(cmp).toContain('curl -fsSL https://deepgram.com/install.sh | sh (Install script)');

    const alt = formatAlternatives(SAMPLE_ALTERNATIVES);
    expect(alt).toContain('Alternatives to Deepgram (deepgram) — 2 found:');
    expect(alt).toContain('AssemblyAI (assemblyai) [Verified]');

    const tasks = formatTasks(SAMPLE_TASKS);
    expect(tasks).toContain('query-a-database — query a database (46 tools, 23 official)');

    const cats = formatCategories(SAMPLE_CATEGORIES);
    expect(cats).toContain('code-devtools — Code & DevTools (210)');
  });
});

describe('CLI end-to-end execution with mocked fetch', () => {
  it('supports human output, --json mode, --markdown mode, and env/flag base URL precedence', async () => {
    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('/api/recommend')) return jsonResponse(SAMPLE_RECOMMEND);
      if (url.includes('/api/agents/playwright-mcp')) return jsonResponse(SAMPLE_AGENT);
      if (url.includes('/agents/playwright-mcp.md')) return textResponse('# Playwright MCP\n\nMarkdown body.\n');
      if (url.includes('/api/agents/deepgram/alternatives')) return jsonResponse(SAMPLE_ALTERNATIVES);
      if (url.includes('/api/agents')) return jsonResponse(SAMPLE_SEARCH);
      if (url.includes('/api/compare')) return jsonResponse(SAMPLE_COMPARE);
      if (url.includes('/api/tasks')) return jsonResponse(SAMPLE_TASKS);
      if (url.includes('/api/categories')) return jsonResponse(SAMPLE_CATEGORIES);
      return jsonResponse({ error: 'not_found', message: 'Not found' }, 404);
    });

    // 1. JSON mode with AGENTSWITCHBOARD_BASE_URL env override
    const out1 = createBufferStream();
    const err1 = createBufferStream();
    const code1 = await runCli(['recommend', 'query Postgres', '--json'], {
      fetch: mockFetch,
      stdout: out1.stream,
      stderr: err1.stream,
      env: { AGENTSWITCHBOARD_BASE_URL: 'http://127.0.0.1:4000' },
    });
    expect(code1).toBe(0);
    expect(err1.read()).toBe('');
    expect(JSON.parse(out1.read())).toEqual(SAMPLE_RECOMMEND);
    expect(mockFetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4000/api/recommend?need=query+Postgres',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Accept: 'application/json',
          'User-Agent': `agentswitchboard-cli/${VERSION} (+https://agentswitchboard.dev)`,
        }),
      })
    );

    // 2. --base-url flag overrides env var
    const out2 = createBufferStream();
    const code2 = await runCli(
      ['get', 'playwright-mcp', '--markdown', '--base-url', 'https://staging.example.dev'],
      {
        fetch: mockFetch,
        stdout: out2.stream,
        stderr: createBufferStream().stream,
        env: { AGENTSWITCHBOARD_BASE_URL: 'http://127.0.0.1:4000' },
      }
    );
    expect(code2).toBe(0);
    expect(out2.read()).toBe('# Playwright MCP\n\nMarkdown body.\n');
    expect(mockFetch).toHaveBeenLastCalledWith(
      'https://staging.example.dev/agents/playwright-mcp.md',
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: 'text/markdown, text/plain;q=0.9' }),
      })
    );

    // 3. All remaining commands succeed with exit code 0
    for (const argv of [
      ['search', 'browser', '--access', 'mcp', '--limit', '2'],
      ['get', 'playwright-mcp'],
      ['compare', 'deepgram', 'assemblyai'],
      ['alternatives', 'deepgram', '--limit', '2'],
      ['tasks'],
      ['categories'],
      ['--help'],
      ['search', '--help'],
      ['--version'],
    ]) {
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(argv, {
        fetch: mockFetch,
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(0);
      expect(err.read()).toBe('');
      expect(out.read().length).toBeGreaterThan(0);
    }
  });

  it('returns clean non-zero exit codes and stderr messages on 404, 429, 400, network, and usage errors', async () => {
    // 404 JSON
    {
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(['get', 'does-not-exist'], {
        fetch: vi.fn(async () =>
          jsonResponse({ error: 'not_found', message: 'No published agent with slug "does-not-exist".' }, 404)
        ),
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(1);
      expect(out.read()).toBe('');
      expect(err.read()).toContain('Not found (HTTP 404)');
      expect(err.read()).toContain('does-not-exist');
    }

    // 404 Markdown (plain text body)
    {
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(['get', 'missing-slug', '--markdown'], {
        fetch: vi.fn(async () => textResponse('Not found', 404)),
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(1);
      expect(out.read()).toBe('');
      expect(err.read()).toContain('Not found (HTTP 404)');
      expect(err.read()).toContain('missing-slug');
    }

    // 429 Rate Limited
    {
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(['search', 'email', '--json'], {
        fetch: vi.fn(async () =>
          jsonResponse(
            {
              error: 'rate_limited',
              message: 'Rate limit exceeded: 110 requests per minute per IP. Retry after 42 seconds.',
              retryAfterSeconds: 42,
            },
            429,
            { 'Retry-After': '42' }
          )
        ),
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(1);
      expect(out.read()).toBe('');
      expect(err.read()).toContain('Rate limited (HTTP 429)');
      expect(err.read()).toContain('42 seconds');
    }

    // 400 Bad Request
    {
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(['search', '--task', 'nonexistent'], {
        fetch: vi.fn(async () =>
          jsonResponse({ error: 'unknown_task', message: 'No task with slug "nonexistent".' }, 400)
        ),
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(1);
      expect(out.read()).toBe('');
      expect(err.read()).toContain('Bad request (HTTP 400)');
      expect(err.read()).toContain('nonexistent');
    }

    // Network failure
    {
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(['categories'], {
        fetch: vi.fn(async () => {
          throw new Error('ECONNREFUSED');
        }),
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(1);
      expect(out.read()).toBe('');
      expect(err.read()).toContain('Network error');
      expect(err.read()).toContain('ECONNREFUSED');
    }

    // Usage error (exit 2, never calls fetch)
    {
      const mockFetch = vi.fn();
      const out = createBufferStream();
      const err = createBufferStream();
      const code = await runCli(['compare', 'only-one'], {
        fetch: mockFetch,
        stdout: out.stream,
        stderr: err.stream,
        env: {},
      });
      expect(code).toBe(2);
      expect(out.read()).toBe('');
      expect(err.read()).toContain('Usage: agentswitchboard compare');
      expect(mockFetch).not.toHaveBeenCalled();
    }
  });
});
