import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  experimental: {
    validateRSCRequestHeaders: true,
  },
  // The catalog is pre-compiled into generated/catalog.compiled.json by
  // scripts/compile-catalog.ts (via `prebuild`) so serverless functions trace
  // and read one artifact instead of 1,260+ content/agents/*.json files.
  // Top-level content/*.json files (tasks, stacks, comparisons, changelog,
  // drops, site, etc.) and CHANGELOG.md are still read directly at runtime.
  outputFileTracingIncludes: {
    "/**": ["./content/*.json", "./generated/catalog.compiled.json", "./CHANGELOG.md"],
  },
  outputFileTracingExcludes: {
    "/**": ["./content/agents/**"],
  },
  // The moment of the build, inlined into every bundle. lib/freshness.ts
  // counts "new" from the build's day, so prerendered pages and pages
  // rendered per request (/browse) agree on which listings are new.
  env: { BUILD_TIME: String(Date.now()) },
  // `/` answers as HTML or Markdown depending on Accept (see proxy.ts).
  // The proxy sets Vary too, but the renderer overwrites it on the HTML
  // branch, so declare it here as well — otherwise a CDN can cache the HTML
  // variant and hand it to an agent that asked for Markdown. On Vercel the
  // prerendered HTML still loses it (vercel.json headers do not help either);
  // Vercel's own cache is safe because proxy.ts runs before it.
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.agentswitchboard.dev" }],
        destination: "https://agentswitchboard.dev/:path*",
        permanent: true,
      },
      { source: "/tos", destination: "/terms", permanent: true },
      { source: "/TOS", destination: "/terms", permanent: true },
      // The site card's URL before per-page share cards (lib/share-cards.ts).
      { source: "/opengraph-image", destination: "/card.png", permanent: true },
      // Pro Access was a placeholder; paid placement is a Sponsored slot.
      { source: "/pro", destination: "/advertise", permanent: true },
      { source: "/pricing", destination: "/advertise", permanent: true },
    ];
  },
  async rewrites() {
    return [
      { source: "/SKILL.md", destination: "/skill.md" },
      // A task page's Markdown twin (app/tasks/[slug]/md/route.ts).
      { source: "/tasks/:slug([a-z0-9-]+).md", destination: "/tasks/:slug/md" },
      // A listing page's Markdown twin (app/agents/[slug]/md/route.ts).
      { source: "/agents/:slug([a-z0-9-]+).md", destination: "/agents/:slug/md" },
    ];
  },
  async headers() {
    const cors = [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
    ];
    return [
      {
        source: "/",
        headers: [{ key: "Vary", value: "Accept, Accept-Encoding" }],
      },
      { source: "/.well-known/agent-card.json", headers: cors },
      { source: "/openapi.json", headers: cors },
      {
        source: "/skill.md",
        headers: [
          ...cors,
          { key: "Content-Type", value: "text/markdown; charset=utf-8" },
        ],
      },
      { source: "/connector-icon.png", headers: cors },
      {
        source: "/badges/:path*",
        headers: [
          ...cors,
          { key: "Content-Type", value: "image/svg+xml; charset=utf-8" },
          {
            key: "Cache-Control",
            value: "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
          },
        ],
      },
      {
        // Every icon URL the site and its APIs hand out carries ?v=<content
        // hash> (lib/icons.ts), so a changed icon always has a new URL.
        source: "/icons/:path*",
        headers: [
          ...cors,
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: "self-swl",
  project: "agentswitchboard",

  // Source map upload needs SENTRY_AUTH_TOKEN on the host. Without it the
  // build skips upload and still succeeds. The token is never committed.
  silent: !process.env.CI,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
});
