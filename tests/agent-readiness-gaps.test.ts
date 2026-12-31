import { describe, expect, it } from 'vitest';
import { POST as mcpPost } from '@/app/api/[transport]/route';
import { GET as agentsGet } from '@/app/api/agents/route';
import { GET as indexMdGet } from '@/app/index.md/route';
import { GET as llmsFullGet } from '@/app/llms-full.txt/route';
import { GET as llmsTxtGet } from '@/app/llms.txt/route';
import { VERIFIED_DEFINITION } from '@/components/VerifiedBadge';
import nextConfig from '@/next.config';

async function callMcpTool(name: string, args: Record<string, unknown>, ipSuffix: number) {
  const res = await mcpPost(
    new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': `198.51.102.${ipSuffix}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ipSuffix,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    })
  );
  const text = await res.text();
  const data = text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .pop();
  return JSON.parse(data ? data.slice(5) : text) as {
    result?: { isError?: boolean; content?: Array<{ type: string; text?: string }> };
  };
}

describe('Agent-readiness gaps (TBD items 2, 3, and 4)', () => {
  it('returns 400 with valid category slugs for unknown REST category, and normalizes valid uppercase slugs', async () => {
    const bad = await agentsGet(
      new Request('http://localhost/api/agents?category=does-not-exist', {
        headers: { 'x-forwarded-for': '198.51.102.10' },
      })
    );
    expect(bad.status).toBe(400);
    const badBody = (await bad.json()) as { error: string; message: string };
    expect(badBody.error).toBe('unknown_category');
    expect(badBody.message).toContain('does-not-exist');
    expect(badBody.message).toContain('code-devtools');
    expect(badBody.message).toContain('voice-messaging');

    const ok = await agentsGet(
      new Request('http://localhost/api/agents?category=CODE-DEVTOOLS&limit=2', {
        headers: { 'x-forwarded-for': '198.51.102.11' },
      })
    );
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { total: number; agents: unknown[] };
    expect(okBody.total).toBeGreaterThan(0);
    expect(okBody.agents.length).toBeGreaterThan(0);
  });

  it('returns an MCP tool error listing valid category slugs for unknown category', async () => {
    const bad = await callMcpTool('search_agents', { category: 'bogus-category' }, 12);
    expect(bad.result?.isError).toBe(true);
    const text = bad.result?.content?.[0]?.text ?? '';
    expect(text).toContain('bogus-category');
    expect(text).toContain('code-devtools');
    expect(text).toContain('voice-messaging');

    const ok = await callMcpTool('search_agents', { category: 'CODE-DEVTOOLS', limit: 2 }, 13);
    expect(ok.result?.isError).not.toBe(true);
  });

  it('exposes /pricing -> /advertise redirect and lists sponsor packages in /llms.txt, /llms-full.txt, and /index.md', async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toContainEqual({
      source: '/pricing',
      destination: '/advertise',
      permanent: true,
    });

    for (const get of [llmsTxtGet, llmsFullGet, indexMdGet]) {
      const res = await get();
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain('https://agentswitchboard.dev/advertise');
      expect(body).toContain('$29');
      expect(body).toContain('$99');
      expect(body).toContain('$249');
      expect(body).toContain('probed weekly');
      expect(body).toContain('re-checked monthly');
    }
  });

  it('explains both weekly endpoint probes and monthly Verified re-checks in VERIFIED_DEFINITION', () => {
    expect(VERIFIED_DEFINITION).toContain('probed weekly');
    expect(VERIFIED_DEFINITION).toContain('re-checked monthly');
  });
});
