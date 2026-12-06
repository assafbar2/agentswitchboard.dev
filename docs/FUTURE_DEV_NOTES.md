# Future Dev & Ops Notes

## `/browse` "Find" / "Search for …" blocked by Vercel Dashboard Firewall (`429 challenge`)

**Observed on:** 2026-12-06 (`https://agentswitchboard.dev/browse`)

### Symptom
- Bare `/browse` loads normally (`200 OK`, served via static `/browse/all`), and typing in the search box shows autocomplete suggestions (loaded from static `/search-index.json`, `200 OK`).
- Clicking **Find**, clicking **Search for "…"**, or using any query-string route (`/browse?q=mail`, `/browse?task=send-and-read-email`, `/browse?official=1`, `/operator?q=send+email`, `/compare?a=deepgram&b=assemblyai`) returns **HTTP 429** with header `x-vercel-mitigated: challenge` (Vercel Security Checkpoint), even for a standard Chrome User-Agent.
- Because `components/SearchBar.tsx` and the `/browse` filters navigate with Next.js App Router (`router.push('/browse?q=...')`), Vercel intercepts the background RSC fetch (`GET /browse?q=mail&_rsc=...`) with a `429` HTML Security Checkpoint page instead of RSC flight data, so the results list fails to render.

### Why this cannot be fixed in this repository
- **App code works locally:** On a local production build (`next start` on `localhost:3100/browse`), typing `mail` and clicking either **Find** or **Search for "mail"** immediately renders `Results for “mail”` (`91 agents matched`).
- **`vercel.json` has no `challenge` rules:** All `mitigate` entries in `vercel.json` use `action: "deny"` scoped to crawlers, bots, and headless engines.
- **Enforced in Vercel Dashboard before app code runs:** The `429` (`x-vercel-mitigated: challenge`) comes from a **Vercel Dashboard Firewall (`Security → Firewall`)** rule that executes at the Vercel Edge before Next.js routing, `proxy.ts`, or static CDN assets run. Even `/compare?a=deepgram&b=assemblyai` — which is already 100% pure static (`export const dynamic = 'force-static'`) — returns `429 x-vercel-mitigated: challenge`.
- Consequently, pushing code changes or opening a PR in this repo cannot remove or work around the edge challenge.

### Future fix options (when ready)
1. **Vercel Dashboard Firewall change (required first):**
   - In **Vercel → `agentswitchboard.dev` → Security → Firewall**, locate the rule triggering `Challenge` on request #1 for query-string paths (`/browse`, `/operator`, `/compare`, `/stack`).
   - Replace the blanket first-request `Challenge` with a **per-IP rate limit** (e.g., `40 req/min/IP → Challenge or Deny`) on dynamic query routes (`/browse`, `/operator`, `/stack`), and exclude `/compare` (already static). `vercel.json` already hard-denies bots, crawlers, and headless scrapers with `403` on those routes.
2. **Optional long-term code refactor (zero compute on `/browse`):**
   - Mirror PR #493's static `/compare` architecture by making `/browse` static and hydrating search/filters client-side from a CDN-cached catalog index so bots cannot trigger serverless invocations on `/browse?*`.
