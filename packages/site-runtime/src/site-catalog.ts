/**
 * Shared site catalog and navigation chrome for lionlang.dev.
 */

import { makeUiBindings } from "@lionlang/ui/bindings";
import { escapeHtml, escapeHtmlAttr } from "@lionlang/ui/html";

export interface ArtifactSpec {
  readonly category: string;
  readonly description: string;
  readonly exampleFile: string;
  readonly group: "blueprints" | "building-blocks" | "demos" | "flagship";
  readonly id: string;
  readonly landingDescriptionHtml?: string;
  readonly landingPill?: string;
  readonly shortTitle: string;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
}

export interface SiteNavLink {
  readonly className?: string;
  readonly current?: boolean;
  readonly external?: boolean;
  readonly href: string;
  readonly label: string;
}

export interface SiteFooterOptions {
  readonly basePrefix?: string;
  readonly bottomHtml?: string;
  readonly includePackages?: boolean;
  readonly variant?: "blog" | "index";
}

export const GITHUB_REPO_URL = "https://github.com/andrueandersoncs/lion";

export const GITHUB_ICON =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>';

export const ARTIFACT_SPECS: readonly ArtifactSpec[] = [
  {
    category: "Start here",
    description:
      "Three everyday scenarios powered live by Lion's 5-in-1 kernel: transitive allergy rules with why, exact-rational monthly budget proofs (LRA + verify), and smart-lock lockout checking (check-system).",
    exampleFile: "everyday-oracle.json",
    group: "building-blocks",
    id: "everyday-oracle",
    shortTitle: "5-in-1 Everyday Oracle",
    slug: "everyday-oracle.html",
    summary: "Live 3-tab showcase: Rules + Why, Math Proofs, State Safety.",
    title: "5-in-1 Everyday Oracle (Rules, Proofs & State Safety)",
  },
  {
    category: "Building block",
    description:
      "Explore a decision, inspect the rule, and change a fact to see who qualifies.",
    exampleFile: "approval-tasks.json",
    group: "building-blocks",
    id: "approval-tasks",
    shortTitle: "Task approvals",
    slug: "approval-tasks.html",
    summary: "Approve one task to change who can start.",
    title: "Who can start work?",
  },
  {
    category: "LRA Pricing Proof",
    description:
      "Exact-rational linear arithmetic proof across every possible order ($100-$5k) exposing stackable promo-margin loopholes or certifying zero revenue leakage via prove + verify.",
    exampleFile: "pricing-margin-guardrail.json",
    group: "flagship",
    id: "pricing-margin-guardrail",
    landingDescriptionHtml:
      "Checks every possible cart ($100–$5k) with exact rationals to prove whether stacked promotions can ever sell below cost ($324k/yr exposure → $0k), and finds the exact highest safe discount.",
    landingPill: "Pricing proofs",
    shortTitle: "Promo & Margin Guardrail",
    slug: "pricing-margin-guardrail.html",
    summary: "Exact-Q LRA proof blocking promo-stacking margin leaks",
    title: "Autonomous Promo & Margin Guardrail Prover (Lion LRA)",
  },
  {
    category: "IAM + Reachability",
    description:
      "Detects hidden Single Points of Failure in WFS Datalog, traces transitive IAM privilege escalation with why, and certifies fixes with CDCL SAT/RUP proofs.",
    exampleFile: "cloud-iam-spof-auditor.json",
    group: "flagship",
    id: "cloud-iam-spof-auditor",
    landingDescriptionHtml:
      "Finds hidden single points of failure ($480k/hr outage risk), traces indirect permission leaks step by step with <code>why</code>, and proves your fix closes every path with SAT.",
    landingPill: "Graph + security",
    shortTitle: "Cloud Access & Bottlenecks",
    slug: "cloud-iam-spof-auditor.html",
    summary: "WFS reachability SPOF + transitive IAM + RUP SAT seal",
    title: "Zero-Trust IAM & Single-Point-of-Failure Auditor (Lion SAT)",
  },
  {
    category: "Fintech Conservation",
    description:
      "Proves double-entry money conservation across transactions with exact rationals, LIA/LRA certificates, and state-machine counterexample synthesis.",
    exampleFile: "treasury-ledger-conservation.json",
    group: "flagship",
    id: "treasury-ledger-conservation",
    landingDescriptionHtml:
      "Eliminates rounding-error penny drift with exact rationals, proves double-entry balances hold across transfers, and catches bugs with concrete counterexamples.",
    landingPill: "Exact accounting",
    shortTitle: "Treasury Conservation",
    slug: "treasury-ledger-conservation.html",
    summary: "Exact rationals, conservation proofs & counterexample traces",
    title: "Treasury & Double-Entry Conservation Verifier (Lion Proofs)",
  },
  {
    category: "Regulatory + SAT",
    description:
      "Executable GDPR, HIPAA, and EU AI Act rules in 3-valued WFS Datalog with live fine exposure, why audit trails, and SAT Catch-22 deadlock detection.",
    exampleFile: "regulatory-compliance-prover.json",
    group: "flagship",
    id: "regulatory-compliance-prover",
    landingDescriptionHtml:
      "Runs privacy and safety regulations as live rules, calculates fine exposure in real time ($5M → $0M), explains every decision with <code>why</code>, and proves when mandates conflict.",
    landingPill: "Policy + conflicts",
    shortTitle: "Compliance & Deadlock",
    slug: "regulatory-compliance-prover.html",
    summary: "GDPR/HIPAA/AI Act WFS Datalog + SAT Catch-22 deadlock prover",
    title: "Multi-Jurisdiction Compliance & Policy Deadlock Prover (Lion)",
  },
  {
    category: "TLA+ Liveness + WAL",
    description:
      "Proves consensus quorum progress under Weak Fairness and stuttering-invariant buffered WAL refinement via check-system, or synthesizes live lasso & skip counterexamples.",
    exampleFile: "consensus-liveness-refinement.json",
    group: "flagship",
    id: "consensus-liveness-refinement",
    landingDescriptionHtml:
      "Toggle fairness assumptions to see either a concrete deadlock loop or a proof that nodes always make progress, alongside a proof that buffered writes match direct storage.",
    landingPill: "Distributed systems",
    shortTitle: "Consensus & Recovery Proof",
    slug: "consensus-liveness-refinement.html",
    summary: "TLA+ Weak Fairness liveness + WAL refinement via check-system",
    title: "Consensus Liveness & WAL Refinement Verifier (Lion Temporal)",
  },
  {
    category: "Certified Optimization",
    description:
      "Solves mixed-integer cloud cluster sizing with exact-Q LIA/LRA via prove + verify and emits a Farkas / Gomory duality proof certifying no cheaper SLA-compliant fleet exists.",
    exampleFile: "cloud-cost-sla-optimizer.json",
    group: "flagship",
    id: "cloud-cost-sla-optimizer",
    landingDescriptionHtml:
      "Finds the cheapest server fleet that meets traffic, memory, and high-availability requirements — and produces a mathematical proof that no cheaper setup exists.",
    landingPill: "Certified optimization",
    shortTitle: "Cloud Cost Optimizer",
    slug: "cloud-cost-sla-optimizer.html",
    summary: "Duality-certified mixed-integer SLA cost optimization",
    title: "SLA-Verified Cloud Cost Optimizer (Lion LIA/LRA)",
  },
  {
    category: "UI/UX Formal Proof",
    description:
      "Live interactive UI/UX proof studio combining WFS Datalog accessibility/craft rules, exact-Q responsive layout proofs, TLA+ modal safety, and skill-consistency checking.",
    exampleFile: "verified-ui-ux-studio.json",
    group: "flagship",
    id: "verified-ui-ux-studio",
    landingDescriptionHtml:
      "Checks accessibility, layout rules across every screen width, and safe dialog behavior directly over a plain-JSON interface — backed by a verified rendering engine.",
    landingPill: "Verified interfaces",
    shortTitle: "Verified Interface Studio",
    slug: "verified-ui-ux-studio.html",
    summary: "Unified WFS Datalog craft + exact layout + TLA+ modal proofs",
    title: "Formally Verified UI/UX Proof Studio (Lion)",
  },
  {
    category: "Streaming Evidence",
    description:
      "Ingest claims, dependency edges, and financial ranges into one WFS Datalog database with live contradiction alerts, reachability SPOF detection, and LRA margin checks.",
    exampleFile: "research-stream.json",
    group: "building-blocks",
    id: "research-stream",
    shortTitle: "Streaming Fact Ingestion",
    slug: "research-stream.html",
    summary: "Reactive claims, contradiction alerts & LRA margin proofs",
    title: "Streaming Fact Ingestion & Margin Bounds (Lion)",
  },
  {
    category: "Dynamic Forms",
    description:
      "Replace hardcoded validation and unsafe eval() with pure JSON Lion functions and exact rationals: drag Nights to 1 with promo WEEKEND to trigger a live cross-field rule.",
    exampleFile: "booking-rules.json",
    group: "building-blocks",
    id: "booking-rules",
    shortTitle: "Dynamic Booking Rules",
    slug: "booking-rules.html",
    summary: "Declarative facts, pure functions & exact-rational rules",
    title: "Dynamic Booking Rules & Exact Pricing (Lion)",
  },
  {
    category: "Verifiable Policy",
    description:
      "Model RBAC role inheritance and compliance limits in WFS Datalog: unsuspend Bo to watch why provenance flip to Allowed, or drag spend past $500 to synthesize a counterexample.",
    exampleFile: "deploy-policy.json",
    group: "building-blocks",
    id: "deploy-policy",
    shortTitle: "Access Policy & Spend Cap",
    slug: "deploy-policy.html",
    summary: "WFS Datalog RBAC + why audit trace + symbolic spend check",
    title: "Verifiable RBAC Deploy Policy & Spend Cap (Lion)",
  },
  {
    category: "Service Graph",
    description:
      "Recursive WFS Datalog reachability and failover rules run natively over service graphs: toggle the auth-backup route to eliminate auth as a single point of failure.",
    exampleFile: "service-graph.json",
    group: "building-blocks",
    id: "service-graph",
    shortTitle: "Service Graph & Failover",
    slug: "service-graph.html",
    summary: "Recursive reachability SPOF & failover live toggle",
    title: "Service Dependency & Failover Graph (Lion)",
  },
  {
    category: "Graph-as-Code",
    description:
      "Operational agent knowledge graph: schema as code, assuming counterfactual branch diffs, De Bruijn proof checks, and interactive Lion UI.",
    exampleFile: "graph-as-code-agent-memory.json",
    group: "blueprints",
    id: "graph-as-code",
    shortTitle: "Agent Knowledge Graph",
    slug: "graph-as-code.html",
    summary: "Schema, counterfactual assuming branches & certified proofs",
    title: "Agent Operational Knowledge Graph (Lion Graph-as-Code)",
  },
  {
    category: "Company Brain",
    description:
      "Unify people, initiatives, ADRs, and cited commitments in one graph with live Datalog contradiction detection and evidence provenance.",
    exampleFile: "company-brain.json",
    group: "blueprints",
    id: "company-brain",
    shortTitle: "Company Brain",
    slug: "company-brain.html",
    summary: "Org knowledge, cited commitments & contradiction detection",
    title: "Company Brain & Decision Alignment (Lion Graph-as-Code)",
  },
  {
    category: "Dev Graph",
    description:
      "Specs, PRs, migrations, services, and release gates with transitive blast-radius queries and counterfactual release simulation.",
    exampleFile: "engineering-dev-graph.json",
    group: "blueprints",
    id: "engineering-dev-graph",
    shortTitle: "Engineering Dev Graph",
    slug: "engineering-dev-graph.html",
    summary: "PR-to-service blast radius & counterfactual release gate",
    title: "Engineering Dependency & Blast-Radius Graph (Lion Dev Graph)",
  },
  {
    category: "Hardware Program",
    description:
      "Flight hardware subsystems, power/mass buses, interactive payload mass stress-test slider, and live SMT margin certification.",
    exampleFile: "hardware-program.json",
    group: "blueprints",
    id: "hardware-program",
    shortTitle: "Hardware Program",
    slug: "hardware-program.html",
    summary: "Live mass/power budgets & formal SMT margin verification",
    title: "Orbital Bus Hardware Program & Budget Verifier (Lion SMT)",
  },
  {
    category: "Research Graph",
    description:
      "Hypotheses, empirical probes, and verbatim citations with automatic dispute derivation and human-in-the-loop review sign-off.",
    exampleFile: "research-graph.json",
    group: "blueprints",
    id: "research-graph",
    shortTitle: "Research Evidence Graph",
    slug: "research-graph.html",
    summary: "Hypotheses, probes, dispute provenance & human review",
    title: "Research Evidence & Contradiction Graph (Lion Research)",
  },
  {
    category: "Agent Queue",
    description:
      "Beads-style dependency-aware agent work queue where Datalog derives ready vs blocked tasks and unlocks downstream work live.",
    exampleFile: "agent-work-queue.json",
    group: "blueprints",
    id: "agent-work-queue",
    shortTitle: "Agent Work Queue",
    slug: "agent-work-queue.html",
    summary: "Beads-style task DAG with live ready/blocked unlocking",
    title: "Dependency-Aware Agent Work Queue (Lion Multi-Agent)",
  },
  {
    category: "Formal Verification",
    description:
      "Interactive formal verification studio in Lion: live exact-rational invariant proofs, TLA+ check-system transitions, and bounded counterexample traces.",
    exampleFile: "verified-escrow-protocol.json",
    group: "demos",
    id: "verified-escrow",
    shortTitle: "Verified Escrow Protocol",
    slug: "verified-escrow.html",
    summary: "Exact-Q invariants, state-machine checks & counterexample traces",
    title: "Verified Escrow Protocol Studio (Lion Proofs)",
  },
  {
    category: "Governed Ontology",
    description:
      "Foreign-key governed enterprise supply-chain ontology with schema validation, interactive region filtering, and WFS Datalog lineage graph.",
    exampleFile: "governed-enterprise-ontology.json",
    group: "demos",
    id: "governed-ontology",
    shortTitle: "Governed Ontology",
    slug: "governed-ontology.html",
    summary: "Governed semantic layer with WFS Datalog lineage",
    title: "Governed Supply Chain Ontology (Lion Semantic Layer)",
  },
  {
    category: "Capability Atlas",
    description:
      "Interactive, zero-loss capability sweep of the Lion monorepo across all 13 workspace packages + Python SDK, Lean 4 kernel-v2 proofs, 30 special forms, 48 primitives, 9 proof checkers, 12 CLI subcommands, UI primitives, policy invariants, and showcase apps running live in @lionlang/ui.",
    exampleFile: "capability-atlas.json",
    group: "demos",
    id: "capability-atlas",
    shortTitle: "Lion Capability Atlas",
    slug: "capability-atlas.html",
    summary:
      "5-in-1 kernel, Lean 4 proofs, 13 packages, CLI & complete reference",
    title: "Lion Capability Atlas — Full Sweep Across All 13 Packages",
  },
];

export const countUiPrimitives = (): number =>
  Object.keys(makeUiBindings()).length;

export type SiteNavPage =
  | "artifact"
  | "blog"
  | "capabilities"
  | "docs"
  | "index"
  | "playground";

export const siteNavLinksFor = (
  page: SiteNavPage,
  basePrefix?: string
): readonly SiteNavLink[] => {
  const root = basePrefix ?? "";
  const studio = {
    current: page === "playground",
    href: `${root}playground.html`,
    label: page === "index" ? "Open Lion Studio" : "Studio",
  };
  const links = [
    { current: page === "docs", href: `${root}docs.html`, label: "Docs" },
    {
      current: page === "capabilities",
      href: `${root}artifacts/capability-atlas.html`,
      label: "Capabilities",
    },
    { current: page === "blog", href: `${root}blog.html`, label: "Blog" },
    {
      ...(page === "index" ? { className: "nav-llms" } : {}),
      href: `${root}llms.txt`,
      label: "llms.txt",
    },
    {
      className: "nav-github",
      external: true,
      href: GITHUB_REPO_URL,
      label: "GitHub",
    },
  ];
  return page === "index" ? [...links, studio] : [studio, ...links];
};

const renderNavLinkHtml = (link: SiteNavLink, mobile: boolean): string => {
  const attrs: string[] = [`href="${link.href}"`];
  if (link.external) {
    attrs.push('target="_blank"', 'rel="noopener"');
  }
  if (!mobile && link.className) {
    attrs.push(`class="${link.className}"`);
  }
  if (link.current) {
    return `<span class="nav-current" aria-current="page">${link.label}</span>`;
  }
  const icon = !mobile && link.className === "nav-github" ? GITHUB_ICON : "";
  return `<a ${attrs.join(" ")}>${icon}${link.label}</a>`;
};

export const renderSiteNav = (options: {
  readonly basePrefix?: string;
  readonly page: SiteNavPage;
  readonly scrolled?: boolean;
}): string => {
  const root = options.basePrefix ?? "";
  const links = siteNavLinksFor(options.page, root);
  const logoHtml =
    options.page === "index"
      ? '<span class="logo" aria-label="Lion">\n          <span class="logo-mark" aria-hidden="true">[ ]</span>\n          <span class="logo-icon">Lion</span>\n        </span>'
      : `<a href="${root}index.html" class="logo" aria-label="Lion home">\n          <span class="logo-mark" aria-hidden="true">[ ]</span>\n          <span class="logo-icon">Lion</span>\n        </a>`;
  const navClass = options.scrolled ? "nav is-scrolled" : "nav";
  const desktop = links
    .map((link) => renderNavLinkHtml(link, false))
    .join("\n          ");
  const mobile = links
    .map((link) => renderNavLinkHtml(link, true))
    .join("\n        ");
  return `<nav class="${navClass}" aria-label="Primary navigation">\n      <div class="nav-content">\n        ${logoHtml}\n        <div class="nav-links">\n          ${desktop}\n        </div>\n        <button type="button" class="mobile-menu-btn" aria-label="Toggle menu" aria-expanded="false" aria-controls="mobile-menu">\n          <span></span>\n          <span></span>\n          <span></span>\n        </button>\n      </div>\n      <div class="mobile-menu" id="mobile-menu">\n        ${mobile}\n      </div>\n    </nav>`;
};

/** Shared top-navbar CSS for standalone Studio and artifact pages matching styles.css pixel-for-pixel. */
export const SITE_NAV_CSS = `.nav {
  position: sticky;
  top: 0;
  z-index: 100;
  background-color: color-mix(in srgb, var(--lion-ui-bg, #09090b) 88%, transparent);
  border-bottom: 1px solid var(--lion-ui-border, #27272a);
  backdrop-filter: blur(14px) saturate(140%);
}
.nav-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  max-width: 1380px;
  padding: 0.85rem 1.5rem;
  margin: 0 auto;
  gap: 1rem;
}
.logo {
  display: flex;
  gap: 0.6rem;
  align-items: center;
  text-decoration: none;
}
.logo-mark {
  display: inline-grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  font-family: var(--lion-ui-font-mono, "JetBrains Mono", monospace);
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--lion-ui-accent-fg, #09090b);
  letter-spacing: -0.05em;
  background: linear-gradient(135deg, var(--lion-ui-accent-bright, #fbbf24), var(--lion-ui-accent, #f59e0b));
  border-radius: 8px;
  box-shadow: 0 0 24px rgba(245, 158, 11, 0.35);
}
.logo-icon {
  font-size: 1.4rem;
  font-weight: 700;
  line-height: 1;
  color: var(--lion-ui-fg, #fafafa);
  letter-spacing: -0.02em;
}
.nav-links {
  display: flex;
  gap: 1.75rem;
  align-items: center;
}
.nav-links a {
  position: relative;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--lion-ui-muted, #a1a1aa);
  text-decoration: none;
  transition: color 0.2s;
}
.nav-links a::after {
  position: absolute;
  right: 0;
  bottom: -4px;
  left: 0;
  height: 1px;
  content: "";
  background: var(--lion-ui-accent, #f59e0b);
  transform: scaleX(0);
  transform-origin: left;
  transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}
.nav-links a:hover {
  color: var(--lion-ui-fg, #fafafa);
}
.nav-links a:hover::after {
  transform: scaleX(1);
}
.nav-links .nav-current,
.mobile-menu .nav-current {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--lion-ui-accent-bright, #fbbf24);
  cursor: default;
}
.nav-github {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}
.mobile-menu-btn {
  display: none;
  flex-direction: column;
  gap: 5px;
  padding: 0.5rem;
  cursor: pointer;
  background: none;
  border: none;
}
.mobile-menu-btn span {
  display: block;
  width: 24px;
  height: 2px;
  background-color: var(--lion-ui-fg, #fafafa);
  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s;
}
.nav.is-open .mobile-menu-btn span:nth-child(1) { transform: translateY(7px) rotate(45deg); }
.nav.is-open .mobile-menu-btn span:nth-child(2) { opacity: 0; }
.nav.is-open .mobile-menu-btn span:nth-child(3) { transform: translateY(-7px) rotate(-45deg); }
.mobile-menu {
  display: none;
  padding: 0.5rem 1rem 1rem;
  border-top: 1px solid var(--lion-ui-border, #27272a);
}
.nav.is-open .mobile-menu { display: block; }
.mobile-menu a,
.mobile-menu .nav-current {
  display: block;
  padding: 0.75rem 1rem;
  font-weight: 500;
  text-decoration: none;
}
.mobile-menu a { color: var(--lion-ui-muted, #a1a1aa); }
.mobile-menu a:hover { color: var(--lion-ui-fg, #fafafa); }
@media (max-width: 768px) {
  .nav-links { display: none; }
  .mobile-menu-btn { display: flex; }
  .nav-content { padding: 0.7rem 1rem; }
}`;

/** Minimal inline toggle handler for `.mobile-menu-btn` on pages that do not load `script.js`. */
export const SITE_NAV_SCRIPT = `(()=>{const n=document.querySelector(".nav"),b=n&&n.querySelector(".mobile-menu-btn");if(n&&b)b.addEventListener("click",()=>{const o=n.classList.toggle("is-open");b.setAttribute("aria-expanded",o?"true":"false");});})();`;

/** Renders the canonical live public artifacts section HTML directly from ARTIFACT_SPECS so docs never drift from the Studio gallery. */
export const renderArtifactCatalogHtml = (
  artifacts: readonly ArtifactSpec[]
): string => {
  const flagshipCount = artifacts.filter((a) => a.group === "flagship").length;
  const otherCount = artifacts.length - flagshipCount;
  const items = artifacts
    .map(
      (a) =>
        `  <li><a href="./artifacts/${escapeHtmlAttr(a.slug)}">${escapeHtml(a.shortTitle)}</a> — ${escapeHtml(a.description)}</li>`
    )
    .join("\n");
  return `<h2>Explore all ${artifacts.length} live public artifacts and the Studio</h2>\n<p>Open the <a href="./playground.html">Lion Artifact Gallery &amp; Live Studio</a> to explore ${flagshipCount} signature <strong>Lion-only proof &amp; verification apps</strong> alongside ${otherCount} Graph-as-Code &amp; verification blueprints — toggle the Lion JSON editor on demand, share programs via URL hash, or export 100% single-file offline HTML pages:</p>\n<ul>\n${items}\n</ul>`;
};

/** Expands {{ARTIFACT_CATALOG_HTML}} and {{UI_PRIMITIVE_COUNT}} tokens in docs-model HTML blocks from the live site catalog and @lionlang/ui bindings. */
export const expandSiteCatalogTokens = (
  html: string,
  artifacts: readonly ArtifactSpec[],
  uiPrimitiveCount: number
): string => {
  let out = html;
  if (out.includes("{{ARTIFACT_CATALOG_HTML}}")) {
    const catalogHtml = renderArtifactCatalogHtml(artifacts);
    out = out.replaceAll("<p>{{ARTIFACT_CATALOG_HTML}}</p>", catalogHtml);
    out = out.replaceAll("{{ARTIFACT_CATALOG_HTML}}", catalogHtml);
  }
  if (out.includes("{{UI_PRIMITIVE_COUNT}}")) {
    out = out.replaceAll("{{UI_PRIMITIVE_COUNT}}", String(uiPrimitiveCount));
  }
  return out;
};

/** Renders the canonical lionlang.dev footer chrome shared by index.html and blog pages. */
export const renderSiteFooter = (options: SiteFooterOptions = {}): string => {
  const base = options.basePrefix ?? "";
  const isIndex = (options.variant ?? "blog") === "index";
  const resourcesHtml = isIndex
    ? `<a href="${base}playground.html">Lion Studio</a>\n            <a href="${base}artifacts/capability-atlas.html">Capabilities</a>\n            <a href="${base}docs.html">Documentation</a>\n            <a href="${base}blog.html">Blog</a>\n            <a href="${base}llms.txt">llms.txt</a>\n            <a href="${base}llms-full.txt">llms-full.txt</a>\n            <a href="${GITHUB_REPO_URL}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">Changelog</a>`
    : `<a href="${base}playground.html">Lion Studio</a>\n            <a href="${base}docs.html">Documentation</a>\n            <a href="${base}blog.html">Blog</a>\n            <a href="${base}llms.txt">llms.txt</a>\n            <a href="${GITHUB_REPO_URL}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">Changelog</a>`;
  const packagesCol =
    options.includePackages === true
      ? `\n          <div class="footer-column">\n            <h4>Packages &amp; Skills</h4>\n            <a href="https://www.npmjs.com/package/@lionlang/core" target="_blank" rel="noopener">@lionlang/core</a>\n            <a href="https://www.npmjs.com/package/@lionlang/ui" target="_blank" rel="noopener">@lionlang/ui</a>\n            <a href="https://www.npmjs.com/package/@lionlang/cli" target="_blank" rel="noopener">@lionlang/cli</a>\n            <a href="https://www.npmjs.com/package/@lionlang/typesafe-ai" target="_blank" rel="noopener">@lionlang/typesafe-ai</a>\n            <a href="${GITHUB_REPO_URL}/tree/main/skills/lion-research" target="_blank" rel="noopener">lion-research skill</a>\n            <a href="${GITHUB_REPO_URL}/tree/main/skills/lion-reasoning" target="_blank" rel="noopener">lion-reasoning skill</a>\n          </div>`
      : "";
  const bottomHtml = options.bottomHtml ?? "Released under the MIT License.";
  return `<footer class="footer">\n      <div class="footer-content">\n        <div class="footer-logo">\n          <span class="logo-icon">Lion</span>\n          <p>Executable JSON. Verifiable logic.</p>\n        </div>\n        <div class="footer-links">\n          <div class="footer-column">\n            <h4>Resources</h4>\n            ${resourcesHtml}\n          </div>${packagesCol}\n          <div class="footer-column">\n            <h4>Community</h4>\n            <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub</a>\n            <a href="${GITHUB_REPO_URL}/issues" target="_blank" rel="noopener">Issues</a>\n            <a href="${GITHUB_REPO_URL}/pulls" target="_blank" rel="noopener">Contribute</a>\n          </div>\n        </div>\n      </div>\n      <div class="footer-bottom">\n        <p>${bottomHtml}</p>\n      </div>\n    </footer>`;
};
