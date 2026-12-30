import { describe, expect, it } from 'vitest';
import { POST } from '@/app/api/[transport]/route';

function mcpPost(body: string, contentType = 'application/json'): Request {
  return new Request('https://agentswitchboard.dev/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': contentType,
      accept: 'application/json, text/event-stream',
      'user-agent': 'asb-verify/1.0',
    },
    body,
  });
}

describe('POST /api/mcp malformed JSON handling', () => {
  it('returns 400 JSON-RPC -32700 immediately for an empty body', async () => {
    const res = await POST(mcpPost(''));
    expect(res.status).toBe(400);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const json = await res.json();
    expect(json).toEqual({
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error: request body must be valid JSON.' },
      id: null,
    });
  });

  it('returns 400 JSON-RPC -32700 immediately for malformed JSON', async () => {
    const res = await POST(mcpPost('{bad json'));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe(-32700);
  });

  it('returns 400 JSON-RPC -32600 for non-object JSON primitives', async () => {
    const res = await POST(mcpPost('"hello"'));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe(-32600);
  });

  it('returns 400 JSON-RPC -32600 for an empty JSON-RPC batch array', async () => {
    const res = await POST(mcpPost('[]'));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe(-32600);
  });

  it('rejects oversized JSON-RPC batches above 10 items with 400 -32600', async () => {
    const batch = Array.from({ length: 11 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i + 1,
      method: 'tools/list',
    }));
    const res = await POST(mcpPost(JSON.stringify(batch)));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe(-32600);
    expect(json.error.message).toContain('exceeds maximum of 10');
  });
});
