import Link from '@/components/Link';
import { CategoryRail } from '@/components/CategoryRail';
import { AgentCard } from '@/components/AgentCard';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { JsonLd } from '@/components/JsonLd';
import {
  categoryPageHref,
  categoryPageSlice,
  categoryPaginationMeta,
} from '@/lib/category-pages';
import { isNew, NEW_DAYS, newSince } from '@/lib/freshness';
import type { Agent, Category } from '@/lib/types';
import { Building2 } from 'lucide-react';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://agentswitchboard.dev';

const headerLink =
  'inline-flex min-h-11 items-center gap-1.5 rounded-none border-2 border-[var(--dir-ink)]! px-3 text-sm font-bold uppercase tracking-[0.06em] text-[var(--dir-ink)] no-underline hover:bg-[var(--dir-rule)] hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dir-ink)]';

export function CategoryPageView({
  category,
  agents,
  categories,
  page,
}: {
  category: Category;
  agents: Agent[];
  categories: Category[];
  page: number;
}) {
  const officialCount = agents.filter((a) => a.official).length;
  const since = newSince();
  const newCount = agents.filter((a) => isNew(a.createdAt, since)).length;
  const shown = categoryPageSlice(agents, page);
  const { canonical } = categoryPaginationMeta(category.slug, shown.page, shown.pages, BASE_URL);
  const range = `${shown.start + 1}–${shown.start + shown.items.length} of ${agents.length}`;

  const listSchema = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: shown.page > 1 ? `${category.name} AI Agents — Page ${shown.page}` : `${category.name} AI Agents`,
    description: category.description,
    url: canonical,
    numberOfItems: shown.items.length,
    itemListElement: shown.items.map((agent, i) => ({
      '@type': 'ListItem',
      position: shown.start + i + 1,
      name: agent.name,
      url: `${BASE_URL}/agents/${agent.slug}`,
    })),
  };

  return (
    <div className="lg:flex">
      <div className="container-wide section min-w-0 flex-1 font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
        <JsonLd schema={listSchema} />
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-[var(--dir-yellow)] px-3 py-2 text-[var(--dir-on-yellow)]">
          <span className="hidden sm:block shrink-0 self-center" aria-hidden="true">
            <CategoryIcon name={category.icon} className="w-7 h-7" />
          </span>
          <h1 className="min-w-0 wrap-break-word text-3xl sm:text-4xl font-extrabold uppercase leading-none tracking-[0.02em]">
            {category.name}
          </h1>
          <span className="text-xl sm:text-2xl font-semibold leading-none">
            · {agents.length}
          </span>
        </div>

        <div className="mb-6 flex flex-wrap items-start gap-3 border-b-[3px] border-[var(--dir-ink)]! pb-4">
          {category.description && (
            <p className="min-w-0 flex-1 basis-60 text-lg text-[var(--dir-muted)]">{category.description}</p>
          )}
          {(newCount > 0 || officialCount > 0) && (
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {newCount > 0 && (
                <Link href={`/browse?category=${category.slug}&sort=newest`} className={headerLink}>
                  {newCount} new in {NEW_DAYS} days
                </Link>
              )}
              {officialCount > 0 && (
                <Link href={`/browse?official=1&category=${category.slug}`} className={headerLink}>
                  <Building2 className="w-3.5 h-3.5" aria-hidden />
                  {officialCount} official
                </Link>
              )}
            </div>
          )}
        </div>

        <h2 className="sr-only">
          {shown.pages > 1 ? `Listings (page ${shown.page} of ${shown.pages})` : 'Listings'}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-10">
          {shown.items.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </div>

        {agents.length === 0 && (
          <p className="text-[var(--dir-muted)] py-16">
            No agents in this category yet.
          </p>
        )}

        {shown.pages > 1 && (
          <nav
            aria-label="Category pages"
            className="mt-8 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-t-[3px] border-[var(--dir-ink)]! pt-4 text-[16px] font-bold"
          >
            {shown.page > 1 ? (
              <Link
                href={categoryPageHref(category.slug, shown.page - 1)}
                rel="prev"
                className="text-[var(--dir-ink)] no-underline hover:underline"
              >
                <span aria-hidden="true">← </span>Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="order-first w-full text-[var(--dir-muted)] font-normal sm:order-none sm:w-auto">
              Page {shown.page} of {shown.pages} · {range}
            </span>
            {shown.page < shown.pages ? (
              <Link
                href={categoryPageHref(category.slug, shown.page + 1)}
                rel="next"
                className="text-[var(--dir-ink)] no-underline hover:underline"
              >
                Next<span aria-hidden="true"> →</span>
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </div>

      <CategoryRail categories={categories} activeSlug={category.slug} />
    </div>
  );
}
