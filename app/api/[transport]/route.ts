/**
 * MCP server for the directory itself — the directory OF agents IS an agent.
 *
 * Streamable HTTP endpoint: https://agentswitchboard.dev/api/mcp
 * Client config:
 *   { "agentswitchboard": { "url": "https://agentswitchboard.dev/api/mcp" } }
 * Stdio-only clients: npx -y mcp-remote https://agentswitchboard.dev/api/mcp
 *
 * The read tools are views over the same cached catalog that powers the
 * site (lib/catalog.ts), so MCP results always match the web directory.
 * submit_listing files a public GitHub issue through the same path as the
 * /submit form (lib/mcp-submit.ts). request_missing_tool records a private
 * lead line for the weekly run (lib/missing-tool.ts), as does a search_agents
 * call that matches nothing (lib/leads.ts).
 */

import { createMcpHandler } from 'mcp-handler';
import { z } from 'zod';
import { VERIFIED_DEFINITION } from '@/components/VerifiedBadge';
import { getEveryAgent, getAllCategories, getRetiredListings } from '@/lib/catalog';
import { COMPARE_QUERY_KEYS } from '@/lib/compare-link';
import {
  alternativesDecision,
  bundleDecision,
  compareDecision,
  recommendDecision,
  type Decision,
} from '@/lib/decide';
import { absoluteIconUrl } from '@/lib/icons';
import { organicOrder, withoutPlacement } from '@/lib/organic';
import { logUnmatchedRecommend, logZeroResults } from '@/lib/leads';
import { logConsumer } from '@/lib/log';
import {
  SUBMIT_LISTING_DESCRIPTION,
  submitListing,
  submitListingInput,
  submitListingOutput,
} from '@/lib/mcp-submit';
import {
  ACCESS_METHOD_INPUTS,
  ALTERNATIVES_TO_DESCRIPTION,
  AUTH_INPUT,
  BUNDLE_SLUGS_INPUT,
  COMPARE_AGENTS_DESCRIPTION,
  COMPARE_SLUGS_INPUT,
  CONNECT_BUNDLE_DESCRIPTION,
  LAST_CHECKED_DESCRIPTION,
  LIMITATIONS_DESCRIPTION,
  LIST_TASKS_DESCRIPTION,
  OFFICIAL_DEFINITION,
  RECOMMEND_DESCRIPTION,
  RECOMMEND_NEED_INPUT,
  SINCE_INPUT,
  TASK_INPUT,
  VERIFIED_INPUT,
  normalizeAccessMethods,
  summarizeTask,
  unknownCategoryMessage,
  unknownTaskMessage,
  howToUseFields,
} from '@/lib/public-api';
import { clientIp, fixedWindowLimiter, isAssistantPlatformIp } from '@/lib/rate-limit';
import { MAX_ALTERNATIVES } from '@/lib/related';
import { registerMcpResources } from '@/lib/mcp-resources';
import { MCP_TOOL_NAMES } from '@/lib/mcp-tools';
import {
  MISSING_TOOL_DESCRIPTION,
  missingToolInput,
  missingToolOutput,
  requestMissingTool,
} from '@/lib/missing-tool';
import {
  AUTH_TYPES,
  MAX_QUERY_LENGTH,
  SORT_ORDERS,
  clampQuery,
  filterAgents,
  invalidSinceMessage,
  parseSince,
  searchAgents,
  sortAgents,
  taskMatches,
} from '@/lib/search';
import { REQUESTED_MAX, requestedStackSlugs } from '@/lib/shared-stack';
import { getTask, getTasks } from '@/lib/tasks';
import { mergeLimitations, truthFields } from '@/lib/truth-fields';
import {
  HEALTH_STATUS_DESCRIPTION,
  LAST_CHECKED_AT_DESCRIPTION,
} from '@/lib/health-format';
import { DEPLOYMENT_MODELS, HEALTH_STATUSES, LIFECYCLE_STATES, PRICING_MODELS, type Agent } from '@/lib/types';
import { howToUseJson } from '@/lib/use-it-now';
import { lastChecked } from '@/lib/verified';

/**
 * Per-IP request budget. Assistant platforms call from shared server IPs, so
 * this is sized for many of their users at once, not for one person.
 */
const REQUESTS_PER_MINUTE = 300;
/** Per IP in a platform's published egress range (lib/rate-limit.ts), shared by all of its users. */
const PLATFORM_REQUESTS_PER_MINUTE = 3000;
const MAX_BODY_BYTES = 64 * 1024;
const requestLimiter = fixedWindowLimiter({ limit: REQUESTS_PER_MINUTE, windowMs: 60_000 });
const platformLimiter = fixedWindowLimiter({ limit: PLATFORM_REQUESTS_PER_MINUTE, windowMs: 60_000 });

// Directory reviewers (Claude, ChatGPT) read the hints and the title from annotations, so every tool sets all of them.
function readOnly(title: string) {
  return { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
}

// Browser-based MCP clients call cross-origin. No cookies or credentials are involved, so any origin may.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

const INSTRUCTIONS =
  'Agent Switchboard is a curated directory of AI agents, MCP servers, and agentic tools. ' +
  'When the user wants one tool for a job, recommend takes their need in a sentence and returns one pick, why, the next step to start using it and two alternatives. ' +
  'Use search_agents to find tools for a job (pick a task such as "query-a-database", or filter by category, access method, official, verified, or auth type; ' +
  'since keeps what was added lately; sort by newest or most skills), get_agent for one listing, list_categories for valid category slugs, and list_tasks for valid task slugs. ' +
  'To help a user choose: compare_agents puts 2 or 3 listings side by side, alternatives_to finds listings that could stand in for one, ' +
  'and connect_bundle turns up to 10 listings into one MCP client config to paste, with how to connect the rest. ' +
  'Each result\'s url is its listing page on the site. submit_listing only files a public suggestion for human review; ' +
  'call it only when the user asks to list a product and has confirmed the details. ' +
  'When nothing in the directory does the job, request_missing_tool tells the maintainer privately what was missing. ' +
  'MCP resources are also available at switchboard://tasks, switchboard://categories, and switchboard://agent/{slug}.';

const SITE = 'https://agentswitchboard.dev';

function agentSummary(a: Agent) {
  return {
    name: a.name,
    slug: a.slug,
    description: a.description,
    provider: a.providerName,
    categories: a.categories.map((c) => c.slug),
    accessMethods: a.accessMethods,
    authType: a.authType,
    verified: a.verified,
    official: a.official,
    officialVendor: a.officialVendor?.name ?? null,
    url: `${SITE}/agents/${a.slug}`,
    iconUrl: absoluteIconUrl(a.iconUrl, SITE),
  };
}

// The two flags, defined once (lib/public-api.ts, components/VerifiedBadge.tsx)
// and repeated in the tool descriptions so a model reads them before it calls.
const LABELS = `${VERIFIED_DEFINITION} ${OFFICIAL_DEFINITION}`;

// Results are organic (lib/organic.ts): no featured-first order, no placement fields.
const MCP_SORT_INPUT =
  'Result order. relevance (default): best match first with search text; without it, best fit first for a task, else A→Z. newest: most recently added first. skills: most skills first. name: A→Z';

async function organicCatalog() {
  return organicOrder(await getEveryAgent());
}

// Shared output shape for a single agent summary — reused by the search and
// get_agent output schemas so declared output always matches agentSummary().
const agentSummaryShape = {
  name: z.string(),
  slug: z.string(),
  description: z.string(),
  provider: z.string(),
  categories: z.array(z.string()),
  accessMethods: z.array(z.string()),
  authType: z.string(),
  verified: z.boolean().describe(VERIFIED_DEFINITION),
  official: z.boolean().describe(OFFICIAL_DEFINITION),
  officialVendor: z.string().nullable(),
  url: z.string(),
  iconUrl: z
    .string()
    .nullable()
    .describe("Absolute URL of the listing's 128px PNG icon, served by Agent Switchboard; null when it has none"),
};

// A listing in compare_agents, alternatives_to and connect_bundle (lib/public-api.ts
// decisionAgent): the REST search-result fields and its auth type, the same as
// GET /api/compare, /api/agents/{slug}/alternatives and /api/bundle return.
const decisionAgentShape = {
  name: z.string(),
  slug: z.string(),
  url: z.string(),
  iconUrl: agentSummaryShape.iconUrl,
  description: z.string(),
  provider: z.string(),
  categories: z.array(z.string()),
  accessMethods: z.array(z.string()),
  verified: agentSummaryShape.verified,
  official: agentSummaryShape.official,
  authType: z.string(),
  lastChecked: z.string().nullable().describe(LAST_CHECKED_DESCRIPTION),
};

const compareValueShape = z.union([
  z.string(),
  z.array(z.string()),
  z.object({ code: z.string(), note: z.string().optional() }).describe('A command or address from the listing\'s docs, with what it is'),
]);

const mcpServerShape = z.union([z.object({ url: z.string() }), z.object({ command: z.string(), args: z.array(z.string()) })]);

/** A decision tool's answer as a tool result; a refusal is a tool error with its message. */
function decisionResult<T extends Record<string, unknown>>(decision: Decision<T>) {
  if (!decision.ok) return { content: [{ type: 'text' as const, text: decision.message }], isError: true };
  const body = withoutPlacement(decision.body);
  return { content: [{ type: 'text' as const, text: JSON.stringify(body) }], structuredContent: body };
}

// lib/use-it-now.ts howToUseJson(): the listing page's Use it now panel as data.
const useItNowShape = z
  .object({
    tryThisFirst: z
      .object({ lead: z.string(), prompts: z.array(z.object({ skill: z.string(), text: z.string() })) })
      .nullable(),
    mcp: z
      .object({
        endpoint: z.string().nullable(),
        command: z.string().nullable(),
        clientConfig: z.object({ mcpServers: z.record(z.string(), z.unknown()) }).nullable(),
        cursorInstallUrl: z.string().nullable(),
        claudeConnectorUrl: z.string().nullable(),
        claudeCodeCommand: z.string().nullable(),
        setupPrompt: z.string(),
        docsUrl: z.string(),
      })
      .nullable(),
    cli: z
      .object({ install: z.object({ type: z.string(), command: z.string() }).nullable(), docsUrl: z.string() })
      .nullable(),
    api: z.object({ baseUrl: z.string().nullable(), auth: z.string(), docsUrl: z.string() }).nullable(),
    extension: z.object({ url: z.string() }).nullable(),
  })
  .describe(
    'How to start using it, per access method: client config and install links for MCP, the install command for a CLI, base URL and auth for an API. ' +
      'Commands and addresses come from the vendor\'s own docs; when there are none, docsUrl is where its instructions are.'
  );

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'search_agents',
      {
        title: 'Search Agents',
        description:
          'Search the curated Agent Switchboard directory of AI agents, MCP servers, and agentic tools. ' +
          'Filter by task, category slug, access methods, official (first-party listings from major vendors), verified, and/or auth type; ' +
          'sort by relevance, newest, most skills, or name. ' +
          LABELS,
        annotations: readOnly('Search Agents'),
        inputSchema: {
          query: z
            .string()
            .describe(`Free-text search over name, description, skills, categories, tags, and provider (up to ${MAX_QUERY_LENGTH} characters; longer text is cut)`)
            .optional(),
          task: z.string().describe(TASK_INPUT).optional(),
          category: z.string().describe('Category slug, e.g. "code-devtools", "voice-messaging"').optional(),
          access: z
            .array(z.enum(ACCESS_METHOD_INPUTS as [string, ...string[]]))
            .describe(
              'Require ALL of these access methods: api, mcp, cli, browser-extension ("extension" is accepted as an alias of browser-extension)'
            )
            .optional(),
          official: z
            .boolean()
            .describe('Only first-party listings from major vendors (e.g. Notion\'s own Notion MCP)')
            .optional(),
          verified: z.boolean().describe(VERIFIED_INPUT).optional(),
          auth: z.array(z.enum(AUTH_TYPES)).describe(AUTH_INPUT).optional(),
          // A number of days is accepted as a number too: the schema says string, models don't always listen.
          since: z
            .preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string())
            .describe(SINCE_INPUT)
            .optional(),
          sort: z.enum(SORT_ORDERS).describe(MCP_SORT_INPUT).optional(),
          limit: z.number().int().min(1).max(50).default(10).describe('Max results per page (1–50)').optional(),
          offset: z.number().int().min(0).default(0).describe('Number of results to skip, for pagination').optional(),
        },
        outputSchema: {
          total: z.number().int().describe('Total matches before paging'),
          offset: z.number().int(),
          limit: z.number().int(),
          since: z.string().optional().describe('With since: the first day kept (YYYY-MM-DD, UTC)'),
          agents: z.array(z.object(agentSummaryShape)),
        },
      },
      async ({ query, task, category, access, official, verified, auth, since, sort, limit, offset }, extra) => {
        const slug = task?.trim().toLowerCase();
        const picked = slug ? getTask(slug) : null;
        if (slug && !picked) {
          const slugs = getTasks().map((t) => t.slug).join(', ');
          return {
            content: [{ type: 'text', text: `${unknownTaskMessage(slug)} The task slugs: ${slugs}.` }],
            isError: true,
          };
        }
        const sinceText = since?.trim() ?? '';
        const firstDay = sinceText ? parseSince(sinceText) : null;
        if (sinceText && !firstDay) {
          return { content: [{ type: 'text', text: invalidSinceMessage(sinceText) }], isError: true };
        }
        const categorySlug = category?.trim().toLowerCase() ?? '';
        if (categorySlug) {
          const validCategories = (await getAllCategories()).map((c) => c.slug);
          if (!validCategories.includes(categorySlug)) {
            return {
              content: [{ type: 'text', text: unknownCategoryMessage(categorySlug, validCategories) }],
              isError: true,
            };
          }
        }
        const catalog = await organicCatalog();
        const agents = filterAgents(picked ? taskMatches(catalog, picked) : catalog, {
          category: categorySlug || undefined,
          official,
          verified,
          auth,
          since: firstDay ?? undefined,
        });
        const matches = sortAgents(
          searchAgents(agents, clampQuery(query), access ? normalizeAccessMethods(access) : undefined),
          sort ?? 'relevance'
        );
        logZeroResults('mcp', extra.requestInfo?.headers ?? {}, matches.length, {
          q: clampQuery(query),
          task: picked?.slug,
          category: categorySlug || undefined,
          access: access ? normalizeAccessMethods(access).join('+') : undefined,
          official,
          verified,
          auth: auth?.join('|'),
          since: firstDay ?? undefined,
        });
        const start = offset ?? 0;
        const size = limit ?? 10;
        const page = matches.slice(start, start + size);
        const structured = {
          total: matches.length,
          offset: start,
          limit: size,
          ...(firstDay && { since: firstDay }),
          agents: page.map(agentSummary),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(structured) }],
          structuredContent: structured,
        };
      }
    );

    server.registerTool(
      'get_agent',
      {
        title: 'Get Agent Details',
        description:
          'Full detail for one agent by slug: skills, auth, streaming/push support, tags, provider links, ' +
          'lastChecked, updatedAt, limitations, and useItNow: how to start using it (MCP client config, install command, API base URL, setup links). ' +
          LABELS,
        annotations: readOnly('Get Agent Details'),
        inputSchema: {
          slug: z.string().describe('Agent slug, e.g. "playwright-mcp"'),
        },
        outputSchema: {
          ...agentSummaryShape,
          agentUrl: z.string(),
          providerUrl: z.string(),
          skills: z
            .array(z.object({ id: z.string(), name: z.string(), description: z.string() }).passthrough()),
          tags: z.array(z.string()),
          supportsStreaming: z.boolean(),
          supportsPushNotifications: z.boolean(),
          addedAt: z.string().optional(),
          updatedAt: z.string().nullable().describe('ISO 8601 timestamp when the listing last changed; null if unset'),
          lastChecked: z.string().nullable().describe(LAST_CHECKED_DESCRIPTION),
          lastCheckedAt: z.string().nullable().describe(LAST_CHECKED_AT_DESCRIPTION),
          healthStatus: z.enum(HEALTH_STATUSES).nullable().describe(HEALTH_STATUS_DESCRIPTION),
          pricing: z.enum(PRICING_MODELS).nullable().describe('Structured pricing model when known; null when not recorded'),
          pricingUrl: z.string().nullable().describe('Official pricing page URL; null when not recorded'),
          openSource: z.boolean().nullable().describe('Whether the product is open source; null when not recorded'),
          license: z.string().nullable().describe('Short license identifier (e.g. MIT, Apache-2.0); null when not recorded'),
          deployment: z.array(z.enum(DEPLOYMENT_MODELS)).nullable().describe('Where the product runs: hosted, self-hosted, and/or local; null when not recorded'),
          lifecycle: z.enum(LIFECYCLE_STATES).nullable().describe('Product lifecycle state (active, beta, acquired, deprecated); null when not recorded'),
          lifecycleNote: z.string().nullable().describe('Short factual note on lifecycle status (e.g. acquisition or deprecation); null when not recorded'),
          limitations: z.array(z.string()).describe(LIMITATIONS_DESCRIPTION),
          mcpEndpoint: z.string().nullable().describe("The vendor's hosted MCP server address"),
          mcpCommand: z.string().nullable().describe('The command that runs its MCP server locally'),
          install: z.object({ type: z.string(), command: z.string() }).nullable().describe('The command that installs its CLI'),
          quickstartUrl: z.string().nullable().describe("The vendor's setup or getting-started page"),
          apiBaseUrl: z.string().nullable().describe("Base URL of the vendor's public API"),
          useItNow: useItNowShape,
        },
      },
      async ({ slug }) => {
        const agents = await getEveryAgent();
        const agent = agents.find((a) => a.slug === slug);
        if (!agent) {
          return {
            content: [{ type: 'text', text: `No agent with slug "${slug}". Try search_agents first.` }],
            isError: true,
          };
        }
        const structured = {
          ...agentSummary(agent),
          agentUrl: agent.agentUrl,
          providerUrl: agent.providerUrl,
          skills: agent.skills,
          tags: agent.tags,
          supportsStreaming: agent.supportsStreaming,
          supportsPushNotifications: agent.supportsPushNotifications,
          addedAt: agent.createdAt,
          updatedAt: agent.updatedAt ?? null,
          lastChecked: lastChecked(agent),
          lastCheckedAt: agent.lastCheckedAt ?? null,
          healthStatus: agent.healthStatus ?? null,
          ...truthFields(agent),
          limitations: mergeLimitations(agent),
          ...howToUseFields(agent),
          useItNow: howToUseJson(agent),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(structured) }],
          structuredContent: structured,
        };
      }
    );

    server.registerTool(
      'list_categories',
      {
        title: 'List Categories',
        description: 'All directory categories with live agent counts. Slugs are valid inputs for search_agents.',
        annotations: readOnly('List Categories'),
        inputSchema: {},
        outputSchema: {
          categories: z.array(
            z.object({
              slug: z.string(),
              name: z.string(),
              description: z.string().optional(),
              agentCount: z.number().optional(),
            })
          ),
        },
      },
      async () => {
        const categories = await getAllCategories();
        const structured = {
          categories: categories.map((c) => ({
            slug: c.slug,
            name: c.name,
            description: c.description,
            agentCount: c.agentCount,
          })),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(structured) }],
          structuredContent: structured,
        };
      }
    );

    server.registerTool(
      'list_tasks',
      {
        title: 'List Tasks',
        description: LIST_TASKS_DESCRIPTION,
        annotations: readOnly('List Tasks'),
        inputSchema: {},
        outputSchema: {
          total: z.number().int(),
          tasks: z.array(
            z.object({
              slug: z.string(),
              label: z.string(),
              blurb: z.string(),
              keywords: z.array(z.string()),
              categories: z.array(z.string()),
              access: z.array(z.string()),
              count: z.number().int(),
              official: z.number().int(),
              url: z.string(),
              browseUrl: z.string(),
              agentsUrl: z.string(),
            })
          ),
        },
      },
      async () => {
        const tasks = getTasks();
        const catalog = await organicCatalog();
        const structured = {
          total: tasks.length,
          tasks: tasks.map((t) => summarizeTask(t, taskMatches(catalog, t))),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(structured) }],
          structuredContent: structured,
        };
      }
    );

    server.registerTool(
      'compare_agents',
      {
        title: 'Compare Agents',
        description: COMPARE_AGENTS_DESCRIPTION,
        annotations: readOnly('Compare Agents'),
        inputSchema: {
          slugs: z.array(z.string()).min(1).max(COMPARE_QUERY_KEYS.length).describe(COMPARE_SLUGS_INPUT),
        },
        outputSchema: {
          title: z.string(),
          url: z.string().describe('The comparison on the site'),
          intro: z.string().nullable().describe("A curated comparison's editorial line; null for any other mix"),
          agents: z.array(z.object({ ...decisionAgentShape, setsApart: z.array(z.string()) })),
          rows: z.array(
            z.object({
              key: z.string(),
              label: z.string(),
              same: z.boolean().describe('Every listing has the same value'),
              values: z.record(z.string(), compareValueShape).describe("Each listing's value, by slug"),
            })
          ),
          notes: z.array(z.string()).describe('Named listings that were left out, and why'),
        },
      },
      async ({ slugs }) => {
        const [catalog, retired] = await Promise.all([organicCatalog(), getRetiredListings()]);
        return decisionResult(compareDecision(slugs, catalog, retired));
      }
    );

    server.registerTool(
      'alternatives_to',
      {
        title: 'Alternatives To',
        description: ALTERNATIVES_TO_DESCRIPTION,
        annotations: readOnly('Alternatives To'),
        inputSchema: {
          slug: z.string().describe('Agent slug, e.g. "deepgram"'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(MAX_ALTERNATIVES)
            .describe(`Most alternatives to return (1–${MAX_ALTERNATIVES}, default ${MAX_ALTERNATIVES})`)
            .optional(),
        },
        outputSchema: {
          agent: z.object(decisionAgentShape),
          total: z.number().int().describe(`How many alternatives it has, up to ${MAX_ALTERNATIVES}`),
          url: z.string().nullable().describe('Its alternatives page; null when it has too few for one'),
          compareUrl: z.string().nullable().describe('The listing side by side with its top two alternatives'),
          basis: z.string().describe('What every alternative has in common with the listing'),
          alternatives: z.array(
            z.object({
              ...decisionAgentShape,
              sharedAccess: z.array(z.string()).describe('Access methods both offer'),
              inCommon: z.array(z.string()).describe('Skills and tags both have, rarest first'),
              why: z.string(),
            })
          ),
        },
      },
      async ({ slug, limit }) => {
        const [catalog, retired] = await Promise.all([organicCatalog(), getRetiredListings()]);
        return decisionResult(alternativesDecision(slug, catalog, retired, limit ?? MAX_ALTERNATIVES));
      }
    );

    server.registerTool(
      'connect_bundle',
      {
        title: 'Connect Bundle',
        description: CONNECT_BUNDLE_DESCRIPTION,
        annotations: readOnly('Connect Bundle'),
        inputSchema: {
          slugs: z.array(z.string()).min(1).max(REQUESTED_MAX).describe(BUNDLE_SLUGS_INPUT),
        },
        outputSchema: {
          summary: z.string().describe('How many are in the config, to set up from a guide, and without an MCP server'),
          stackUrl: z.string().describe('These listings as a shared stack on the site'),
          config: z
            .object({ mcpServers: z.record(z.string(), mcpServerShape) })
            .nullable()
            .describe('The MCP client config to paste; null when no listing has an address or command to copy'),
          claudeCode: z.array(z.string()).describe('A claude mcp add command for each server in the config'),
          setupPrompt: z
            .string()
            .nullable()
            .describe('For a coding agent: set up each MCP server that has only a setup guide'),
          items: z.array(
            z.object({
              ...decisionAgentShape,
              how: z
                .enum(['config', 'guide', 'other'])
                .describe('config: in the config; guide: an MCP server to set up from its guide; other: no MCP server'),
              server: mcpServerShape.nullable().describe('Its entry in the config, under its slug'),
              docsUrl: z.string().describe('Its setup instructions'),
              note: z.string().describe('How it connects'),
            })
          ),
          notes: z.array(z.string()).describe('Named listings that were left out, and why'),
        },
      },
      async ({ slugs }) => {
        const [catalog, retired] = await Promise.all([organicCatalog(), getRetiredListings()]);
        return decisionResult(bundleDecision(requestedStackSlugs(slugs), catalog, retired));
      }
    );

    server.registerTool(
      'recommend',
      {
        title: 'Recommend',
        description: RECOMMEND_DESCRIPTION,
        annotations: readOnly('Recommend'),
        inputSchema: {
          need: z.string().max(2000).describe(RECOMMEND_NEED_INPUT),
        },
        outputSchema: {
          request: z.string().describe('The need as read'),
          answer: z.string().describe('The recommendations in plain sentences, one line per need, ready to tell the user'),
          recommendations: z.array(
            z.object({
              need: z.string().describe("The user's words for this need"),
              task: z
                .object({ slug: z.string(), label: z.string(), url: z.string() })
                .nullable()
                .describe('The directory task it matched; null when picked via catalog search fallback'),
              source: z
                .enum(['task', 'search_fallback'])
                .describe('Whether the pick came from a curated task or catalog search fallback'),
              pick: z.object(decisionAgentShape),
              pickedBecause: z.string(),
              why: z.string().nullable().describe('The skill of the pick that does the task'),
              unmet: z.array(z.string()).describe('What the need asked for that no listing for the task has'),
              nextStep: z.object({
                how: z
                  .enum(['config', 'guide', 'other'])
                  .describe('config: paste server into an MCP client; guide: an MCP server to set up from url; other: no MCP server, start from url'),
                label: z.string(),
                url: z.string().describe("The vendor's setup instructions"),
                server: mcpServerShape.nullable().describe('With how config: its entry for mcpServers'),
                note: z.string().describe('How it connects'),
              }),
              limitations: z.array(z.string()).describe(LIMITATIONS_DESCRIPTION),
              alternatives: z.array(z.object(decisionAgentShape)),
              fits: z.number().int().describe('How many listings match'),
            })
          ),
          unmatched: z
            .array(z.object({ need: z.string(), nearestTasks: z.array(z.object({ slug: z.string(), label: z.string(), url: z.string() })) }))
            .describe('Needs with no pick, and the tasks closest to them'),
          stackUrl: z.string().nullable().describe('Two or more picks as a shared stack on the site'),
          operatorUrl: z.string().describe('The same request on the site'),
          basis: z.string().describe('How the pick is made'),
          notes: z.array(z.string()),
        },
      },
      async ({ need }, extra) => {
        const catalog = await organicCatalog();
        const decision = recommendDecision(need, getTasks(), catalog);
        const unmatched = decision.ok
          ? decision.body.unmatched
          : decision.error === 'no_match' && Array.isArray(decision.extra?.unmatched)
            ? (decision.extra.unmatched as { need: string }[])
            : [];
        logUnmatchedRecommend('mcp', extra.requestInfo?.headers ?? {}, unmatched);
        return decisionResult(decision);
      }
    );

    server.registerTool(
      'submit_listing',
      {
        title: 'Submit a Listing',
        description: SUBMIT_LISTING_DESCRIPTION,
        // It posts a public GitHub issue the user cannot take back, so clients should confirm before each call.
        annotations: { title: 'Submit a Listing', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
        inputSchema: submitListingInput,
        outputSchema: submitListingOutput,
      },
      async (input, extra) => submitListing(input, extra.requestInfo?.headers ?? {})
    );

    server.registerTool(
      'request_missing_tool',
      {
        title: 'Request a Missing Tool',
        description: MISSING_TOOL_DESCRIPTION,
        // A private note for the maintainer: nothing public changes, and repeating it only adds a line.
        annotations: {
          title: 'Request a Missing Tool',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
        inputSchema: missingToolInput,
        outputSchema: missingToolOutput,
      },
      async (input, extra) => {
        const outcome = requestMissingTool(input, 'mcp', extra.requestInfo?.headers ?? {});
        const output = { status: outcome.status, message: outcome.message };
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(output) }],
          structuredContent: output,
          ...(outcome.status === 'rate_limited' ? { isError: true } : {}),
        };
      }
    );

    registerMcpResources(server);
  },
  {
    serverInfo: { name: 'agentswitchboard', version: '1.14.0' },
    capabilities: { resources: {} },
    instructions: INSTRUCTIONS,
  },
  {
    basePath: '/api',
    maxDuration: 60,
    // Streamable HTTP only. The legacy SSE transport (/api/sse, /api/message)
    // needs Redis, which this deployment has none of: without this, a request
    // there hangs until the function times out.
    disableSse: true,
  }
);

// The Vercel function limit; mcp-handler's maxDuration above does not set it.
export const maxDuration = 60;

// Wrap the handler to log consumers: UA + JSON-RPC method + tool called.
// Vercel log explorer: filter `asb_consumer` to see who uses the catalog.
async function loggedHandler(req: Request): Promise<Response> {
  return withCors(await limitedHandler(req));
}

const MAX_MCP_BATCH_SIZE = 10;

async function limitedHandler(req: Request): Promise<Response> {
  // [transport] catches every /api/<x> without its own route. Only /api/mcp is
  // served; anything else (scanners probing /api/graphql, the disabled SSE
  // paths) is a 404, not logged or counted as an MCP call.
  if (new URL(req.url).pathname !== '/api/mcp') {
    return jsonRpcError(404, -32601, 'Not found. The MCP endpoint is /api/mcp.');
  }

  let method: string | undefined;
  let tool: string | undefined;
  let batchSize = 1;
  if (req.method === 'POST') {
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
      return jsonRpcError(413, -32600, `Request body over ${MAX_BODY_BYTES} bytes.`);
    }
    const text = await req.clone().text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
      return jsonRpcError(413, -32600, `Request body over ${MAX_BODY_BYTES} bytes.`);
    }
    if (!text.trim()) {
      logConsumer('/api/mcp', req, { method: 'parse_error' });
      return jsonRpcError(400, -32700, 'Parse error: request body must be valid JSON.');
    }
    try {
      const body = JSON.parse(text);
      if (body === null || typeof body !== 'object') {
        logConsumer('/api/mcp', req, { method: 'invalid_request' });
        return jsonRpcError(400, -32600, 'Invalid Request: JSON-RPC payload must be an object or array.');
      }
      if (Array.isArray(body)) {
        if (body.length === 0) {
          logConsumer('/api/mcp', req, { method: 'invalid_request' });
          return jsonRpcError(400, -32600, 'Invalid Request: JSON-RPC batch array must not be empty.');
        }
        if (body.length > MAX_MCP_BATCH_SIZE) {
          logConsumer('/api/mcp', req, { method: 'batch_too_large', batchSize: body.length });
          return jsonRpcError(
            400,
            -32600,
            `Invalid Request: JSON-RPC batch size (${body.length}) exceeds maximum of ${MAX_MCP_BATCH_SIZE}.`
          );
        }
        batchSize = body.length;
        method = 'batch';
      } else {
        method = body?.method;
        if (method === 'tools/call') {
          const name = body?.params?.name;
          tool = typeof name === 'string' && MCP_TOOL_NAMES.has(name) ? name : 'unknown_tool';
        }
      }
    } catch {
      logConsumer('/api/mcp', req, { method: 'parse_error' });
      return jsonRpcError(400, -32700, 'Parse error: request body must be valid JSON.');
    }
  }

  const ip = clientIp(req.headers);
  const limited = (isAssistantPlatformIp(ip) ? platformLimiter : requestLimiter).take(ip, undefined, batchSize);
  if (!limited.ok) {
    logConsumer('/api/mcp', req, { method: 'rate_limited', ...(batchSize > 1 ? { batchSize } : {}) });
    return jsonRpcError(429, -32000, 'Rate limit exceeded. Slow down and retry.', {
      'Retry-After': String(limited.retryAfterSeconds),
    });
  }

  logConsumer('/api/mcp', req, { method, tool, ...(batchSize > 1 ? { batchSize } : {}) });
  return handler(req);
}

function jsonRpcError(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function headHandler(req: Request): Response {
  if (new URL(req.url).pathname !== '/api/mcp') {
    return withCors(new Response(null, { status: 404 }));
  }
  return withCors(
    new Response(null, {
      status: 405,
      headers: { Allow: 'POST, OPTIONS' },
    })
  );
}

function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

export {
  loggedHandler as GET,
  loggedHandler as POST,
  loggedHandler as DELETE,
  headHandler as HEAD,
  preflight as OPTIONS,
};
