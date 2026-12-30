import { NextResponse, type NextRequest } from 'next/server';
import comparisons from '@/content/comparisons.json';
import { COMPARE_MAX, compareQuery } from '@/lib/compare-link';
import { prefersMarkdown } from '@/lib/content-negotiation';
import { EDGE_LOGGED_HEADER, logEdgeDoc } from '@/lib/log';
import { isQueryPage, readsQuery } from '@/lib/query-pages';

const CURATED = new Set(comparisons.map((c) => c.items.join('-vs-')));
const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;

const MACHINE_DOC_PATHS = new Set([
  '/llms.txt',
  '/llms-full.txt',
  '/agents.json',
  '/index.md',
  '/skill.md',
  '/SKILL.md',
  '/openapi.json',
  '/feed.xml',
  '/atom.xml',
  '/.well-known/agent-card.json',
  '/.well-known/mcp.json',
  '/.well-known/webmcp.json',
  '/.well-known/openai-apps-challenge',
]);

function isMachineDocPath(pathname: string): boolean {
  return MACHINE_DOC_PATHS.has(pathname) || /^\/catalog\/[^/]+$/.test(pathname);
}

function validOriginSecret(provided: string | null, expected: string): boolean {
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Runs before routing (Next 16 renamed the `middleware` convention to
 * `proxy`). Five jobs, all narrow:
 *
 * 0. Origin protection: when `CF_ORIGIN_SECRET` is configured (production on
 *    Cloud Run behind Cloudflare), reject any request missing the matching
 *    `x-asb-origin-secret` header injected by Cloudflare's Transform Rule so
 *    callers cannot bypass Cloudflare WAF or spoof `cf-connecting-ip`.
 *
 * 1. Markdown content negotiation for `/`, `/agents/<slug>`, and `/tasks/<slug>`.
 *    Any request that does not prefer text/markdown falls straight through to
 *    the normal HTML response.
 *
 * 2. Counting machine-doc reads. These docs are static or CDN-cached, so their
 *    route code does not run per request and cannot log them. The proxy sees
 *    every hit: it logs one line synchronously and never changes the response,
 *    so caching is unaffected.
 *
 * 3. A /compare/<a>-vs-<b> address that is not a curated comparison (typed by
 *    hand, or no longer curated) goes to its /compare link, which renders any
 *    mix. The pair page builds only the curated ones, so an arbitrary address
 *    never reaches the page cache.
 *
 * 4. /browse, /stack and /operator render per request from their query. A
 *    request with none of the keys the page reads (bare, or only tracking tags
 *    such as utm_* or fbclid) is served from the page's prerendered copy at
 *    <page>/all, so it comes from the CDN. (/compare is pure static.)
 */
export function proxy(request: NextRequest) {
  const originSecret = process.env.CF_ORIGIN_SECRET;
  if (originSecret && !validOriginSecret(request.headers.get('x-asb-origin-secret'), originSecret)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const { pathname } = request.nextUrl;

  if (pathname.startsWith('/compare/')) {
    const pair = pathname.slice('/compare/'.length);
    const slugs = pair.split('-vs-');
    if (CURATED.has(pair) || slugs.length < 2 || slugs.length > COMPARE_MAX || !slugs.every((s) => SLUG.test(s))) {
      return NextResponse.next();
    }
    const target = request.nextUrl.clone();
    target.pathname = '/compare';
    target.search = compareQuery(slugs);
    return NextResponse.redirect(target);
  }

  if (isQueryPage(pathname)) {
    return readsQuery(pathname, request.nextUrl.searchParams)
      ? NextResponse.next()
      : NextResponse.rewrite(new URL(`${pathname}/all`, request.url));
  }

  const mdMatch = /^\/(agents|tasks)\/([^/]+)$/.exec(pathname);
  if (mdMatch) {
    const [, kind, slug] = mdMatch;
    if (
      (request.method !== 'GET' && request.method !== 'HEAD') ||
      !SLUG.test(slug) ||
      !prefersMarkdown(request.headers.get('accept'))
    ) {
      return NextResponse.next();
    }
    const response = NextResponse.rewrite(new URL(`${pathname}.md`, request.url));
    response.headers.set('Vary', 'Accept, Accept-Encoding');
    if (request.method === 'GET') logEdgeDoc(`/${kind}/[slug].md`, request);
    return response;
  }

  if (pathname === '/') {
    const wantsMarkdown = prefersMarkdown(request.headers.get('accept'));

    const response = wantsMarkdown
      ? NextResponse.rewrite(new URL('/index.md', request.url))
      : NextResponse.next();

    response.headers.set('Vary', 'Accept, Accept-Encoding');
    if (wantsMarkdown && request.method === 'GET') logEdgeDoc('/', request);
    return response;
  }

  if (!isMachineDocPath(pathname)) return NextResponse.next();

  // Count reads only: CORS preflights and HEAD checks are not consumption.
  if (request.method !== 'GET') return NextResponse.next();

  // One label for every catalog page, as /api/agents/[slug] is for listings.
  logEdgeDoc(pathname.startsWith('/catalog/') ? '/catalog/[page].json' : pathname, request);

  // Tell a route handler behind this (e.g. /agents.json) that the hit is
  // already counted. Upstream request headers only; the response is untouched.
  const forwarded = new Headers(request.headers);
  forwarded.set(EDGE_LOGGED_HEADER, '1');
  return NextResponse.next({ request: { headers: forwarded } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'],
};
