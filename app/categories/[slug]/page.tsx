import { CategoryPageView } from '@/components/CategoryPageView';
import { getCategoryBySlug, getAllCategories, getEveryAgent } from '@/lib/catalog';
import { categoryPageCount, categoryPaginationMeta } from '@/lib/category-pages';
import { categoryCard, categoryCardImage } from '@/lib/share-cards';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://agentswitchboard.dev';

// The catalog changes only with a deploy: an unknown slug is the static 404,
// not a render per request.
export const dynamicParams = false;

export async function generateStaticParams() {
  const categories = await getAllCategories();
  return categories.map((cat) => ({ slug: cat.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [result, catalog] = await Promise.all([getCategoryBySlug(slug), getEveryAgent()]);
  if (!result) return { title: 'Category Not Found' };

  const { category, agents } = result;
  const pages = categoryPageCount(agents.length);
  const { canonical, previous, next } = categoryPaginationMeta(slug, 1, pages, BASE_URL);
  const title = `${category.name} AI Agents`;
  const description =
    category.description ||
    `Browse the best ${category.name} AI agents — compare features, access methods, and integrations.`;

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

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [result, categories] = await Promise.all([getCategoryBySlug(slug), getAllCategories()]);
  if (!result) notFound();

  return <CategoryPageView category={result.category} agents={result.agents} categories={categories} page={1} />;
}
