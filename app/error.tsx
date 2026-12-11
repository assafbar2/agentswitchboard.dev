'use client'; // Error boundaries must be Client Components

import { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';
import { AlertTriangle } from 'lucide-react';

export default function Error({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    // Surfaces in Vercel logs. Reported to Sentry only when the public DSN is set.
    console.error('[app-error]', error);
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
      Sentry.captureException(error);
    }
  }, [error]);

  return (
    <div className="container-wide section">
      <div className="max-w-xl mx-auto text-center py-20">
        <AlertTriangle className="w-10 h-10 text-[var(--amber)] mx-auto mb-4" />
        <h1 className="text-3xl font-bold tracking-tight mb-3">
          Something went wrong
        </h1>
        <p className="text-[var(--text-secondary)] mb-6">
          The switchboard hit a snag loading this page. It&apos;s usually
          temporary — try again in a moment.
        </p>
        {error.digest && (
          <p className="mono text-xs text-[var(--text-muted)] mb-6">
            error digest: {error.digest}
          </p>
        )}
        <button
          onClick={() => unstable_retry()}
          className="inline-flex min-h-11 items-center justify-center gap-2 bg-[var(--dir-yellow)] px-6 text-[17px] font-extrabold text-[var(--dir-on-yellow)] no-underline hover:underline cursor-pointer [font-family:var(--font-display)]"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
