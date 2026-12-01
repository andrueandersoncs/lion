// Generates all 8 shareable public Lion UI artifacts (docs/artifacts/*.html)
// and the calm, gallery-first Lion Artifact Gallery & Live Studio
// (docs/playground.html) from the flagship JSON programs in packages/examples/.
//
//   bun run artifacts            write docs/artifacts/*.html and docs/playground.html
//   bun run artifacts --check    fail when any generated file is out of date
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPublicArtifactHtml } from "@lionlang/ui/artifact";
import { verifyUiProgram } from "@lionlang/ui/verify";
import { Effect } from "effect";

const REPOSITORY = join(import.meta.dirname, "../..");
const DOCS_DIR = join(REPOSITORY, "docs");
const ARTIFACTS_DIR = join(DOCS_DIR, "artifacts");
const EXAMPLES_DIR = join(REPOSITORY, "packages/examples");
const UI_STYLES_PATH = join(REPOSITORY, "packages/ui/src/styles.css");

interface ArtifactSpec {
  readonly category: string;
  readonly description: string;
  readonly exampleFile: string;
  readonly group: "blueprints" | "demos" | "flagship";
  readonly id: string;
  readonly shortTitle: string;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
}

const ARTIFACT_SPECS: readonly ArtifactSpec[] = [
  {
    category: "SMT Pricing Proof",
    description:
      "Unbounded DPLL(T) proof across every possible order ($100-$5k) exposing stackable promo-margin loopholes or certifying zero revenue leakage.",
    exampleFile: "pricing-margin-guardrail.json",
    group: "flagship",
    id: "pricing-margin-guardrail",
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
    shortTitle: "Verified UI/UX Studio",
    slug: "verified-ui-ux-studio.html",
    summary: "Unified Datalog craft + unbounded SMT layout + TLA+ modal proofs",
    title: "Formally Verified UI/UX Proof Studio (Lion)",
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

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const buildPlaygroundHtml = (
  css: string,
  presets: readonly (ArtifactSpec & { readonly program: unknown })[]
): string => `<!doctype html>
<html lang="en" data-lion-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lion Artifact Gallery &amp; Live Studio</title>
  <meta name="description" content="Explore 8 interactive Lion Graph-as-Code apps running live in the browser, edit their JSON source, share URLs, or export standalone offline HTML artifacts.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style id="lion-ui-base-css">${css}</style>
  <style>
    * { box-sizing: border-box; }
    @keyframes pg-fade-up {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    body {
      margin: 0;
      min-height: 100vh;
      background-color: var(--lion-ui-bg, #0b0c10);
      background-image: radial-gradient(
        ellipse 74% 38% at 62% -8%,
        rgba(245, 158, 11, 0.13),
        transparent 70%
      );
      color: var(--lion-ui-fg, #f8f7f4);
      font-family: var(--lion-ui-font-sans, system-ui, sans-serif);
      -webkit-font-smoothing: antialiased;
      display: flex;
      flex-direction: column;
    }
    [data-lion-theme="light"] body {
      background-image: radial-gradient(
        ellipse 74% 38% at 62% -8%,
        rgba(194, 101, 12, 0.08),
        transparent 70%
      );
    }
    .pg-header {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.7rem 1.35rem;
      border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: color-mix(in srgb, var(--lion-ui-bg, #0b0c10) 82%, transparent);
      backdrop-filter: blur(14px);
    }
    .pg-brand {
      display: flex;
      align-items: center;
      gap: 0.9rem;
      font-weight: 600;
      font-size: 0.92rem;
      letter-spacing: -0.01em;
    }
    .pg-logo {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      color: var(--lion-ui-fg, #f8f7f4);
      text-decoration: none;
      font-weight: 700;
    }
    .pg-logo-mark {
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--lion-ui-accent, #f59e0b);
      padding: 0.12rem 0.38rem;
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: 6px;
      background: rgba(245, 158, 11, 0.09);
    }
    .pg-brand-sep {
      width: 1px;
      height: 16px;
      background: var(--lion-ui-border-strong, rgba(255,255,255,0.16));
    }
    .pg-brand-sub {
      color: var(--lion-ui-muted, #9e9ca6);
      font-weight: 500;
      font-size: 0.84rem;
    }
    .pg-brand nav {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-left: 0.25rem;
    }
    .pg-brand nav a {
      color: var(--lion-ui-muted, #9e9ca6);
      text-decoration: none;
      font-weight: 500;
      font-size: 0.8rem;
      transition: color 0.15s ease;
    }
    .pg-brand nav a:hover { color: var(--lion-ui-fg, #f8f7f4); }
    .pg-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.45rem;
    }
    .pg-select, .pg-btn {
      font: inherit;
      font-size: 0.79rem;
      font-weight: 500;
      border-radius: 8px;
      padding: 0.4rem 0.75rem;
      border: 1px solid var(--lion-ui-border, rgba(255,255,255,0.1));
      background: var(--lion-ui-surface-elevated, #14161f);
      color: var(--lion-ui-fg, #f8f7f4);
      cursor: pointer;
      transition: border-color 0.15s ease, transform 0.15s ease, background-color 0.15s ease;
    }
    .pg-btn-primary {
      background: linear-gradient(180deg, #fbbf24, #f59e0b);
      border-color: rgba(255, 255, 255, 0.18);
      color: #0b0c10;
      font-weight: 600;
      box-shadow: 0 4px 16px -4px rgba(245, 158, 11, 0.5);
    }
    .pg-btn[aria-pressed="true"] {
      border-color: var(--lion-ui-accent, #f59e0b);
      color: var(--lion-ui-accent-bright, #fbbf24);
      background: rgba(245, 158, 11, 0.1);
    }
    .pg-btn:hover {
      border-color: var(--lion-ui-border-strong, rgba(255,255,255,0.22));
      transform: translateY(-0.5px);
    }
    .pg-shell {
      flex: 1;
      display: grid;
      grid-template-columns: 282px minmax(0, 1fr);
      min-height: calc(100vh - 54px);
    }
    .pg-shell.is-code-open {
      grid-template-columns: 260px minmax(340px, 0.85fr) minmax(420px, 1.35fr);
    }
    @media (max-width: 1080px) {
      .pg-shell, .pg-shell.is-code-open { grid-template-columns: 1fr; }
      .pg-gallery { border-right: 0; border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085)); }
    }
    .pg-gallery {
      border-right: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: color-mix(in srgb, var(--lion-ui-surface-inset, #0e1017) 75%, transparent);
      padding: 1.15rem 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      overflow-y: auto;
    }
    .pg-gallery-heading {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.69rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--lion-ui-muted-strong, #73717d);
      padding: 0 0.5rem 0.45rem;
    }
    .pg-card {
      text-align: left;
      display: flex;
      flex-direction: column;
      gap: 0.22rem;
      width: 100%;
      padding: 0.72rem 0.82rem;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--lion-ui-fg, #f8f7f4);
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.16s ease;
    }
    .pg-card:hover {
      background: var(--lion-ui-surface-elevated, #14161f);
      border-color: var(--lion-ui-border, rgba(255,255,255,0.085));
    }
    .pg-card.is-active {
      background: var(--lion-ui-surface-elevated, #14161f);
      border-color: rgba(245, 158, 11, 0.45);
      box-shadow: inset 3px 0 0 var(--lion-ui-accent, #f59e0b), 0 8px 20px -14px rgba(0, 0, 0, 0.7);
    }
    .pg-card-head {
      display: flex;
      align-items: center;
      gap: 0.45rem;
    }
    .pg-card-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .pg-card-cat {
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.67rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .pg-card.is-active .pg-card-cat {
      color: var(--lion-ui-accent-bright, #fbbf24);
    }
    .pg-card-title {
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--lion-ui-fg, #f8f7f4);
      letter-spacing: -0.01em;
    }
    .pg-card-sum {
      font-size: 0.75rem;
      line-height: 1.42;
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .pg-editor-pane {
      display: none;
      flex-direction: column;
      border-right: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: var(--lion-ui-surface-inset, #0e1017);
      min-height: 460px;
    }
    .pg-shell.is-code-open .pg-editor-pane {
      display: flex;
    }
    .pg-pane-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.55rem 1.25rem;
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.74rem;
      color: var(--lion-ui-muted, #9e9ca6);
      border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
    }
    .pg-editor {
      flex: 1;
      width: 100%;
      border: 0;
      outline: none;
      resize: none;
      padding: 1rem 1.15rem;
      background: transparent;
      color: var(--lion-ui-fg, #f8f7f4);
      font-family: var(--lion-ui-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 0.78rem;
      line-height: 1.55;
      tab-size: 2;
    }
    .pg-preview-pane {
      display: flex;
      flex-direction: column;
      overflow: auto;
    }
    .pg-preview {
      max-width: 1060px;
      width: 100%;
      margin: 0 auto;
      padding: 1.75rem 2rem 3.5rem;
      flex: 1;
    }
    .pg-preview.is-entering {
      animation: pg-fade-up 0.28s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .pg-status {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      font-size: 0.74rem;
      color: var(--lion-ui-ok, #34d399);
    }
    .pg-status::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
    }
    .pg-status[data-error="true"] {
      color: var(--lion-ui-error, #fda4af);
    }
    .pg-standalone-link {
      color: var(--lion-ui-accent-bright, #fbbf24);
      text-decoration: none;
      font-weight: 500;
    }
    .pg-standalone-link:hover { text-decoration: underline; }
    .pg-sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <header class="pg-header">
    <div class="pg-brand">
      <a class="pg-logo" href="./index.html"><span class="pg-logo-mark">[ ]</span><span>Lion</span></a>
      <span class="pg-brand-sep" aria-hidden="true"></span>
      <span class="pg-brand-sub">Artifact Gallery &amp; Live Studio</span>
      <nav aria-label="Site navigation">
        <a href="./docs.html">Docs</a>
        <a href="./changelog.html">Changelog</a>
      </nav>
    </div>
    <div class="pg-toolbar">
      <select id="pg-preset" class="pg-select pg-sr-only" aria-label="Choose example preset">
        ${presets.map((p) => `<option value="${p.id}">${escapeHtml(p.title)}</option>`).join("\n        ")}
      </select>
      <button id="pg-toggle-code" class="pg-btn" type="button" aria-pressed="false">&lt;/&gt; View / Edit JSON</button>
      <button id="pg-run" class="pg-btn pg-btn-primary" type="button">Run &#8984;&#8629;</button>
      <button id="pg-share" class="pg-btn" type="button">Share URL</button>
      <button id="pg-export" class="pg-btn" type="button">Export Offline HTML</button>
      <button id="pg-theme" class="pg-btn" type="button">Editorial Paper</button>
    </div>
  </header>
  <main id="pg-shell" class="pg-shell">
    <aside class="pg-gallery" aria-label="Lion Graph-as-Code Artifact Gallery">
      ${(
        [
          ["flagship", "Lion-Only Proofs"],
          ["blueprints", "Graph-as-Code"],
          ["demos", "Protocol & Ontology"],
        ] as const
      )
        .map(([groupKey, heading]) => {
          const dots = [
            "#f59e0b",
            "#fb7185",
            "#34d399",
            "#38bdf8",
            "#a78bfa",
            "#2dd4bf",
            "#fbbf24",
            "#818cf8",
          ];
          const groupItems = presets.filter((p) => p.group === groupKey);
          const countLabel = `${groupItems.length} ${groupItems.length === 1 ? "App" : "Apps"}`;
          return `<div class="pg-gallery-heading" style="margin-top:${groupKey === "flagship" ? "0" : "0.85rem"}"><span>${heading}</span><span>${countLabel}</span></div>
      ${groupItems
        .map((p, idx) => {
          const dotColor = dots[idx % dots.length] ?? "#f59e0b";
          return `<button type="button" class="pg-card" data-preset-id="${p.id}">
        <span class="pg-card-head"><span class="pg-card-dot" style="background:${dotColor}"></span><span class="pg-card-cat">${escapeHtml(p.category)}</span></span>
        <span class="pg-card-title">${escapeHtml(p.shortTitle)}</span>
        <span class="pg-card-sum">${escapeHtml(p.summary)}</span>
      </button>`;
        })
        .join("\n      ")}`;
        })
        .join("\n      ")}
    </aside>
    <section class="pg-editor-pane">
      <div class="pg-pane-bar">
        <span>Lion JSON Program Source</span>
        <span>Cmd/Ctrl+Enter to re-run</span>
      </div>
      <textarea id="pg-editor" class="pg-editor" spellcheck="false" aria-label="Lion JSON source code"></textarea>
    </section>
    <section class="pg-preview-pane">
      <div class="pg-pane-bar">
        <span id="pg-status" class="pg-status">Ready</span>
        <a id="pg-standalone" class="pg-standalone-link" href="./artifacts/graph-as-code.html">Open standalone public page &rarr;</a>
      </div>
      <div id="pg-preview" class="pg-preview" data-lion-theme="dark"></div>
    </section>
  </main>
  <script id="pg-presets-data" type="application/json">${escapeScriptJson(presets)}</script>
  <script type="module">
    import { buildPublicArtifactHtml, mountLionArtifact } from "./lion-artifact-runtime.js";

    const presets = JSON.parse(document.getElementById("pg-presets-data").textContent);
    const shell = document.getElementById("pg-shell");
    const presetSelect = document.getElementById("pg-preset");
    const cards = [...document.querySelectorAll(".pg-card")];
    const editor = document.getElementById("pg-editor");
    const preview = document.getElementById("pg-preview");
    const statusEl = document.getElementById("pg-status");
    const standaloneLink = document.getElementById("pg-standalone");
    const toggleCodeBtn = document.getElementById("pg-toggle-code");
    const runBtn = document.getElementById("pg-run");
    const shareBtn = document.getElementById("pg-share");
    const exportBtn = document.getElementById("pg-export");
    const themeBtn = document.getElementById("pg-theme");

    let currentTheme = "dark";
    let activePresetId = presets[0].id;

    const setStatus = (text, isError = false) => {
      statusEl.textContent = text;
      statusEl.dataset.error = isError ? "true" : "false";
    };

    const syncGallerySelection = (id) => {
      activePresetId = id;
      presetSelect.value = id;
      for (const c of cards) {
        c.classList.toggle("is-active", c.dataset.presetId === id);
      }
      const found = presets.find((p) => p.id === id);
      if (found) {
        standaloneLink.href = "./artifacts/" + found.slug;
      }
    };

    const runSource = () => {
      const text = editor.value;
      const t0 = performance.now();
      setStatus("Running Lion program...");
      mountLionArtifact(preview, text, {
        theme: currentTheme,
        onError: (msg) => setStatus("Error: " + msg, true),
        onProgramLoaded: () => {
          const ms = Math.max(1, Math.round(performance.now() - t0));
          setStatus("100% Lion UI · rendered live in " + ms + " ms");
        },
      });
    };

    const encodeHash = (str) => {
      const bytes = new TextEncoder().encode(str);
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    };

    const decodeHash = (b64) => {
      const padded = b64.replaceAll("-", "+").replaceAll("_", "/");
      const bin = atob(padded);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    };

    const loadPreset = (id) => {
      const found = presets.find((p) => p.id === id) ?? presets[0];
      syncGallerySelection(found.id);
      editor.value = JSON.stringify(found.program, null, 2);
      window.scrollTo({ top: 0, behavior: "instant" });
      document.querySelector(".pg-preview-pane")?.scrollTo({ top: 0, behavior: "instant" });
      preview.classList.remove("is-entering");
      void preview.offsetWidth;
      preview.classList.add("is-entering");
      runSource();
    };

    for (const c of cards) {
      c.addEventListener("click", () => {
        const id = c.dataset.presetId;
        history.replaceState(null, "", "#preset=" + id);
        loadPreset(id);
      });
    }

    presetSelect.addEventListener("change", () => loadPreset(presetSelect.value));
    runBtn.addEventListener("click", runSource);
    toggleCodeBtn.addEventListener("click", () => {
      const open = shell.classList.toggle("is-code-open");
      toggleCodeBtn.setAttribute("aria-pressed", open ? "true" : "false");
      toggleCodeBtn.textContent = open ? "Hide Lion JSON" : "</> View / Edit Lion JSON";
    });

    editor.addEventListener("keydown", (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
        ev.preventDefault();
        runSource();
      }
    });

    themeBtn.addEventListener("click", () => {
      currentTheme = currentTheme === "dark" ? "light" : "dark";
      document.documentElement.dataset.lionTheme = currentTheme;
      preview.dataset.lionTheme = currentTheme;
      themeBtn.textContent = currentTheme === "dark" ? "Editorial Paper" : "Obsidian Dark";
      runSource();
    });

    shareBtn.addEventListener("click", async () => {
      const hash = "#code=" + encodeHash(editor.value);
      history.replaceState(null, "", hash);
      const url = location.href;
      try {
        await navigator.clipboard?.writeText(url);
        setStatus("Share URL copied to clipboard (" + url.length + " chars)");
      } catch {
        setStatus("Updated URL hash with encoded program");
      }
    });

    exportBtn.addEventListener("click", async () => {
      setStatus("Packaging standalone offline HTML artifact...");
      try {
        const res = await fetch("./lion-artifact-runtime.js");
        const inlineRuntimeJs = res.ok ? await res.text() : undefined;
        const css = document.getElementById("lion-ui-base-css")?.textContent ?? "";
        const preset = presets.find((p) => p.id === activePresetId);
        const html = buildPublicArtifactHtml({
          css,
          description: preset?.description ?? "Standalone interactive Lion UI artifact",
          ...(inlineRuntimeJs ? { inlineRuntimeJs } : { runtimeScriptUrl: "./lion-artifact-runtime.js" }),
          program: editor.value,
          theme: currentTheme,
          title: preset?.title ?? "Lion Public Artifact",
        });
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (preset?.id ?? "lion-artifact") + ".html";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        setStatus("Exported standalone HTML (" + Math.round(html.length / 1024) + " KB)");
      } catch (err) {
        setStatus("Export failed: " + String(err), true);
      }
    });

    // Boot from #code=... or #preset=... or default preset
    const codeMatch = location.hash.match(/^#code=([A-Za-z0-9_-]+)$/);
    const presetMatch = location.hash.match(/^#preset=([A-Za-z0-9_-]+)$/);
    if (codeMatch) {
      try {
        editor.value = decodeHash(codeMatch[1]);
        shell.classList.add("is-code-open");
        toggleCodeBtn.setAttribute("aria-pressed", "true");
        toggleCodeBtn.textContent = "Hide Lion JSON";
        runSource();
      } catch {
        loadPreset(presets[0].id);
      }
    } else if (presetMatch) {
      loadPreset(presetMatch[1]);
    } else {
      loadPreset(presets[0].id);
    }
  </script>
</body>
</html>
`;

const checkOnly = process.argv.includes("--check");
const uiCss = readFileSync(UI_STYLES_PATH, "utf8");

const presets = ARTIFACT_SPECS.map((spec) => ({
  ...spec,
  program: JSON.parse(
    readFileSync(join(EXAMPLES_DIR, spec.exampleFile), "utf8")
  ),
}));

// Automatically interpret and formally verify every generated Lion UI artifact
// against Lion's unified craft Datalog rules before emitting HTML.
const verifications = new Map<
  string,
  { readonly passed: boolean; readonly violationCount: number }
>();
let verificationFailures = 0;

for (const preset of presets) {
  const { verification } = await Effect.runPromise(
    verifyUiProgram(preset.program, {
      id: preset.id,
      title: preset.title,
    })
  );
  verifications.set(preset.id, {
    passed: verification.hardPassed,
    violationCount: verification.violations.length,
  });
  if (!verification.hardPassed) {
    verificationFailures += 1;
    console.error(
      `UI/UX verification failed for artifact "${preset.id}" (${verification.violations.length} violation(s)):`
    );
    for (const violation of verification.violations) {
      console.error(
        `  - [${violation.rule}] ${violation.nodeId}: ${violation.message}`
      );
    }
  }
}

if (verificationFailures > 0) {
  console.error(
    `${verificationFailures} artifact(s) failed formal UI/UX verification.`
  );
  process.exit(1);
}

const outputs: { readonly content: string; readonly path: string }[] = [
  ...presets.map((preset) => {
    const summary = verifications.get(preset.id);
    return {
      content: buildPublicArtifactHtml({
        css: uiCss,
        description: preset.description,
        galleryHref: "../playground.html",
        program: preset.program,
        runtimeScriptUrl: "../lion-artifact-runtime.js",
        studioHref: `../playground.html#preset=${preset.id}`,
        theme: "dark",
        title: preset.title,
        ...(summary
          ? {
              verification: {
                passed: summary.passed,
                skillLabel: "unified-craft",
                violationCount: summary.violationCount,
              },
            }
          : {}),
      }),
      path: join(ARTIFACTS_DIR, preset.slug),
    };
  }),
  {
    content: buildPlaygroundHtml(uiCss, presets),
    path: join(DOCS_DIR, "playground.html"),
  },
];

let stale = 0;
if (!checkOnly) {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
}

for (const out of outputs) {
  if (checkOnly) {
    let existing = "";
    try {
      existing = readFileSync(out.path, "utf8");
    } catch {
      existing = "";
    }
    if (existing !== out.content) {
      console.error(`STALE artifact output: ${out.path}`);
      stale += 1;
    }
  } else {
    writeFileSync(out.path, out.content, "utf8");
    console.log(
      `Wrote ${out.path} (${Math.round(Buffer.byteLength(out.content, "utf8") / 1024)} KB)`
    );
  }
}

if (checkOnly && stale > 0) {
  console.error(
    `${stale} artifact file(s) out of date. Run \`bun run --cwd packages/site-runtime artifacts\`.`
  );
  process.exit(1);
}
