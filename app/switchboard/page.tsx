import Link from '@/components/Link';
import { Suspense } from 'react';
import type { Metadata, ResolvingMetadata } from 'next';
import { BoardControls } from '@/components/BoardControls';
import { BoardEvents } from '@/components/BoardEvents';
import { BoardLegend } from '@/components/Switchboard';
import { SwitchboardPanels } from '@/components/SwitchboardPanels';
import { boardDropName, boardOf, boardSummary } from '@/lib/board';
import { getAllCategories, getEveryAgent } from '@/lib/catalog';
import { getDropSchedule } from '@/lib/drops';
import { pageMetadata } from '@/lib/metadata';
import { boardCard, boardCardImage } from '@/lib/share-cards';
import { formatNumber, pluralize } from '@/lib/utils';

const BOARD_ID = 'board';

async function load() {
  const [catalog, categories] = await Promise.all([getEveryAgent(), getAllCategories()]);
  const board = boardOf(catalog, categories, getDropSchedule().drops[0] ?? null);
  return { board, image: boardCardImage(boardCard(board)) };
}

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const { board, image } = await load();
  return pageMetadata(
    {
      title: 'The Switchboard',
      description: `All ${formatNumber(board.listings)} AI agents, MCP servers and agent tools in the directory as jacks on one board, by category: Official listings filled in, and ${boardDropName(board)} lit.`,
      path: '/switchboard',
      image,
    },
    parent
  );
}

const inlineLink =
  'font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2';

export default async function SwitchboardPage() {
  const { board, image } = await load();
  const dropName = boardDropName(board);

  const stats = [
    { value: board.listings, label: 'Listings' },
    { value: board.official, label: 'Official' },
    { value: board.lit, label: 'Lit' },
    { value: board.panels.length, label: pluralize(board.panels.length, 'Category', 'Categories') },
  ];

  const panelStubs = board.panels.map((p) => ({
    slug: p.slug,
    name: p.name,
    count: p.jacks.length,
  }));

  return (
    <div className="container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
      <div className="mb-6 border-b-[3px] border-[var(--dir-ink)]! pb-5">
        <h1 className="mb-3 text-4xl font-extrabold leading-[0.95] tracking-[-0.02em] sm:text-5xl">The Switchboard</h1>
        <p className="mb-3 max-w-3xl text-lg text-[var(--dir-muted)]">
          Every listing in the directory as a jack on one board, in a panel for its category, the oldest first. Official
          listings are filled in, and the {formatNumber(board.lit)} added in{' '}
          {board.drop ? (
            <Link href={`/drops/${board.drop}`} className={inlineLink}>
              {dropName}
            </Link>
          ) : (
            dropName
          )}{' '}
          are lit.
        </p>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[15px]">
          {stats.map(({ value, label }) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="dir-label order-last font-semibold uppercase tracking-[0.1em] text-[var(--dir-muted)]">
                {label}
              </dt>
              <dd className="text-[18px] font-extrabold">{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
      </div>

      <BoardLegend dropName={dropName} lit={board.lit} />
      <Suspense>
        <BoardControls boardId={BOARD_ID} summary={boardSummary(board)} />
      </Suspense>

      <noscript>
        <p className="my-4 border border-[var(--dir-ink)]! px-4 py-3 text-[15px] text-[var(--dir-muted)]">
          The interactive jack board loads with JavaScript. Without it, browse by category below, view the{' '}
          <a href={image.url} className={inlineLink}>
            board PNG
          </a>
          , or read the full directory at{' '}
          <a href="/llms-full.txt" className={inlineLink}>
            /llms-full.txt
          </a>{' '}
          and{' '}
          <a href="/agents.json" className={inlineLink}>
            /agents.json
          </a>
          .
        </p>
      </noscript>

      <a href="#after-board" className="sr-only focus:not-sr-only focus:mt-3 focus:inline-block focus:font-bold">
        Skip the board
      </a>
      <BoardEvents listings={board.listings} lit={board.lit} dropName={dropName}>
        <SwitchboardPanels panels={panelStubs} id={BOARD_ID} />
      </BoardEvents>

      <div id="after-board" className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-t-[3px] border-[var(--dir-ink)]! pt-4 text-[16px] font-bold">
        <a href={image.url} download="agent-switchboard.png" className="text-[var(--dir-ink)] no-underline hover:underline">
          Download the board as an image<span className="font-semibold text-[var(--dir-muted)]"> (PNG)</span>
        </a>
        <Link href="/categories" className="text-[var(--dir-ink)] no-underline hover:underline">
          Every category<span aria-hidden="true"> →</span>
        </Link>
        <Link href="/new" className="text-[var(--dir-ink)] no-underline hover:underline">
          New listings<span aria-hidden="true"> →</span>
        </Link>
      </div>
    </div>
  );
}
