import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { redirectToCanonicalCard } from '@/lib/card-route';

const req = (path: string) => new NextRequest(new URL(path, 'https://agentswitchboard.dev'));
const CANONICAL = '/stack/card.png?items=agentmail,claude-code&title=My%20stack&v=778e0521';

describe('redirectToCanonicalCard', () => {
  it('renders at the published URL, however the platform encodes it', () => {
    expect(redirectToCanonicalCard(req(CANONICAL), CANONICAL)).toBeNull();
    expect(redirectToCanonicalCard(req('/stack/card.png?items=agentmail%2Cclaude-code&title=My+stack&v=778e0521'), CANONICAL)).toBeNull();
  });

  it.each([
    ['an extra key', `${CANONICAL}&zz=1`],
    ['a stale version', '/stack/card.png?items=agentmail,claude-code&title=My%20stack&v=00000000'],
    ['no version', '/stack/card.png?items=agentmail,claude-code&title=My%20stack'],
    ['another key order', '/stack/card.png?title=My%20stack&items=agentmail,claude-code&v=778e0521'],
  ])('sends %s to the published URL', (_name, path) => {
    const res = redirectToCanonicalCard(req(path), CANONICAL);
    expect(res?.status).toBe(307);
    expect(new URL(res!.headers.get('location')!).search).toBe(new URL(CANONICAL, 'https://x').search);
  });

  it('uses x-forwarded-host and x-forwarded-proto instead of internal 0.0.0.0:8080 bind address', () => {
    const internalReq = new NextRequest('http://0.0.0.0:8080/stack/card.png?items=agentmail,claude-code&title=My%20stack', {
      headers: {
        'x-forwarded-host': 'agentswitchboard.dev',
        'x-forwarded-proto': 'https',
      },
    });
    const res = redirectToCanonicalCard(internalReq, CANONICAL);
    expect(res?.status).toBe(307);
    expect(res!.headers.get('location')).toBe(`https://agentswitchboard.dev${CANONICAL}`);
  });

  it('ignores forged x-forwarded-host headers and redirects to the canonical production origin', () => {
    const forgedReq = new NextRequest('http://0.0.0.0:8080/stack/card.png?items=agentmail,claude-code&title=My%20stack', {
      headers: {
        'x-forwarded-host': 'evil.example.com',
        'x-forwarded-proto': 'https',
      },
    });
    const res = redirectToCanonicalCard(forgedReq, CANONICAL);
    expect(res?.status).toBe(307);
    expect(res!.headers.get('location')).toBe(`https://agentswitchboard.dev${CANONICAL}`);
  });
});
