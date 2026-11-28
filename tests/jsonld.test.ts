import { describe, expect, it } from 'vitest';
import { serializeJsonLd } from '@/components/JsonLd';
import { getOrganicAgents } from '@/lib/catalog';
import { buildHomepageDatasetSchema, buildTaskFaqSchema, DATA_LICENSE_URL } from '@/lib/jsonld';
import { taskAnswer } from '@/lib/task-answers';
import { getTasks } from '@/lib/tasks';

const BASE = 'https://agentswitchboard.dev';

describe('serializeJsonLd', () => {
  it('escapes "<" so catalog text cannot close the script tag', () => {
    const out = serializeJsonLd({ name: 'x</script><script>alert(1)</script>' });
    expect(out).not.toContain('<');
    expect(out).toContain('\\u003c/script>');
  });

  it('round-trips to the same data', () => {
    const schema = { '@type': 'SoftwareApplication', name: 'A <b> & "quoted" name' };
    expect(JSON.parse(serializeJsonLd(schema))).toEqual(schema);
  });
});

describe('buildHomepageDatasetSchema', () => {
  it('emits a valid Schema.org Dataset with CC BY-NC 4.0 license and static distributions', () => {
    const schema = buildHomepageDatasetSchema({
      agentCount: 1260,
      categoryCount: 23,
      providerCount: 1064,
      dateModified: '2026-11-28',
      baseUrl: `${BASE}/`,
    });

    expect(schema['@context']).toBe('https://schema.org');
    expect(schema['@type']).toBe('Dataset');
    expect(schema.name).toBe('Agent Switchboard Directory');
    expect(schema.description).toContain('1260');
    expect(schema.description).toContain('23 categories');
    expect(schema.description).toContain('1064 providers');
    expect(schema.url).toBe(BASE);
    expect(schema.license).toBe(DATA_LICENSE_URL);
    expect(schema.isAccessibleForFree).toBe(true);
    expect(schema.dateModified).toBe('2026-11-28');
    expect(schema.creator).toEqual({
      '@type': 'Organization',
      name: 'Agent Switchboard',
      url: BASE,
    });
    expect(schema.distribution).toEqual([
      {
        '@type': 'DataDownload',
        encodingFormat: 'application/json',
        contentUrl: `${BASE}/agents.json`,
        name: 'Agent Switchboard catalog index (JSON)',
      },
      {
        '@type': 'DataDownload',
        encodingFormat: 'text/plain',
        contentUrl: `${BASE}/llms-full.txt`,
        name: 'Agent Switchboard full organic reference (llms-full.txt)',
      },
    ]);
    expect(JSON.parse(serializeJsonLd(schema))).toEqual(schema);
  });

  it('omits dateModified when no drop date is available', () => {
    const schema = buildHomepageDatasetSchema({
      agentCount: 10,
      categoryCount: 2,
      providerCount: 8,
      dateModified: null,
      baseUrl: BASE,
    });
    expect('dateModified' in schema).toBe(false);
  });
});

describe('buildTaskFaqSchema', () => {
  it('builds a valid FAQPage grounded in real taskAnswer data and API/MCP endpoints', async () => {
    const catalog = await getOrganicAgents();
    const task = getTasks().find((t) => t.slug === 'query-a-database') ?? getTasks()[0];
    const answer = taskAnswer(task, catalog, '2026-11-28');
    const schema = buildTaskFaqSchema(task, answer, BASE);

    expect(schema['@context']).toBe('https://schema.org');
    expect(schema['@type']).toBe('FAQPage');

    const questions = schema.mainEntity as Array<{
      '@type': string;
      name: string;
      acceptedAnswer: { '@type': string; text: string };
    }>;
    expect(Array.isArray(questions)).toBe(true);
    expect(questions.length).toBe(answer.quick.length + 2);

    for (const q of questions) {
      expect(q['@type']).toBe('Question');
      expect(q.name.trim().length).toBeGreaterThan(5);
      expect(q.acceptedAnswer['@type']).toBe('Answer');
      expect(q.acceptedAnswer.text.trim().length).toBeGreaterThan(10);
    }

    expect(questions[0].acceptedAnswer.text).toContain(answer.lead);
    for (let i = 0; i < answer.quick.length; i++) {
      expect(questions[i + 1].name).toBe(answer.quick[i].question);
      expect(questions[i + 1].acceptedAnswer.text).toBe(answer.quick[i].answer);
    }

    const connect = questions[questions.length - 1];
    expect(connect.acceptedAnswer.text).toContain(`${BASE}/api/tasks/${task.slug}`);
    expect(connect.acceptedAnswer.text).toContain(`${BASE}/tasks/${task.slug}.md`);
    expect(connect.acceptedAnswer.text).toContain(`${BASE}/api/mcp`);
    expect(JSON.parse(serializeJsonLd(schema))).toEqual(schema);
  });
});
