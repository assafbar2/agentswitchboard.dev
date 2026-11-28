'use client';

import Link from '@/components/Link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AgentIcon } from '@/components/AgentIcon';
import { CompareEvents } from '@/components/CompareEvents';
import { CopyButton } from '@/components/CopyButton';
import type { CompareValue } from '@/lib/compare';
import {
  buildCompareApiUrl,
  compareSharePath,
  compareValueText,
  cursorInstallUrlFromMcpCell,
  findCuratedSummary,
  parseCompareResponse,
  relativeIconUrl,
  type CompareApiAgent,
  type CompareApiRow,
  type CompareApiSuggestion,
  type CompareClientState,
  type CuratedComparisonSummary,
} from '@/lib/compare-client';
import { COMPARE_MAX, compareHref } from '@/lib/compare-link';
import { pluralize } from '@/lib/utils';

const LINK = 'font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2';
const ADD =
  'inline-flex min-h-10 items-center rounded-none border-2 border-[var(--dir-ink)]! bg-[var(--dir-paper)] px-3 text-sm font-extrabold uppercase tracking-[0.06em] text-[var(--dir-ink)] no-underline hover:bg-[var(--dir-yellow)] hover:text-[var(--dir-on-yellow)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dir-ink)]';
const RETRY =
  'inline-flex min-h-10 cursor-pointer items-center rounded-none border-2 border-[var(--dir-ink)]! bg-[var(--dir-yellow)] px-4 text-sm font-extrabold uppercase tracking-[0.06em] text-[var(--dir-on-yellow)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dir-ink)]';

const LIST_MAX = 8;
const DEFAULT_TITLE = 'Compare AI agents side by side — Agent Switchboard';
const BARE_LEAD = `Put up to ${COMPARE_MAX} listings side by side: what each does, how you connect it, the sign-in it needs and its skills, from each listing’s own data.`;

function CellValue({ value }: { value: CompareValue | undefined }) {
  if (value === undefined) return <span className="text-[var(--dir-muted)]">—</span>;
  if (typeof value === 'string') return <>{value}</>;
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-[var(--dir-muted)]">None listed</span>;
    const more = value.length - LIST_MAX;
    return (
      <>
        {value.slice(0, LIST_MAX).join(', ')}
        {more > 0 && `, and ${more} more`}
      </>
    );
  }
  return (
    <>
      {value.note && <span className="dir-label block text-[12px] text-[var(--dir-muted)]">{value.note}</span>}
      <code className="mono text-[13px] font-bold break-all">{value.code}</code>
    </>
  );
}

function HowItWorks() {
  return (
    <section aria-labelledby="compare-how" className="mb-10">
      <h2 id="compare-how" className="dir-bar">
        How it works
      </h2>
      <ol className="mt-3 list-decimal space-y-2 pl-6 text-[17px]">
        <li>
          Press <span className="font-bold">Compare</span> on any listing&apos;s card or page. Up to {COMPARE_MAX} wait in the tray at the
          bottom of the window, on every page.
        </li>
        <li>Open them from the tray, side by side. Rows where they differ say how; rows where they agree are shown once.</li>
        <li>
          Or start from a listing&apos;s page: <span className="font-bold">Compare with</span> puts it beside its closest alternatives.
        </li>
      </ol>
      <p className="mt-4">
        <Link href="/browse" className={LINK}>
          Browse the directory<span aria-hidden="true"> →</span>
        </Link>
      </p>
    </section>
  );
}

function CuratedList({ comparisons, heading }: { comparisons: CuratedComparisonSummary[]; heading: string }) {
  if (comparisons.length === 0) return null;
  return (
    <section aria-labelledby="compare-curated" className="mb-10">
      <h2 id="compare-curated" className="dir-bar">
        {heading} <span className="dir-bar-count">· {comparisons.length}</span>
      </h2>
      <ul>
        {comparisons.map((c) => (
          <li key={c.slug} className="border-b border-[var(--dir-rule)]! py-3">
            <Link href={`/compare/${c.slug}`} className="group flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[var(--dir-ink)] no-underline">
              <span className="flex shrink-0 gap-1" aria-hidden="true">
                {c.agents.map((a) => (
                  <AgentIcon key={a.slug} name={a.name} iconUrl={a.iconUrl} />
                ))}
              </span>
              <span className="min-w-0 text-[17px] font-bold leading-snug group-hover:underline">
                {c.agents.map((a) => a.name).join(' vs ')}
              </span>
            </Link>
            <p className="mt-1 text-[15px] leading-snug text-[var(--dir-muted)]">{c.intro}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Suggestions({
  existingSlugs,
  firstName,
  suggestions,
}: {
  existingSlugs: string[];
  firstName: string;
  suggestions: CompareApiSuggestion[];
}) {
  if (suggestions.length === 0) return null;
  const heading = existingSlugs.length === 1 ? `Compare ${firstName} with` : 'Add a third';
  return (
    <section aria-labelledby="compare-add" className="mb-10">
      <h2 id="compare-add" className="dir-bar">
        {heading}
      </h2>
      <ul>
        {suggestions.map((s) => (
          <li key={s.slug}>
            <Link href={compareHref([...existingSlugs, s.slug])} className="dir-row">
              <AgentIcon name={s.name} iconUrl={relativeIconUrl(s.iconUrl)} className="self-center" />
              <span className="dir-row-name">{s.name}</span>
              <span className="dir-row-leader" aria-hidden="true" />
              <span className="dir-row-meta" aria-hidden="true">
                Compare →
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[15px] text-[var(--dir-muted)]">
        {existingSlugs.length === 1
          ? 'Its closest alternatives, strongest match first.'
          : `The closest alternatives to ${firstName} not shown yet.`}
      </p>
    </section>
  );
}

function Share({ url, n }: { url: string; n: number }) {
  return (
    <section aria-labelledby="compare-share" className="mb-10">
      <h2 id="compare-share" className="dir-bar">
        Share this comparison
      </h2>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <code className="mono min-w-0 break-all text-[14px] font-bold">{url}</code>
        <CopyButton text={url} what="the link to this comparison" event="compare_share" data={{ n }} />
      </div>
    </section>
  );
}

function DynamicCompareTable({ agents, rows, title }: { agents: CompareApiAgent[]; rows: CompareApiRow[]; title: string }) {
  const mcpRow = rows.find((r) => r.key === 'mcp');
  const hasFacts = agents.some((a) => a.setsApart.length > 0);
  const without = (slug: string) => compareHref(agents.filter((a) => a.slug !== slug).map((a) => a.slug));

  return (
    <div className="mb-10 overflow-x-auto">
      <table className="cmp-table" data-cols={agents.length}>
        <caption className="sr-only">{title}, side by side</caption>
        <thead>
          <tr>
            <td />
            {agents.map((a) => (
              <th key={a.slug} scope="col">
                <Link href={`/agents/${a.slug}`} className="group flex min-w-0 items-start gap-2 text-[var(--dir-ink)] no-underline">
                  <AgentIcon name={a.name} iconUrl={relativeIconUrl(a.iconUrl)} lazy={false} className="mt-0.5" />
                  <span className="min-w-0 text-[19px] font-extrabold leading-tight wrap-break-word group-hover:underline">{a.name}</span>
                </Link>
                <span className="mt-1 block text-[15px] font-semibold text-[var(--dir-muted)]">by {a.provider}</span>
                <Link href={without(a.slug)} className={`${LINK} mt-1 inline-block text-[14px]`}>
                  Remove<span className="sr-only"> {a.name} from this comparison</span>
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hasFacts && (
            <tr>
              <th scope="row">Sets it apart</th>
              {agents.map((a) => (
                <td key={a.slug}>
                  {a.setsApart.length > 0 ? (
                    <ul className="space-y-1 font-semibold">
                      {a.setsApart.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-[var(--dir-muted)]">—</span>
                  )}
                </td>
              ))}
            </tr>
          )}
          {rows.map((row) =>
            row.same ? (
              <tr key={row.key} className="cmp-same">
                <th scope="row">{row.label}</th>
                <td colSpan={agents.length}>
                  <CellValue value={row.values[agents[0].slug]} />
                  <span className="dir-label ml-2 text-[12px]">Same for all</span>
                </td>
              </tr>
            ) : (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                {agents.map((a) => (
                  <td key={a.slug}>
                    <CellValue value={row.values[a.slug]} />
                  </td>
                ))}
              </tr>
            )
          )}
          <tr>
            <th scope="row">Use it now</th>
            {agents.map((a) => {
              const cursor = cursorInstallUrlFromMcpCell(a.slug, mcpRow?.values[a.slug]);
              return (
                <td key={a.slug}>
                  <div className="flex flex-col items-start gap-2">
                    {cursor && (
                      <a
                        href={cursor}
                        data-useit="deeplink"
                        data-client="cursor"
                        data-slug={a.slug}
                        aria-label={`Add ${a.name} to Cursor`}
                        className={ADD}
                      >
                        Add to Cursor
                      </a>
                    )}
                    <Link href={`/agents/${a.slug}#use-it-now`} className={LINK}>
                      Set it up<span className="sr-only">: {a.name}</span>
                      <span aria-hidden="true"> →</span>
                    </Link>
                  </div>
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * Static bare /compare shell: prerendered in the initial HTML and used as the
 * Suspense fallback as well as when no compare query params (?a=…?f=) are set.
 */
export function CompareBareShell({
  comparisons,
  notes = [],
}: {
  comparisons: CuratedComparisonSummary[];
  notes?: string[];
}) {
  return (
    <>
      <div className="human-only container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
        <CompareEvents>
          <div className="mx-auto max-w-5xl">
            <header className="mb-6 border-b-[3px] border-[var(--dir-ink)]! pb-5">
              <h1 className="mb-3 text-4xl font-extrabold leading-[0.95] tracking-[-0.02em] wrap-break-word sm:text-5xl">Compare</h1>
              <p className="max-w-3xl text-lg text-[var(--dir-muted)]">{BARE_LEAD}</p>
              {notes.length > 0 && (
                <ul className="mt-4 space-y-1 border-l-4 border-[var(--dir-yellow)]! pl-3 text-[16px] font-semibold">
                  {notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              )}
            </header>

            <HowItWorks />
            <CuratedList comparisons={comparisons} heading="Comparisons" />
          </div>
        </CompareEvents>
      </div>

      <div className="agent-only">
        <div className="container-wide py-10 max-w-4xl">
          <div className="mb-6">
            <div className="agent-accent text-base font-bold mb-1">/compare</div>
            <div className="agent-dim text-xs">
              up to {COMPARE_MAX} listings side by side: /compare?a=&lt;slug&gt;&amp;b=&lt;slug&gt;&amp;c=&lt;slug&gt;
            </div>
          </div>

          {notes.length > 0 && (
            <>
              <div className="agent-section-title">left out</div>
              {notes.map((note, i) => (
                <div key={i} className="agent-row">
                  <span className="agent-dim">{note}</span>
                  <span />
                  <span />
                </div>
              ))}
            </>
          )}

          {comparisons.length > 0 && (
            <>
              <div className="agent-section-title">comparisons</div>
              {comparisons.map((c) => (
                <Link key={c.slug} href={`/compare/${c.slug}`} className="agent-row no-underline hover:underline">
                  <span className="agent-accent">/compare/{c.slug}</span>
                  <span className="agent-dim">
                    {c.agents.length} {pluralize(c.agents.length, 'listing')}
                  </span>
                  <span />
                </Link>
              ))}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Interactive client view for /compare. Renders the static bare shell with zero
 * fetches when no compare query keys are set, and client-fetches CDN-cached
 * GET /api/compare for arbitrary ?a=…&b=… mixes so /compare stays pure static.
 */
export function CompareClient({
  comparisons,
  baseUrl,
}: {
  comparisons: CuratedComparisonSummary[];
  baseUrl: string;
}) {
  const searchParams = useSearchParams();
  const apiUrl = useMemo(() => buildCompareApiUrl(searchParams), [searchParams]);

  const [fetched, setFetched] = useState<{ url: string; state: CompareClientState } | null>(null);
  const [extraSuggestions, setExtraSuggestions] = useState<{ key: string; items: CompareApiSuggestion[] }>({ key: '', items: [] });
  const [retryToken, setRetryToken] = useState(0);

  const retry = useCallback(() => {
    setFetched(null);
    setRetryToken((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!apiUrl) return;
    const controller = new AbortController();

    async function load() {
      try {
        const res = await fetch(apiUrl!, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        if (controller.signal.aborted) return;
        setFetched({ url: apiUrl!, state: parseCompareResponse(res.status, body) });
      } catch {
        if (controller.signal.aborted) return;
        setFetched({
          url: apiUrl!,
          state: { kind: 'error', message: 'Could not load this comparison right now. Check your connection and try again.' },
        });
      }
    }

    load();
    return () => controller.abort();
  }, [apiUrl, retryToken]);

  const state = apiUrl && fetched?.url === apiUrl ? fetched.state : null;

  // When comparing 2 listings, load up to 4 alternatives for the first listing
  // from the CDN-cached alternatives API to power the "Add a third" section.
  const twoSlugsKey = state?.kind === 'ready' && state.data.agents.length === 2 ? state.data.agents.map((a) => a.slug).join(',') : '';
  useEffect(() => {
    if (!twoSlugsKey) return;
    const shown = new Set(twoSlugsKey.split(','));
    const firstSlug = twoSlugsKey.split(',')[0];
    const controller = new AbortController();

    fetch(`/api/agents/${encodeURIComponent(firstSlug)}/alternatives?limit=5`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { alternatives?: CompareApiSuggestion[] } | null) => {
        if (controller.signal.aborted || !body || !Array.isArray(body.alternatives)) return;
        const items = body.alternatives.filter((a) => !shown.has(a.slug)).slice(0, 4);
        setExtraSuggestions({ key: twoSlugsKey, items });
      })
      .catch(() => {
        // Optional suggestions; ignore secondary fetch errors.
      });

    return () => controller.abort();
  }, [twoSlugsKey]);

  // Keep the browser tab title in sync with the loaded comparison.
  useEffect(() => {
    if (!apiUrl || !state) {
      document.title = DEFAULT_TITLE;
      return;
    }
    if (state.kind === 'ready') {
      document.title = `${state.data.title} — Agent Switchboard`;
    } else if (state.kind === 'single') {
      document.title = `Compare ${state.agent.name} — Agent Switchboard`;
    } else {
      document.title = DEFAULT_TITLE;
    }
  }, [apiUrl, state]);

  if (!apiUrl) {
    return <CompareBareShell comparisons={comparisons} />;
  }

  if (!state) {
    return (
      <>
        <div className="human-only container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
          <div className="mx-auto max-w-5xl">
            <header className="mb-6 border-b-[3px] border-[var(--dir-ink)]! pb-5">
              <h1 className="mb-3 text-4xl font-extrabold leading-[0.95] tracking-[-0.02em] wrap-break-word sm:text-5xl">Compare</h1>
              <p role="status" aria-busy="true" className="max-w-3xl text-lg text-[var(--dir-muted)]">
                Loading comparison…
              </p>
            </header>
            <CuratedList comparisons={comparisons} heading="Comparisons" />
          </div>
        </div>
        <div className="agent-only">
          <div className="container-wide py-10 max-w-4xl">
            <div className="agent-accent text-base font-bold mb-1">/compare</div>
            <div className="agent-dim text-xs">Loading comparison…</div>
          </div>
        </div>
      </>
    );
  }

  if (state.kind === 'empty') {
    return <CompareBareShell comparisons={comparisons} notes={state.notes} />;
  }

  if (state.kind === 'rate-limited' || state.kind === 'error') {
    return (
      <>
        <div className="human-only container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
          <div className="mx-auto max-w-5xl">
            <header className="mb-6 border-b-[3px] border-[var(--dir-ink)]! pb-5">
              <h1 className="mb-3 text-4xl font-extrabold leading-[0.95] tracking-[-0.02em] wrap-break-word sm:text-5xl">Compare</h1>
              <p role="alert" className="max-w-3xl text-lg font-semibold text-[var(--dir-ink)]">
                {state.message}
              </p>
              <div className="mt-4">
                <button type="button" onClick={retry} className={RETRY}>
                  Try again
                </button>
              </div>
            </header>
            <CuratedList comparisons={comparisons} heading="Comparisons" />
          </div>
        </div>
        <div className="agent-only">
          <div className="container-wide py-10 max-w-4xl">
            <div className="agent-accent text-base font-bold mb-1">/compare</div>
            <div className="agent-dim text-xs">{state.message}</div>
          </div>
        </div>
      </>
    );
  }

  if (state.kind === 'single') {
    const { agent, notes, suggestions } = state;
    const path = compareHref([agent.slug]);
    return (
      <>
        <div className="human-only container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
          <CompareEvents>
            <div className="mx-auto max-w-5xl">
              <header className="mb-6 border-b-[3px] border-[var(--dir-ink)]! pb-5">
                <h1 className="mb-3 text-4xl font-extrabold leading-[0.95] tracking-[-0.02em] wrap-break-word sm:text-5xl">
                  Compare {agent.name}
                </h1>
                <p className="max-w-3xl text-lg text-[var(--dir-muted)]">
                  Pick one or two listings to put beside {agent.name}: its closest alternatives are below, or press Compare on any card.
                </p>
                {notes.length > 0 && (
                  <ul className="mt-4 space-y-1 border-l-4 border-[var(--dir-yellow)]! pl-3 text-[16px] font-semibold">
                    {notes.map((note, i) => (
                      <li key={i}>{note}</li>
                    ))}
                  </ul>
                )}
              </header>

              <Suggestions existingSlugs={[agent.slug]} firstName={agent.name} suggestions={suggestions} />
              <CuratedList comparisons={comparisons} heading="More comparisons" />
            </div>
          </CompareEvents>
        </div>

        <div className="agent-only">
          <div className="container-wide py-10 max-w-4xl">
            <div className="mb-6">
              <div className="agent-accent text-base font-bold mb-1">{path}</div>
              <div className="agent-dim text-xs">
                up to {COMPARE_MAX} listings side by side: /compare?a=&lt;slug&gt;&amp;b=&lt;slug&gt;&amp;c=&lt;slug&gt;
              </div>
            </div>

            {notes.length > 0 && (
              <>
                <div className="agent-section-title">left out</div>
                {notes.map((note, i) => (
                  <div key={i} className="agent-row">
                    <span className="agent-dim">{note}</span>
                    <span />
                    <span />
                  </div>
                ))}
              </>
            )}

            {suggestions.length > 0 && (
              <>
                <div className="agent-section-title">compare with</div>
                {suggestions.map((s) => (
                  <Link key={s.slug} href={compareHref([agent.slug, s.slug])} className="agent-row no-underline hover:underline">
                    <span className="agent-accent">{compareHref([agent.slug, s.slug])}</span>
                    <span className="agent-dim">{s.name}</span>
                    <span />
                  </Link>
                ))}
              </>
            )}

            {comparisons.length > 0 && (
              <>
                <div className="agent-section-title">comparisons</div>
                {comparisons.map((c) => (
                  <Link key={c.slug} href={`/compare/${c.slug}`} className="agent-row no-underline hover:underline">
                    <span className="agent-accent">/compare/{c.slug}</span>
                    <span className="agent-dim">
                      {c.agents.length} {pluralize(c.agents.length, 'listing')}
                    </span>
                    <span />
                  </Link>
                ))}
              </>
            )}
          </div>
        </div>
      </>
    );
  }

  // state.kind === 'ready'
  const { data } = state;
  const slugs = data.agents.map((a) => a.slug);
  const curated = findCuratedSummary(slugs, comparisons);
  const others = comparisons.filter((c) => c.slug !== curated?.slug);
  const path = compareSharePath(data, curated);
  const shareUrl = data.url || `${baseUrl}${path}`;
  const suggestions = twoSlugsKey && extraSuggestions.key === twoSlugsKey ? extraSuggestions.items : [];
  const lead =
    data.intro ??
    'Side by side, from each listing’s own data. A row where every column says the same is shown once, dimmed.';

  return (
    <>
      <div className="human-only container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
        <CompareEvents>
          <div className="mx-auto max-w-5xl">
            <header className="mb-6 border-b-[3px] border-[var(--dir-ink)]! pb-5">
              {curated && <p className="dir-label mb-2 text-[var(--dir-muted)]">Comparison</p>}
              <h1 className="mb-3 text-4xl font-extrabold leading-[0.95] tracking-[-0.02em] wrap-break-word sm:text-5xl">{data.title}</h1>
              <p className="max-w-3xl text-lg text-[var(--dir-muted)]">{lead}</p>
              {data.notes.length > 0 && (
                <ul className="mt-4 space-y-1 border-l-4 border-[var(--dir-yellow)]! pl-3 text-[16px] font-semibold">
                  {data.notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              )}
            </header>

            <DynamicCompareTable agents={data.agents} rows={data.rows} title={data.title} />
            <Suggestions existingSlugs={slugs} firstName={data.agents[0].name} suggestions={suggestions} />
            <Share url={shareUrl} n={data.agents.length} />
            <CuratedList comparisons={others} heading="More comparisons" />
          </div>
        </CompareEvents>
      </div>

      <div className="agent-only">
        <div className="container-wide py-10 max-w-4xl">
          <div className="mb-6">
            <div className="agent-accent text-base font-bold mb-1">{path}</div>
            <div className="agent-dim text-xs">
              {data.agents.length} listings side by side{curated ? ' · curated' : ''} · &quot;same&quot; marks a row every column shares
            </div>
          </div>

          {data.notes.length > 0 && (
            <>
              <div className="agent-section-title">left out</div>
              {data.notes.map((note, i) => (
                <div key={i} className="agent-row">
                  <span className="agent-dim">{note}</span>
                  <span />
                  <span />
                </div>
              ))}
            </>
          )}

          <div className="agent-section-title">listings</div>
          {data.agents.map((a) => (
            <Link key={a.slug} href={`/agents/${a.slug}`} className="agent-row no-underline hover:underline">
              <span className="agent-accent">{a.slug}</span>
              <span className="agent-dim">{a.accessMethods.join('+')}</span>
              <span className="agent-dim">{a.setsApart.join('; ') || '—'}</span>
            </Link>
          ))}

          <div className="agent-section-title">rows</div>
          {data.rows.map((row) => (
            <div key={row.key} className="agent-row">
              <span className="agent-dim">
                {row.key}
                {row.same ? ' (same)' : ''}
              </span>
              <span className="agent-accent break-all">
                {row.same
                  ? compareValueText(row.values[data.agents[0].slug])
                  : data.agents.map((a) => compareValueText(row.values[a.slug])).join(' | ')}
              </span>
              <span />
            </div>
          ))}

          {suggestions.length > 0 && (
            <>
              <div className="agent-section-title">add a third</div>
              {suggestions.map((s) => (
                <Link key={s.slug} href={compareHref([...slugs, s.slug])} className="agent-row no-underline hover:underline">
                  <span className="agent-accent">{compareHref([...slugs, s.slug])}</span>
                  <span className="agent-dim">{s.name}</span>
                  <span />
                </Link>
              ))}
            </>
          )}

          {others.length > 0 && (
            <>
              <div className="agent-section-title">comparisons</div>
              {others.map((c) => (
                <Link key={c.slug} href={`/compare/${c.slug}`} className="agent-row no-underline hover:underline">
                  <span className="agent-accent">/compare/{c.slug}</span>
                  <span className="agent-dim">
                    {c.agents.length} {pluralize(c.agents.length, 'listing')}
                  </span>
                  <span />
                </Link>
              ))}
            </>
          )}
        </div>
      </div>
    </>
  );
}
