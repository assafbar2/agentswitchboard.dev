/**
 * The Operator: a request in the visitor's own words, put through to a
 * stack with a tool for each part. lib/request-parts.ts finds the parts and
 * the task each names. Among the listings that fit a part's task
 * (lib/search.ts taskMatches), those that mention the part's telling words
 * come first: words that some of the fits mention but not most, such as a
 * product's name ("Notion", "Linear"), or that most mention but few in their
 * names ("GitHub"), when only those count. Words that say what to do ("read",
 * "file") and the task's own words (the lowercase ones in its label) never
 * tell, nor do the second halves of "agent-first" or "AI-native", where the
 * first half then tells: "an agent-first mailbox" picks a tool named for
 * agents. A mention in a listing's name or its provider's counts twice one in
 * its description, which counts twice one in its tags or skill names; among
 * equals, Official listings come first, then the task's own order. An access
 * method ("a Postgres MCP") or "official" in the part then narrows the pick,
 * unless no tool left has it. No model: the same request always gets the
 * same stack.
 */

import { accessAlias, keywordMatcher, taskMatches } from './search';
import { REQUEST_FILLER, requestParts } from './request-parts';
import { ownWords, rankTasks, sameWord, TASK_MATCH_MIN, wordsOf } from './task-match';
import { whyItFits, type Task } from './tasks';
import type { Agent } from './types';
import { joinList } from './utils';

/** Fits offered after a part's pick. */
export const OPERATOR_ALTERNATIVES = 2;

/** Words that say what to do with a tool rather than which tool: they never re-rank. */
export const DOING = new Set([
  'read', 'write', 'file', 'ping', 'send', 'post', 'put', 'make', 'open', 'find', 'get', 'use', 'run',
  'build', 'generate', 'manage', 'track', 'take', 'give', 'store', 'save', 'keep', 'check', 'set', 'add',
  'turn', 'answer', 'book', 'fix', 'test', 'watch', 'tell', 'show', 'update', 'edit', 'list', 'ask',
  'connect', 'sync', 'move', 'share', 'handle', 'go', 'see', 'look', 'let', 'work', 'start', 'stop', 'up',
  'fill',
]);

/** Words for any listing, which name no product: "a Postgres service" names Postgres. */
const GENERIC = new Set(['app', 'apps', 'service', 'services', 'platform', 'platforms']);

/** Second halves of "agent-first", "AI-native", "LLM-friendly": how a tool is built, not which it is. */
const BUILT = new Set(['first', 'native', 'friendly', 'ready', 'powered', 'based', 'centric']);
/** Who a tool can be built for, as in "agent-first": these then tell, though alone they are filler. */
const BUILT_FOR = new Set(['agent', 'agents', 'ai', 'llm', 'llms']);

/** Generic trailing suffixes stripped from a listing's name to extract its core product/brand name. */
const NAME_SUFFIX =
  /(?:\s+(?:mcp\s+server|mcp|api|cli|sdk|agent\s+toolkit|agent|server|plugin|extension|toolkit|tool|bot))+$/i;

/** Generic domain/platform words that never identify a specific brand on their own. */
const NON_BRAND_WORDS = new Set([
  'ai', 'agent', 'agents', 'llm', 'llms', 'mcp', 'api', 'cli', 'sdk',
  'server', 'servers', 'tool', 'tools', 'toolkit', 'plugin', 'plugins',
  'extension', 'extensions', 'bot', 'bots', 'app', 'apps', 'service', 'services',
  'platform', 'platforms', 'cloud', 'web', 'code', 'data', 'search', 'mail',
  'email', 'inbox', 'inboxes', 'mailbox', 'chat', 'voice', 'audio', 'video',
  'image', 'images', 'music', 'doc', 'docs', 'document', 'documents', 'pdf',
  'file', 'files', 'database', 'databases', 'sql', 'browser', 'payment', 'payments',
  'calendar', 'task', 'tasks', 'memory', 'sandbox', 'official', 'free', 'open',
  'source', 'pro', 'plus', 'remote', 'local', 'hosted', 'dev', 'studio', 'hub',
]);

const normalizeName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function containsWholePhrase(haystack: string, needle: string): boolean {
  const h = ` ${normalizeName(haystack)} `;
  const n = ` ${normalizeName(needle)} `;
  return n.length > 2 && h.includes(n);
}

function isDistinctBrand(candidate: string, own: readonly string[]): boolean {
  const normalized = normalizeName(candidate);
  if (normalized.length < 2) return false;
  const meaningful = wordsOf(normalized).filter(
    (t) =>
      t.length >= 2 &&
      !REQUEST_FILLER.has(t) &&
      !DOING.has(t) &&
      !GENERIC.has(t) &&
      !BUILT.has(t) &&
      !NON_BRAND_WORDS.has(t) &&
      !accessAlias(t) &&
      !own.some((w) => sameWord(w, t))
  );
  return meaningful.length > 0;
}

/** True when `text` contains `agent`'s exact name or slug as a whole phrase (excluding generic-only names). */
export function isExactNamedListing(text: string, agent: Agent, task?: Task | null): boolean {
  const own = task ? ownWords(task) : [];
  for (const cand of [agent.slug, agent.name]) {
    if (isDistinctBrand(cand, own) && containsWholePhrase(text, cand)) return true;
  }
  return false;
}

/**
 * True when `text` explicitly names `agent` — by exact slug/name, its core name
 * without generic access suffixes (e.g. "Resend" for "Resend MCP", "Stripe" for
 * "Stripe Agent Toolkit"), or its brand provider name when the listing is named
 * after that brand (e.g. "Resend" for "Resend Inboxes"). Generic task/domain
 * words never match.
 */
export function isExplicitlyNamed(text: string, agent: Agent, task?: Task | null): boolean {
  if (isExactNamedListing(text, agent, task)) return true;
  const own = task ? ownWords(task) : [];
  const nameNorm = normalizeName(agent.name);
  const candidates = new Set<string>();
  const core = agent.name.replace(NAME_SUFFIX, '').trim();
  if (core) candidates.add(core);
  for (const provider of [agent.providerName, agent.officialVendor?.name]) {
    if (provider && containsWholePhrase(nameNorm, provider)) candidates.add(provider);
  }
  for (const cand of candidates) {
    if (isDistinctBrand(cand, own) && containsWholePhrase(text, cand)) return true;
  }
  return false;
}

export interface OperatorPart {
  /** The visitor's words for it. */
  text: string;
  task: Task | null;
  /** For a part without a task: the tasks it comes closest to, closest first. */
  nearest: Task[];
  /** Listings that fit the task. */
  fits: number;
  pick: Agent | null;
  alternatives: Agent[];
  /** What the part names that its pick mentions, as typed, words typed next to each other as one: "Notion", "pull requests". */
  named: string[];
  /** What the part asks for that its pick has: "has a CLI", "is Official". */
  met: string[];
  /** What the part asks for that no listing for its task has, so the pick goes without it: "No tool for this task has a CLI." */
  unmet: string[];
  /** Why the pick fits the task, from its skills (lib/tasks.ts whyItFits). */
  why: string | null;
  /** The pick was placed first by `promote` (see putThrough), not by its fit. */
  promoted?: boolean;
}

export interface Operator {
  /** The request as read (lib/request-parts.ts cleanRequest). */
  request: string;
  parts: OperatorPart[];
  /** Each part's pick, once, in the parts' order. */
  stack: Agent[];
  /** Parts left out past PARTS_MAX. */
  extra: number;
  /** True when the request was cut at REQUEST_MAX characters. */
  cut: boolean;
}

const WORD = new RegExp('[\\p{L}\\p{N}]+', 'gu');

interface Telling {
  word: string;
  /** As typed. */
  typed: string;
  /** Its place among the part's words. */
  at: number;
}

/** A part's words that can tell its task's fits apart, in the order typed. */
function tellingWords(text: string, task: Task): Telling[] {
  const own = ownWords(task);
  const seen = new Map<string, Telling>();
  const tokens = text.match(WORD) ?? [];
  tokens.forEach((token, at) => {
    // "agent" is filler ("I need an agent to…") but not in "agent-first": built for agents.
    const builtFor = BUILT.has(tokens[at + 1]?.toLowerCase()) && BUILT_FOR.has(token.toLowerCase());
    const [word] = builtFor ? [token.toLowerCase().replace(/s$/, '')] : wordsOf(token);
    if (word && !seen.has(word)) seen.set(word, { word, typed: token, at });
  });
  return [...seen.values()].filter(
    ({ word }) =>
      (word.length > 1 || word === 'x') &&
      !REQUEST_FILLER.has(word) &&
      !DOING.has(word) &&
      !GENERIC.has(word) &&
      !BUILT.has(word) &&
      !accessAlias(word) &&
      word !== 'official' &&
      !own.some((w) => sameWord(w, word))
  );
}

/** The words as typed, those typed next to each other as one phrase: "pull requests". */
function phrases(words: Telling[]): string[] {
  const out: string[] = [];
  words.forEach(({ typed, at }, i) => {
    if (i > 0 && at === words[i - 1].at + 1) out[out.length - 1] += ` ${typed}`;
    else out.push(typed);
  });
  return out;
}

/** 4 when the listing's name or provider has the word, 2 its description or categories, 1 its tags or skill names, else 0. */
function mentions(agent: Agent, matcher: ReturnType<typeof keywordMatcher>): number {
  const lower = (s: unknown) => (typeof s === 'string' ? s.toLowerCase() : '');
  if ([agent.name, agent.providerName].some((t) => matcher.anywhere(lower(t), true))) return 4;
  const categories = (agent.categories ?? []).flatMap((c) => [c.name, c.slug]);
  if ([agent.description, ...categories].some((t) => matcher.anywhere(lower(t)))) return 2;
  const skills = (agent.skills ?? []).filter((s) => s && typeof s === 'object').map((s) => s.name);
  return [...(agent.tags ?? []), ...skills].some((t) => matcher.anywhere(lower(t))) ? 1 : 0;
}

/** `fits` with those that mention the telling words first (rarer words counting more), and what of them their first one mentions. */
function rankFits(fits: Agent[], words: Telling[]) {
  const levels = words.map(({ word }) => {
    const matcher = keywordMatcher(word);
    return fits.map((agent) => mentions(agent, matcher));
  });
  // A word tells from the weakest mention that at most half of the fits reach.
  // Rarer telling words (e.g. "prediction" among trading tools) carry more weight than common ones.
  const telling = levels.flatMap((row, i) => {
    const floor = [1, 2, 4].find((level) => {
      const reach = row.filter((l) => l >= level).length;
      return reach > 0 && reach <= fits.length / 2;
    });
    if (floor === undefined) return [];
    const reach = row.filter((l) => l >= floor).length;
    const weight = Math.round((1 + Math.log2(fits.length / reach)) * 100);
    return [{ i, floor, weight }];
  });
  const counted = ({ i, floor, weight }: { i: number; floor: number; weight: number }, j: number) =>
    levels[i][j] >= floor ? levels[i][j] * weight : 0;
  const matched = fits.map((_, j) => telling.filter((t) => counted(t, j) > 0).length);
  const score = fits.map((_, j) => telling.reduce((sum, t) => sum + counted(t, j), 0));
  const official = (j: number) => (score[j] > 0 && fits[j].official ? 1 : 0);
  const order = fits
    .map((_, j) => j)
    .sort((x, y) => matched[y] - matched[x] || score[y] - score[x] || official(y) - official(x) || x - y);
  return {
    ranked: order.map((j) => fits[j]),
    /** How many of `ranked`, from the first, mention a telling word. */
    mentioning: score.filter((s) => s > 0).length,
    namedBy: (agent: Agent) => {
      const j = fits.indexOf(agent);
      return phrases(telling.filter((t) => counted(t, j) > 0).map((t) => words[t.i]));
    },
  };
}

/**
 * When multiple tasks tie on keyword/label score (>= TASK_MATCH_MIN), pick a
 * winner if one task's fits match the part's words markedly more densely
 * (e.g. "checkout on any e-commerce store" favors shop-and-check-out over
 * take-payments). Genuinely close ties stay null so callers can disambiguate.
 */
function breakTaskTie(words: string, tasks: Task[], catalog: Agent[]): Task | null {
  const ranked = rankTasks(words, tasks);
  const topScore = ranked[0]?.score ?? 0;
  if (topScore < TASK_MATCH_MIN) return null;
  const tied = ranked.filter((r) => r.score === topScore).map((r) => r.task);
  if (tied.length < 2) return null;

  const terms = [...new Set(wordsOf(words).filter((w) => !REQUEST_FILLER.has(w) && !accessAlias(w) && w !== 'official' && w.length >= 2))];
  if (terms.length === 0) return null;
  const matchers = terms.map(keywordMatcher);

  const scored = tied
    .map((task) => {
      const fits = taskMatches(catalog, task);
      if (fits.length === 0) return { task, score: 0 };
      const density =
        matchers.reduce((sum, m) => sum + fits.filter((a) => mentions(a, m) > 0).length / fits.length, 0) /
        matchers.length;
      return { task, score: density };
    })
    .sort((a, b) => b.score - a.score);

  const [first, second] = scored;
  return first && first.score > 0 && (!second || first.score >= second.score * 1.35) ? first.task : null;
}

/** An access method as a sentence names it. */
const AN: Record<string, string> = { api: 'an API', mcp: 'an MCP server', cli: 'a CLI', 'browser-extension': 'a browser extension' };

/** What a part asks of its tool besides the task: an access method ("an mcp") or "official". */
export interface Ask {
  keeps: (agent: Agent) => boolean;
  /** "has a CLI" */
  has: string;
}

export function asksOf(words: string[]): Ask[] {
  const asks: Ask[] = [...new Set(words.flatMap((w) => accessAlias(w) ?? []))].map((method) => ({
    keeps: (agent) => (agent.accessMethods ?? []).includes(method),
    has: `has ${AN[method]}`,
  }));
  if (words.includes('official')) asks.push({ keeps: (agent) => !!agent.official, has: 'is Official' });
  return asks;
}

/**
 * `fits` narrowed by each ask in turn. An ask that none of them passes is
 * left out, and `unmet` says so, "as well" when `fits` or an earlier ask
 * already left some of the task's tools out.
 */
export function narrowed(
  fits: Agent[],
  asks: Ask[],
  unmet: string[],
  already: boolean,
  subject = 'for this task'
): { kept: Agent[]; met: Ask[] } {
  const met: Ask[] = [];
  let kept = fits;
  for (const ask of asks) {
    const left = kept.filter(ask.keeps);
    if (left.length === 0) {
      unmet.push(`No tool ${subject} ${ask.has}${already || met.length > 0 ? ' as well' : ''}.`);
      continue;
    }
    kept = left;
    met.push(ask);
  }
  return { kept, met };
}

/**
 * The request put through: each part with its task, pick and alternatives,
 * and the stack of picks. A pick mentions what its part names when one of
 * the task's tools does, then has what the part asks for that those can
 * have; the alternatives come from all of the task's tools. With `promote`
 * (the website's homepage box, lib/promoted.ts), the task's tools it marks
 * that have what the part asks for go first, ahead of that pick; without it,
 * as for assistants and the Operator, the order is organic.
 */
export function putThrough(
  raw: unknown,
  tasks: Task[],
  catalog: Agent[],
  promote?: (agent: Agent) => boolean
): Operator {
  const { text, parts, extra, cut } = requestParts(raw, tasks);
  const stack: Agent[] = [];

  const put = parts.map(({ text: words, task: matchedTask, nearest }): OperatorPart => {
    const task = matchedTask ?? breakTaskTie(words, tasks, catalog);
    const none = { text: words, task, nearest: task ? [] : nearest, fits: 0, pick: null, alternatives: [], named: [], met: [], unmet: [], why: null };
    if (!task) return none;
    const all = taskMatches(catalog, task);
    if (all.length === 0) return none;
    const { ranked, mentioning, namedBy } = rankFits(all, tellingWords(words, task));
    const unmet: string[] = [];
    const named = mentioning > 0 ? ranked.slice(0, mentioning) : ranked;
    const { kept, met } = narrowed(named, asksOf(wordsOf(words)), unmet, named.length < ranked.length);
    const has = (a: Agent) => met.every((ask) => ask.keeps(a));
    if (!promote) {
      const order = [...new Set([kept[0], ...ranked.filter(has)])];
      const pick = order[0];
      if (!stack.includes(pick)) stack.push(pick);
      return {
        text: words,
        task,
        nearest: [],
        fits: all.length,
        pick,
        alternatives: order.slice(1, 1 + OPERATOR_ALTERNATIVES),
        named: namedBy(pick),
        met: met.map((ask) => ask.has),
        unmet,
        why: whyItFits(pick, task),
        promoted: false,
      };
    }

    const placed = ranked.filter((a) => promote(a) && has(a));
    // When the visitor explicitly names a matching listing/brand (e.g. "send email with Resend"
    // or "use Stripe MCP"), keep that listing as #1 instead of overriding it with an unrelated
    // promoted competitor. Generic task queries stay promoted-first with no fit threshold.
    const exactMatch = kept.find((a) => isExactNamedListing(words, a, task));
    const namedPick = exactMatch ?? (kept[0] && isExplicitlyNamed(words, kept[0], task) ? kept[0] : null);
    const promotedLead = namedPick
      ? placed.filter((a) => (exactMatch ? isExactNamedListing(words, a, task) : isExplicitlyNamed(words, a, task)))
      : placed;
    const promotedRest = namedPick ? placed.filter((a) => !promotedLead.includes(a)) : [];
    const primary = namedPick ?? kept[0];
    const order = [...new Set([...promotedLead, primary, ...promotedRest, ...ranked.filter(has)])];
    const pick = order[0];
    const promoted = promotedLead.includes(pick) && !(namedPick !== null && pick === primary);
    if (!stack.includes(pick)) stack.push(pick);
    return {
      text: words,
      task,
      nearest: [],
      fits: all.length,
      pick,
      alternatives: order.slice(1, 1 + OPERATOR_ALTERNATIVES),
      named: namedBy(pick),
      met: met.map((ask) => ask.has),
      unmet,
      why: whyItFits(pick, task),
      promoted,
    };
  });

  return { request: text, parts: put, stack, extra, cut };
}

/** Why a part's pick is first, in a sentence: "Picked because it mentions “Postgres” and has a CLI." */
export function pickedBecause(part: Pick<OperatorPart, 'named' | 'met'>): string {
  const because = [...(part.named.length > 0 ? [`mentions ${joinList(part.named.map((n) => `“${n}”`))}`] : []), ...part.met];
  return because.length > 0
    ? `Picked because it ${joinList(because)}.`
    : 'The task’s best fit. Name a product, or ask for an MCP, a CLI or Official, to pick another.';
}
