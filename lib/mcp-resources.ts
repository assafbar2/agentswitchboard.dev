/**
 * MCP Resources and Resource Templates for /api/mcp.
 *
 * Every resource is strictly organic: tasks, categories, and individual agent
 * Markdown profiles are derived from the organic catalog with zero featured or
 * sponsored boost or labels.
 */

import { ResourceTemplate, type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { renderAgentMarkdown } from '@/lib/agent-markdown';
import { getAllCategories, getOrganicAgents, getRetiredListings } from '@/lib/catalog';
import { summarizeTask } from '@/lib/public-api';
import { taskMatches } from '@/lib/search';
import { getTasks } from '@/lib/tasks';

export const MCP_RESOURCES = [
  {
    name: 'tasks',
    uri: 'switchboard://tasks',
    title: 'Directory Tasks',
    description:
      'All Agent Switchboard directory tasks (jobs such as "query-a-database") with live organic listing counts and Official counts.',
    mimeType: 'application/json',
  },
  {
    name: 'categories',
    uri: 'switchboard://categories',
    title: 'Directory Categories',
    description: 'All Agent Switchboard directory categories with live published listing counts.',
    mimeType: 'application/json',
  },
] as const;

export const MCP_RESOURCE_TEMPLATES = [
  {
    name: 'agent',
    uriTemplate: 'switchboard://agent/{slug}',
    title: 'Agent Listing',
    description:
      'Organic Markdown profile for any published Agent Switchboard listing by slug (facts, copy-ready MCP/CLI/API setup, skills, limitations, and alternatives).',
    mimeType: 'text/markdown',
  },
] as const;

export function registerMcpResources(server: McpServer): void {
  const [tasksMeta, categoriesMeta] = MCP_RESOURCES;
  const [agentMeta] = MCP_RESOURCE_TEMPLATES;

  server.registerResource(
    tasksMeta.name,
    tasksMeta.uri,
    {
      title: tasksMeta.title,
      description: tasksMeta.description,
      mimeType: tasksMeta.mimeType,
    },
    async (uri) => {
      const tasks = getTasks();
      const catalog = await getOrganicAgents();
      const body = {
        total: tasks.length,
        tasks: tasks.map((t) => summarizeTask(t, taskMatches(catalog, t))),
      };
      return {
        contents: [
          {
            uri: uri.toString(),
            mimeType: tasksMeta.mimeType,
            text: JSON.stringify(body),
          },
        ],
      };
    }
  );

  server.registerResource(
    categoriesMeta.name,
    categoriesMeta.uri,
    {
      title: categoriesMeta.title,
      description: categoriesMeta.description,
      mimeType: categoriesMeta.mimeType,
    },
    async (uri) => {
      const categories = await getAllCategories();
      const body = {
        categories: categories.map((c) => ({
          slug: c.slug,
          name: c.name,
          description: c.description,
          agentCount: c.agentCount,
        })),
      };
      return {
        contents: [
          {
            uri: uri.toString(),
            mimeType: categoriesMeta.mimeType,
            text: JSON.stringify(body),
          },
        ],
      };
    }
  );

  server.registerResource(
    agentMeta.name,
    new ResourceTemplate(agentMeta.uriTemplate, { list: undefined }),
    {
      title: agentMeta.title,
      description: agentMeta.description,
      mimeType: agentMeta.mimeType,
    },
    async (uri, variables) => {
      const rawSlug = Array.isArray(variables.slug) ? variables.slug[0] : variables.slug;
      let slug = '';
      if (typeof rawSlug === 'string') {
        try {
          slug = decodeURIComponent(rawSlug).trim();
        } catch {
          slug = rawSlug.trim();
        }
      }

      const catalog = await getOrganicAgents();
      const agent = slug ? catalog.find((a) => a.slug === slug) : undefined;
      if (!agent) {
        const retired = await getRetiredListings();
        const retiredName = slug ? retired.get(slug) : undefined;
        const message = retiredName
          ? `Agent "${slug}" (${retiredName}) has been archived and is no longer listed.`
          : `No published agent with slug "${slug}". Try search_agents or switchboard://tasks first.`;
        throw new McpError(ErrorCode.InvalidParams, message);
      }

      return {
        contents: [
          {
            uri: uri.toString(),
            mimeType: agentMeta.mimeType,
            text: renderAgentMarkdown(agent, catalog),
          },
        ],
      };
    }
  );
}
