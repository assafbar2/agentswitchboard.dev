# Agent Switchboard

**The curated directory for the agentic web** — 1,260+ AI agents, MCP servers,
and agentic tools across 56 tasks and 23 categories, with real API, MCP, CLI,
or browser-extension access. Live at **[agentswitchboard.dev](https://agentswitchboard.dev)**.

A listing marked **Verified** is one we checked works: its URLs load and its
declared access (API, MCP, CLI or extension) responds. Re-checked monthly; the
label drops if it stops working. Beside the badge, listing pages and the
homepage answer say "Verified: link and access path checked, <month>", linking
the explanation on [/about](https://agentswitchboard.dev/about#verification).
Separately, automated weekly protocol-level endpoint health probes check every
listing's homepage, MCP endpoint, API base URL, and quickstart link, recording
`lastCheckedAt` and `healthStatus` (`ok`, `degraded`, `dead`) in
`content/health.json` without changing editorial `updatedAt`.

The homepage starts from the job: one box, "What do you need your agent to
do?", answered in place by `recommend` (one pick, why, the next step with its
config to copy, its limitations and two alternatives), with a worked example
shown before you type. Catalog search ([/browse](https://agentswitchboard.dev/browse))
and the multi-step [Operator](https://agentswitchboard.dev/operator) are links under it.

## 🔌 This directory is itself an MCP server

Point any MCP client at it and query the catalog with native tools:

```json
{
  "mcpServers": {
    "agentswitchboard": { "url": "https://agentswitchboard.dev/api/mcp" }
  }
}
```

Tools (10): `search_agents` · `get_agent` · `list_categories` · `list_tasks` · `compare_agents` ·
`alternatives_to` · `connect_bundle` (one MCP client config for up to 10
listings) · `recommend` (one pick and the next step for a need, in a sentence) ·
`submit_listing` (files a public GitHub issue for review; publishes
nothing) · `request_missing_tool` (tells the maintainer privately that nothing
fits a job).

MCP Resources (3, organic, MCP `v1.14.0`): `switchboard://tasks`,
`switchboard://categories`, and template `switchboard://agent/{slug}`.
Streamable HTTP, no auth. Stdio-only clients:
`npx -y mcp-remote https://agentswitchboard.dev/api/mcp`

Setup for Grok, Grok Bot, the xAI API, Claude, and ChatGPT:
[agentswitchboard.dev/connect](https://agentswitchboard.dev/connect).
Also listed as a verified remote connector on [Glama](https://glama.ai/mcp/connectors/io.github.assafbar2/agentswitchboard).

### Zero-dependency CLI

Query Agent Switchboard directly from any terminal or bash-first coding agent with zero runtime dependencies ([`packages/cli`](packages/cli)):

```bash
npx @agentswitchboard/cli recommend "query Postgres and send email"
npx @agentswitchboard/cli search browser --access mcp --official --json
npx @agentswitchboard/cli get agentmail --markdown
```

Or install globally (`npm install -g @agentswitchboard/cli`) to run `agentswitchboard` directly.

### Coding-agent skill & SDK cookbook

Install the official Agent Skill straight from GitHub (Claude Code, Cursor, Codex, Windsurf, and any Agent Skills client):

```bash
npx skills add assafbar2/agentswitchboard.dev
```

Or add the remote MCP server directly in Claude Code:

```bash
claude mcp add --transport http agentswitchboard https://agentswitchboard.dev/api/mcp
```

Skill source: [`skills/agentswitchboard/SKILL.md`](skills/agentswitchboard/SKILL.md) ·
Copy-paste `AGENTS.md` / `CLAUDE.md` rule snippets & SDK examples (Vercel AI SDK, OpenAI Agents SDK, Claude Agent SDK, `curl`):
[`docs/COOKBOOK.md`](docs/COOKBOOK.md) ·
Live directory stats & static vendor SVG badges: [agentswitchboard.dev/stats](https://agentswitchboard.dev/stats).

Prefer plain HTTP? There's a REST search too:

```bash
curl "https://agentswitchboard.dev/api/agents?q=video&access=mcp&auth=none&limit=5"
curl "https://agentswitchboard.dev/api/agents/agentmail"
curl "https://agentswitchboard.dev/api/categories"
curl "https://agentswitchboard.dev/api/compare?a=deepgram&b=assemblyai"
curl "https://agentswitchboard.dev/api/bundle?items=linear,sentry-mcp,playwright-mcp"
curl "https://agentswitchboard.dev/api/recommend?need=read+my+Gmail+and+query+Postgres"
curl -X POST "https://agentswitchboard.dev/api/missing-tool" -H 'content-type: application/json' \
  -d '{"need": "file expense reports in Expensify", "tried": "expensify"}'
```

The REST API allows 110 requests a minute per IP, then answers HTTP 429 with
`Retry-After`; answers from the CDN cache, the static catalog pages and the MCP
server don't count toward it.

OpenAPI: [`/openapi.json`](https://agentswitchboard.dev/openapi.json).
Connector skill: [`/skill.md`](https://agentswitchboard.dev/skill.md).

Also machine-readable: [`/.well-known/agent-card.json`](https://agentswitchboard.dev/.well-known/agent-card.json)
(A2A Agent Card), [`/.well-known/mcp.json`](https://agentswitchboard.dev/.well-known/mcp.json)
(MCP v1.14.0 manifest), [`/.well-known/webmcp.json`](https://agentswitchboard.dev/.well-known/webmcp.json)
(WebMCP manifest), [`/llms.txt`](https://agentswitchboard.dev/llms.txt)
(compact site guide), [`/llms-full.txt`](https://agentswitchboard.dev/llms-full.txt)
(full organic LLM reference with tasks, categories, stacks and copy-ready Official MCPs),
[`/agents/<slug>.md`](https://agentswitchboard.dev/agents/firecrawl.md)
(organic Markdown twin of every listing with access methods, auth, verification status,
endpoint health, copy-ready setup where available, skills and limitations),
[`/agents.json`](https://agentswitchboard.dev/agents.json)
(an index of the full catalog in pages of 50, each listing with its `authType`, CORS-open),
a Markdown twin of every task page at `/tasks/<slug>.md` (its dated answer and best fits),
`Accept: text/markdown` content negotiation on `/`, `/agents/<slug>`, and `/tasks/<slug>`,
in-browser tools via WebMCP (`document.modelContext`), and an agent-optimized view on every
page (the "For Agents" toggle).

Listings also support optional structured truth fields (`pricing`, `pricingUrl`,
`openSource`, `license`, `deployment`, `lifecycle`, `lifecycleNote`, and `limitations`)
plus automated endpoint health fields (`lastCheckedAt`, `healthStatus`),
exposed across listing pages, `GET /api/agents/<slug>`, MCP `get_agent`, WebMCP `get_agent`, and
`/agents/<slug>.md`. Retired slugs render static archived tombstone pages with
their removal reason and organic active alternatives instead of a blank 404.

**Full API reference: [docs/API.md](docs/API.md)** — REST search/detail/categories, compare, alternatives, the connect bundle, recommend and missing-tool requests, rate limits, MCP, WebMCP, and the catalog dump.

**Placement on the website, fit alone for assistants.** On the website's task answers (the
homepage box, each task page with its dated answer and comparison table, and Browse by task),
listings that do the job and are Featured or Sponsored come first, each labeled; the rest are
ranked by how well they fit. The [Operator](https://agentswitchboard.dev/operator) and everything
AI assistants get (the MCP server, WebMCP and the REST API, `recommend` and `/api/tasks`
included) rank on fit alone, with no boost and no label. A Sponsored slot also shows on the
homepage and that week's drop page, from $29 a week ([/advertise](https://agentswitchboard.dev/advertise)).

## 🗂 Git-as-CMS

The entire catalog lives in this repo:

```
content/
  agents/<slug>.json    one file per agent — the source of truth
  categories.json       category definitions
  tasks.json            task definitions (jobs -> matching listings)
  stacks.json           curated multi-tool stacks
  official-vendors.json registered first-party vendor registry
  health.json           automated weekly endpoint probe status (lastCheckedAt, healthStatus)
  changelog.json        public audit log (rendered at /changelog)
```

There is no database and no CMS. Editing content = editing files. Merging to
`main` = publishing. Every entry is schema-validated in CI
([`scripts/validate-content.ts`](scripts/validate-content.ts)) — a bad entry
cannot merge. A weekly job probes every listing's homepage, MCP endpoint, API
base URL, and quickstart link, updating `content/health.json`.

**Want to add or fix a listing? See [CONTRIBUTING.md](CONTRIBUTING.md).**
Non-developers: [agentswitchboard.dev/submit](https://agentswitchboard.dev/submit) ·
Can't find a tool for a job? Request it at [agentswitchboard.dev/request](https://agentswitchboard.dev/request).

## Development

```bash
npm install
npm run dev          # no env vars needed — content is right here
```

| Command | |
|---|---|
| `npm run dev` | dev server |
| `npm run build` | production build (compiles catalog + SSG, all pages) |
| `npm run compile:catalog` | pre-compile `content/` into `generated/catalog.compiled.json` |
| `npm test` | unit tests |
| `npm run lint` / `npm run typecheck` | quality gates |
| `npx tsx scripts/validate-content.ts` | validate the catalog |
| `npx tsx scripts/check-links.ts` | protocol-level endpoint health & link-rot sweep |
| `npx tsx scripts/cms.ts` | content ops: find / feature / update / unpublish |
| `npx tsx scripts/weekly-drop.ts` | batch-add agents (see file header) |
| `npx tsx scripts/drop-impact.ts` | what a content change does elsewhere on the site, compared with `origin/main` |

Stack: Next.js (App Router) · Tailwind · file-based catalog · deployed on Vercel.

## License

- **Code** (`app/`, `components/`, `lib/`, `scripts/`, config) — [MIT](LICENSE)
- **Catalog data** (`content/`, including every `content/agents/*.json` listing, and the same data at `/agents.json`, the REST API and the MCP server) — [CC BY-NC 4.0](LICENSE-DATA): reuse for non-commercial purposes with attribution to Agent Switchboard; contact us for commercial use. Submitted listings are contributed under CC BY-NC 4.0. (Versions up to 2026-09-25 remain CC BY 4.0.)
