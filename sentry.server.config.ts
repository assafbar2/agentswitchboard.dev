/**
 * Node.js server Sentry init. Next.js loads this from instrumentation.ts
 * when NEXT_RUNTIME is "nodejs" (route handlers, server components, and
 * proxy.ts, which runs on the Node.js runtime). No DSN means no init.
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
