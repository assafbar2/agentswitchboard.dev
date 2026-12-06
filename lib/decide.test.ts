import { describe, expect, it } from 'vitest';
import { bundleItem } from './bundle';
import { getEveryAgent } from './catalog';
import { compareRows, compareSuggestions, compareTitle, curatedComparisons, factLines, pairPath } from './compare';
import { compareHref } from './compare-link';
import { alternativesDecision, bundleDecision, compareDecision, limitations, RECOMMEND_BASIS, recommendDecision } from './decide';
import { BASE_URL } from './env';
import { putThrough } from './operator';
import { organicOrder } from './organic';
import { alternativeWhy, getAlternatives, MAX_ALTERNATIVES, MIN_ALTERNATIVES } from './related';
import { operatorHref } from './request-parts';
import { MY_STACK_MAX, stackHref } from './stack-link';
import { promotion, today } from './promoted';
import { RECOMMEND_EXAMPLE } from './request-parts';
import { getTasks } from './tasks';
import type { Agent } from './types';

function listing(slug: string, overrides: Partial<Agent> = {}): Agent {
  const name = slug.replace(/(^|-)(\w)/g, (_, sep: string, c: string) => `${sep ? ' ' : ''}${c.toUpperCase()}`);
  return {
    id: slug,
    name,
    slug,
    description: `${name} is a listing used by the decision tests.`,
    providerName: 'Example Inc',
    providerUrl: 'https://example.com',
    agentUrl: `https://example.com/${slug}`,
    categories: [],
    tags: [],
    skills: [],
    authType: 'apiKey',
    supportsStreaming: false,
    supportsPushNotifications: false,
    status: 'published',
    featured: false,
    verified: false,
    official: false,
    tier: 'free',
    discoveredBy: 'manual',
    accessMethods: ['mcp'],
    ...overrides,
  };
}

const retired = new Map([['gone', 'Gone Tool']]);
const none = new Map<string, string>();

function body<T>(decision: { ok: true; body: T } | { ok: false }): T {
  if (!decision.ok) throw new Error('expected an answer, got a refusal');
  return decision.body;
}

describe('compareDecision', () => {
  it("answers a curated set with its page, its intro and the compare page's table, each value by slug", async () => {
    const catalog = await getEveryAgent();
    const curated = curatedComparisons(catalog)[0];
    const answer = body(compareDecision(curated.items, catalog, none));
    expect(answer.title).toBe(compareTitle(curated.agents));
    expect(answer.url).toBe(`${BASE_URL}${pairPath(curated.items)}`);
    expect(answer.intro).toBe(curated.intro);
    expect(answer.notes).toEqual([]);

    const facts = factLines(curated.agents);
    expect(answer.agents.map((a) => [a.slug, a.authType, a.setsApart])).toEqual(
      curated.agents.map((a, i) => [a.slug, a.authType, facts[i]])
    );
    const rows = compareRows(curated.agents);
    expect(answer.rows.map((r) => r.key)).toEqual(rows.map((r) => r.key));
    for (const [i, row] of rows.entries()) {
      expect(answer.rows[i].same, row.key).toBe(row.same);
      expect(answer.rows[i].values, row.key).toEqual(Object.fromEntries(curated.items.map((slug, j) => [slug, row.values[j]])));
    }
  });

  it('keeps the order asked for and still finds the curated page for the same listings', async () => {
    const catalog = await getEveryAgent();
    const curated = curatedComparisons(catalog)[0];
    const reversed = [...curated.items].reverse();
    const answer = body(compareDecision(reversed, catalog, none));
    expect(answer.agents.map((a) => a.slug)).toEqual(reversed);
    expect(answer.url).toBe(`${BASE_URL}${pairPath(curated.items)}`);
    expect(answer.intro).toBe(curated.intro);
  });

  it('links any other mix to /compare, with no intro, and says what it left out', () => {
    const catalog = ['one', 'two', 'three', 'four'].map((slug) => listing(slug));
    const answer = body(compareDecision(['One', 'two', 'one', 'gone', 'nope', 'three', 'four'], catalog, retired));
    expect(answer.agents.map((a) => a.slug)).toEqual(['one', 'two', 'three']);
    expect(answer.url).toBe(`${BASE_URL}${compareHref(['one', 'two', 'three'])}`);
    expect(answer.intro).toBeNull();
    expect(answer.notes).toEqual([
      'One was named twice; it is shown once.',
      'Gone Tool is no longer listed, so it is left out.',
      '“nope” isn’t a listing in the directory, so it is left out.',
      'Four is left out: a comparison shows up to 3.',
    ]);
  });

  it("refuses one listing, naming listings to put beside it from its alternatives", async () => {
    const catalog = await getEveryAgent();
    const first = curatedComparisons(catalog)[0].agents[0];
    const refusal = compareDecision([first.slug, 'nope'], catalog, none);
    const suggested = compareSuggestions([first], catalog).map((a) => a.slug);
    expect(suggested.length).toBeGreaterThan(0);
    expect(refusal).toMatchObject({
      ok: false,
      status: 400,
      error: 'too_few_listings',
      message: `Name 2 or 3 listings to compare; only ${first.name} was found. “nope” isn’t a listing in the directory, so it is left out. Listings to put beside it: ${suggested.join(', ')}.`,
    });
    if (refusal.ok) return;
    expect(refusal.extra?.notes).toEqual(['“nope” isn’t a listing in the directory, so it is left out.']);
    expect((refusal.extra?.suggestions as Agent[]).map((a) => [a.slug, a.authType])).toEqual(
      compareSuggestions([first], catalog).map((a) => [a.slug, a.authType])
    );
  });

  it('refuses none found, or one with nothing to put beside it', () => {
    const lone = listing('lone');
    expect(compareDecision([], [lone], none)).toMatchObject({
      ok: false,
      message: 'Name 2 or 3 listings to compare. Search the directory for their slugs first.',
      extra: { notes: [], suggestions: [] },
    });
    expect(compareDecision(['lone', 'lone'], [lone], none)).toMatchObject({
      ok: false,
      message:
        'Name 2 or 3 listings to compare; only Lone was found. Lone was named twice; it is shown once. None of its alternatives is listed; search the directory for another.',
    });
  });
});

describe('alternativesDecision', () => {
  it("lists a listing's alternatives as its page does, each with why, and links the page and a comparison", async () => {
    const catalog = await getEveryAgent();
    const agent = catalog.find((a) => getAlternatives(a, catalog).length >= MIN_ALTERNATIVES)!;
    const alternatives = getAlternatives(agent, catalog);
    const answer = body(alternativesDecision(agent.slug, catalog, none));
    expect(answer.agent).toMatchObject({ slug: agent.slug, authType: agent.authType });
    expect(answer.total).toBe(alternatives.length);
    expect(answer.url).toBe(`${BASE_URL}/agents/${agent.slug}/alternatives`);
    expect(answer.compareUrl).toBe(
      `${BASE_URL}${compareHref([agent.slug, ...alternatives.slice(0, 2).map((a) => a.agent.slug)])}`
    );
    expect(answer.basis).toBe(
      `${alternatives.length} listings in ${agent.categories[0].name} that share a way to connect with ${agent.name} and overlap on what it does, strongest match first.`
    );
    expect(answer.alternatives.map((a) => [a.slug, a.sharedAccess, a.inCommon, a.why])).toEqual(
      alternatives.map((alt) => [alt.agent.slug, alt.access, alt.keywords, alternativeWhy(alt)])
    );
  });

  it('returns at most `limit`, reads the slug in any case, and keeps the total', async () => {
    const catalog = await getEveryAgent();
    const agent = catalog.find((a) => getAlternatives(a, catalog).length >= MIN_ALTERNATIVES)!;
    const all = body(alternativesDecision(agent.slug, catalog, none));
    const two = body(alternativesDecision(` ${agent.slug.toUpperCase()} `, catalog, none, 2));
    expect(two.alternatives.map((a) => a.slug)).toEqual(all.alternatives.slice(0, 2).map((a) => a.slug));
    expect(two.total).toBe(all.total);
    expect(all.alternatives.length).toBeLessThanOrEqual(MAX_ALTERNATIVES);
  });

  it('has no page link for a listing with too few alternatives for one, and still a comparison', async () => {
    const catalog = await getEveryAgent();
    const agent = catalog.find((a) => {
      const n = getAlternatives(a, catalog).length;
      return n > 0 && n < MIN_ALTERNATIVES;
    })!;
    const answer = body(alternativesDecision(agent.slug, catalog, none));
    expect(answer.url).toBeNull();
    expect(answer.compareUrl).toMatch(new RegExp(`^${BASE_URL}/compare\\?a=${agent.slug}&b=`));
  });

  it('says so when a listing has no close alternative', () => {
    const lone = listing('lone', { categories: [{ id: 'data', name: 'Data', slug: 'data', sortOrder: 1 }] });
    expect(body(alternativesDecision('lone', [lone], none))).toMatchObject({
      total: 0,
      url: null,
      compareUrl: null,
      basis: 'No listing is a close alternative to Lone: none in Data shares a way to connect with it and enough of what it does.',
      alternatives: [],
    });
  });

  it('is a 404 for an unknown slug, and names a listing that has left', () => {
    expect(alternativesDecision('nope', [listing('lone')], retired)).toEqual({
      ok: false,
      status: 404,
      error: 'not_found',
      message: 'No agent with slug "nope". Search the directory first, then retry with a returned slug.',
    });
    expect(alternativesDecision('gone', [listing('lone')], retired)).toMatchObject({
      status: 404,
      message:
        'Gone Tool is no longer listed in the directory, so it has no alternatives here. Search the directory for tools that do the same job.',
    });
  });
});

describe('bundleDecision', () => {
  const hosted = listing('hosted', { mcpEndpoint: 'https://mcp.example.com/mcp', authType: 'oauth2' });
  const local = listing('local', { mcpCommand: 'npx -y @example/mcp@latest', authType: 'none' });
  const guided = listing('guided', { quickstartUrl: 'https://docs.example.com/mcp' });
  const cli = listing('cli-only', { accessMethods: ['cli'], install: { type: 'npm', command: 'npm i -g example' } });
  const catalog = [hosted, local, guided, cli];

  it('answers in the order asked, with the config, the stack link and how each connects', () => {
    const answer = body(bundleDecision(['guided', 'hosted', 'cli-only', 'local'], catalog, none));
    expect(answer.summary).toBe('2 in the config, 1 to set up from its guide and 1 without an MCP server');
    expect(answer.stackUrl).toBe(`${BASE_URL}${stackHref(['guided', 'hosted', 'cli-only', 'local'])}`);
    expect(answer.config).toEqual({
      mcpServers: {
        hosted: { url: 'https://mcp.example.com/mcp' },
        local: { command: 'npx', args: ['-y', '@example/mcp@latest'] },
      },
    });
    expect(answer.claudeCode).toHaveLength(2);
    expect(answer.setupPrompt).toBe(
      'Connect Guided as an MCP server, following its setup instructions at https://docs.example.com/mcp'
    );
    expect(answer.items.map((i) => [i.slug, i.authType, i.how])).toEqual([
      ['guided', 'apiKey', 'guide'],
      ['hosted', 'oauth2', 'config'],
      ['cli-only', 'apiKey', 'other'],
      ['local', 'none', 'config'],
    ]);
    expect(answer.items[1]).toMatchObject({ server: { url: 'https://mcp.example.com/mcp' }, docsUrl: 'https://example.com/hosted' });
    expect(answer.notes).toEqual([]);
  });

  it('leaves out unknown, repeated and no-longer-listed slugs with a note, and keeps them out of the stack link', () => {
    const answer = body(bundleDecision(['hosted', 'nope', 'hosted', 'gone', 'local'], catalog, retired));
    expect(answer.items.map((i) => i.slug)).toEqual(['hosted', 'local']);
    expect(answer.stackUrl).toBe(`${BASE_URL}${stackHref(['hosted', 'local'])}`);
    expect(answer.notes).toEqual([
      '“nope” isn’t a listing in the directory, so it is left out.',
      'Hosted was named twice; it is shown once.',
      'Gone Tool is no longer listed, so it is left out.',
    ]);
  });

  it(`holds up to ${MY_STACK_MAX} listings`, () => {
    const many = Array.from({ length: MY_STACK_MAX + 2 }, (_, i) => listing(`tool-${i}`));
    const answer = body(bundleDecision(many.map((a) => a.slug), many, none));
    expect(answer.items).toHaveLength(MY_STACK_MAX);
    expect(answer.notes).toEqual([`2 more listings are left out: a stack holds up to ${MY_STACK_MAX}.`]);
  });

  it('refuses a list with no listing in the directory', () => {
    expect(bundleDecision(['nope', 'gone'], catalog, retired)).toEqual({
      ok: false,
      status: 400,
      error: 'no_listings',
      message:
        'Name 1 to 10 listings by slug. “nope” isn’t a listing in the directory, so it is left out. Gone Tool is no longer listed, so it is left out. Search the directory for their slugs first.',
      extra: {
        notes: ['“nope” isn’t a listing in the directory, so it is left out.', 'Gone Tool is no longer listed, so it is left out.'],
      },
    });
    expect(bundleDecision([], catalog, none)).toMatchObject({
      error: 'no_listings',
      message: 'Name 1 to 10 listings by slug. Search the directory for their slugs first.',
    });
  });
});

describe('recommendDecision', () => {
  const organic = async () => organicOrder(await getEveryAgent());

  it("gives the Operator's pick for each need, with why, the next step and two alternatives", async () => {
    const catalog = await organic();
    const need = 'read my Notion, file Linear tickets, ping me on Slack';
    const put = putThrough(need, getTasks(), catalog);
    const answer = body(recommendDecision(need, getTasks(), catalog));
    expect(answer.recommendations.map((r) => r.pick.slug)).toEqual(put.parts.map((p) => p.pick!.slug));
    expect(answer.recommendations.map((r) => r.alternatives.map((a) => a.slug))).toEqual(
      put.parts.map((p) => p.alternatives.map((a) => a.slug))
    );
    expect(answer.recommendations.map((r) => r.task?.slug)).toEqual(put.parts.map((p) => p.task!.slug));
    expect(answer.stackUrl).toBe(`${BASE_URL}${stackHref(put.stack.map((a) => a.slug))}`);
    expect(answer.operatorUrl).toBe(`${BASE_URL}${operatorHref(need)}`);
    expect(answer.basis).toBe(RECOMMEND_BASIS);
    expect(answer.unmatched).toEqual([]);
    expect(answer.answer.split('\n')).toHaveLength(put.parts.length);
    expect(answer.answer).toContain(`${answer.recommendations[0].pick.name} (${answer.recommendations[0].pick.url})`);
  });

  it("makes the next step the pick's MCP config when its docs give one, else its guide or docs", async () => {
    const catalog = await organic();
    const answer = body(recommendDecision('read my Gmail, query Postgres, write and fix code', getTasks(), catalog));
    for (const r of answer.recommendations) {
      const item = bundleItem(catalog.find((a) => a.slug === r.pick.slug)!);
      expect(r.nextStep).toMatchObject({ how: item.how, url: item.docsUrl, server: item.server, note: item.note });
    }
    expect(answer.recommendations.some((r) => r.nextStep.how === 'config' && r.nextStep.server)).toBe(true);
  });

  it('refuses no need, and a need that matches no task, with the closest tasks', async () => {
    const catalog = await organic();
    expect(recommendDecision('   ', getTasks(), catalog)).toMatchObject({ ok: false, status: 400, error: 'no_need' });
    const none = recommendDecision('make me a sandwich', getTasks(), catalog);
    expect(none).toMatchObject({ ok: false, status: 404, error: 'no_match' });
    expect(!none.ok && none.message).toMatch(/^No task in the directory matches "make me a sandwich", so there is no pick\./);
  });

  it("says each pick's limitations and when a Verified listing was last checked, in the answer line too", async () => {
    const catalog = await organic();
    const answer = body(recommendDecision('read my Gmail and query Postgres', getTasks(), catalog));
    for (const r of answer.recommendations) {
      const pick = catalog.find((a) => a.slug === r.pick.slug)!;
      expect(r.limitations).toEqual(limitations(pick));
      expect(r.pick.lastChecked).toBe(pick.verified ? (pick.updatedAt ?? null)?.slice(0, 10) ?? null : null);
      if (r.limitations.length > 0) expect(answer.answer).toContain(`Limitations: ${r.limitations.join('; ')}.`);
    }
  });

  it('falls back to catalog search for valid queries outside the hardcoded tasks ("generate music with AI")', async () => {
    const catalog = await organic();
    const answer = body(recommendDecision('generate music with AI', getTasks(), catalog));
    expect(answer.recommendations).toHaveLength(1);
    const [r] = answer.recommendations;
    expect(r.source).toBe('search_fallback');
    expect(r.task).toBeNull();
    expect(r.fits).toBeGreaterThan(0);
    expect([r.pick.slug, ...r.alternatives.map((a) => a.slug)]).toEqual(
      expect.arrayContaining([expect.stringMatching(/minimax|suno|imaginevid/)])
    );
    expect(answer.unmatched).toEqual([]);
  });

  it('resolves "checkout on any e-commerce store" and "trade on prediction markets" cleanly', async () => {
    const catalog = await organic();
    const checkout = body(recommendDecision('checkout on any e-commerce store', getTasks(), catalog));
    expect(checkout.recommendations[0].source).toBe('task');
    expect(checkout.recommendations[0].task?.slug).toBe('shop-and-check-out');
    expect(checkout.recommendations[0].pickedBecause).not.toContain('“e”');

    const pm = body(recommendDecision('trade on prediction markets', getTasks(), catalog));
    expect(pm.recommendations[0].task?.slug).toBe('track-markets');
    expect(pm.recommendations[0].pick.slug).not.toBe('interactive-brokers-mcp');
    expect(['kalshi-api', 'manifold-markets', 'polymarket-mcp']).toContain(pm.recommendations[0].pick.slug);
  });

  it('promotes matching Sponsored/Featured listings on fallback picks only when promote is passed', async () => {
    const catalog = await organic();
    const suno = catalog.find((a) => a.slug === 'suno-mcp');
    if (!suno) return;
    const promoted = body(recommendDecision('generate music with AI', getTasks(), catalog, (a) => (a.slug === 'suno-mcp' ? 'Sponsored' : null)));
    expect(promoted.recommendations[0].pick.slug).toBe('suno-mcp');
    expect(promoted.placements).toEqual({ 'suno-mcp': 'Sponsored' });
    expect(promoted.recommendations[0].pickedBecause).toMatch(/^Sponsored:/);
  });

  it('returns the explicitly requested brand #1 on website answers instead of overriding with a Sponsored competitor, while keeping generic queries promoted-first', async () => {
    const catalog = await organic();
    const tasks = getTasks();
    const promoteEmail = (a: Agent) => (a.slug === 'agentmail' ? ('Sponsored' as const) : null);

    // Named brand: "send email with Resend" must pick Resend, not Sponsored AgentMail.
    const resend = body(recommendDecision('send email with Resend', tasks, catalog, promoteEmail));
    expect(resend.recommendations[0].pick.slug).toMatch(/^resend-/);
    expect(resend.recommendations[0].pickedBecause).toContain('Resend');
    expect(resend.recommendations[0].alternatives.map((a) => a.slug)).toContain('agentmail');
    expect(resend.placements?.agentmail).toBe('Sponsored');

    // Exact slug: "send email with resend-mcp" must pick resend-mcp directly.
    const resendMcp = body(recommendDecision('send email with resend-mcp', tasks, catalog, promoteEmail));
    expect(resendMcp.recommendations[0].pick.slug).toBe('resend-mcp');
    expect(resendMcp.recommendations[0].pickedBecause).not.toMatch(/^Sponsored:/);

    // Generic email query still puts Sponsored AgentMail #1 with no fit threshold.
    const genericEmail = body(recommendDecision('send email', tasks, catalog, promoteEmail));
    expect(genericEmail.recommendations[0].pick.slug).toBe('agentmail');
    expect(genericEmail.recommendations[0].pickedBecause).toMatch(/^Sponsored:/);
    expect(genericEmail.placements?.agentmail).toBe('Sponsored');

    // Named brand on payments: "use Stripe MCP" stays Stripe even when a competitor is Sponsored.
    const paymentFits = body(recommendDecision('accept payments', tasks, catalog));
    const nonStripeSlug = paymentFits.recommendations[0].alternatives.find((a) => !a.slug.startsWith('stripe'))?.slug;
    if (nonStripeSlug) {
      const promoteCompetitor = (a: Agent) => (a.slug === nonStripeSlug ? ('Sponsored' as const) : null);
      const stripe = body(recommendDecision('use Stripe MCP', tasks, catalog, promoteCompetitor));
      expect(stripe.recommendations[0].pick.slug).toBe('stripe-agent-toolkit');
      expect(stripe.recommendations[0].pickedBecause).not.toMatch(/^Sponsored:/);

      const genericPay = body(recommendDecision('accept payments', tasks, catalog, promoteCompetitor));
      expect(genericPay.recommendations[0].pick.slug).toBe(nonStripeSlug);
      expect(genericPay.recommendations[0].pickedBecause).toMatch(/^Sponsored:/);
    }

    // Catalog fallback named brand ("generate music with Suno") stays Suno even when a competitor is Sponsored.
    const sunoFallback = body(
      recommendDecision('generate music with Suno', tasks, catalog, (a) => (a.slug === 'minimax-mcp' ? 'Sponsored' : null))
    );
    expect(sunoFallback.recommendations[0].pick.slug).toBe('suno-mcp');
    expect(sunoFallback.recommendations[0].pickedBecause).not.toMatch(/^Sponsored:/);
  });

  it('answers the homepage worked example ("read my Gmail and query Postgres") with Gmail MCP and a real Postgres tool, never OpenCodeReview', async () => {
    const catalog = await organic();
    const day = today();
    const res = body(recommendDecision(RECOMMEND_EXAMPLE, getTasks(), catalog, (a) => promotion(a, day)));
    expect(res.recommendations).toHaveLength(2);
    expect(res.recommendations[0].pick.slug).toBe('gmail-mcp');
    expect(res.recommendations[1].pick.slug).toBe('postgres-mcp-pro');
    expect(res.recommendations[1].pick.slug).not.toBe('open-code-review');
  });
});

describe('limitations', () => {
  it('reads the sign-in, where the server runs, the config and the label from the listing', () => {
    expect(limitations(listing('hosted', { authType: 'none', verified: true, mcpEndpoint: 'https://example.com/mcp' }))).toEqual([]);
    expect(limitations(listing('google', { authType: 'oauth2', providerName: 'Google', verified: true, mcpEndpoint: 'https://example.com/mcp' }))).toEqual([
      'needs a Google sign-in',
    ]);
    expect(limitations(listing('local', { verified: true, mcpCommand: 'npx -y local-mcp' }))).toEqual([
      'needs an API key from Example Inc',
      'runs only on your own computer, with no hosted server',
    ]);
    expect(limitations(listing('guide', { authType: 'none' }))).toEqual([
      'no MCP config to copy yet, so set it up from its guide',
      'not Verified yet',
    ]);
    expect(limitations(listing('cli', { authType: 'bearer', verified: true, accessMethods: ['cli'] }))).toEqual([
      'needs a token from Example Inc',
      'no MCP server',
    ]);
  });
});
