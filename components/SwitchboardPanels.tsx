'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/Link';
import {
  JACK_RADIUS,
  decodeBoardData,
  jackCenter,
  lightDelay,
  panelSize,
  type BoardJack,
  type BoardPanel,
  type CompactBoardData,
} from '@/lib/board';

export interface PanelStub {
  slug: string;
  name: string;
  count: number;
}

const jackClass = (jack: BoardJack) => [jack.official && 'o', jack.lit && 'l'].filter(Boolean).join(' ') || undefined;

/**
 * Renders every category panel skeleton in SSR HTML (preserving exact SVG
 * aspect ratios so CLS is zero), then hydrates the 1,260+ interactive jacks
 * from the static CDN-cached /switchboard/board.json asset.
 */
export function SwitchboardPanels({
  panels: stubs,
  id,
}: {
  panels: PanelStub[];
  id: string;
}) {
  const [loaded, setLoaded] = useState<{ panels: Map<string, BoardPanel>; lit: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/switchboard/board.json')
      .then((res) => (res.ok ? (res.json() as Promise<CompactBoardData>) : null))
      .then((data) => {
        if (cancelled || !data) return;
        const decoded = decodeBoardData(data);
        setLoaded({
          lit: data.lit,
          panels: new Map(decoded.map((p) => [p.slug, p])),
        });
      })
      .catch(() => {
        // Keep category panel headings and links usable if the data fetch fails.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const delays = useMemo(() => {
    if (!loaded) return new Map<string, number>();
    return new Map(
      stubs
        .flatMap((s) => loaded.panels.get(s.slug)?.jacks ?? [])
        .filter((j) => j.lit)
        .map((j, k) => [j.slug, lightDelay(k, loaded.lit)])
    );
  }, [loaded, stubs]);

  return (
    <div id={id} className="board">
      {stubs.map((stub) => {
        const { width, height } = panelSize(stub.count);
        const jacks = loaded?.panels.get(stub.slug)?.jacks;
        return (
          <section key={stub.slug} data-cat={stub.slug} aria-labelledby={`board-${stub.slug}`} className="board-panel">
            <h2 id={`board-${stub.slug}`} className="board-panel-title">
              <Link href={`/categories/${stub.slug}`}>{stub.name}</Link>
              <span className="font-semibold text-[var(--dir-muted)]"> · {stub.count}</span>
            </h2>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="jacks mt-2 block h-auto w-full"
              aria-hidden={jacks ? undefined : true}
            >
              {jacks?.map((jack, i) => {
                const { x, y } = jackCenter(i);
                const delay = delays.get(jack.slug);
                return (
                  <a
                    key={jack.slug}
                    href={`/agents/${jack.slug}`}
                    className={jackClass(jack)}
                    data-p={jack.provider}
                    data-m={jack.access.join(' ')}
                    data-s={jack.sponsored ? '' : undefined}
                  >
                    <title>{jack.name}</title>
                    <circle cx={x} cy={y} r={JACK_RADIUS} style={delay ? { animationDelay: `${delay}ms` } : undefined} />
                  </a>
                );
              })}
            </svg>
          </section>
        );
      })}
    </div>
  );
}
