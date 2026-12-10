/**
 * Pure landing page HTML renderer for lionlang.dev.
 */

import {
  buildStaticPageHtml,
  escapeHtml,
  renderUiToHtml,
  type UiNode,
} from "@lionlang/ui/ssr";
import type { PackageVersions } from "./llms-txt.ts";
import {
  type ArtifactSpec,
  GITHUB_REPO_URL,
  renderSiteFooter,
  renderSiteNav,
} from "./site-catalog.ts";

export interface RenderIndexInput {
  readonly artifacts: readonly ArtifactSpec[];
  readonly packageVersions: PackageVersions;
  readonly uiPrimitiveCount: number;
}

const renderUi = (node: UiNode): string =>
  renderUiToHtml(node, { unstyled: true });

const shortMinor = (version: string): string => {
  const parts = version.split(".");
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : version;
};

const renderProofAppCard = (app: ArtifactSpec, featured: boolean): string => {
  const cardClass = featured ? "calm-card calm-card-featured" : "calm-card";
  const pill = app.landingPill ?? app.category;
  const body = app.landingDescriptionHtml ?? escapeHtml(app.description);
  return `          <article class="${cardClass}">\n            <div class="agent-card-head">\n              <h3>${escapeHtml(app.shortTitle)}</h3>\n              <span class="agent-pill">${escapeHtml(pill)}</span>\n            </div>\n            <p>${body}</p>\n            <div class="proof-app-actions">\n              ${renderUi({ $ui: "link", children: ["Open in Studio →"], props: { className: "package-link", href: `playground.html#preset=${app.id}` } })}\n              ${renderUi({ $ui: "link", children: ["Standalone →"], props: { className: "proof-app-secondary-link", href: `artifacts/${app.slug}` } })}\n            </div>\n          </article>`;
};

export const renderIndexHtml = ({
  artifacts,
  packageVersions,
  uiPrimitiveCount,
}: RenderIndexInput): string => {
  const flagship = artifacts.filter((a) => a.group === "flagship");
  const buildingBlocks = artifacts.filter((a) => a.group === "building-blocks");
  const flagshipCount = flagship.length;
  const oddFlagship = flagshipCount % 2 === 1;
  const proofCards = flagship
    .map((app, index) =>
      renderProofAppCard(app, oddFlagship && index === flagshipCount - 1)
    )
    .join("\n\n");
  const buildingBlockLinks = buildingBlocks
    .map((app) =>
      renderUi({
        $ui: "link",
        children: [app.shortTitle],
        props: {
          className: "studio-chip",
          href: `playground.html#preset=${app.id}`,
        },
      })
    )
    .join("\n            ");
  const mainBody = `      <header class="hero hero-calm">\n        <div class="hero-content">\n          <a class="hero-badge" href="${GITHUB_REPO_URL}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">\n            <span class="pulse-dot" aria-hidden="true"></span>\n            @lionlang/core ${escapeHtml(shortMinor(packageVersions.core))} · @lionlang/cli ${escapeHtml(shortMinor(packageVersions.cli))} · @lionlang/ui ${escapeHtml(shortMinor(packageVersions.ui))} — Built-in proofs, verified interfaces &amp; live apps\n            <span aria-hidden="true">→</span>\n          </a>\n          <h1 class="hero-title">\n            Executable JSON.<br><span class="shine">Verifiable logic.</span>\n          </h1>\n          <p class="hero-description">\n            A programming language written in plain JSON — with a built-in\n            database, exact math, constraint solving, and mathematical proofs.\n            Runs anywhere in memory, explains every answer with\n            <code>why</code>, and verifies every proof automatically.\n          </p>\n\n          <div class="agent-prompt-bar">\n            <div class="agent-prompt-bar-head">\n              <span class="agent-prompt-label">Copy into your coding agent</span>\n              <a href="llms.txt" class="prompt-meta-link">llms.txt →</a>\n            </div>\n            <div class="agent-prompt-bar-body">\n              <p class="prompt-text" id="hero-agent-prompt">\n                Read https://lionlang.dev/llms.txt and install Lion's agent\n                skills with \`npx skills add andrueandersoncs/lion\` (or install\n                \`@lionlang/core\` and \`@lionlang/ui\`). Help me build and verify\n                rules, data models, or interactive interfaces in Lion JSON.\n              </p>\n              <button\n                type="button"\n                class="btn btn-primary btn-sm"\n                data-copy-from="#hero-agent-prompt"\n              >\n                Copy prompt\n              </button>\n            </div>\n          </div>\n\n          <div class="hero-actions hero-actions-calm">\n            <a href="playground.html" class="btn btn-primary">\n              Open Lion Studio →\n            </a>\n            <a href="docs.html" class="btn btn-secondary">Read the docs →</a>\n            <a\n              href="${GITHUB_REPO_URL}"\n              target="_blank"\n              rel="noopener"\n              class="btn btn-secondary"\n              >View on GitHub</a\n            >\n          </div>\n        </div>\n      </header>\n\n      <section id="proof-apps" class="section">\n        <div class="section-header">\n          <span class="section-badge">Live in Your Browser</span>\n          <h2 class="section-title">\n            Flagship proof apps — no server required, verified live\n          </h2>\n          <p class="section-description">\n            Each interactive app below is a single plain JSON file — combining\n            rules, exact math, optimization, and mathematical proofs right in\n            your browser. Open any app in\n            <a href="playground.html">Lion Studio →</a>\n            to edit it live, or launch it standalone.\n          </p>\n        </div>\n        <div class="packages-grid packages-grid-2x2">\n${proofCards}\n        </div>\n\n        <aside class="studio-banner" aria-label="Explore all Lion Studio apps">\n          <div class="studio-banner-copy">\n            <span class="demo-kicker">Lion Studio · Interactive Apps</span>\n            <h3>Edit, share, or export more apps &amp; starter examples</h3>\n            <p>\n              Alongside the proof apps above, Lion Studio includes starter\n              building blocks, knowledge-graph workspaces, hardware budgets,\n              and verified protocols — all editable right in your browser and\n              exportable as standalone HTML files.\n            </p>\n            <div class="studio-chip-row">\n              ${buildingBlockLinks}\n            </div>\n          </div>\n          <div class="studio-banner-actions">\n            <a href="playground.html" class="btn btn-primary btn-sm">\n              Browse all apps in Studio →\n            </a>\n            <a href="docs.html" class="btn btn-secondary btn-sm">\n              Read the docs →\n            </a>\n          </div>\n        </aside>\n      </section>\n\n      <section id="agents" class="section agents">\n        <div class="section-header">\n          <span class="section-badge">Agent-first</span>\n          <h2 class="section-title">\n            Built to work cleanly with coding agents\n          </h2>\n          <p class="section-description">\n            Machine-readable docs, ready-made skills, and instant error checking\n            — so coding agents get exact feedback before anything runs.\n          </p>\n        </div>\n        <div class="agents-grid-3">\n          <article class="calm-card">\n            <div class="agent-card-head">\n              <h3>llms.txt</h3>\n              <span class="agent-pill">Auto-verified</span>\n            </div>\n            <p>\n              Built from the same live-tested examples as\n              <code>docs.html</code>. One file gives any coding agent\n              Lion&apos;s complete syntax, command-line tools, packages, and\n              reference.\n            </p>\n            <div class="agent-card-links">\n              <a href="llms.txt" class="package-link">llms.txt →</a>\n              <a href="llms-full.txt" class="package-link">llms-full.txt →</a>\n            </div>\n          </article>\n\n          <article class="calm-card">\n            <div class="agent-card-head">\n              <h3>Agent skills</h3>\n              <span class="agent-pill">Research &amp; reasoning</span>\n            </div>\n            <p>\n              Install <code>lion-research</code> (structured research with\n              interactive reports) and <code>lion-reasoning</code> (verified\n              working memory for long debugging and investigation sessions).\n            </p>\n            <div class="code-block terminal">\n              <pre><code>npx skills add andrueandersoncs/lion</code></pre>\n            </div>\n          </article>\n\n          <article class="calm-card">\n            <div class="agent-card-head">\n              <h3>lion check</h3>\n              <span class="agent-pill">Instant checks</span>\n            </div>\n            <p>\n              Catches typos, wrong argument counts, unreachable branches,\n              broken rules, and interface accessibility issues\n              (<code>lion ui verify</code>) with exact file locations before\n              anything ships.\n            </p>\n            <div class="code-block terminal">\n              <pre><code>npx @lionlang/cli check rules.json</code></pre>\n            </div>\n          </article>\n        </div>\n      </section>\n\n      <section id="packages" class="section packages">\n        <div class="section-header">\n          <span class="section-badge">Packages</span>\n          <h2 class="section-title">Modular, open source, runs anywhere</h2>\n          <p class="section-description">MIT licensed. Run in Bun, Node, or any browser.</p>\n        </div>\n        <div class="packages-grid packages-grid-2x2">\n          <article class="calm-card package-card">\n            <div class="package-head">\n              <h3>@lionlang/core</h3>\n              <span class="package-version">v${escapeHtml(packageVersions.core)}</span>\n            </div>\n            <p>\n              The core language engine: in-memory database with branching and\n              history, sandboxed execution, exact math, constraint solving,\n              optimization, signed proof verification, and automatic fixes.\n            </p>\n            <div class="code-block terminal">\n              <pre><code>npm install @lionlang/core effect</code></pre>\n            </div>\n            <a\n              class="package-link"\n              href="https://www.npmjs.com/package/@lionlang/core"\n              target="_blank"\n              rel="noopener"\n              >View on npm →</a\n            >\n          </article>\n\n          <article class="calm-card package-card">\n            <div class="package-head">\n              <h3>@lionlang/ui</h3>\n              <span class="package-version">v${escapeHtml(packageVersions.ui)}</span>\n            </div>\n            <p>\n              ${uiPrimitiveCount} pure JSON UI primitives (tables, charts,\n              graphs, forms, dialogs, proof cards), automated accessibility and\n              layout verification, React and HTML compilers, and single-file\n              offline export.\n            </p>\n            <div class="code-block terminal">\n              <pre><code>npm install @lionlang/ui @lionlang/core effect</code></pre>\n            </div>\n            <a\n              class="package-link"\n              href="https://www.npmjs.com/package/@lionlang/ui"\n              target="_blank"\n              rel="noopener"\n              >View on npm →</a\n            >\n          </article>\n\n          <article class="calm-card package-card">\n            <div class="package-head">\n              <h3>@lionlang/cli</h3>\n              <span class="package-version">v${escapeHtml(packageVersions.cli)}</span>\n            </div>\n            <p>\n              The <code>lion</code> command-line tool: run programs, check files\n              and interfaces, start a local server or agent tool server, save\n              databases to disk, compare versions, and bundle for the browser.\n            </p>\n            <div class="code-block terminal">\n              <pre><code>npx @lionlang/cli --help</code></pre>\n            </div>\n            <a\n              class="package-link"\n              href="https://www.npmjs.com/package/@lionlang/cli"\n              target="_blank"\n              rel="noopener"\n              >View on npm →</a\n            >\n          </article>\n\n          <article class="calm-card package-card">\n            <div class="package-head">\n              <h3>@lionlang/typesafe-ai</h3>\n              <span class="package-version">v${escapeHtml(packageVersions.typesafeAi)}</span>\n            </div>\n            <p>\n              TypeSafe AI bindings for combining structured AI judgments and\n              probabilities directly with Lion&apos;s rules and proofs.\n            </p>\n            <div class="code-block terminal">\n              <pre><code>npm install @lionlang/typesafe-ai</code></pre>\n            </div>\n            <a\n              class="package-link"\n              href="https://www.npmjs.com/package/@lionlang/typesafe-ai"\n              target="_blank"\n              rel="noopener"\n              >View on npm →</a\n            >\n          </article>\n        </div>\n      </section>`;
  const footerHtml = renderSiteFooter({
    includePackages: true,
    variant: "index",
  });
  return buildStaticPageHtml({
    body: mainBody,
    bodyClass: "landing-page",
    footerHtml,
    generatedComment:
      "Generated from Lion site catalog & docs-model/ by `bun run docs`. Edit `packages/site-runtime/src/render-index.ts` or `site-catalog.ts`, not this file.",
    headHtml:
      '    <script>\n    "use strict";\n    document.documentElement.classList.add("js");\n    </script>',
    mainId: "top",
    meta: {
      alternateLlmsHref: "llms.txt",
      description:
        "A programming language written in plain JSON — with a built-in database, exact math, constraint solving, and mathematical proofs. Runs anywhere in memory, explains every answer with why, and verifies every proof automatically.",
      ogDescription:
        "A programming language written in plain JSON — with a built-in database, exact math, constraint solving, and mathematical proofs. Runs anywhere in memory, explains every answer with why, and verifies every proof automatically.",
      ogTitle: "Lion — Executable JSON, Verifiable Logic",
      ogType: "website",
      ogUrl: "https://lionlang.dev/",
      themeColor: "#09090b",
      twitterCard: "summary_large_image",
    },
    navHtml: renderSiteNav({ page: "index" }),
    preambleHtml: '    <div class="ambient-glow" aria-hidden="true"></div>',
    preconnectFonts: true,
    scripts: [{ src: "script.js", type: "module" }],
    stylesheets: ["styles.css"],
    title: "Lion — Executable JSON, Verifiable Logic",
  });
};
