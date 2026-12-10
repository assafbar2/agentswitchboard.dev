/**
 * Edge runtime Sentry init. Next.js loads this from instrumentation.ts
 * only when NEXT_RUNTIME is "edge". This app's proxy runs on Node.js;
 * this file covers an edge runtime if Next boots one. No DSN means no init.
 */
import * as Sentry from '@sentry/nextjs';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    enableLogs: true,
    tracesSampleRate: process.env.NODE_ENV === 'development' ? 1 : 0.1,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV,
  });
}
