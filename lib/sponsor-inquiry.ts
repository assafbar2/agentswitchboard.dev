/**
 * Sponsor inquiry intake for /advertise (POST /api/sponsor-inquiry).
 *
 * Replaces the bare mailto: link with a validated, rate-limited intake form
 * while keeping the exact same manual review gate: nothing is published or
 * billed automatically. Valid inquiries are delivered privately to the
 * maintainer's AgentMail inbox (using AGENTMAIL_API_KEY, the same existing
 * integration lib/submission.ts uses) and recorded as a privacy-safe
 * `asb_lead` line without the sender's email address.
 */

import { z } from 'zod';
import { logLead } from './leads';
import { clientIp, fixedWindowLimiter, type RateLimiter } from './rate-limit';
import {
  SPONSOR_EMAIL,
  SPONSOR_PACKAGE_IDS,
  SPONSOR_PACKAGES,
  type SponsorPackageId,
} from './sponsor-packages';

export { SPONSOR_EMAIL, SPONSOR_PACKAGE_IDS, SPONSOR_PACKAGES, type SponsorPackageId };

const AGENTMAIL_SEND_URL =
  'https://api.agentmail.to/v0/inboxes/barnir%40agentmail.to/messages/send';
const SEND_TIMEOUT_MS = 8000;

export const SPONSOR_INQUIRY_LIMITS = {
  perIpPerHour: 5,
  perInstancePerDay: 100,
} as const;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const limiters = {
  ip: fixedWindowLimiter({ limit: SPONSOR_INQUIRY_LIMITS.perIpPerHour, windowMs: HOUR }),
  instance: fixedWindowLimiter({ limit: SPONSOR_INQUIRY_LIMITS.perInstancePerDay, windowMs: DAY }),
};

const PLACEHOLDER_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'localhost',
]);

export function isPlaceholderEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return (
    PLACEHOLDER_EMAIL_DOMAINS.has(domain) ||
    domain.endsWith('.invalid') ||
    domain.endsWith('.localhost')
  );
}

export const sponsorInquirySchema = z
  .object({
    listing: z
      .string()
      .trim()
      .min(2, 'Enter your company or listing name (at least 2 characters)')
      .max(200, 'Keep the company or listing name under 200 characters'),
    email: z
      .string()
      .trim()
      .max(254, 'Email address is too long')
      .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid work email address')
      .refine((value) => !isPlaceholderEmail(value), 'Enter a real work email address'),
    tier: z.enum(SPONSOR_PACKAGE_IDS),
    target: z.string().trim().max(120, 'Keep target task or category under 120 characters').optional(),
    note: z.string().trim().max(1000, 'Keep your note under 1000 characters').optional(),
    /** Honeypot field — real visitors never fill this in. */
    website: z.string().max(200).optional(),
  })
  .strict();

export type SponsorInquiryInput = z.infer<typeof sponsorInquirySchema>;

export type SponsorInquiryOutcome =
  | { status: 'received'; message: string }
  | { status: 'rate_limited'; message: string; retryAfterSeconds: number }
  | { status: 'unavailable'; message: string }
  | { status: 'failed'; message: string };

const RECEIVED_MESSAGE =
  'Request received. The maintainer reviews every sponsor request manually and will reply to your work email with availability and a Stripe payment link if approved.';

type HeaderSource = Headers | Record<string, string | string[] | undefined>;

function cleanSubject(value: string): string {
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export async function submitSponsorInquiry(
  input: SponsorInquiryInput,
  headers: HeaderSource,
  deps: {
    limits?: { ip: RateLimiter; instance: RateLimiter };
    log?: typeof logLead;
    fetchImpl?: typeof fetch;
    apiKey?: string;
  } = {}
): Promise<SponsorInquiryOutcome> {
  // Honeypot: silently succeed without consuming delivery or logging a lead.
  if (input.website?.trim()) {
    return { status: 'received', message: RECEIVED_MESSAGE };
  }

  const limits = deps.limits ?? limiters;
  const log = deps.log ?? logLead;
  const fetchImpl = deps.fetchImpl ?? fetch;

  for (const [key, limiter] of [
    [clientIp(headers), limits.ip],
    ['all', limits.instance],
  ] as const) {
    const taken = limiter.take(key);
    if (!taken.ok) {
      return {
        status: 'rate_limited',
        message: `Too many requests right now. Try again in about ${Math.ceil(taken.retryAfterSeconds / 60)} minutes, or email ${SPONSOR_EMAIL}.`,
        retryAfterSeconds: taken.retryAfterSeconds,
      };
    }
  }

  const key = deps.apiKey !== undefined ? deps.apiKey : process.env.AGENTMAIL_API_KEY;
  if (!key) {
    return {
      status: 'unavailable',
      message: `Sponsor intake is briefly offline — email ${SPONSOR_EMAIL} directly instead.`,
    };
  }

  const pkg = SPONSOR_PACKAGES.find((p) => p.id === input.tier);
  const pkgLabel = pkg ? `${pkg.name} (${pkg.price})` : input.tier;
  const subject = `Sponsor inquiry (${pkgLabel}): ${cleanSubject(input.listing)}`;
  const lines = [
    'New Sponsored slot request from /advertise.',
    '',
    `Company / listing: ${input.listing}`,
    `Work email: ${input.email}`,
    `Package: ${pkgLabel}`,
    ...(input.target ? [`Target task / category: ${input.target}`] : []),
    ...(input.note ? ['', 'Note:', input.note] : []),
    '',
    'Manual review reminder: verify listing quality/Verified checks before approving and sending a Stripe payment link.',
  ];

  try {
    const res = await fetchImpl(AGENTMAIL_SEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: [SPONSOR_EMAIL], subject, text: lines.join('\n') }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[sponsor-inquiry] delivery failed: HTTP ${res.status}`);
      return {
        status: 'failed',
        message: `Could not send your request right now — email ${SPONSOR_EMAIL} directly instead.`,
      };
    }
  } catch (err) {
    console.error(
      `[sponsor-inquiry] delivery failed: ${err instanceof Error ? err.name : 'unknown error'}`
    );
    return {
      status: 'failed',
      message: `Could not send your request right now — email ${SPONSOR_EMAIL} directly instead.`,
    };
  }

  // Record a privacy-safe structured lead (never include the sender's email or free-text note).
  log('sponsor_inquiry', 'site', headers, {
    listing: input.listing,
    tier: input.tier,
    target: input.target || undefined,
  });

  return { status: 'received', message: RECEIVED_MESSAGE };
}
