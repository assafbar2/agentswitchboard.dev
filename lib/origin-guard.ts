import { BASE_URL } from './env';

const ALLOWED_PROD_HOSTS = new Set(['agentswitchboard.dev', 'www.agentswitchboard.dev']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function allowedOriginHost(originUrl: URL, reqUrl: URL | null): boolean {
  if (reqUrl && originUrl.origin === reqUrl.origin) return true;

  try {
    const configured = new URL(BASE_URL);
    if (originUrl.origin === configured.origin) return true;
  } catch {
    // Ignore malformed NEXT_PUBLIC_APP_URL
  }

  const host = originUrl.hostname.toLowerCase();
  if (originUrl.protocol === 'https:' && ALLOWED_PROD_HOSTS.has(host)) return true;
  if (!process.env.VERCEL && !process.env.K_SERVICE && LOCAL_HOSTS.has(host)) return true;
  return false;
}

/**
 * True when a browser request explicitly identifies itself as cross-site or
 * carries an untrusted Origin header. Used on internal website-only routes
 * (/home/answer, /api/sponsor-inquiry) that are strictly same-origin.
 */
export function isCrossOriginRequest(req: Request): boolean {
  const secFetchSite = req.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') return true;

  const origin = req.headers.get('origin')?.trim();
  if (!origin) return false;
  if (origin === 'null') return true;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return true;
  }

  let reqUrl: URL | null = null;
  try {
    reqUrl = new URL(req.url);
  } catch {
    reqUrl = null;
  }

  return !allowedOriginHost(originUrl, reqUrl);
}

export function crossOriginForbidden(): Response {
  return new Response(
    JSON.stringify({
      error: 'forbidden',
      message: 'Cross-origin requests are not allowed on this route.',
    }),
    {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
      },
    }
  );
}
