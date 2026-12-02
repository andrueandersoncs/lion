/**
 * Shared site catalog and navigation chrome for lionlang.dev.
 *
 * Keeps `docs/index.html`, `docs/docs.html`, `docs/playground.html`, and
 * `docs/artifacts/*.html` synchronized from one catalog of artifacts,
 * navigation destinations, and landing-page examples.
 */
import { makeUiBindings } from "@lionlang/ui";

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

export const GITHUB_REPO_URL = "https://github.com/andrueandersoncs/lion";

export const GITHUB_ICON =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>';

export const ARTIFACT_SPECS: readonly ArtifactSpec[] = [
  {
    category: "SMT Pricing Proof",
    description:
      "Unbounded DPLL(T) proof across every possible order ($100-$5k) exposing stackable promo-margin loopholes or certifying zero revenue leakage.",
    exampleFile: "pricing-margin-guardrail.json",
    group: "flagship",
    id: "pricing-margin-guardrail",
    landingDescriptionHtml:
      "Proves across every cart ($100–$5k) whether stackable promos bleed below COGS ($324k/yr exposure → $0k certified) and computes the exact duality-certified maximum safe discount cap.",
    landingPill: "proof/smt + optimize",
    shortTitle: "Promo & Margin Guardrail",
    slug: "pricing-margin-guardrail.html",
    summary: "Unbounded SMT proof blocking promo-stacking margin leaks",
    title: "Autonomous Promo & Margin Guardrail Prover (Lion SMT)",
  },
  {
    category: "IAM + Dominators",
    description:
      "Detects hidden Single Points of Failure with graph/dominators, traces transitive IAM privilege escalation with why(), and certifies fixes with CDCL SAT.",
    exampleFile: "cloud-iam-spof-auditor.json",
    group: "flagship",
    id: "cloud-iam-spof-auditor",
    landingDescriptionHtml:
      "Pinpoints hidden single-point-of-failure chokepoints ($480k/hr blast radius) via <code>graph/dominators</code>, traces transitive IAM escalation with <code>why</code>, and seals fixes with RUP SAT.",
    landingPill: "dominators + SAT RUP",
    shortTitle: "Zero-Trust IAM & SPOF",
    slug: "cloud-iam-spof-auditor.html",
    summary: "graph/dominators SPOF + transitive IAM + RUP SAT seal",
    title: "Zero-Trust IAM & Single-Point-of-Failure Auditor (Lion SAT)",
  },
  {
    category: "Fintech Conservation",
    description:
      "Proves double-entry money conservation across unbounded transactions with exact rationals, QF_AUFLIA array frame isolation, and BMC exploit synthesis.",
    exampleFile: "treasury-ledger-conservation.json",
    group: "flagship",
    id: "treasury-ledger-conservation",
    landingDescriptionHtml:
      "Eliminates floating-point penny drift with exact rationals, proves unbounded double-entry conservation via <code>proof/invariant</code>, and synthesizes live exploit traces under fault injection.",
    landingPill: "exact rationals + BMC",
    shortTitle: "Treasury Conservation",
    slug: "treasury-ledger-conservation.html",
    summary: "Exact rationals, unbounded induction & BMC fault traces",
    title: "Treasury & Double-Entry Conservation Verifier (Lion Proofs)",
  },
  {
    category: "Regulatory + SAT",
    description:
      "Executable GDPR, HIPAA, and EU AI Act rules in stratified Datalog with live fine exposure, why() audit trails, and SAT Catch-22 deadlock detection.",
    exampleFile: "regulatory-compliance-prover.json",
    group: "flagship",
    id: "regulatory-compliance-prover",
    landingDescriptionHtml:
      "Executable GDPR, HIPAA, and EU AI Act rules computing real-time fine exposure ($5M → $0M), <code>why</code> audit trails, and formal SAT proofs when legal mandates contradict.",
    landingPill: "Datalog + SAT Catch-22",
    shortTitle: "Compliance & Deadlock",
    slug: "regulatory-compliance-prover.html",
    summary: "GDPR/HIPAA/AI Act Datalog + SAT Catch-22 deadlock prover",
    title: "Multi-Jurisdiction Compliance & Policy Deadlock Prover (Lion)",
  },
  {
    category: "TLA+ Liveness + WAL",
    description:
      "Proves consensus quorum progress under Weak Fairness (proof/liveness) and stuttering-invariant buffered WAL refinement (proof/refines), or synthesizes live lasso & skip counterexamples.",
    exampleFile: "consensus-liveness-refinement.json",
    group: "flagship",
    id: "consensus-liveness-refinement",
    landingDescriptionHtml:
      "Toggle Weak Fairness to switch between synthesized lasso starvation counterexamples and kernel-checked quorum progress proofs, plus stuttering-invariant buffered WAL refinement.",
    landingPill: "proof/liveness + refines",
    shortTitle: "Consensus & WAL Proof",
    slug: "consensus-liveness-refinement.html",
    summary: "TLA+ Weak Fairness liveness + WAL refinement prover",
    title: "Consensus Liveness & WAL Refinement Verifier (Lion Temporal)",
  },
  {
    category: "Certified Optimization",
    description:
      "Solves mixed-integer cloud cluster sizing with proof/optimize and emits a Farkas / Chvátal-Gomory duality proof certifying no cheaper SLA-compliant fleet exists.",
    exampleFile: "cloud-cost-sla-optimizer.json",
    group: "flagship",
    id: "cloud-cost-sla-optimizer",
    landingDescriptionHtml:
      "Solves mixed-integer cluster sizing for throughput, RAM, and Multi-AZ Zero-SPOF constraints — emitting a Farkas / Chvátal-Gomory duality certificate proving no cheaper fleet exists.",
    landingPill: "proof/optimize MILP",
    shortTitle: "Cloud Cost Optimizer",
    slug: "cloud-cost-sla-optimizer.html",
    summary: "Duality-certified mixed-integer SLA cost optimization",
    title: "SLA-Verified Cloud Cost Optimizer (Lion proof/optimize)",
  },
  {
    category: "UI/UX Formal Proof",
    description:
      "Live interactive UI/UX proof studio combining Datalog accessibility/craft rules, unbounded viewport SMT layout proofs, TLA+ modal safety, and skill-consistency checking.",
    exampleFile: "verified-ui-ux-studio.json",
    group: "flagship",
    id: "verified-ui-ux-studio",
    landingDescriptionHtml:
      "Proves UI accessibility, design-craft rules, unbounded viewport layout bounds (SMT), and modal safety (TLA+) directly over a Lion UI tree — backed by a Lion-verified VDOM reconciler kernel.",
    landingPill: "Datalog + SMT + TLA+",
    shortTitle: "Verified UI/UX Studio",
    slug: "verified-ui-ux-studio.html",
    summary: "Unified Datalog craft + unbounded SMT layout + TLA+ modal proofs",
    title: "Formally Verified UI/UX Proof Studio (Lion)",
  },
  {
    category: "Streaming Evidence",
    description:
      "Ingest claims, dependency edges, and financial ranges into one Datalog database with live contradiction alerts, graph/dominators SPOF detection, and proof/bounds margin checks.",
    exampleFile: "research-stream.json",
    group: "building-blocks",
    id: "research-stream",
    shortTitle: "Streaming Fact Ingestion",
    slug: "research-stream.html",
    summary: "Reactive claims, contradiction alerts & proof/bounds margins",
    title: "Streaming Fact Ingestion & Margin Bounds (Lion)",
  },
  {
    category: "Dynamic Forms",
    description:
      "Replace hardcoded validation and unsafe eval() with serializable Lion lambdas and exact arithmetic: drag Nights to 1 with promo WEEKEND to trigger a live cross-field rule.",
    exampleFile: "booking-rules.json",
    group: "building-blocks",
    id: "booking-rules",
    shortTitle: "Dynamic Booking Rules",
    slug: "booking-rules.html",
    summary: "Keyed facts, serializable lambdas & live cross-field rules",
    title: "Dynamic Booking Rules & Exact Pricing (Lion)",
  },
  {
    category: "Verifiable Policy",
    description:
      "Model RBAC role inheritance and compliance limits in Datalog: unsuspend Bo to watch why() provenance flip to Allowed, or drag spend past $500 to synthesize a counterexample.",
    exampleFile: "deploy-policy.json",
    group: "building-blocks",
    id: "deploy-policy",
    shortTitle: "RBAC Policy & Spend Cap",
    slug: "deploy-policy.html",
    summary: "Datalog RBAC + why() audit trace + symbolic spend invariant",
    title: "Verifiable RBAC Deploy Policy & Spend Cap (Lion)",
  },
  {
    category: "Service Graph",
    description:
      "Built-in graph/dominators and graph/influence run as ordinary Datalog goals: toggle the auth-backup failover route to eliminate auth as a single point of failure.",
    exampleFile: "service-graph.json",
    group: "building-blocks",
    id: "service-graph",
    shortTitle: "Service Graph & Failover",
    slug: "service-graph.html",
    summary: "graph/dominators SPOF & weighted influence live toggle",
    title: "Service Dependency & Failover Graph (Lion)",
  },
  {
    category: "Graph-as-Code",
    description:
      "Operational agent knowledge graph: schema as code, assuming counterfactual branch diffs, SMT forall + arrays, PDR strengthening, and interactive Lion UI.",
    exampleFile: "graph-as-code-agent-memory.json",
    group: "blueprints",
    id: "graph-as-code",
    shortTitle: "Agent Knowledge Graph",
    slug: "graph-as-code.html",
    summary: "Schema, counterfactual assuming branches, SMT & PDR proofs",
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
      "Interactive formal verification studio in Lion: live QF_AUFLIA array proofs, k-induction invariants, and bounded model checking counterexamples.",
    exampleFile: "verified-escrow-protocol.json",
    group: "demos",
    id: "verified-escrow",
    shortTitle: "Verified Escrow Protocol",
    slug: "verified-escrow.html",
    summary: "QF_AUFLIA arrays, automated k-induction & BMC traces",
    title: "Verified Escrow Protocol Studio (Lion SMT + k-Induction)",
  },
  {
    category: "Governed Ontology",
    description:
      "Foreign-key governed enterprise supply-chain ontology with fanout-safe pre-aggregation, interactive region filtering, and schema lineage graph.",
    exampleFile: "governed-enterprise-ontology.json",
    group: "demos",
    id: "governed-ontology",
    shortTitle: "Governed Ontology",
    slug: "governed-ontology.html",
    summary: "FK-governed semantic layer with zero join fanout",
    title: "Governed Supply Chain Ontology (Lion Semantic Layer)",
  },
];

export const countUiPrimitives = (): number =>
  Object.keys(makeUiBindings()).length;

export const siteNavLinksFor = (
  page: "changelog" | "docs" | "index"
): readonly SiteNavLink[] => {
  const prefix = page === "index" ? "" : "index.html";
  const anchorLinks: SiteNavLink[] = [
    { href: `${prefix}#proof-apps`, label: "Proof Apps" },
    { href: `${prefix}#agents`, label: "For agents" },
    { href: `${prefix}#packages`, label: "Packages" },
  ];

  return [
    { href: "playground.html", label: "Studio" },
    ...anchorLinks,
    { current: page === "docs", href: "docs.html", label: "Docs" },
    {
      ...(page === "index" ? { className: "nav-llms" } : {}),
      href: "llms.txt",
      label: "llms.txt",
    },
    {
      current: page === "changelog",
      href: "changelog.html",
      label: "Changelog",
    },
    {
      className: "nav-github",
      external: true,
      href: GITHUB_REPO_URL,
      label: "GitHub",
    },
  ];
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
    attrs.push('aria-current="page"');
  }
  const icon = !mobile && link.className === "nav-github" ? GITHUB_ICON : "";
  return `<a ${attrs.join(" ")}>${icon}${link.label}</a>`;
};

export const renderSiteNav = (options: {
  readonly page: "docs" | "index";
  readonly scrolled?: boolean;
}): string => {
  const links = siteNavLinksFor(options.page);
  const logoHref = options.page === "index" ? "#top" : "index.html";
  const navClass = options.scrolled ? "nav is-scrolled" : "nav";
  const desktop = links
    .map((link) => renderNavLinkHtml(link, false))
    .join("\n          ");
  const mobile = links
    .map((link) => renderNavLinkHtml(link, true))
    .join("\n        ");

  return `<nav class="${navClass}">
      <div class="nav-content">
        <a href="${logoHref}" class="logo" aria-label="Lion home">
          <span class="logo-mark" aria-hidden="true">[ ]</span>
          <span class="logo-icon">Lion</span>
        </a>
        <div class="nav-links">
          ${desktop}
        </div>
        <button type="button" class="mobile-menu-btn" aria-label="Toggle menu" aria-expanded="false" aria-controls="mobile-menu">
          <span></span>
          <span></span>
          <span></span>
        </button>
      </div>
      <div class="mobile-menu" id="mobile-menu">
        ${mobile}
      </div>
    </nav>`;
};
