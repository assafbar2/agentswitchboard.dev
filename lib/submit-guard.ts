import { getEveryAgent } from './catalog';
import { findListed, normalizeUrl } from './mcp-submit';
import { clientIp, fixedWindowLimiter, type RateLimiter } from './rate-limit';
import type { Agent } from './types';

export const SUBMIT_FORM_LIMITS = {
  perIpPerHour: 5,
  perUrlPerDay: 1,
  perInstancePerDay: 60,
} as const;

export const MIN_SUBMIT_ELAPSED_MS = 1500;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const URL_PATTERN = /https?:\/\/[^\s<>)"'`]+/i;
const TRAILING_PUNCTUATION = /[.,;:!?)]+$/;

function createLimiters() {
  return {
    ip: fixedWindowLimiter({ limit: SUBMIT_FORM_LIMITS.perIpPerHour, windowMs: HOUR }),
    url: fixedWindowLimiter({ limit: SUBMIT_FORM_LIMITS.perUrlPerDay, windowMs: DAY }),
    instance: fixedWindowLimiter({ limit: SUBMIT_FORM_LIMITS.perInstancePerDay, windowMs: DAY }),
  };
}

let limiters = createLimiters();

export function resetSubmitFormLimiters(): void {
  limiters = createLimiters();
}

export function extractSubmissionUrl(text: string): string | null {
  const match = URL_PATTERN.exec(text);
  if (!match) return null;
  const candidate = match[0].replace(TRAILING_PUNCTUATION, '');
  return normalizeUrl(candidate) ? candidate : null;
}

export function isTooFastSubmission(loadedAtRaw: string, now = Date.now()): boolean {
  const trimmed = loadedAtRaw.trim();
  if (!trimmed) return false;
  const loadedAt = Number(trimmed);
  if (!Number.isFinite(loadedAt) || loadedAt <= 0) return false;
  const elapsed = now - loadedAt;
  return elapsed >= 0 && elapsed < MIN_SUBMIT_ELAPSED_MS;
}

export type SubmitGuardOutcome =
  | { ok: true; url: string }
  | { ok: false; kind: 'silent_drop' }
  | { ok: false; kind: 'error'; message: string };

export async function guardWebSubmission(
  input: {
    ask: string;
    useIt: string;
    website: string;
    loadedAt: string;
  },
  headers: Headers | Record<string, string | string[] | undefined>,
  deps: {
    agents?: () => Promise<Agent[]>;
    limits?: { ip: RateLimiter; url: RateLimiter; instance: RateLimiter };
    now?: number;
  } = {}
): Promise<SubmitGuardOutcome> {
  if (input.website.trim()) {
    return { ok: false, kind: 'silent_drop' };
  }

  if (isTooFastSubmission(input.loadedAt, deps.now)) {
    return { ok: false, kind: 'silent_drop' };
  }

  const url = extractSubmissionUrl(`${input.ask}\n${input.useIt}`);
  if (!url) {
    return {
      ok: false,
      kind: 'error',
      message: 'Include a link to the agent, docs, or GitHub repo (https://...).',
    };
  }

  const agents = await (deps.agents ?? getEveryAgent)();
  const listed = findListed(agents, url);
  if (listed) {
    return {
      ok: false,
      kind: 'error',
      message: `${listed.name} is already listed at agentswitchboard.dev/agents/${listed.slug}. To request an update, open a pull request or email barnir@agentmail.to.`,
    };
  }

  const activeLimits = deps.limits ?? limiters;
  const normalizedUrl = normalizeUrl(url);
  for (const [key, limiter] of [
    [clientIp(headers), activeLimits.ip],
    [normalizedUrl, activeLimits.url],
    ['all', activeLimits.instance],
  ] as const) {
    const taken = limiter.take(key, deps.now);
    if (!taken.ok) {
      return {
        ok: false,
        kind: 'error',
        message: `Too many submissions right now. Try again in about ${Math.ceil(taken.retryAfterSeconds / 60)} minutes.`,
      };
    }
  }

  return { ok: true, url };
}
