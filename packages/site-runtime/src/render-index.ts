/**
 * Pure landing-page generator (`docs/index.html`) for lionlang.dev.
 *
 * Driven by `site-catalog.ts` (`ARTIFACT_SPECS`), `package.json` versions,
 * and `@lionlang/ui`'s live primitive count so hero badges, proof-app cards,
 * primitive counts, and navigation links never drift.
 */
import type { PackageVersions } from "./llms-txt.ts";
import { escapeAttribute, escapeHtml } from "./render-ui-html.ts";
import {
  type ArtifactSpec,
  GITHUB_REPO_URL,
  renderSiteNav,
} from "./site-catalog.ts";

export interface RenderIndexInput {
  readonly artifacts: readonly ArtifactSpec[];
  readonly packageVersions: PackageVersions;
  readonly uiPrimitiveCount: number;
}

const shortMinor = (version: string): string => {
  const parts = version.split(".");
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : version;
};

const renderProofAppCard = (app: ArtifactSpec, featured: boolean): string => {
  const cardClass = featured ? "calm-card calm-card-featured" : "calm-card";
  const pill = app.landingPill ?? app.category;
  const body = app.landingDescriptionHtml ?? escapeHtml(app.description);
  return `          <article class="${cardClass}">
            <div class="agent-card-head">
              <h3>${escapeHtml(app.shortTitle)}</h3>
              <span class="agent-pill">${escapeHtml(pill)}</span>
            </div>
            <p>${body}</p>
            <div class="proof-app-actions">
              <a class="package-link" href="playground.html#preset=${escapeAttribute(app.id)}">Open in Studio &rarr;</a>
              <a class="proof-app-secondary-link" href="artifacts/${escapeAttribute(app.slug)}">Standalone &rarr;</a>
            </div>
          </article>`;
};

export const renderIndexHtml = ({
  artifacts,
  packageVersions,
  uiPrimitiveCount,
}: RenderIndexInput): string => {
  const flagship = artifacts.filter((a) => a.group === "flagship");
  const buildingBlocks = artifacts.filter((a) => a.group === "building-blocks");
  const flagshipCount = flagship.length;
  const totalCount = artifacts.length;
  const otherCount = totalCount - flagshipCount;
  const oddFlagship = flagshipCount % 2 === 1;

  const proofCards = flagship
    .map((app, index) =>
      renderProofAppCard(app, oddFlagship && index === flagshipCount - 1)
    )
    .join("\n\n");

  const buildingBlockLinks = buildingBlocks
    .map(
      (app) =>
        `<a class="studio-chip" href="playground.html#preset=${escapeAttribute(app.id)}">${escapeHtml(app.shortTitle)}</a>`
    )
    .join("\n            ");

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Lion — Executable JSON, Verifiable Logic</title>
    <meta
      name="description"
      content="A programming language written in plain JSON — with a built-in database, exact math, constraint solving, and mathematical proofs. Runs anywhere in memory, explains every answer with why, and verifies every proof automatically."
    >
    <meta name="theme-color" content="#09090b">
    <meta property="og:type" content="website">
    <meta property="og:url" content="https://lionlang.dev/">
    <meta property="og:title" content="Lion — Executable JSON, Verifiable Logic">
    <meta
      property="og:description"
      content="A programming language written in plain JSON — with a built-in database, exact math, constraint solving, and mathematical proofs. Runs anywhere in memory, explains every answer with why, and verifies every proof automatically."
    >
    <meta name="twitter:card" content="summary_large_image">
    <link rel="alternate" type="text/markdown" href="llms.txt" title="Lion for LLMs and agents">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link
      href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap"
      rel="stylesheet"
    >
    <link rel="stylesheet" href="styles.css">
    <link
      rel="icon"
      href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦁</text></svg>"
    >
    <script>
    "use strict";
    document.documentElement.classList.add("js");
    </script>
    <script type="module" src="script.js"></script>
  </head>
  <body class="landing-page">
    <!-- Generated from Lion site catalog & docs-model/ by \`bun run docs\`. Edit \`packages/site-runtime/src/render-index.ts\` or \`site-catalog.ts\`, not this file. -->
    <div class="ambient-glow" aria-hidden="true"></div>

    ${renderSiteNav({ page: "index" })}

    <main id="top">
      <header class="hero hero-calm">
        <div class="hero-content">
          <a class="hero-badge" href="changelog.html">
            <span class="pulse-dot" aria-hidden="true"></span>
            @lionlang/core ${escapeHtml(shortMinor(packageVersions.core))} · @lionlang/cli ${escapeHtml(shortMinor(packageVersions.cli))} · @lionlang/ui ${escapeHtml(shortMinor(packageVersions.ui))} — SMT forall, PDR, UI/UX verification &amp; ${totalCount} live apps
            <span aria-hidden="true">→</span>
          </a>
          <h1 class="hero-title">
            Executable JSON.<br><span class="shine">Verifiable logic.</span>
          </h1>
          <p class="hero-description">
            A programming language written in plain JSON — with a built-in
            database, exact math, constraint solving, and mathematical proofs.
            Runs anywhere in memory, explains every answer with
            <code>why</code>, and verifies every proof automatically.
          </p>

          <div class="agent-prompt-bar">
            <div class="agent-prompt-bar-head">
              <span class="agent-prompt-label">Copy into your coding agent</span>
              <a href="llms.txt" class="prompt-meta-link">llms.txt →</a>
            </div>
            <div class="agent-prompt-bar-body">
              <p class="prompt-text" id="hero-agent-prompt">
                Read https://lionlang.dev/llms.txt and install Lion's agent
                skills with \`npx skills add andrueandersoncs/lion\` (or install
                \`@lionlang/core\` and \`@lionlang/ui\`). Help me build and verify
                our rules, logic model, or dynamic UI in Lion JSON.
              </p>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-copy-from="#hero-agent-prompt"
              >
                Copy prompt
              </button>
            </div>
          </div>

          <div class="hero-actions hero-actions-calm">
            <a href="playground.html" class="btn btn-primary">
              Open Studio · ${totalCount} Live Apps →
            </a>
            <a href="docs.html" class="btn btn-secondary">Read the docs →</a>
            <a
              href="${GITHUB_REPO_URL}"
              target="_blank"
              rel="noopener"
              class="btn btn-secondary"
              >View on GitHub</a
            >
          </div>
        </div>
      </header>

      <section id="proof-apps" class="section">
        <div class="section-header">
          <span class="section-badge">What Only Lion Can Prove</span>
          <h2 class="section-title">
            ${flagshipCount} flagship proof apps — zero backend, kernel-verified in browser
          </h2>
          <p class="section-description">
            Each interactive artifact below is a single plain JSON file
            combining Datalog, exact rationals, DPLL(T) SMT, CDCL SAT, TLA+
            liveness, duality-certified optimization, and formal UI/UX
            verification. Open any app in the editable
            <a href="playground.html">Lion Studio →</a>
            or launch it standalone.
          </p>
        </div>
        <div class="packages-grid packages-grid-2x2">
${proofCards}
        </div>

        <aside class="studio-banner" aria-label="Explore all Lion Studio apps">
          <div class="studio-banner-copy">
            <span class="demo-kicker">Lion Studio · ${totalCount} Interactive Apps</span>
            <h3>Edit, fork, or export ${otherCount} more blueprints &amp; building blocks</h3>
            <p>
              Alongside the ${flagshipCount} flagship proof apps above, Lion
              Studio includes ${buildingBlocks.length} concise building blocks,
              Graph-as-Code workspaces, and protocol &amp; ontology studios —
              all running live in the browser with editable JSON and offline
              HTML export.
            </p>
            <div class="studio-chip-row">
              ${buildingBlockLinks}
            </div>
          </div>
          <div class="studio-banner-actions">
            <a href="playground.html" class="btn btn-primary btn-sm">
              Browse all ${totalCount} apps in Studio →
            </a>
            <a href="docs.html" class="btn btn-secondary btn-sm">
              Read the docs →
            </a>
          </div>
        </aside>
      </section>

      <section id="agents" class="section agents">
        <div class="section-header">
          <span class="section-badge">Agent-first</span>
          <h2 class="section-title">
            Built to work cleanly with coding agents
          </h2>
          <p class="section-description">
            Machine-readable docs, official skills, and static + UI/UX checking
            with JSON pointers — zero guesswork.
          </p>
        </div>
        <div class="agents-grid-3">
          <article class="calm-card">
            <div class="agent-card-head">
              <h3>llms.txt</h3>
              <span class="agent-pill">Auto-verified</span>
            </div>
            <p>
              Generated from the same live-evaluated examples as
              <code>docs.html</code>. One request gives any agent Lion&apos;s
              syntax rules, CLI, packages, and complete Markdown reference.
            </p>
            <div class="agent-card-links">
              <a href="llms.txt" class="package-link">llms.txt →</a>
              <a href="llms-full.txt" class="package-link">llms-full.txt →</a>
            </div>
          </article>

          <article class="calm-card">
            <div class="agent-card-head">
              <h3>Agent skills</h3>
              <span class="agent-pill">Research &amp; reasoning</span>
            </div>
            <p>
              Install <code>lion-research</code> (proof-building deep research
              with standalone <code>explorer.html</code>) and
              <code>lion-reasoning</code>
              (content-hashed working memory for long debugging and audit
              sessions).
            </p>
            <div class="code-block terminal">
              <pre><code>npx skills add andrueandersoncs/lion</code></pre>
            </div>
          </article>

          <article class="calm-card">
            <div class="agent-card-head">
              <h3>lion check</h3>
              <span class="agent-pill">Static + UI proofs</span>
            </div>
            <p>
              Catches arity errors, typos, unreachable <code>match</code> cases,
              unsafe rules, and UI/UX accessibility or craft violations
              (<code>lion ui verify</code>) with exact JSON pointers before
              anything ships.
            </p>
            <div class="code-block terminal">
              <pre><code>npx @lionlang/cli check rules.json</code></pre>
            </div>
          </article>
        </div>
      </section>

      <section id="packages" class="section packages">
        <div class="section-header">
          <span class="section-badge">Packages</span>
          <h2 class="section-title">Modular, MIT licensed, Effect-native</h2>
          <p class="section-description">Run in Bun, Node, or the browser.</p>
        </div>
        <div class="packages-grid packages-grid-2x2">
          <article class="calm-card package-card">
            <div class="package-head">
              <h3>@lionlang/core</h3>
              <span class="package-version">v${escapeHtml(packageVersions.core)}</span>
            </div>
            <p>
              Evaluator, sandbox metering &amp; permissions, WAL journal with
              branching/OCC, JSON Schema export, RFC 6902 autofix, Ed25519 proof
              envelopes, DPLL(T) SMT with <code>forall</code> E-matching, PDR
              strengthening, and duality-certified <code>proof/optimize</code>.
            </p>
            <div class="code-block terminal">
              <pre><code>npm install @lionlang/core effect</code></pre>
            </div>
            <a
              class="package-link"
              href="https://www.npmjs.com/package/@lionlang/core"
              target="_blank"
              rel="noopener"
              >View on npm →</a
            >
          </article>

          <article class="calm-card package-card">
            <div class="package-head">
              <h3>@lionlang/ui</h3>
              <span class="package-version">v${escapeHtml(packageVersions.ui)}</span>
            </div>
            <p>
              ${uiPrimitiveCount} pure JSON UI primitives (<code>ui/graph</code>,
              <code>ui/dialog</code>, <code>ui/form</code>, <code>ui/proof</code>,
              <code>ui/why</code>, <code>ui/diff</code>), formal UI/UX
              verification (Datalog craft + SMT + TLA+), Lion-verified VDOM
              reconciler kernel, proof-gated React/HTML compilers, and
              standalone offline artifact export.
            </p>
            <div class="code-block terminal">
              <pre><code>npm install @lionlang/ui @lionlang/core effect</code></pre>
            </div>
            <a
              class="package-link"
              href="https://www.npmjs.com/package/@lionlang/ui"
              target="_blank"
              rel="noopener"
              >View on npm →</a
            >
          </article>

          <article class="calm-card package-card">
            <div class="package-head">
              <h3>@lionlang/cli</h3>
              <span class="package-version">v${escapeHtml(packageVersions.cli)}</span>
            </div>
            <p>
              The <code>lion</code> command: evaluate files, run
              <code>lion check</code> &amp; <code>lion ui verify|compile</code>,
              host <code>lion mcp</code> &amp; <code>lion serve</code>
              (HTTP+SSE), persist databases with <code>--database</code>,
              inspect &amp; diff, and emit a browser <code>lion worker</code>.
            </p>
            <div class="code-block terminal">
              <pre><code>npx @lionlang/cli --help</code></pre>
            </div>
            <a
              class="package-link"
              href="https://www.npmjs.com/package/@lionlang/cli"
              target="_blank"
              rel="noopener"
              >View on npm →</a
            >
          </article>

          <article class="calm-card package-card">
            <div class="package-head">
              <h3>@lionlang/typesafe-ai</h3>
              <span class="package-version">v${escapeHtml(packageVersions.typesafeAi)}</span>
            </div>
            <p>
              TypeSafe AI and Jev bindings (<code>typesafe/noul</code>,
              <code>typesafe/choice</code>, <code>typesafe/score</code>,
              <code>typesafe/system-one</code>) for hybrid neural-symbolic
              programs.
            </p>
            <div class="code-block terminal">
              <pre><code>npm install @lionlang/typesafe-ai</code></pre>
            </div>
            <a
              class="package-link"
              href="https://www.npmjs.com/package/@lionlang/typesafe-ai"
              target="_blank"
              rel="noopener"
              >View on npm →</a
            >
          </article>
        </div>
      </section>
    </main>

    <footer class="footer">
      <div class="footer-content">
        <div class="footer-logo">
          <span class="logo-icon">Lion</span>
          <p>Executable JSON. Verifiable logic.</p>
        </div>
        <div class="footer-links">
          <div class="footer-column">
            <h4>Resources</h4>
            <a href="playground.html">Studio (${totalCount} apps)</a>
            <a href="#proof-apps">Proof Apps</a>
            <a href="docs.html">Documentation</a>
            <a href="llms.txt">llms.txt</a>
            <a href="llms-full.txt">llms-full.txt</a>
            <a href="changelog.html">Changelog</a>
          </div>
          <div class="footer-column">
            <h4>Packages &amp; Skills</h4>
            <a href="https://www.npmjs.com/package/@lionlang/core" target="_blank" rel="noopener">@lionlang/core</a>
            <a href="https://www.npmjs.com/package/@lionlang/ui" target="_blank" rel="noopener">@lionlang/ui</a>
            <a href="https://www.npmjs.com/package/@lionlang/cli" target="_blank" rel="noopener">@lionlang/cli</a>
            <a href="https://www.npmjs.com/package/@lionlang/typesafe-ai" target="_blank" rel="noopener">@lionlang/typesafe-ai</a>
            <a href="${GITHUB_REPO_URL}/tree/main/skills/lion-research" target="_blank" rel="noopener">lion-research skill</a>
            <a href="${GITHUB_REPO_URL}/tree/main/skills/lion-reasoning" target="_blank" rel="noopener">lion-reasoning skill</a>
          </div>
          <div class="footer-column">
            <h4>Community</h4>
            <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub</a>
            <a href="${GITHUB_REPO_URL}/issues" target="_blank" rel="noopener">Issues</a>
            <a href="${GITHUB_REPO_URL}/pulls" target="_blank" rel="noopener">Contribute</a>
          </div>
        </div>
      </div>
      <div class="footer-bottom">
        <p>Released under the MIT License.</p>
      </div>
    </footer>
  </body>
</html>
`;
};
