import Link from '@/components/Link';
import { AgentIcon } from '@/components/AgentIcon';
import { CopyBlock } from '@/components/CopyBlock';
import { CopyButton } from '@/components/CopyButton';
import { PromotionBadge } from '@/components/PromotionBadge';
import { VerifiedNote } from '@/components/VerifiedNote';
import type { RecommendBody } from '@/lib/decide';
import { PROMOTED_NOTE, type Promotion } from '@/lib/promoted';
import { ACCESS_METHOD_LABELS, browseHref } from '@/lib/search';
import { authTypeLabel, joinList, pluralize } from '@/lib/utils';

type Recommendation = RecommendBody['recommendations'][number];
type Listed = Recommendation['pick'];
type Placements = Record<string, Promotion>;

const INLINE_LINK = 'font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2';
const OFFICIAL_TAG =
  'official-tag inline-flex items-center gap-1 border border-[var(--dir-ink)]! px-1.5 py-px text-[11px] font-bold uppercase leading-4 tracking-[0.08em]';
const STAMP =
  'mono inline-flex items-center border border-[var(--dir-rule)]! bg-[var(--bg-secondary)] px-1.5 py-px text-[11px] font-semibold uppercase leading-4 tracking-[0.04em] text-[var(--dir-ink)]';

/** A site URL from the API (https://agentswitchboard.dev/stack?items=…) as a path, so it opens on this deployment. */
function sitePath(url: string): string {
  try {
    const { pathname, search, hash } = new URL(url);
    return `${pathname}${search}${hash}`;
  } catch {
    return url;
  }
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function Pick({ pick, label }: { pick: Listed; label?: Promotion }) {
  const authLabel = pick.authType === 'none' ? 'No auth' : authTypeLabel(pick.authType);
  const accessLabels = (pick.accessMethods ?? []).map((method) => ACCESS_METHOD_LABELS[method] ?? method);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Link
          href={`/agents/${pick.slug}`}
          className="flex min-w-0 items-center gap-2 text-[22px] font-extrabold leading-tight text-[var(--dir-ink)] no-underline hover:underline sm:text-[26px]"
        >
          <AgentIcon name={pick.name} iconUrl={pick.iconUrl ? sitePath(pick.iconUrl) : undefined} size={32} lazy={false} />
          <span className="min-w-0 wrap-break-word">{pick.name}</span>
        </Link>
        <span className="text-[15px] text-[var(--dir-muted)]">by {pick.provider}</span>
        <PromotionBadge label={label} />
        {pick.official && <span className={OFFICIAL_TAG}>Official</span>}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {pick.verified && <VerifiedNote checked={pick.lastChecked} />}
        {accessLabels.length > 0 && <span className={STAMP}>{accessLabels.join(' · ')}</span>}
        <span className={STAMP}>{authLabel}</span>
      </div>
    </div>
  );
}

function Alternatives({ alternatives, placements }: { alternatives: Listed[]; placements: Placements }) {
  if (alternatives.length === 0) return null;
  return (
    <p className="text-[15px] text-[var(--dir-muted)]">
      <span className="dir-label mr-1.5 text-[13px] text-[var(--dir-ink)]">
        {alternatives.length === 1 ? 'Alternative' : 'Alternatives'}
      </span>
      {alternatives.map((alt, i) => (
        <span key={alt.slug}>
          {i > 0 && <span aria-hidden="true"> · </span>}
          <Link href={`/agents/${alt.slug}`} className={INLINE_LINK}>
            {alt.name}
          </Link>
          {placements[alt.slug] && <PromotionBadge label={placements[alt.slug]} className="ml-1.5 align-middle" />}
        </span>
      ))}
    </p>
  );
}

function OneRecommendation({ r, from, placements }: { r: Recommendation; from: string; placements: Placements }) {
  const config = r.nextStep.server
    ? JSON.stringify({ mcpServers: { [r.pick.slug]: r.nextStep.server } }, null, 2)
    : null;
  const compactExample = from === 'home_example';

  return (
    <article
      data-recommendation={r.pick.slug}
      className="flex min-w-0 flex-col gap-2.5 border-[3px] border-[var(--dir-ink)]! bg-[var(--dir-paper)] px-4 py-3.5 sm:px-5"
    >
      <p className="text-[14px] text-[var(--dir-muted)]">
        For &ldquo;<span className="font-semibold text-[var(--dir-ink)]">{r.need}</span>&rdquo; ·{' '}
        {r.task ? (
          <>
            <Link href={`/tasks/${r.task.slug}`} className={INLINE_LINK}>
              {r.task.label}
            </Link>
            , {r.fits} {pluralize(r.fits, 'tool')} do it
          </>
        ) : (
          <>
            <Link href={browseHref(r.need)} className={INLINE_LINK}>
              catalog match
            </Link>
            , {r.fits} {pluralize(r.fits, 'tool')} match
          </>
        )}
      </p>

      <Pick pick={r.pick} label={placements[r.pick.slug]} />

      <p className="text-[15px] leading-snug">
        <span className="dir-label mr-1.5 text-[12px]">Why</span>
        {r.pickedBecause.startsWith('Picked') || r.pickedBecause.startsWith('Matched') || placements[r.pick.slug]
          ? r.pickedBecause
          : 'The task’s best fit.'}
        {r.why && ` ${sentence(r.why)}`}
      </p>

      <div>
        <p className="text-[15px] leading-snug">
          <span className="dir-label mr-1.5 text-[12px]">Next step</span>
          <a href={r.nextStep.url} target="_blank" rel="noopener noreferrer" className={INLINE_LINK}>
            {r.nextStep.label}
          </a>
          <span className="text-[var(--dir-muted)]"> · {r.nextStep.note}</span>
        </p>
        {config &&
          (compactExample ? (
            <div className="mt-2 border-2 border-[var(--dir-ink)]! bg-[var(--bg-secondary)] px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="dir-label text-[12px] text-[var(--dir-ink)]">MCP client config</span>
                <CopyButton
                  text={config}
                  what={`the ${r.pick.name} config`}
                  event="recommend_config_copy"
                  data={{ from, agent: r.pick.slug }}
                />
              </div>
              <details className="mt-1.5">
                <summary className="cursor-pointer text-[13px] font-bold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                  Preview JSON snippet
                </summary>
                <pre className="mono mt-2 overflow-x-auto border border-[var(--dir-rule)]! bg-[var(--dir-paper)] p-2.5 text-[12px] leading-relaxed">
                  {config}
                </pre>
              </details>
            </div>
          ) : (
            <CopyBlock
              label="MCP client config"
              text={config}
              what={`the ${r.pick.name} config`}
              event="recommend_config_copy"
              data={{ from, agent: r.pick.slug }}
            />
          ))}
      </div>

      <p data-limitations="" className="text-[14px] leading-snug text-[var(--dir-muted)]">
        <span className="dir-label mr-1.5 text-[12px] text-[var(--dir-ink)]">Limitations</span>
        {r.limitations.length > 0
          ? sentence(r.limitations.join('; ').replace(/^./, (c) => c.toUpperCase()))
          : 'None in its listing: no sign-in, a hosted server with a config to copy, and Verified.'}
      </p>

      <div className="mt-auto pt-0.5">
        <Alternatives alternatives={r.alternatives} placements={placements} />
      </div>
    </article>
  );
}

/**
 * The recommend answer (lib/decide.ts recommendDecision), as the homepage
 * box's /home/answer returns it: for each need, the pick, why, the next step
 * with its config to copy, its limitations and two alternatives. A listing
 * in `body.placements` was placed first and shows its Featured or Sponsored
 * label wherever it is named.
 */
export function RecommendAnswer({ body, from }: { body: RecommendBody; from: string }) {
  const nearest = body.unmatched.flatMap((u) => u.nearestTasks);
  const placements = body.placements ?? {};
  return (
    <div className="flex flex-col gap-3">
      <div className={body.recommendations.length > 1 ? 'grid gap-3 lg:grid-cols-2' : 'grid gap-3'}>
        {body.recommendations.map((r, i) => (
          <OneRecommendation key={`${r.pick.slug}-${i}`} r={r} from={from} placements={placements} />
        ))}
      </div>
      {body.unmatched.length > 0 && (
        <p className="text-[15px] text-[var(--dir-muted)]">
          No pick for {joinList(body.unmatched.map((u) => `“${u.need}”`))}: no task in the directory matches it.
          {nearest.length > 0 && (
            <>
              {' '}
              Closest:{' '}
              {nearest.slice(0, 3).map((t, i) => (
                <span key={t.slug}>
                  {i > 0 && ', '}
                  <Link href={`/tasks/${t.slug}`} className={INLINE_LINK}>
                    {t.label}
                  </Link>
                </span>
              ))}
              .
            </>
          )}
        </p>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[15px] text-[var(--dir-muted)]">
        <span>
          {PROMOTED_NOTE} Picked by fixed rules, not a model.{' '}
          <Link href="/about#sponsored" className={INLINE_LINK}>
            How placement works
          </Link>
        </span>
        {body.stackUrl && (
          <Link href={sitePath(body.stackUrl)} className={INLINE_LINK}>
            Connect all {body.recommendations.length} as one stack →
          </Link>
        )}
        <Link href={sitePath(body.operatorUrl)} className={INLINE_LINK}>
          Open it in the Operator →
        </Link>
      </p>
    </div>
  );
}
