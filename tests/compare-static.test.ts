import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { GET as compareRoute } from '@/app/api/compare/route';
import { dynamic as comparePageDynamic } from '@/app/compare/page';
import { getEveryAgent } from '@/lib/catalog';
import { curatedComparisons } from '@/lib/compare';
import {
  buildCompareApiUrl,
  compareSharePath,
  compareValueText,
  cursorInstallUrlFromMcpCell,
  extractCompareSlugs,
  findCuratedSummary,
  parseCompareResponse,
  relativeIconUrl,
  type CuratedComparisonSummary,
} from '@/lib/compare-client';
import { howToUse } from '@/lib/use-it-now';

describe('static /compare & CompareEvents invariants', () => {
  it('forces app/compare/page.tsx to static generation with no per-request SSR', () => {
    expect(comparePageDynamic).toBe('force-static');
    expect(fs.existsSync(path.join(process.cwd(), 'app/compare/all/page.tsx'))).toBe(false);
  });

  it('does not fire an auto-mount compare_view event in CompareEvents.tsx, while keeping useit_deeplink', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'components/CompareEvents.tsx'), 'utf8');
    expect(source).not.toContain('compare_view');
    expect(source).not.toContain('useEffect');
    expect(source).toContain("count('useit_deeplink'");
  });
});

describe('lib/compare-client helpers', () => {
  it('extracts a–f compare slugs in column order, ignores blanks/tracking params, and builds CDN-friendly API URLs', () => {
    const params = new URLSearchParams('utm_source=x&b=paypal&a=stripe&ref=nav&c=adyen&d=square&e=braintree&f=mollie&a=extra');
    expect(extractCompareSlugs(params)).toEqual(['stripe', 'extra', 'paypal', 'adyen', 'square', 'braintree']);
    expect(buildCompareApiUrl(params)).toBe('/api/compare?a=stripe&a=extra&b=paypal&c=adyen&d=square&e=braintree');

    expect(buildCompareApiUrl(new URLSearchParams('utm_source=twitter&ref=home'))).toBeNull();
    expect(buildCompareApiUrl(new URLSearchParams('a=&b=%20%20'))).toBeNull();
  });

  it('derives the exact Cursor install deeplink from the mcp row cell', async () => {
    const catalog = await getEveryAgent();
    const hosted = catalog.find((a) => a.accessMethods.includes('mcp') && a.mcpEndpoint)!;
    const local = catalog.find((a) => a.accessMethods.includes('mcp') && !a.mcpEndpoint && a.mcpCommand)!;

    expect(cursorInstallUrlFromMcpCell(hosted.slug, { code: hosted.mcpEndpoint!, note: 'Hosted' })).toBe(
      howToUse(hosted).mcp?.cursorInstallUrl
    );
    expect(cursorInstallUrlFromMcpCell(local.slug, { code: local.mcpCommand!, note: 'Runs on your computer' })).toBe(
      howToUse(local).mcp?.cursorInstallUrl
    );
    expect(cursorInstallUrlFromMcpCell('x', 'In its setup guide')).toBeNull();
    expect(cursorInstallUrlFromMcpCell('x', 'No MCP server')).toBeNull();
    expect(cursorInstallUrlFromMcpCell('x', undefined)).toBeNull();
  });

  it('normalizes icon URLs and matches curated comparisons in any slug order', () => {
    expect(relativeIconUrl('https://agentswitchboard.dev/icons/stripe.png?v=12345678')).toBe('/icons/stripe.png?v=12345678');
    expect(relativeIconUrl('/icons/stripe.png?v=12345678')).toBe('/icons/stripe.png?v=12345678');
    expect(relativeIconUrl(null)).toBeUndefined();

    const curated: CuratedComparisonSummary[] = [
      { slug: 'deepgram-vs-assemblyai', items: ['deepgram', 'assemblyai'], intro: 'Speech APIs.', agents: [] },
    ];
    const match = findCuratedSummary(['assemblyai', 'deepgram'], curated);
    expect(match?.slug).toBe('deepgram-vs-assemblyai');
    expect(findCuratedSummary(['deepgram', 'stripe'], curated)).toBeNull();
  });

  it('handles 429 rate-limited and 500 error responses cleanly', () => {
    expect(parseCompareResponse(429, { error: 'rate_limited', message: 'Slow down.' })).toEqual({
      kind: 'rate-limited',
      message: 'Slow down.',
    });
    expect(parseCompareResponse(500, null)).toEqual({
      kind: 'error',
      message: 'Could not load this comparison right now.',
    });
    expect(compareValueText(['MCP', 'CLI'])).toBe('MCP, CLI');
    expect(compareValueText({ code: 'https://mcp.example.com', note: 'Hosted' })).toBe('Hosted: https://mcp.example.com');
  });
});

describe('GET /api/compare integration with static /compare client', () => {
  const req = (query: string, ip: string) =>
    new Request(`http://localhost/api/compare?${query}`, { headers: { 'x-forwarded-for': ip } });

  it('serves CDN-cached organic comparisons for a–f params and parses into ready state', async () => {
    const catalog = await getEveryAgent();
    const curated = curatedComparisons(catalog)[0];
    const [first, second] = curated.items;
    const extra1 = catalog.find((a) => !curated.items.includes(a.slug))!.slug;
    const extra2 = catalog.find((a) => !curated.items.includes(a.slug) && a.slug !== extra1)!.slug;

    const res = await compareRoute(
      req(`a=${first}&b=${second}&c=no-such-slug&d=${extra1}&e=${extra2}&f=${first}`, '198.51.105.1')
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=300');

    const body = await res.json();
    const parsed = parseCompareResponse(res.status, body);
    expect(parsed.kind).toBe('ready');
    if (parsed.kind !== 'ready') return;
    expect(parsed.data.agents.map((a) => a.slug)).toEqual([first, second, extra1]);
    expect(parsed.data.notes.length).toBeGreaterThanOrEqual(3);
    expect(compareSharePath(parsed.data, null)).toBe(`/compare?a=${first}&b=${second}&c=${extra1}`);
  });

  it('returns the matched single agent and suggestions on 400 when only one listing matches', async () => {
    const catalog = await getEveryAgent();
    const first = curatedComparisons(catalog)[0].agents[0];
    const res = await compareRoute(req(`a=no-such-slug&b=${first.slug}`, '198.51.105.2'));
    expect(res.status).toBe(400);

    const body = await res.json();
    const parsed = parseCompareResponse(res.status, body);
    expect(parsed.kind).toBe('single');
    if (parsed.kind !== 'single') return;
    expect(parsed.agent.slug).toBe(first.slug);
    expect(parsed.agent.name).toBe(first.name);
    expect(parsed.notes).toEqual(['“no-such-slug” isn’t a listing in the directory, so it is left out.']);
    expect(parsed.suggestions.length).toBeGreaterThan(0);
  });

  it('returns empty state with notes on 400 when no requested listings exist', async () => {
    const res = await compareRoute(req('a=no-such-a&b=no-such-b', '198.51.105.3'));
    expect(res.status).toBe(400);

    const body = await res.json();
    const parsed = parseCompareResponse(res.status, body);
    expect(parsed.kind).toBe('empty');
    if (parsed.kind !== 'empty') return;
    expect(parsed.notes).toHaveLength(2);
  });
});
