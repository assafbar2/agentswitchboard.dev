'use client';

/**
 * Counts interactive `useit_deeplink` clicks on "Add to Cursor" links inside a
 * compare table. One listener for the page keeps curated compare tables
 * server-rendered without firing an auto-mount pageview duplicate.
 */

import type { MouseEvent, ReactNode } from 'react';
import { count } from '@/lib/analytics';

export function CompareEvents({ children }: { children: ReactNode }) {
  function onClick(event: MouseEvent<HTMLDivElement>) {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-useit="deeplink"]');
    const { slug, client } = link?.dataset ?? {};
    if (slug && client) count('useit_deeplink', { slug, client, from: 'compare' });
  }

  return <div onClick={onClick}>{children}</div>;
}
