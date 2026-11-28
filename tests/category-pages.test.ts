import { describe, expect, it } from 'vitest';
import {
  CATEGORY_PAGE_SIZE,
  categoryPageCount,
  categoryPageHref,
  categoryPageSlice,
  categoryPaginationMeta,
  parseCategoryPageParam,
} from '@/lib/category-pages';
import { getAllCategories, getCategoryBySlug } from '@/lib/catalog';
import { generateMetadata as generatePage1Metadata } from '@/app/categories/[slug]/page';
import {
  generateMetadata as generatePaginatedMetadata,
  generateStaticParams as generatePaginatedParams,
} from '@/app/categories/[slug]/page/[page]/page';

describe('category pagination helpers', () => {
  it('uses a page size divisible by 1, 2, and 3 grid columns', () => {
    expect(CATEGORY_PAGE_SIZE % 2).toBe(0);
    expect(CATEGORY_PAGE_SIZE % 3).toBe(0);
    expect(CATEGORY_PAGE_SIZE).toBe(24);
  });

  it('computes page counts and canonical page hrefs', () => {
    expect(categoryPageCount(0)).toBe(1);
    expect(categoryPageCount(24)).toBe(1);
    expect(categoryPageCount(25)).toBe(2);
    expect(categoryPageCount(72)).toBe(3);

    expect(categoryPageHref('code-devtools', 1)).toBe('/categories/code-devtools');
    expect(categoryPageHref('code-devtools', 2)).toBe('/categories/code-devtools/page/2');
    expect(categoryPageHref('code-devtools', 10)).toBe('/categories/code-devtools/page/10');
  });

  it('parses only canonical page numbers >= 2 for /categories/[slug]/page/[page]', () => {
    expect(parseCategoryPageParam('2')).toBe(2);
    expect(parseCategoryPageParam('10')).toBe(10);
    expect(parseCategoryPageParam('15')).toBe(15);

    for (const invalid of ['', '0', '1', '01', '02', '-2', '2.5', 'abc', '2 ']) {
      expect(parseCategoryPageParam(invalid), invalid).toBeNull();
    }
  });

  it('builds canonical and prev/next pagination metadata', () => {
    const base = 'https://agentswitchboard.dev';
    expect(categoryPaginationMeta('legal', 1, 1, base)).toEqual({
      canonical: `${base}/categories/legal`,
      previous: null,
      next: null,
    });
    expect(categoryPaginationMeta('code-devtools', 1, 3, base)).toEqual({
      canonical: `${base}/categories/code-devtools`,
      previous: null,
      next: `${base}/categories/code-devtools/page/2`,
    });
    expect(categoryPaginationMeta('code-devtools', 2, 3, base)).toEqual({
      canonical: `${base}/categories/code-devtools/page/2`,
      previous: `${base}/categories/code-devtools`,
      next: `${base}/categories/code-devtools/page/3`,
    });
    expect(categoryPaginationMeta('code-devtools', 3, 3, base)).toEqual({
      canonical: `${base}/categories/code-devtools/page/3`,
      previous: `${base}/categories/code-devtools/page/2`,
      next: null,
    });
  });

  it('slices category items cleanly without overlap', () => {
    const items = Array.from({ length: 50 }, (_, i) => i + 1);
    const p1 = categoryPageSlice(items, 1);
    const p2 = categoryPageSlice(items, 2);
    const p3 = categoryPageSlice(items, 3);
    expect(p1).toEqual({ page: 1, pages: 3, start: 0, items: items.slice(0, 24) });
    expect(p2).toEqual({ page: 2, pages: 3, start: 24, items: items.slice(24, 48) });
    expect(p3).toEqual({ page: 3, pages: 3, start: 48, items: items.slice(48, 50) });
  });
});

describe('category static pagination routes', () => {
  it('generateStaticParams emits pages 2..N for multi-page categories only', async () => {
    const [categories, params] = await Promise.all([getAllCategories(), generatePaginatedParams()]);
    expect(params.length).toBeGreaterThan(0);
    expect(params.every((p) => p.page !== '1')).toBe(true);

    const bySlug = new Map<string, string[]>();
    for (const { slug, page } of params) {
      bySlug.set(slug, [...(bySlug.get(slug) ?? []), page]);
    }

    for (const cat of categories) {
      const pages = categoryPageCount(cat.agentCount ?? 0);
      const expected = pages > 1 ? Array.from({ length: pages - 1 }, (_, i) => String(i + 2)) : [];
      expect(bySlug.get(cat.slug) ?? [], cat.slug).toEqual(expected);
    }
  });

  it('sets canonical and prev/next metadata cleanly on page 1 and page 2', async () => {
    const multi = (await getAllCategories()).find((c) => (c.agentCount ?? 0) > CATEGORY_PAGE_SIZE)!;
    const single = (await getAllCategories()).find((c) => (c.agentCount ?? 0) > 0 && (c.agentCount ?? 0) <= CATEGORY_PAGE_SIZE)!;

    const multiPage1 = await generatePage1Metadata({ params: Promise.resolve({ slug: multi.slug }) });
    expect(multiPage1.alternates?.canonical).toBe(`https://agentswitchboard.dev/categories/${multi.slug}`);
    expect(multiPage1.pagination).toEqual({
      previous: null,
      next: `https://agentswitchboard.dev/categories/${multi.slug}/page/2`,
    });

    const multiPage2 = await generatePaginatedMetadata({ params: Promise.resolve({ slug: multi.slug, page: '2' }) });
    expect(multiPage2.title).toBe(`${multi.name} AI Agents — Page 2`);
    expect(multiPage2.alternates?.canonical).toBe(`https://agentswitchboard.dev/categories/${multi.slug}/page/2`);
    const totalPages = categoryPageCount((await getCategoryBySlug(multi.slug))!.agents.length);
    expect(multiPage2.pagination).toEqual({
      previous: `https://agentswitchboard.dev/categories/${multi.slug}`,
      next: totalPages > 2 ? `https://agentswitchboard.dev/categories/${multi.slug}/page/3` : null,
    });

    const singlePage1 = await generatePage1Metadata({ params: Promise.resolve({ slug: single.slug }) });
    expect(singlePage1.alternates?.canonical).toBe(`https://agentswitchboard.dev/categories/${single.slug}`);
    expect(singlePage1.pagination).toEqual({ previous: null, next: null });
  });
});
