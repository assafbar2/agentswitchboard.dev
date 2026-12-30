import { NextResponse, type NextRequest } from 'next/server';

/**
 * Drawn-on-request cards (/compare, /stack and /operator card.png) render only
 * at the exact URL their page publishes, `?v=` included. Any other query (an
 * extra key, another key order, a stale v= that X still holds) is sent to that
 * URL before anything is drawn, so each card has one cache entry and junk
 * queries never reach the renderer.
 */
const CANONICAL_ORIGIN = 'https://agentswitchboard.dev';
const TRUSTED_HOSTS = new Set(['agentswitchboard.dev', 'www.agentswitchboard.dev', 'localhost', '127.0.0.1']);

function isTrustedHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase();
  const hostname = host.replace(/:\d+$/, '');
  if (TRUSTED_HOSTS.has(hostname)) return true;
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try {
      return new URL(configured).hostname.toLowerCase() === hostname;
    } catch {
      return false;
    }
  }
  return false;
}

function publicOrigin(request: NextRequest): string {
  const candidate =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host')?.trim();
  if (candidate && isTrustedHost(candidate)) {
    const proto =
      request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
      request.nextUrl.protocol.replace(/:$/, '') ||
      'https';
    const safeProto = proto === 'http' || proto === 'https' ? proto : 'https';
    return `${safeProto}://${candidate}`;
  }
  try {
    if (process.env.NEXT_PUBLIC_APP_URL) return new URL(process.env.NEXT_PUBLIC_APP_URL).origin;
  } catch {
    // fall back to canonical production origin
  }
  return CANONICAL_ORIGIN;
}

export function redirectToCanonicalCard(request: NextRequest, canonical: string): Response | null {
  const target = new URL(canonical, publicOrigin(request));
  // Compared decoded and in order: the platform may re-encode a value (a comma
  // as %2C), which is the same card, while another key or order is not.
  const same =
    request.nextUrl.pathname === target.pathname &&
    JSON.stringify([...request.nextUrl.searchParams]) === JSON.stringify([...target.searchParams]);
  return same ? null : NextResponse.redirect(target, 307);
}
