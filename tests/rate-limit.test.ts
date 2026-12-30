import { describe, expect, it } from 'vitest';
import { clientIp, fixedWindowLimiter, inCidr, isAssistantPlatformIp } from '@/lib/rate-limit';

describe('fixedWindowLimiter', () => {
  it('allows up to the limit in a window, then reports when to retry', () => {
    const limiter = fixedWindowLimiter({ limit: 2, windowMs: 60_000 });
    expect(limiter.take('a', 0)).toEqual({ ok: true, remaining: 1 });
    expect(limiter.take('a', 1_000)).toEqual({ ok: true, remaining: 0 });
    expect(limiter.take('a', 15_000)).toEqual({ ok: false, retryAfterSeconds: 45 });
  });

  it('keeps separate counts per key and resets after the window', () => {
    const limiter = fixedWindowLimiter({ limit: 1, windowMs: 1_000 });
    expect(limiter.take('a', 0).ok).toBe(true);
    expect(limiter.take('b', 0).ok).toBe(true);
    expect(limiter.take('a', 500).ok).toBe(false);
    expect(limiter.take('a', 1_000).ok).toBe(true);
  });

  it('stays bounded in memory by dropping the oldest keys', () => {
    const limiter = fixedWindowLimiter({ limit: 1, windowMs: 60_000, maxKeys: 2 });
    limiter.take('a', 0);
    limiter.take('b', 0);
    limiter.take('c', 0);
    // 'a' was evicted, so it starts a fresh window.
    expect(limiter.take('a', 1).ok).toBe(true);
    expect(limiter.take('c', 1).ok).toBe(false);
  });

  it('charges multi-item batch costs accurately against the window limit', () => {
    const limiter = fixedWindowLimiter({ limit: 10, windowMs: 60_000 });
    expect(limiter.take('batch', 0, 6)).toEqual({ ok: true, remaining: 4 });
    expect(limiter.take('batch', 1_000, 5)).toEqual({ ok: false, retryAfterSeconds: 59 });
    expect(limiter.take('batch', 2_000, 4)).toEqual({ ok: true, remaining: 0 });
  });
});

describe('clientIp', () => {
  it('uses the first x-forwarded-for entry', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe('203.0.113.7');
  });

  it('falls back to x-real-ip, then "unknown"', () => {
    expect(clientIp({ 'x-real-ip': '198.51.100.2' })).toBe('198.51.100.2');
    expect(clientIp({})).toBe('unknown');
  });
});

describe('inCidr', () => {
  it('matches addresses inside the block, edges included', () => {
    expect(inCidr('160.79.104.0', '160.79.104.0/21')).toBe(true);
    expect(inCidr('160.79.111.255', '160.79.104.0/21')).toBe(true);
    expect(inCidr('160.79.112.0', '160.79.104.0/21')).toBe(false);
    expect(inCidr('160.79.103.255', '160.79.104.0/21')).toBe(false);
  });

  it('is false for IPv6, junk, and bad blocks', () => {
    expect(inCidr('2001:db8::1', '160.79.104.0/21')).toBe(false);
    expect(inCidr('unknown', '160.79.104.0/21')).toBe(false);
    expect(inCidr('160.79.104.1', '160.79.104.0/33')).toBe(false);
  });
});

describe('isAssistantPlatformIp', () => {
  it("knows Anthropic's outbound range and nothing else", () => {
    expect(isAssistantPlatformIp('160.79.105.20')).toBe(true);
    // Anthropic's second published outbound range.
    expect(isAssistantPlatformIp('153.61.215.9')).toBe(true);
    expect(isAssistantPlatformIp('203.0.113.7')).toBe(false);
  });
});
