# `@agentswitchboard/cli`

Zero-dependency Node.js CLI for [Agent Switchboard](https://agentswitchboard.dev) — find AI agents, MCP servers, CLIs, and APIs from your terminal or bash-first coding agent.

- **Zero runtime dependencies** — pure Node.js ESM (`node >= 18`, built-in `fetch`)
- **No auth required** — reads Agent Switchboard's public CDN-cached REST & Markdown endpoints
- **Human + agent output** — concise terminal summaries by default, `--json` for scripts and coding agents, `--markdown` for raw listing docs

## Quick start

Run directly with `npx`:

```bash
npx @agentswitchboard/cli recommend "query Postgres and send email"
```

Or install globally (provides the `agentswitchboard` command):

```bash
npm install -g @agentswitchboard/cli
agentswitchboard recommend "query Postgres and send email"
```

## Commands

### `recommend <need...>`

Get one organic pick, why it fits, the next step to connect it, limitations, and two alternatives (`GET /api/recommend`):

```bash
npx @agentswitchboard/cli recommend "query Postgres"
npx @agentswitchboard/cli recommend "read my Gmail and query Postgres" --json
```

### `search [query...]`

Search the catalog with filters (`GET /api/agents`):

```bash
npx @agentswitchboard/cli search browser --access mcp --official --limit 5
npx @agentswitchboard/cli search --task query-a-database --verified
npx @agentswitchboard/cli search --category code-devtools --auth none --sort newest
```

Flags:
- `--task <slug>` — filter to a task slug (from `agentswitchboard tasks`)
- `--category <slug>` — filter to a category slug (from `agentswitchboard categories`)
- `--access <methods>` — `api`, `mcp`, `cli`, `browser-extension` (`extension` alias accepted); comma-separate or repeat to require all
- `--official` — official first-party vendor listings only
- `--verified` — Verified listings only
- `--auth <types>` — `none`, `apiKey`, `oauth2`, `bearer`; comma-separate or repeat to match any
- `--since <day|days>` — added on/after `YYYY-MM-DD` or `N` days back (e.g. `7`)
- `--sort <order>` — `relevance` (default), `newest`, `skills`, `name`
- `--order organic` — ignore featured placement in default order
- `--limit <1-50>`, `--offset <0+>`, `--page <1+>`

### `get <slug>`

Inspect one listing's full details (`GET /api/agents/<slug>`), or fetch its static Markdown twin (`/agents/<slug>.md`):

```bash
npx @agentswitchboard/cli get playwright-mcp
npx @agentswitchboard/cli get playwright-mcp --markdown
npx @agentswitchboard/cli get playwright-mcp --json
```

### `compare <slug1> <slug2> [slug3]`

Compare 2 or 3 listings side by side (`GET /api/compare`):

```bash
npx @agentswitchboard/cli compare deepgram assemblyai
npx @agentswitchboard/cli compare linear sentry-mcp playwright-mcp --json
```

### `alternatives <slug>`

Find up to 8 listings that could stand in for a listing (`GET /api/agents/<slug>/alternatives`):

```bash
npx @agentswitchboard/cli alternatives deepgram
npx @agentswitchboard/cli alternatives deepgram --limit 3 --json
```

### `tasks [slug]`

List every directory task (`GET /api/tasks`) or inspect one task's organic fits (`GET /api/tasks/<slug>`):

```bash
npx @agentswitchboard/cli tasks
npx @agentswitchboard/cli tasks query-a-database
```

### `categories`

List every directory category with live listing counts (`GET /api/categories`):

```bash
npx @agentswitchboard/cli categories
```

## Global options & environment

- `--json` — print the raw JSON response to stdout
- `--base-url <url>` — override the API host (defaults to `https://agentswitchboard.dev`)
- `AGENTSWITCHBOARD_BASE_URL` — environment variable alternative to `--base-url` (flag takes precedence)
- `-h`, `--help` — show global or per-command help
- `-v`, `--version` — print CLI version

## Exit codes & rate limits

- `0` — success
- `1` — API, network, 404, or rate-limit (429) error (message printed to `stderr`)
- `2` — invalid arguments or usage error (message printed to `stderr`)

The REST API allows 110 requests per minute per IP (CDN-cached responses do not count). On HTTP 429, the CLI reports the server's `Retry-After` interval on `stderr` and exits `1`.

## License

- CLI code: [MIT](./LICENSE)
- Directory listing data returned by the API: [CC BY-NC 4.0](https://agentswitchboard.dev/terms)
