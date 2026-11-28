import { Suspense } from 'react';
import type { Metadata, ResolvingMetadata } from 'next';
import { CompareBareShell, CompareClient } from '@/components/CompareClient';
import { getEveryAgent } from '@/lib/catalog';
import { curatedComparisons } from '@/lib/compare';
import type { CuratedComparisonSummary } from '@/lib/compare-client';
import { pageMetadata } from '@/lib/metadata';
import { comparisonsCard, comparisonsCardImage } from '@/lib/share-cards';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://agentswitchboard.dev';

/**
 * Pure static shell for /compare. Arbitrary ?a=…&b=… mixes hydrate on the
 * client against CDN-cached GET /api/compare so /compare never runs per-request
 * SSR; curated /compare/<a>-vs-<b> pages remain static SSG under [pair].
 */
export const dynamic = 'force-static';

async function loadCurated() {
  const catalog = await getEveryAgent();
  return curatedComparisons(catalog);
}

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const comparisons = await loadCurated();
  return pageMetadata(
    {
      title: 'Compare AI agents side by side',
      description:
        'Put up to three AI agents, MCP servers and tools side by side: what each does, how you connect it, the sign-in it needs, and its skills.',
      path: '/compare',
      image: comparisonsCardImage(comparisonsCard(comparisons.map((c) => c.agents))),
    },
    parent
  );
}

export default async function ComparePage() {
  const comparisons = await loadCurated();
  const summaries: CuratedComparisonSummary[] = comparisons.map((c) => ({
    slug: c.slug,
    items: c.items,
    intro: c.intro,
    agents: c.agents.map((a) => ({
      slug: a.slug,
      name: a.name,
      iconUrl: a.iconUrl,
    })),
  }));

  return (
    <Suspense fallback={<CompareBareShell comparisons={summaries} />}>
      <CompareClient comparisons={summaries} baseUrl={BASE_URL} />
    </Suspense>
  );
}
