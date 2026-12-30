'use client';

import { Analytics } from '@vercel/analytics/react';
import { filterAnalyticsEvent } from '@/lib/analytics';

export function SiteAnalytics({ enabled = true }: { enabled?: boolean }) {
  if (!enabled) return null;
  return <Analytics beforeSend={(event) => filterAnalyticsEvent(event)} />;
}
