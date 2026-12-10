/**
 * Client-side instrumentation (Next.js instrumentation-client convention).
 * Errors, tracing, logs, and Session Replay activate only when
 * NEXT_PUBLIC_SENTRY_DSN is set. Replay runs in the browser only.
 */
import * as Sentry from '@sentry/nextjs';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    enableLogs: true,
    tracesSampleRate: process.env.NODE_ENV === 'development' ? 1 : 0.1,
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1,
    integrations: [Sentry.replayIntegration()],
    environment: process.env.NODE_ENV,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
