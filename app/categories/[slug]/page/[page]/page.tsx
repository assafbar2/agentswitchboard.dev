import { CategoryPageView } from '@/components/CategoryPageView';
import { getCategoryBySlug, getAllCategories, getEveryAgent } from '@/lib/catalog';
import {
  categoryPageCount,
  categoryPaginationMeta,
  parseCategoryPageParam,
} from '@/lib/category-pages';
import { categoryCard, categoryCardImage } from '@/lib/share-cards';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://agentswitchboard.dev';

// Only pages 2..N of real categories are statically generated; page 1 lives at /categories/[slug].
export const dynamicParams = false;

export async function generateStaticParams() {
  const categories = await getAllCategories();
  const params: { slug: string; page: string }[] = [];
  for (const cat of categories) {
    const pages = categoryPageCount(cat.agentCount ?? 0);
    for (let page = 2; page <= pages; page++) {
      params.push({ slug: cat.slug, page: String(page) });
    }
  }
  return params;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; page: string }>;
}): Promise<Metadata> {
  const { slug, page: rawPage } = await params;
  const page = parseCategoryPageParam(rawPage);
  if (!page) return { title: 'Category Page Not Found' };

  const [result, catalog] = await Promise.all([getCategoryBySlug(slug), getEveryAgent()]);
  if (!result) return { title: 'Category Not Found' };

  const { category, agents } = result;
  const pages = categoryPageCount(agents.length);
  if (page > pages) return { title: 'Category Page Not Found' };

  const { canonical, previous, next } = categoryPaginationMeta(slug, page, pages, BASE_URL);
  const title = `${category.name} AI Agents — Page ${page}`;
  const description =
    category.description ||
    `Browse ${category.name} AI agents (page ${page} of ${pages}) — compare features, access methods, and integrations.`;

  return {
    title,
    description,
    alternates: { canonical },
    pagination: { previous, next },
    openGraph: {
      title: `${title} | Agent Switchboard`,
      description,
      url: canonical,
      type: 'website',
      siteName: 'Agent Switchboard',
      images: [categoryCardImage(slug, categoryCard(category, agents, catalog))],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | Agent Switchboard`,
      description,
    },
  };
}

export default async function CategoryPaginatedPage({
  params,
}: {
  params: Promise<{ slug: string; page: string }>;
}) {
  const { slug, page: rawPage } = await params;
  const page = parseCategoryPageParam(rawPage);
  if (!page) notFound();

  const [result, categories] = await Promise.all([getCategoryBySlug(slug), getAllCategories()]);
  if (!result) notFound();

  const pages = categoryPageCount(result.agents.length);
  if (page > pages) notFound();

  return <CategoryPageView category={result.category} agents={result.agents} categories={categories} page={page} />;
}
