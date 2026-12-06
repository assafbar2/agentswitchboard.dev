import { AgentViewButton } from '@/components/ViewModeToggle';

// /api/mcp only answers MCP POSTs (a browser GET gets 405), so its link opens
// the connection instructions instead of the raw endpoint.
const fetchLinks = [
  { href: '/llms.txt', label: '/llms.txt' },
  { href: '/index.md', label: '/index.md' },
  { href: '/for-agents#mcp', label: '/api/mcp', title: 'How to connect to the MCP server at /api/mcp' },
];

// inline-flex + min-h-10 gives each fetch link a comfortable touch target inside the slim utility strip.
const linkClass =
  'inline-flex min-h-10 items-center text-[var(--dir-bar-fg)] underline underline-offset-2 hover:text-[var(--dir-yellow)] hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dir-yellow)]';

/**
 * Full-width slim black utility strip at the top of every page telling AI
 * agents where the text-only view is. Shown in both human and agent view. On a
 * phone the homepage puts it under the first answer instead (`below-answer`,
 * with the rule in globals.css that hides the top one), so the answer comes
 * first.
 */
export function AgentBar({ placement = 'top' }: { placement?: 'top' | 'below-answer' }) {
  return (
    <aside
      aria-label="For AI agents"
      data-agent-bar={placement}
      className={`border-b border-[var(--dir-rule)] bg-[var(--dir-bar-bg)] text-[var(--dir-bar-fg)] font-[family-name:var(--font-display)]${placement === 'below-answer' ? ' md:hidden' : ''}`}
    >
      <div className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1 sm:gap-x-4 sm:px-6 lg:px-10">
        <span className="order-1 shrink-0 bg-[var(--dir-yellow)] px-2 py-0.5 text-[12px] font-extrabold leading-none tracking-[0.14em] text-[var(--dir-on-yellow)]">
          AGENTS
        </span>

        <span className="order-3 w-full text-[14px] font-semibold leading-snug text-[var(--dir-bar-fg)]/90 sm:order-4 lg:order-2 lg:w-auto lg:text-[15px]">
          Skip the HTML. This whole directory has a text-only view.
        </span>

        <AgentViewButton variant="bar" className="order-2 lg:order-3" />

        <span className="order-4 w-full font-mono text-[12px] text-[var(--dir-bar-fg)]/90 sm:order-3 sm:ml-auto sm:w-auto sm:text-[13px] lg:order-4">
          or fetch{' '}
          {fetchLinks.map(({ href, label, title }, i) => (
            <span key={href}>
              {i > 0 ? <span aria-hidden="true"> · </span> : null}
              <a href={href} title={title} className={linkClass}>
                {label}
              </a>
            </span>
          ))}
        </span>
      </div>
    </aside>
  );
}
