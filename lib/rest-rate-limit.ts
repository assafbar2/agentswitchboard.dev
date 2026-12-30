import { timingSafeEqual } from 'node:crypto';
import { isOwnTestTraffic, logConsumer } from './log';
import { CORS_GET } from './public-api';
import { clientIp, fixedWindowLimiter } from './rate-limit';

export const REST_REQUESTS_PER_MINUTE = 110;
/**
 * Our own e2e suite and audit scripts run several workers from one IP. They get
 * a separate, larger window ONLY when authenticated with ASB_E2E_TOKEN (or on
 * local non-Vercel dev/test hosts when no token is configured), so public
 * callers cannot spoof x-asb-e2e or User-Agent: asb-e2e to bypass the limit.
 */
export const TEST_REQUESTS_PER_MINUTE = 3000;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const restLimiter = fixedWindowLimiter({ limit: REST_REQUESTS_PER_MINUTE, windowMs: 60_000 });
const testLimiter = fixedWindowLimiter({ limit: TEST_REQUESTS_PER_MINUTE, windowMs: 60_000 });

function constantTimeMatch(actual: string, expected: string): boolean {
  const actualBuf = Buffer.from(actual);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

function isLocalRequest(req: Request): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(req.url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isAuthorizedTestRateLimit(req: Request): boolean {
  const configuredToken = process.env.ASB_E2E_TOKEN?.trim();
  if (configuredToken) {
    const provided = req.headers.get('x-asb-e2e-token')?.trim() ?? '';
    return provided.length > 0 && constantTimeMatch(provided, configuredToken);
  }
  if (process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV) || Boolean(process.env.K_SERVICE)) {
    return false;
  }
  return isLocalRequest(req) && isOwnTestTraffic(req);
}

/**
 * Takes one request from the caller's budget. Returns the 429 to send when it
 * is spent, else null and the route carries on.
 */
export function restRateLimit(route: string, req: Request): Response | null {
  const limited = (isAuthorizedTestRateLimit(req) ? testLimiter : restLimiter).take(clientIp(req.headers));
  if (limited.ok) return null;

  logConsumer(route, req, { method: 'rate_limited' });
  const body = {
    error: 'rate_limited',
    message: `Rate limit exceeded: ${REST_REQUESTS_PER_MINUTE} requests per minute per IP. Retry after ${limited.retryAfterSeconds} seconds.`,
    retryAfterSeconds: limited.retryAfterSeconds,
  };
  return new Response(JSON.stringify(body, null, 2), {
    status: 429,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': String(limited.retryAfterSeconds),
      ...CORS_GET,
      'Access-Control-Expose-Headers': 'Retry-After',
    },
  });
}
