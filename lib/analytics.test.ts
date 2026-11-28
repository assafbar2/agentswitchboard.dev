import { describe, expect, it, vi } from 'vitest';

vi.mock('@vercel/analytics', () => ({ track: vi.fn() }));

import { filterAnalyticsEvent, isAutomatedBrowser, withoutTypedText } from './analytics';

describe('withoutTypedText', () => {
  it('takes what people typed out of the page URL and keeps the page', () => {
    expect(
      withoutTypedText({ type: 'pageview', url: 'https://agentswitchboard.dev/operator?q=read+my+Notion,+ping+me#connect' })
    ).toEqual({ type: 'pageview', url: 'https://agentswitchboard.dev/operator#connect' });
    expect(withoutTypedText({ type: 'event', url: 'https://agentswitchboard.dev/browse?q=postgres&task=query-a-database' }).url).toBe(
      'https://agentswitchboard.dev/browse?task=query-a-database'
    );
    expect(withoutTypedText({ type: 'pageview', url: 'https://agentswitchboard.dev/stack?items=github&title=My+tools' }).url).toBe(
      'https://agentswitchboard.dev/stack?items=github'
    );
  });

  it('leaves a URL with nothing typed in it as it was', () => {
    const event = { type: 'pageview', url: 'https://agentswitchboard.dev/compare?a=github&b=linear' };
    expect(withoutTypedText(event)).toBe(event);
  });
});

describe('isAutomatedBrowser & filterAnalyticsEvent', () => {
  const CHROME_UA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
  const SAFARI_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const FIREFOX_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0';

  it('drops events when navigator.webdriver is true, even with a normal browser UA', () => {
    const event = { type: 'pageview', url: 'https://agentswitchboard.dev/compare?a=stripe&b=paypal' };
    expect(isAutomatedBrowser({ webdriver: true, userAgent: CHROME_UA })).toBe(true);
    expect(filterAnalyticsEvent(event, { webdriver: true, userAgent: CHROME_UA })).toBeNull();
  });

  it.each([
    'Lightpanda/1.0',
    'lightpanda/1.0',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Unknown; Linux x86_64) AppleWebKit/538.1 (KHTML, like Gecko) PhantomJS/2.1.1 Safari/538.1',
    'Mozilla/5.0 Playwright/1.49.0',
    'Mozilla/5.0 Puppeteer',
    'Selenium/4.25.0',
    'WebDriver/1.0',
    'chromedp/0.11',
    'Cypress/13.15.0',
  ])('drops events for automated UA %s', (userAgent) => {
    const event = { type: 'pageview', url: 'https://agentswitchboard.dev/compare?a=stripe&b=paypal' };
    expect(isAutomatedBrowser({ webdriver: false, userAgent })).toBe(true);
    expect(filterAnalyticsEvent(event, { webdriver: false, userAgent })).toBeNull();
  });

  it.each([CHROME_UA, SAFARI_UA, FIREFOX_UA])('keeps events and strips typed text for real browser UA %s', (userAgent) => {
    const nav = { webdriver: false, userAgent };
    expect(isAutomatedBrowser(nav)).toBe(false);
    expect(
      filterAnalyticsEvent({ type: 'pageview', url: 'https://agentswitchboard.dev/browse?q=email&task=send-and-read-email' }, nav)
    ).toEqual({
      type: 'pageview',
      url: 'https://agentswitchboard.dev/browse?task=send-and-read-email',
    });
  });

  it('handles missing navigator cleanly', () => {
    expect(isAutomatedBrowser(null)).toBe(false);
    const event = { type: 'pageview', url: 'https://agentswitchboard.dev/compare' };
    expect(filterAnalyticsEvent(event, null)).toBe(event);
  });
});
