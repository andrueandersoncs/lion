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
    category: "SMT Pricing Proof",
    description:
      "Unbounded DPLL(T) proof across every possible order ($100-$5k) exposing stackable promo-margin loopholes or certifying zero revenue leakage.",
    exampleFile: "pricing-margin-guardrail.json",
    group: "flagship",
    id: "pricing-margin-guardrail",
    landingDescriptionHtml:
      "Checks every possible cart ($100–$5k) to prove whether stacked promotions can ever sell below cost ($324k/yr exposure → $0k), and finds the exact highest safe discount.",
    landingPill: "Pricing proofs",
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
      "Finds hidden single points of failure ($480k/hr outage risk), traces indirect permission leaks step by step with <code>why</code>, and proves your fix closes every path.",
    landingPill: "Graph + security",
    shortTitle: "Cloud Access & Bottlenecks",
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
      "Eliminates rounding-error penny drift with exact math, proves double-entry balances hold across any number of transfers, and catches bugs with concrete counterexamples.",
    landingPill: "Exact accounting",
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
      "Runs privacy and safety regulations as live rules, calculates fine exposure in real time ($5M → $0M), explains every decision with <code>why</code>, and proves when mandates conflict.",
    landingPill: "Policy + conflicts",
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
      "Toggle fairness assumptions to see either a concrete deadlock loop or a proof that nodes always make progress, alongside a proof that buffered writes match direct storage.",
    landingPill: "Distributed systems",
    shortTitle: "Consensus & Recovery Proof",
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
      "Finds the cheapest server fleet that meets traffic, memory, and high-availability requirements — and produces a mathematical proof that no cheaper setup exists.",
    landingPill: "Certified optimization",
    shortTitle: "Cloud Cost Optimizer",
    slug: "cloud-cost-sla-optimizer.html",
    summary: "Duality-certified mixed-integer SLA cost optimization",
    title: "SLA-Verified Cloud Cost Optimizer (Lion proof/optimize)",
  },
  {
    category: "Neural Circuits + SMT",
    description:
      "Interactive Neural Circuit Diagram explorer (Amazon Ergo 64L, Mixtral-8x7B 32L, GQA Block 1L) compiled declaratively from Lion JSON with clickable sub-diagram drill-down, axis wire locking, and live proof/smt KV-cache & GQA bounds.",
    exampleFile: "amazon-ergo-ncd.json",
    group: "flagship",
    id: "amazon-ergo-ncd",
    landingDescriptionHtml:
      "Declarative tensor-circuit diagrams for <strong>Amazon Ergo (64L)</strong>, <strong>Mixtral-8x7B</strong>, and custom blocks — click any attention, MoE, or gate block to inspect nested sub-diagrams, lock axis wires, and verify KV-cache budgets live with <code>proof/smt</code> and <code>why</code>.",
    landingPill: "Neural circuits",
    shortTitle: "Neural Circuit Diagrams",
    slug: "amazon-ergo-ncd.html",
    summary:
      "Amazon Ergo & Mixtral neural circuit explorer with live SMT proofs",
    title: "Lion Neural Circuit Diagrams · Multi-Model Explorer",
  },
  {
    category: "UI/UX Formal Proof",
    description:
      "Live interactive UI/UX proof studio combining Datalog accessibility/craft rules, unbounded viewport SMT layout proofs, TLA+ modal safety, and skill-consistency checking.",
    exampleFile: "verified-ui-ux-studio.json",
    group: "flagship",
    id: "verified-ui-ux-studio",
    landingDescriptionHtml:
      "Checks accessibility, layout rules across every screen width, and safe dialog behavior directly over a plain-JSON interface — backed by a verified rendering engine.",
    landingPill: "Verified interfaces",
    shortTitle: "Verified Interface Studio",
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
    shortTitle: "Access Policy & Spend Cap",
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
  {
    category: "Capability Atlas",
    description:
      "Interactive, zero-loss capability sweep of the entire Lion monorepo: 16 capability families, all 11 packages + Python SDK, 182 verified-kernel specs / 999 theorems, 29 special forms, 216 stdlib functions, 28 proof certificate kinds, 24 CLI subcommands, 45 UI primitives, 36 modular policy invariants, and 24 showcase apps running live in @lionlang/ui.",
    exampleFile: "capability-atlas.json",
    group: "demos",
    id: "capability-atlas",
    shortTitle: "Lion Capability Atlas",
    slug: "capability-atlas.html",
    summary:
      "16 capability families, 182 verified specs, 216 stdlib fns & complete reference",
    title: "Lion Capability Atlas — Full Sweep Across All 11 Packages",
  },
];

export const countUiPrimitives = (): number =>
  Object.keys(makeUiBindings()).length;

export const siteNavLinksFor = (
  page:
    | "blog"
    | "changelog"
    | "docs"
    | "improvement"
    | "index"
    | "playground"
    | "research"
    | "updates",
  basePrefix?: string
): readonly SiteNavLink[] => {
  const root = basePrefix ?? "";
  return [
    {
      current: page === "playground",
      href: `${root}playground.html`,
      label: "Studio",
    },
    { current: page === "docs", href: `${root}docs.html`, label: "Docs" },
    { href: `${root}artifacts/capability-atlas.html`, label: "Capabilities" },
    {
      current: page === "updates",
      href: `${root}updates.html`,
      label: "Updates",
    },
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
  readonly page:
    | "blog"
    | "changelog"
    | "docs"
    | "improvement"
    | "index"
    | "playground"
    | "research"
    | "updates";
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
  return `<nav class="${navClass}">\n      <div class="nav-content">\n        ${logoHtml}\n        <div class="nav-links">\n          ${desktop}\n        </div>\n        <button type="button" class="mobile-menu-btn" aria-label="Toggle menu" aria-expanded="false" aria-controls="mobile-menu">\n          <span></span>\n          <span></span>\n          <span></span>\n        </button>\n      </div>\n      <div class="mobile-menu" id="mobile-menu">\n        ${mobile}\n      </div>\n    </nav>`;
};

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
  return `<h2>Explore all ${artifacts.length} live public artifacts and the Studio</h2>\n<p>Open the <a href="./playground.html">Lion Artifact Gallery &amp; Live Studio</a> to explore ${flagshipCount} signature <strong>Lion-only proof &amp; neural-circuit apps</strong> alongside ${otherCount} Graph-as-Code &amp; verification blueprints — toggle the Lion JSON editor on demand, share programs via URL hash, or export 100% single-file offline HTML pages:</p>\n<ul>\n${items}\n</ul>`;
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
    ? `<a href="${base}playground.html">Lion Studio</a>\n            <a href="${base}artifacts/capability-atlas.html">Capabilities</a>\n            <a href="${base}docs.html">Documentation</a>\n            <a href="${base}updates.html">Updates</a>\n            <a href="${base}blog.html">Blog</a>\n            <a href="${base}research.html">Research</a>\n            <a href="${base}improvement.html">Improvement</a>\n            <a href="${base}llms.txt">llms.txt</a>\n            <a href="${base}llms-full.txt">llms-full.txt</a>\n            <a href="${base}changelog.html">Changelog</a>`
    : `<a href="${base}playground.html">Lion Studio</a>\n            <a href="${base}docs.html">Documentation</a>\n            <a href="${base}updates.html">Updates</a>\n            <a href="${base}blog.html">Blog</a>\n            <a href="${base}research.html">Research</a>\n            <a href="${base}improvement.html">Improvement</a>\n            <a href="${base}llms.txt">llms.txt</a>\n            <a href="${base}changelog.html">Changelog</a>`;
  const packagesCol =
    options.includePackages === true
      ? `\n          <div class="footer-column">\n            <h4>Packages &amp; Skills</h4>\n            <a href="https://www.npmjs.com/package/@lionlang/core" target="_blank" rel="noopener">@lionlang/core</a>\n            <a href="https://www.npmjs.com/package/@lionlang/ui" target="_blank" rel="noopener">@lionlang/ui</a>\n            <a href="https://www.npmjs.com/package/@lionlang/cli" target="_blank" rel="noopener">@lionlang/cli</a>\n            <a href="https://www.npmjs.com/package/@lionlang/typesafe-ai" target="_blank" rel="noopener">@lionlang/typesafe-ai</a>\n            <a href="${GITHUB_REPO_URL}/tree/main/skills/lion-research" target="_blank" rel="noopener">lion-research skill</a>\n            <a href="${GITHUB_REPO_URL}/tree/main/skills/lion-reasoning" target="_blank" rel="noopener">lion-reasoning skill</a>\n          </div>`
      : "";
  const bottomHtml = options.bottomHtml ?? "Released under the MIT License.";
  return `<footer class="footer">\n      <div class="footer-content">\n        <div class="footer-logo">\n          <span class="logo-icon">Lion</span>\n          <p>Executable JSON. Verifiable logic.</p>\n        </div>\n        <div class="footer-links">\n          <div class="footer-column">\n            <h4>Resources</h4>\n            ${resourcesHtml}\n          </div>${packagesCol}\n          <div class="footer-column">\n            <h4>Community</h4>\n            <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub</a>\n            <a href="${GITHUB_REPO_URL}/issues" target="_blank" rel="noopener">Issues</a>\n            <a href="${GITHUB_REPO_URL}/pulls" target="_blank" rel="noopener">Contribute</a>\n          </div>\n        </div>\n      </div>\n      <div class="footer-bottom">\n        <p>${bottomHtml}</p>\n      </div>\n    </footer>`;
};
