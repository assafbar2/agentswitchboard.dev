import { pageSlice, type PageSlice } from './search';

/**
 * Listings per /categories/[slug] page. Divides evenly into the 1-, 2-, and
 * 3-column grids while keeping every prerendered category HTML page under
 * 150 KB raw (including RSC flight payload).
 */
export const CATEGORY_PAGE_SIZE = 24;

export function categoryPageCount(total: number, size = CATEGORY_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/** Page 1 lives at /categories/<slug>; later pages live at /categories/<slug>/page/<n>. */
export function categoryPageHref(slug: string, page: number): string {
  return page <= 1 ? `/categories/${slug}` : `/categories/${slug}/page/${page}`;
}

/**
 * Parses the [page] route segment for /categories/[slug]/page/[page].
 * Only canonical integer strings >= 2 are valid; page 1 lives at /categories/[slug].
 */
export function parseCategoryPageParam(raw: string): number | null {
  if (!/^[2-9]\d*$|^1\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 2 ? n : null;
}

export function categoryPageSlice<T>(items: T[], page: number, size = CATEGORY_PAGE_SIZE): PageSlice<T> {
  return pageSlice(items, page, size);
}

export interface CategoryPaginationMeta {
  canonical: string;
  previous: string | null;
  next: string | null;
}

export function categoryPaginationMeta(
  slug: string,
  page: number,
  pages: number,
  baseUrl: string
): CategoryPaginationMeta {
  const base = baseUrl.replace(/\/$/, '');
  return {
    canonical: `${base}${categoryPageHref(slug, page)}`,
    previous: page > 1 ? `${base}${categoryPageHref(slug, page - 1)}` : null,
    next: page < pages ? `${base}${categoryPageHref(slug, page + 1)}` : null,
  };
}
