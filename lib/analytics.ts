declare global {
  interface Window {
    umami?: { track?: (event: string, data?: Record<string, string | number | boolean>) => void };
  }
}

/**
 * Counts a lightweight client analytics event when Umami is loaded; otherwise a
 * safe no-op. Fire and forget: analytics never fails or delays what the visitor
 * did. Never pass search text; counts and slugs only.
 */
export function count(event: string, data?: Record<string, string | number | boolean>): void {
  try {
    if (typeof window !== 'undefined' && typeof window.umami?.track === 'function') {
      window.umami.track(event, data);
    }
  } catch {
    // Analytics is optional.
  }
}

/** URL parameters that carry words people typed: searches and requests, and stack titles. */
const TYPED_PARAMS = ['q', 'title'];

/** User-Agent pattern for named headless engines whose analytics beacons should be dropped. */
export const AUTOMATED_BROWSER_UA =
  /Lightpanda|HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium|WebDriver|chromedp|Cypress/i;

export interface BrowserEnv {
  webdriver?: boolean;
  userAgent?: string;
}

/** True when running inside a WebDriver-controlled or named headless browser. */
export function isAutomatedBrowser(
  nav: BrowserEnv | null | undefined = typeof navigator !== 'undefined' ? navigator : null
): boolean {
  if (!nav) return false;
  if (nav.webdriver === true) return true;
  return typeof nav.userAgent === 'string' && AUTOMATED_BROWSER_UA.test(nav.userAgent);
}

/** A page view or event with the typed words taken out of its page URL; the page still counts. */
export function withoutTypedText<E extends { url: string }>(event: E): E {
  const url = new URL(event.url);
  if (!TYPED_PARAMS.some((name) => url.searchParams.has(name))) return event;
  for (const name of TYPED_PARAMS) url.searchParams.delete(name);
  return { ...event, url: url.toString() };
}

/**
 * Vercel Web Analytics `beforeSend` hook: drops events from automated or
 * headless browsers and strips typed query parameters from real visitors' URLs.
 */
export function filterAnalyticsEvent<E extends { url: string }>(
  event: E,
  nav?: BrowserEnv | null
): E | null {
  if (isAutomatedBrowser(nav)) return null;
  return withoutTypedText(event);
}
