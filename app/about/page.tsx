import Link from '@/components/Link';
import type { Metadata, ResolvingMetadata } from 'next';
import { pageMetadata } from '@/lib/metadata';
import { getAgentCount, getUniqueProviderCount } from '@/lib/catalog';
import { VerifiedBadge, VERIFIED_DEFINITION } from '@/components/VerifiedBadge';
import { SponsoredBadge } from '@/components/SponsoredBadge';
import { SPONSORED_DEFINITION } from '@/lib/public-api';

export function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  return pageMetadata(
    {
      title: 'About',
      description:
        'What Agent Switchboard is, who maintains it, how agents get listed, and how the directory is kept accurate.',
      path: '/about',
    },
    parent
  );
}

export default async function AboutPage() {
  const [agentCount, providerCount] = await Promise.all([
    getAgentCount(),
    getUniqueProviderCount(),
  ]);

  return (
    <div className="container-wide section font-[family-name:var(--font-display)] text-[var(--dir-ink)]">
      <div className="max-w-2xl mx-auto py-12">
        <h1 className="text-4xl sm:text-5xl font-extrabold leading-[0.95] tracking-[-0.02em] mb-3">About Agent Switchboard</h1>
        <p className="dir-label text-[var(--dir-muted)] pb-6 mb-8 border-b-[3px] border-[var(--dir-ink)]!">
          A directory for the agentic web
        </p>

        <div className="space-y-10 text-[17px] leading-relaxed">
          <section>
            <h2 className="dir-bar mb-3">
              What this is
            </h2>
            <p>
              Agent Switchboard is a curated directory of AI agents, MCP servers, and agentic
              developer tools. It currently lists {agentCount} agents from {providerCount}{' '}
              providers. Every entry records what an agent actually does and how you reach it —
              API, MCP, CLI, or browser extension — so a developer or another agent can go from
              &ldquo;does something like this exist?&rdquo; to the right tool without a scavenger
              hunt.
            </p>
          </section>

          <section>
            <h2 className="dir-bar mb-3">
              Who maintains it
            </h2>
            <p>
              The directory is built and maintained by Assaf Barnir, an operator and engineer
              working on customer-facing technical organisations for the AI era. Reach the
              maintainer at{' '}
              <Link href="/contact" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                the contact page
              </Link>
              . The catalog is open source and the full listing data lives in the{' '}
              <a
                href="https://github.com/assafbar2/agentswitchboard.dev"
                className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2"
              >
                public repository
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="dir-bar mb-3">
              How agents get listed
            </h2>
            <p>
              Anyone can{' '}
              <Link href="/submit" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                submit an agent
              </Link>{' '}
              through the form or by opening a pull request against the catalog. Submissions are
              reviewed by a human before they appear, against{' '}
              <Link href="/submit#rules" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                published acceptance rules
              </Link>
              , and the decision is posted on GitHub. Listing is free, and inclusion is not an
              endorsement — see the{' '}
              <Link href="/disclaimer" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                disclaimer
              </Link>
              .
            </p>
          </section>

          <section id="verification" className="scroll-mt-20">
            <h2 className="dir-bar mb-3">
              How we verify
            </h2>
            <p className="mb-3">
              <VerifiedBadge size="md" />
            </p>
            <p>{VERIFIED_DEFINITION}</p>
            <p className="mt-3">
              Every entry is reviewed before it&rsquo;s listed, but not every listing carries the
              label: a listing without it hasn&rsquo;t passed the check yet, or no longer does.
            </p>
            <p className="mt-3">
              Beside the label, a listing says what it means and when it was last checked, such as
              &ldquo;Verified: link and access path checked, Nov 2026&rdquo;. That month is the
              listing&rsquo;s last update: a listing is added Verified only after its links and access path
              are checked, and it is dated again each time it is reviewed and changed.
            </p>
          </section>

          <section id="sponsored" className="scroll-mt-20">
            <h2 className="dir-bar mb-3">Sponsored</h2>
            <p className="mb-3">
              <SponsoredBadge />
            </p>
            <p>{SPONSORED_DEFINITION}</p>
            <p className="mt-3">
              Only a listing that already meets the acceptance rules can be sponsored, and each one is
              reviewed before the label goes on. The label shows wherever the listing does, so a paid
              placement is never mistaken for an editor&rsquo;s pick. The REST API and /agents.json carry{' '}
              <code className="mono text-sm">sponsored: true</code> too, but never rank by it; results in AI
              assistants, through the MCP server and WebMCP, never mention sponsorship. To sponsor a
              listing, see{' '}
              <Link href="/advertise" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                Advertise
              </Link>
              .
            </p>
          </section>

          <section>
            <h2 className="dir-bar mb-3">
              Built to be read by agents
            </h2>
            <p>
              The whole catalog is available to machines, not just browsers. There is a JSON index
              at{' '}
              <a href="/agents.json" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                /agents.json
              </a>
              , an MCP server at <code className="mono text-sm">/api/mcp</code>, an OpenAPI
              description at{' '}
              <a href="/openapi.json" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                /openapi.json
              </a>
              , plain-language guides at{' '}
              <a href="/llms.txt" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                /llms.txt
              </a>{' '}
              and{' '}
              <a href="/llms-full.txt" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                /llms-full.txt
              </a>
              , and a Markdown twin of every listing at{' '}
              <code className="mono text-sm">/agents/&lt;slug&gt;.md</code>. The{' '}
              <Link href="/for-agents" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                for-agents page
              </Link>{' '}
              explains how to use each of them.
            </p>
          </section>

          <section>
            <h2 className="dir-bar mb-3">Legal</h2>
            <p>
              How the directory handles data is on the{' '}
              <Link href="/privacy" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                privacy page
              </Link>
              . Use of the site and the public catalog API is covered by the{' '}
              <Link href="/terms" className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2">
                terms of use
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
