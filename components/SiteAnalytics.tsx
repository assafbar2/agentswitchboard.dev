'use client';

import { Analytics } from '@vercel/analytics/react';
import { filterAnalyticsEvent } from '@/lib/analytics';

export function SiteAnalytics() {
  return <Analytics beforeSend={(event) => filterAnalyticsEvent(event)} />;
}
