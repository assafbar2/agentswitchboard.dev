import type { TaskAnswer } from './task-answers';
import type { Task } from './tasks';
import { pluralize } from './utils';

export const DATA_LICENSE_URL = 'https://creativecommons.org/licenses/by-nc/4.0/';

export interface DatasetSchemaInput {
  agentCount: number;
  categoryCount: number;
  providerCount: number;
  dateModified?: string | null;
  baseUrl: string;
}

/**
 * Schema.org Dataset describing the curated Agent Switchboard directory.
 * Grounded in live build-time catalog counts and static distribution endpoints.
 */
export function buildHomepageDatasetSchema({
  agentCount,
  categoryCount,
  providerCount,
  dateModified,
  baseUrl,
}: DatasetSchemaInput): Record<string, unknown> {
  const base = baseUrl.replace(/\/$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Agent Switchboard Directory',
    description: `Curated dataset of ${agentCount} AI agents, MCP servers, and agentic developer tools across ${categoryCount} categories and ${providerCount} providers, documenting verified access methods (API, MCP, CLI, browser extension), authentication types, skills, and task mappings.`,
    url: base,
    license: DATA_LICENSE_URL,
    isAccessibleForFree: true,
    creator: {
      '@type': 'Organization',
      name: 'Agent Switchboard',
      url: base,
    },
    ...(dateModified ? { dateModified } : {}),
    distribution: [
      {
        '@type': 'DataDownload',
        encodingFormat: 'application/json',
        contentUrl: `${base}/agents.json`,
        name: 'Agent Switchboard catalog index (JSON)',
      },
      {
        '@type': 'DataDownload',
        encodingFormat: 'text/plain',
        contentUrl: `${base}/llms-full.txt`,
        name: 'Agent Switchboard full organic reference (llms-full.txt)',
      },
    ],
  };
}

/**
 * Schema.org FAQPage for /tasks/[slug], grounded strictly in the page's real
 * taskAnswer output and machine-readable access endpoints.
 */
export function buildTaskFaqSchema(
  task: Task,
  answer: TaskAnswer,
  baseUrl: string
): Record<string, unknown> {
  const base = baseUrl.replace(/\/$/, '');
  const total = answer.fits.length;
  const verifiedCount = answer.fits.filter((a) => a.verified).length;
  const mcpCount = answer.fits.filter((a) => a.accessMethods.includes('mcp')).length;
  const apiCount = answer.fits.filter((a) => a.accessMethods.includes('api')).length;
  const cliCount = answer.fits.filter((a) => a.accessMethods.includes('cli')).length;

  const accessSummary = [
    mcpCount > 0 ? `${mcpCount} via MCP` : null,
    apiCount > 0 ? `${apiCount} via REST/HTTP API` : null,
    cliCount > 0 ? `${cliCount} via CLI` : null,
  ].filter(Boolean);

  const connectAnswer = [
    accessSummary.length > 0
      ? `Of the ${total} ${pluralize(total, 'tool')} that ${task.label}, ${accessSummary.join(', ')}.`
      : null,
    `Query the organic list programmatically via REST at ${base}/api/tasks/${task.slug}, read the Markdown version at ${base}/tasks/${task.slug}.md, or connect to the Streamable HTTP MCP server at ${base}/api/mcp (no account or key required) using search_agents with task="${task.slug}" or recommend.`,
  ]
    .filter(Boolean)
    .join(' ');

  const overviewAnswer =
    verifiedCount > 0
      ? `${answer.lead} ${verifiedCount} of ${total} ${pluralize(verifiedCount, 'is', 'are')} verified.`
      : answer.lead;

  const entries = [
    {
      question: `What are the best AI agents and tools to ${task.label}?`,
      answer: overviewAnswer,
    },
    ...answer.quick.map((q) => ({
      question: q.question,
      answer: q.answer,
    })),
    {
      question: `How can I connect to tools that ${task.label} via MCP or REST?`,
      answer: connectAnswer,
    },
  ];

  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: entries.map(({ question, answer: text }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text,
      },
    })),
  };
}
