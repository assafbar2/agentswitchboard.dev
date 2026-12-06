/**
 * Sponsor inquiry intake for /advertise:
 *
 *   POST /api/sponsor-inquiry
 *     { listing, email, tier, target?, note?, website? }
 *   → 202 { status: "received", message }
 *   → 400 { error: "invalid_request", message }
 *   → 429 { status: "rate_limited", message }  with Retry-After
 *   → 502 / 503 { error: "delivery_failed" | "unavailable", message }
 *
 * Website intake route only (same-origin, no CORS wildcard, never cached,
 * never indexed). Delivers privately to the maintainer for manual approval.
 */

import { logConsumer } from '@/lib/log';
import { crossOriginForbidden, isCrossOriginRequest } from '@/lib/origin-guard';
import { restRateLimit } from '@/lib/rest-rate-limit';
import { sponsorInquirySchema, submitSponsorInquiry } from '@/lib/sponsor-inquiry';

const MAX_BODY_BYTES = 8 * 1024;

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
};

function reply(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body, null, 2), { status, headers: { ...HEADERS, ...extra } });
}

function invalid(message: string): Response {
  return reply({ error: 'invalid_request', message }, 400);
}

export async function POST(req: Request): Promise<Response> {
  if (isCrossOriginRequest(req)) return crossOriginForbidden();
  const limited = restRateLimit('/api/sponsor-inquiry', req);
  if (limited) return limited;
  logConsumer('/api/sponsor-inquiry', req);

  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return invalid(`The body is over ${MAX_BODY_BYTES} bytes.`);
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return invalid('Send a JSON body with listing, email, and tier.');
  }

  const parsed = sponsorInquirySchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') || 'body';
    return invalid(`${field}: ${issue?.message ?? 'invalid'}.`);
  }

  const outcome = await submitSponsorInquiry(parsed.data, req.headers);
  if (outcome.status === 'rate_limited') {
    return reply({ status: outcome.status, message: outcome.message }, 429, {
      'Retry-After': String(outcome.retryAfterSeconds),
    });
  }
  if (outcome.status === 'unavailable') {
    return reply({ error: 'unavailable', message: outcome.message }, 503);
  }
  if (outcome.status === 'failed') {
    return reply({ error: 'delivery_failed', message: outcome.message }, 502);
  }
  return reply({ status: outcome.status, message: outcome.message }, 202);
}
