import {
  DEFAULT_BASE_URL,
  buildAgentUrl,
  buildAlternativesUrl,
  buildCategoriesUrl,
  buildCompareUrl,
  buildRecommendUrl,
  buildSearchUrl,
  buildTasksUrl,
  fetchJson,
  fetchMarkdown,
  normalizeBaseUrl,
} from './api.js';
import { parseArgs } from './args.js';
import { CliError } from './errors.js';
import {
  formatAgent,
  formatAlternatives,
  formatCategories,
  formatCompare,
  formatRecommend,
  formatSearch,
  formatTasks,
} from './format.js';
import { VERSION } from './version.js';

const MAIN_HELP = `agentswitchboard v${VERSION} (@agentswitchboard/cli) — CLI for Agent Switchboard (https://agentswitchboard.dev)

Usage:
  agentswitchboard <command> [arguments] [options]
  npx @agentswitchboard/cli <command> [arguments] [options]

Commands:
  recommend <need...>                  One pick, why, next step, and alternatives for a need
  search [query...] [options]          Search the directory with filters
  get <slug> [--markdown]              Full listing details (or raw Markdown with --markdown)
  compare <slug1> <slug2> [slug3]      Compare 2 or 3 listings side by side
  alternatives <slug> [options]        Find listings that can stand in for one
  tasks [slug]                         List all directory tasks, or show one task's fits
  categories                           List all directory categories with counts

Global options:
  --json                               Print raw JSON from the API (for scripts & coding agents)
  --base-url <url>                     Override API base URL (env: AGENTSWITCHBOARD_BASE_URL)
  -h, --help                           Show help (global or per-command)
  -v, --version                        Show CLI version

Examples:
  agentswitchboard recommend "query Postgres and send email"
  agentswitchboard search browser --access mcp --official --limit 5
  agentswitchboard get playwright-mcp --markdown
  agentswitchboard compare deepgram assemblyai
  agentswitchboard alternatives deepgram --json
  agentswitchboard tasks
  agentswitchboard categories`;

const COMMAND_HELP = {
  recommend: `Usage: agentswitchboard recommend <need...> [--json] [--base-url <url>]

Ask the directory for one pick, why it fits, the next step, and two alternatives.
Endpoint: GET /api/recommend?need=...

Examples:
  agentswitchboard recommend "query Postgres"
  agentswitchboard recommend read my Gmail and query Postgres --json`,

  search: `Usage: agentswitchboard search [query...] [options]

Search published listings. Endpoint: GET /api/agents

Options:
  --task <slug>         Filter by task slug (see "agentswitchboard tasks")
  --category <slug>     Filter by category slug (see "agentswitchboard categories")
  --access <methods>    api, mcp, cli, browser-extension (repeatable or comma-separated)
  --official            Only official first-party listings from major vendors
  --verified            Only Verified listings
  --auth <types>        none, apiKey, oauth2, bearer (repeatable or comma-separated)
  --since <day|days>    Added on/after YYYY-MM-DD or N days back (e.g. 7)
  --sort <order>        relevance (default), newest, skills, name
  --order organic       Ignore featured placement in default order
  --limit <1-50>        Page size (default 10, max 50)
  --offset <0+>         Number of results to skip
  --page <1+>           Page number from 1
  --json                Output raw JSON
  --base-url <url>      Override API base URL`,

  get: `Usage: agentswitchboard get <slug> [--markdown] [--json] [--base-url <url>]

Fetch one listing by slug.
Default endpoint:    GET /api/agents/<slug>
With --markdown:     GET /agents/<slug>.md

Options:
  --markdown, --md      Fetch the static Markdown twin (/agents/<slug>.md)
  --json                Output raw JSON (cannot be combined with --markdown)
  --base-url <url>      Override API base URL`,

  compare: `Usage: agentswitchboard compare <slug1> <slug2> [slug3] [--json] [--base-url <url>]

Compare 2 or 3 listings side by side.
Endpoint: GET /api/compare?a=<slug1>&b=<slug2>[&c=<slug3>]

Example:
  agentswitchboard compare deepgram assemblyai`,

  alternatives: `Usage: agentswitchboard alternatives <slug> [--limit <1-8>] [--order organic] [--json]

Find up to 8 listings that could stand in for a listing.
Endpoint: GET /api/agents/<slug>/alternatives

Options:
  --limit <1-8>         Maximum alternatives to return (default 8)
  --order organic       Break score ties A->Z instead of featured first
  --json                Output raw JSON
  --base-url <url>      Override API base URL`,

  tasks: `Usage: agentswitchboard tasks [slug] [--json] [--base-url <url>]

List every directory task (GET /api/tasks), or inspect one task's organic fits
(GET /api/tasks/<slug>).`,

  categories: `Usage: agentswitchboard categories [--json] [--base-url <url>]

List every directory category with live published-agent counts.
Endpoint: GET /api/categories`,
};

export function getHelpText(topic) {
  if (topic && COMMAND_HELP[topic]) {
    return COMMAND_HELP[topic];
  }
  return MAIN_HELP;
}

function writeLine(stream, text) {
  stream.write(text.endsWith('\n') ? text : `${text}\n`);
}

/**
 * Execute the CLI with injectable I/O and fetch for testability.
 * Returns a numeric process exit code (0 on success, non-zero on error).
 */
export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;
  const fetchImpl = io.fetch ?? globalThis.fetch;
  const timeoutMs = io.timeoutMs;

  try {
    const parsed = parseArgs(argv);

    if (parsed.kind === 'version') {
      writeLine(stdout, VERSION);
      return 0;
    }

    if (parsed.kind === 'help') {
      writeLine(stdout, getHelpText(parsed.topic));
      return 0;
    }

    const baseUrl = normalizeBaseUrl(
      parsed.global.baseUrl ?? env?.AGENTSWITCHBOARD_BASE_URL ?? DEFAULT_BASE_URL
    );
    const asJson = parsed.global.json;

    let data;
    let output;

    switch (parsed.kind) {
      case 'recommend': {
        const url = buildRecommendUrl(baseUrl, parsed.need);
        data = await fetchJson(url, { fetchImpl, timeoutMs });
        output = asJson ? JSON.stringify(data, null, 2) : formatRecommend(data);
        break;
      }

      case 'search': {
        const url = buildSearchUrl(baseUrl, parsed.query, parsed.options);
        data = await fetchJson(url, { fetchImpl, timeoutMs });
        output = asJson ? JSON.stringify(data, null, 2) : formatSearch(data);
        break;
      }

      case 'get': {
        const url = buildAgentUrl(baseUrl, parsed.slug, { markdown: parsed.markdown });
        if (parsed.markdown) {
          output = await fetchMarkdown(url, {
            fetchImpl,
            timeoutMs,
            fallbackNotFound: `No published agent with slug "${parsed.slug}". Run "agentswitchboard search <query>" to find valid slugs.`,
          });
        } else {
          data = await fetchJson(url, {
            fetchImpl,
            timeoutMs,
            fallbackNotFound: `No published agent with slug "${parsed.slug}".`,
          });
          output = asJson ? JSON.stringify(data, null, 2) : formatAgent(data);
        }
        break;
      }

      case 'compare': {
        const url = buildCompareUrl(baseUrl, parsed.slugs);
        data = await fetchJson(url, { fetchImpl, timeoutMs });
        output = asJson ? JSON.stringify(data, null, 2) : formatCompare(data);
        break;
      }

      case 'alternatives': {
        const url = buildAlternativesUrl(baseUrl, parsed.slug, parsed.options);
        data = await fetchJson(url, {
          fetchImpl,
          timeoutMs,
          fallbackNotFound: `No published agent with slug "${parsed.slug}".`,
        });
        output = asJson ? JSON.stringify(data, null, 2) : formatAlternatives(data);
        break;
      }

      case 'tasks': {
        const url = buildTasksUrl(baseUrl, parsed.slug);
        data = await fetchJson(url, {
          fetchImpl,
          timeoutMs,
          fallbackNotFound: parsed.slug
            ? `No task with slug "${parsed.slug}". Run "agentswitchboard tasks" to list valid slugs.`
            : undefined,
        });
        output = asJson ? JSON.stringify(data, null, 2) : formatTasks(data);
        break;
      }

      case 'categories': {
        const url = buildCategoriesUrl(baseUrl);
        data = await fetchJson(url, { fetchImpl, timeoutMs });
        output = asJson ? JSON.stringify(data, null, 2) : formatCategories(data);
        break;
      }

      default:
        throw new CliError(`Unhandled command: ${parsed.kind}`);
    }

    writeLine(stdout, output);
    return 0;
  } catch (err) {
    if (err instanceof CliError) {
      writeLine(stderr, `Error: ${err.message}`);
      return err.exitCode;
    }
    const msg = err instanceof Error ? err.message : String(err);
    writeLine(stderr, `Error: ${msg}`);
    return 1;
  }
}
