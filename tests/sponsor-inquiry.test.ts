import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AdvertisePage from '@/app/advertise/page';
import * as sponsorRoute from '@/app/api/sponsor-inquiry/route';
import { REST_REQUESTS_PER_MINUTE, restRateLimit } from '@/lib/rest-rate-limit';
import {
  SPONSOR_EMAIL,
  SPONSOR_INQUIRY_LIMITS,
  sponsorInquirySchema,
  submitSponsorInquiry,
} from '@/lib/sponsor-inquiry';

const AGENTMAIL_SEND =
  'https://api.agentmail.to/v0/inboxes/barnir%40agentmail.to/messages/send';
const WORK_EMAIL = 'Sponsor.Lead+ads@acme.example';

function post(body: unknown, ip = '198.51.100.10') {
  return sponsorRoute.POST(
    new Request('http://localhost/api/sponsor-inquiry', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0',
        'x-forwarded-for': ip,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}

function consoleOutput(spies: MockInstance[]): string {
  return spies
    .flatMap((spy) => spy.mock.calls.flat())
    .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg) ?? String(arg)))
    .join('\n');
}

function leads(logSpy: MockInstance): Record<string, unknown>[] {
  return logSpy.mock.calls
    .map(([line]) => {
      try {
        return JSON.parse(String(line));
      } catch {
        return null;
      }
    })
    .filter((line): line is Record<string, unknown> => Boolean(line?.asb_lead));
}

describe('sponsorInquirySchema', () => {
  it('accepts valid full and minimal payloads', () => {
    expect(
      sponsorInquirySchema.safeParse({
        listing: 'Acme MCP',
        email: WORK_EMAIL,
        tier: '4-weeks',
        target: 'send-and-read-email',
        note: 'Starting first week of December.',
      }).success
    ).toBe(true);

    expect(
      sponsorInquirySchema.safeParse({
        listing: 'acme-mcp',
        email: 'hi@acme.dev',
        tier: '1-week',
      }).success
    ).toBe(true);
  });

  it('rejects missing fields, bad email, unknown tier, and extra keys', () => {
    expect(sponsorInquirySchema.safeParse({ listing: 'A', email: WORK_EMAIL, tier: '1-week' }).success).toBe(false);
    expect(sponsorInquirySchema.safeParse({ listing: 'Acme', email: 'not-an-email', tier: '1-week' }).success).toBe(false);
    expect(sponsorInquirySchema.safeParse({ listing: 'Acme', email: WORK_EMAIL, tier: '1-year' }).success).toBe(false);
    expect(
      sponsorInquirySchema.safeParse({ listing: 'Acme', email: WORK_EMAIL, tier: '1-week', extra: 'nope' }).success
    ).toBe(false);
  });
});

describe('POST /api/sponsor-inquiry', () => {
  let logSpy: MockInstance;
  let consoleSpies: MockInstance[];

  beforeEach(() => {
    vi.stubEnv('AGENTMAIL_API_KEY', 'test-agentmail-key');
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleSpies = [
      logSpy,
      ...(['info', 'warn', 'error', 'debug'] as const).map((m) =>
        vi.spyOn(console, m).mockImplementation(() => {})
      ),
    ];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('delivers valid inquiries privately to AgentMail, logs a PII-free lead, and returns 202 uncached', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await post(
      {
        listing: 'Acme Mail MCP',
        email: WORK_EMAIL,
        tier: '4-weeks',
        target: 'send-and-read-email',
        note: 'Looking to start Dec 7.',
      },
      '198.51.100.11'
    );

    expect(res.status).toBe(202);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(await res.json()).toMatchObject({ status: 'received' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(AGENTMAIL_SEND);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer test-agentmail-key');
    const payload = JSON.parse(String(init?.body));
    expect(payload.to).toEqual([SPONSOR_EMAIL]);
    expect(payload.subject).toContain('4 weeks ($99)');
    expect(payload.subject).toContain('Acme Mail MCP');
    expect(payload.text).toContain(WORK_EMAIL);
    expect(payload.text).toContain('send-and-read-email');
    expect(payload.text).toContain('Looking to start Dec 7.');

    // Lead line records listing/tier/target without leaking the work email or note.
    expect(leads(logSpy)).toEqual([
      {
        asb_lead: 'sponsor_inquiry',
        surface: 'site',
        client: 'browser',
        listing: 'Acme Mail MCP',
        tier: '4-weeks',
        target: 'send-and-read-email',
      },
    ]);
    expect(consoleOutput(consoleSpies)).not.toContain(WORK_EMAIL);
    expect(consoleOutput(consoleSpies)).not.toContain('Looking to start Dec 7.');
  });

  it('silently accepts honeypot submissions with 202 without sending email or logging a lead', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await post(
      {
        listing: 'Spam Bot Co',
        email: 'bot@spam.example',
        tier: '12-weeks',
        website: 'https://spam.example',
      },
      '198.51.100.12'
    );

    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: 'received' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(leads(logSpy)).toEqual([]);
  });

  it('rejects bad JSON, oversized bodies, invalid fields, and extra properties with 400', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const oversized = JSON.stringify({ listing: 'Acme', email: WORK_EMAIL, tier: '1-week', note: 'x'.repeat(9000) });
    for (const bad of [
      'not json',
      oversized,
      { listing: 'A', email: WORK_EMAIL, tier: '1-week' },
      { listing: 'Acme', email: 'bad', tier: '1-week' },
      { listing: 'Acme', email: WORK_EMAIL, tier: 'invalid-tier' },
      { listing: 'Acme', email: WORK_EMAIL, tier: '1-week', unexpected: true },
    ]) {
      const res = await post(bad, '198.51.100.13');
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'invalid_request' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(leads(logSpy)).toEqual([]);
  });

  it('returns 503 when AGENTMAIL_API_KEY is unset and 502 on delivery failure without logging the email', async () => {
    vi.stubEnv('AGENTMAIL_API_KEY', '');
    const unavailable = await post(
      { listing: 'Acme', email: WORK_EMAIL, tier: '1-week' },
      '198.51.100.14'
    );
    expect(unavailable.status).toBe(503);
    const unavailableBody = await unavailable.json();
    expect(unavailableBody.error).toBe('unavailable');
    expect(unavailableBody.message).toContain(SPONSOR_EMAIL);

    vi.stubEnv('AGENTMAIL_API_KEY', 'test-agentmail-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })));
    const failed = await post(
      { listing: 'Acme', email: WORK_EMAIL, tier: '1-week' },
      '198.51.100.15'
    );
    expect(failed.status).toBe(502);
    expect((await failed.json()).error).toBe('delivery_failed');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError(`network error for ${WORK_EMAIL}`);
      })
    );
    const thrown = await post(
      { listing: 'Acme', email: WORK_EMAIL, tier: '1-week' },
      '198.51.100.16'
    );
    expect(thrown.status).toBe(502);
    expect(consoleOutput(consoleSpies)).not.toContain(WORK_EMAIL);
  });

  it(`enforces the per-IP sponsor inquiry limit (${SPONSOR_INQUIRY_LIMITS.perIpPerHour}/hour)`, async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const ip = '198.51.100.20';

    for (let i = 0; i < SPONSOR_INQUIRY_LIMITS.perIpPerHour; i++) {
      const res = await post({ listing: `Acme ${i}`, email: WORK_EMAIL, tier: '1-week' }, ip);
      expect(res.status).toBe(202);
    }

    const limited = await post({ listing: 'Acme over limit', email: WORK_EMAIL, tier: '1-week' }, ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await limited.json()).toMatchObject({ status: 'rate_limited' });
  });

  it('enforces the shared restRateLimit() per-minute ceiling before parsing body', async () => {
    const ip = '198.51.100.25';
    const probe = new Request('http://localhost/api/sponsor-inquiry', { headers: { 'x-forwarded-for': ip } });
    for (let i = 0; i < REST_REQUESTS_PER_MINUTE; i++) {
      expect(restRateLimit('/api/sponsor-inquiry', probe)).toBeNull();
    }
    const limited = await post('not even json', ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await limited.json()).toMatchObject({ error: 'rate_limited' });
  });

  it('rejects cross-origin requests with 403 and placeholder probe domains (example.com) with 400', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const cross = await sponsorRoute.POST(
      new Request('https://agentswitchboard.dev/api/sponsor-inquiry', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
        body: JSON.stringify({ listing: 'Acme', email: WORK_EMAIL, tier: '1-week' }),
      })
    );
    expect(cross.status).toBe(403);

    const probe = await post({ listing: 'probe', email: 'probe@example.com', tier: '1-week' }, '198.51.100.31');
    expect(probe.status).toBe(400);
    expect(await probe.json()).toMatchObject({ error: 'invalid_request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sanitizes CRLF characters out of the email subject line', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const outcome = await submitSponsorInquiry(
      { listing: 'Acme\r\nBcc: evil@attacker.example', email: WORK_EMAIL, tier: '1-week' },
      { 'x-forwarded-for': '198.51.100.30' },
      { fetchImpl: fetchMock, apiKey: 'test-key' }
    );
    expect(outcome.status).toBe('received');
    const [, init] = fetchMock.mock.calls[0];
    const payload = JSON.parse(String(init?.body));
    expect(payload.subject).not.toMatch(/[\r\n]/);
  });
});

describe('/advertise page', () => {
  it('renders the minimal sponsor intake form with all packages and zero on-site payment links', () => {
    const html = renderToStaticMarkup(AdvertisePage());
    expect(html).toContain('Advertise with Us');
    expect(html).toContain('$29');
    expect(html).toContain('$99');
    expect(html).toContain('$249');
    expect(html).toContain('Company or listing');
    expect(html).toContain('Work email');
    expect(html).toContain('Package');
    expect(html).toContain('Target task or category');
    expect(html).toContain('Note or preferred start week');
    expect(html).toContain('name="website"');
    expect(html).toContain('Request a slot');
    expect(html).not.toMatch(/href="https?:\/\/[^"]*(stripe|buy\.)/i);
  });
});
