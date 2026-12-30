import * as fs from 'fs';
import { describe, expect, it } from 'vitest';
import robots, { AI_SEARCH_BOTS, AI_TRAINING_BOTS, LINK_PREVIEW_BOTS, SCRAPER_BOTS, SEO_TOOL_BOTS } from '@/app/robots';
import sitemap from '@/app/sitemap';
import { compareHref } from '@/lib/compare-link';
import { operatorHref } from '@/lib/request-parts';
import { stackHref } from '@/lib/stack-link';

type Group = { userAgent?: string | string[]; allow?: string | string[]; disallow?: string | string[] };

const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

const groups = (): Group[] => {
  const { rules } = robots();
  return Array.isArray(rules) ? rules : [rules];
};

/** The group a crawler obeys: the one naming it, else `*` (RFC 9309, section 2.2.1). */
function groupFor(bot: string): Group {
  const named = groups().find((g) => list(g.userAgent).some((ua) => ua.toLowerCase() === bot.toLowerCase()));
  return named ?? groups().find((g) => list(g.userAgent).includes('*'))!;
}

/** A rule matches a path that starts with it, * standing for any characters and a final $ for the end (section 2.2.3). */
const matches = (rule: string, url: string) => {
  const end = rule.endsWith('$');
  const pattern = (end ? rule.slice(0, -1) : rule)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${pattern}${end ? '$' : ''}`).test(url);
};

/** Longest matching rule wins, and Allow wins a tie. */
function allowed(bot: string, url: string): boolean {
  const g = groupFor(bot);
  const longest = (rules: string[]) => Math.max(-1, ...rules.filter((r) => matches(r, url)).map((r) => r.length));
  return longest(list(g.allow)) >= longest(list(g.disallow));
}

const SAMPLE_PARAMS: Record<string, string> = { slug: 'agentmail', pair: 'claude-code-vs-codex-cli', date: '2026-10-31' };

/** A URL for each card.png route under app/, its params filled in. */
const CARD_URLS = (fs.readdirSync('app', { recursive: true }) as string[])
  .filter((file) => /(^|\/)card\.png\/route\.tsx?$/.test(file))
  .map((file) => `/${file.replace(/\/?route\.tsx?$/, '')}`.replace(/\[(\w+)\]/g, (_, param) => SAMPLE_PARAMS[param]));

describe('robots.txt', () => {
  it('lets crawlers reach every page in the sitemap', async () => {
    const paths = (await sitemap()).map(({ url }) => {
      const u = new URL(url);
      return u.pathname + u.search;
    });
    expect(paths.length).toBeGreaterThan(100);
    expect(paths.filter((p) => !allowed('ClaudeBot', p))).toEqual([]);
  });

  it('finds every share card route', () => {
    expect(CARD_URLS.length).toBeGreaterThanOrEqual(16);
    expect(CARD_URLS).toEqual(expect.arrayContaining(['/card.png', '/agents/agentmail/card.png', '/agents/agentmail/alternatives/card.png']));
  });

  it('keeps crawlers out of query pages and every share card, but not the pages', () => {
    const closed = [
      compareHref(['claude-code', 'codex-cli']),
      '/compare/card.png?a=claude-code&b=codex-cli',
      stackHref(['agentmail', 'bigquery']),
      '/stack/card.png?items=agentmail,bigquery',
      operatorHref('read my email'),
      '/operator/card.png?q=read+my+email',
      '/browse?task=query-a-database',
      '/browse?q=postgres',
      '/card.png?v=1a2b3c4d',
      ...CARD_URLS,
    ];
    for (const url of closed) expect(allowed('PerplexityBot', url), url).toBe(false);
    const open = ['/', '/browse', '/compare', '/operator', '/stacks', '/stacks/research-analyst', '/compare/claude-code-vs-codex-cli', '/agents/agentmail', '/agents/agentmail/alternatives', '/icons/agentmail.png'];
    for (const url of open) expect(allowed('PerplexityBot', url), url).toBe(true);
  });

  it('lets link previews fetch a shared query page and every card', () => {
    for (const bot of LINK_PREVIEW_BOTS) {
      expect(allowed(bot, compareHref(['claude-code', 'codex-cli'])), bot).toBe(true);
      expect(allowed(bot, '/stack/card.png?items=agentmail,bigquery'), bot).toBe(true);
      for (const url of CARD_URLS) expect(allowed(bot, url), `${bot} ${url}`).toBe(true);
      expect(allowed(bot, '/_next/static/chunks/x.js'), bot).toBe(false);
    }
  });

  it('gives AI search and AI training crawlers the same static rules as everyone, without the crawl delay', () => {
    const everyone = groups().find((g) => list(g.userAgent).includes('*'))! as Group & { crawlDelay?: number };
    expect(everyone.crawlDelay).toBe(5);

    for (const bot of [...AI_SEARCH_BOTS, ...AI_TRAINING_BOTS]) {
      const group = groupFor(bot) as Group & { crawlDelay?: number };
      expect(list(group.userAgent), bot).toContain(bot);
      expect(list(group.disallow), bot).toEqual(list(everyone.disallow));
      expect(group.crawlDelay, bot).toBeUndefined();
    }

    for (const bot of AI_TRAINING_BOTS) {
      expect(allowed(bot, '/categories/code-devtools'), bot).toBe(true);
      expect(allowed(bot, '/categories/code-devtools/page/2'), bot).toBe(true);
      expect(allowed(bot, '/switchboard'), bot).toBe(true);
      expect(allowed(bot, '/llms-full.txt'), bot).toBe(true);
      expect(allowed(bot, '/browse?q=postgres'), bot).toBe(false);
      expect(allowed(bot, '/compare?a=claude-code&b=codex-cli'), bot).toBe(false);
      expect(allowed(bot, '/stack?items=agentmail'), bot).toBe(false);
      expect(allowed(bot, '/operator?q=read+email'), bot).toBe(false);
      expect(allowed(bot, '/api/recommend?need=email'), bot).toBe(false);
      expect(allowed(bot, '/home/answer?need=email'), bot).toBe(false);
      expect(allowed(bot, '/card.png'), bot).toBe(false);
      expect(allowed(bot, '/agents/agentmail/card.png'), bot).toBe(false);
    }

    expect(groupFor('CCBot')).toEqual(everyone);
  });

  it('turns SEO-tool crawlers and named scraper bots away from the whole site', () => {
    for (const bot of SEO_TOOL_BOTS) expect(allowed(bot, '/agents/agentmail'), bot).toBe(false);
    expect(SCRAPER_BOTS).toEqual(expect.arrayContaining(['Lightpanda', 'Bytespider']));
    for (const bot of SCRAPER_BOTS) {
      expect(allowed(bot, '/'), bot).toBe(false);
      expect(allowed(bot, '/agents/agentmail'), bot).toBe(false);
      expect(allowed(bot, '/compare'), bot).toBe(false);
    }
  });
});
