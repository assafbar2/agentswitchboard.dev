import { boardOf, encodeBoardData } from '@/lib/board';
import { getAllCategories, getEveryAgent } from '@/lib/catalog';
import { getDropSchedule } from '@/lib/drops';

export const dynamic = 'force-static';

/**
 * Compact static data for the interactive Switchboard panels (/switchboard).
 * Served from the CDN so /switchboard HTML stays lightweight (< 150 KB).
 */
export async function GET() {
  const catalog = await getEveryAgent();
  const categories = await getAllCategories();
  const board = boardOf(catalog, categories, getDropSchedule().drops[0] ?? null);
  return Response.json(encodeBoardData(board), {
    headers: { 'X-Robots-Tag': 'noindex' },
  });
}
