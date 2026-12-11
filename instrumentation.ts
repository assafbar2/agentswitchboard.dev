/**
 * Next.js server instrumentation. Sentry activates only when a DSN is set
 * (NEXT_PUBLIC_SENTRY_DSN, or SENTRY_DSN for server and edge). Without one
 * this is a no-op, so local dev and forks run with zero observability config.
 */
import * as Sentry from '@sentry/nextjs';
import type { Instrumentation } from 'next';

function sentryDsn(): string | undefined {
  return process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN || undefined;
}

export async function register() {
  if (!sentryDsn()) return;

  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!sentryDsn()) return;
  return Sentry.captureRequestError(...args);
};
