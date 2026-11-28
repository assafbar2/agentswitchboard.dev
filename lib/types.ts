/**
 * Catalog types. Content lives in content/ (git-as-CMS); these types
 * describe the JSON files and everything the site renders.
 */

/** Legacy rich-text documents from the previous CMS, preserved in some
 *  entries (longDescription, authInstructions, integrationGuide). Kept as
 *  opaque JSON — not currently rendered anywhere. */
export type RichTextDocument = Record<string, unknown>;

// ── App-level types ─────────────────────────────────────────────────

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export type AgentLabel = 'editors-pick' | 'featured' | 'new';

export const INSTALL_TYPES = ['npm', 'pip', 'brew', 'docker', 'binary'] as const;

export interface AgentInstall {
  type: (typeof INSTALL_TYPES)[number];
  command: string;
}

export const PRICING_MODELS = ['free', 'freemium', 'paid', 'usage-based', 'enterprise', 'open-source'] as const;
export type PricingModel = (typeof PRICING_MODELS)[number];

export const DEPLOYMENT_MODELS = ['hosted', 'self-hosted', 'local'] as const;
export type DeploymentModel = (typeof DEPLOYMENT_MODELS)[number];

export const LIFECYCLE_STATES = ['active', 'beta', 'acquired', 'deprecated'] as const;
export type LifecycleState = (typeof LIFECYCLE_STATES)[number];

export interface HomepageAgent {
  agent: Agent;
  label: AgentLabel;
}

export interface Agent {
  id: string;
  name: string;
  slug: string;
  createdAt?: string;
  updatedAt?: string;
  description: string;
  longDescription?: RichTextDocument;
  providerName: string;
  providerUrl: string;
  version?: string;
  agentUrl: string;
  wellKnownUrl?: string;
  agentCardJson?: string;
  categories: Category[];
  tags: string[];
  skills: AgentSkill[];
  authType: 'apiKey' | 'oauth2' | 'bearer' | 'none';
  authInstructions?: RichTextDocument;
  integrationGuide?: RichTextDocument;
  supportsStreaming: boolean;
  supportsPushNotifications: boolean;
  // How to start using it, each value printed in the vendor's own docs and
  // absent when they don't print one. See lib/use-it-now.ts.
  /** The vendor's hosted MCP server address. */
  mcpEndpoint?: string;
  /** The command that runs the MCP server locally, e.g. "npx -y @playwright/mcp@latest". */
  mcpCommand?: string;
  /** The command that installs the CLI. */
  install?: AgentInstall;
  /** The vendor's setup or getting-started page. */
  quickstartUrl?: string;
  /** Base URL of the vendor's public API. */
  apiBaseUrl?: string;
  /** Structured pricing model when known. */
  pricing?: PricingModel;
  /** Official pricing page URL. */
  pricingUrl?: string;
  /** Whether the product's core source code is open source. */
  openSource?: boolean;
  /** Short license identifier, e.g. "MIT", "Apache-2.0". */
  license?: string;
  /** Where the product can run: hosted, self-hosted, and/or local. */
  deployment?: DeploymentModel[];
  /** Product lifecycle state when notable or explicitly verified. */
  lifecycle?: LifecycleState;
  /** Short factual note explaining an acquired, deprecated, or beta lifecycle state. */
  lifecycleNote?: string;
  /** Up to 4 short factual caveats (<=140 chars each) from the vendor's docs. */
  limitations?: string[];
  /**
   * Site path of the listing's fetched icon (/icons/<slug>.png?v=…), from
   * content/icons.json; absent when it has none. See lib/icons.ts.
   */
  iconUrl?: string;
  status: 'published' | 'draft' | 'archived';
  featured: boolean;
  /** YYYY-MM-DD (UTC) inclusive last day of the featured placement. */
  featuredUntil?: string;
  verified: boolean;
  /** First-party listing from a major vendor in content/official-vendors.json. */
  official: boolean;
  /** The vendor behind an official listing, resolved from its agentUrl. */
  officialVendor?: { slug: string; name: string };
  referralUrl?: string;
  /**
   * A paid placement, set only by the maintainer. Labels the listing Sponsored,
   * puts it in the Sponsored slot on the homepage and the latest drop page, and
   * places it first (labeled) among matching tools in the website's task
   * answers (homepage box, task pages, Browse by task). Never changes keyword
   * search, alternatives, compare, the Operator, REST API rankings, MCP, or
   * WebMCP.
   */
  sponsored?: boolean;
  /** YYYY-MM-DD (UTC) inclusive last day of the sponsored placement. */
  sponsoredUntil?: string;
  tier: 'free' | 'premium';
  discoveredBy: 'manual' | 'worker';
  workerSource?: string;
  accessMethods: ('api' | 'mcp' | 'cli' | 'browser-extension')[];
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string;
  icon?: string;
  sortOrder: number;
  agentCount?: number;
}

export interface SiteSettings {
  siteName: string;
  tagline: string;
  heroSubtitle?: string;
  footerText?: string;
  advertiseUrl?: string;
  premiumPriceMonthly?: number;
  premiumCheckoutUrl?: string;
  /** Ordered homepage slots (agent slugs); the first is the Editor's Pick. */
  homepageFeatured?: string[];
}

/** One line of content/changelog.json, the directory's change log. */
export interface ChangelogEntry {
  action: 'added' | 'removed' | 'updated';
  slug: string;
  name: string;
  /** What changed, or why a listing was removed. Older entries may have null. */
  note?: string | null;
  /** YYYY-MM-DD, UTC. */
  date: string;
}

// ── Query options ───────────────────────────────────────────────────

export interface AgentQueryOptions {
  category?: string;
  tag?: string;
  featured?: boolean;
  verified?: boolean;
  official?: boolean;
  tier?: string;
  search?: string;
  limit?: number;
  skip?: number;
}

export interface AgentCandidate {
  name: string;
  description: string;
  agentUrl: string;
  wellKnownUrl: string;
  agentCardJson: string;
  skills: AgentSkill[];
  authType?: string;
  source: string;
}
