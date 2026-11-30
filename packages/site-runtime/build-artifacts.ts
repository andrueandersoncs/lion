// Generates all 8 shareable public Lion UI artifacts (docs/artifacts/*.html)
// and the calm, gallery-first Lion Artifact Gallery & Live Studio
// (docs/playground.html) from the flagship JSON programs in packages/examples/.
//
//   bun run artifacts            write docs/artifacts/*.html and docs/playground.html
//   bun run artifacts --check    fail when any generated file is out of date
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPublicArtifactHtml } from "@lionlang/ui/artifact";

const REPOSITORY = join(import.meta.dirname, "../..");
const DOCS_DIR = join(REPOSITORY, "docs");
const ARTIFACTS_DIR = join(DOCS_DIR, "artifacts");
const EXAMPLES_DIR = join(REPOSITORY, "packages/examples");
const UI_STYLES_PATH = join(REPOSITORY, "packages/ui/src/styles.css");

interface ArtifactSpec {
  readonly category: string;
  readonly description: string;
  readonly exampleFile: string;
  readonly id: string;
  readonly shortTitle: string;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
}

const ARTIFACT_SPECS: readonly ArtifactSpec[] = [
  {
    category: "Graph-as-Code",
    description:
      "Operational agent knowledge graph: schema as code, assuming counterfactual branch diffs, SMT forall + arrays, PDR strengthening, and interactive Lion UI.",
    exampleFile: "graph-as-code-agent-memory.json",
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
  <style id="lion-ui-base-css">${css}</style>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--lion-ui-bg, #14151b);
      color: var(--lion-ui-fg, #fafafa);
      font-family: var(--lion-ui-font-sans, system-ui, sans-serif);
      display: flex;
      flex-direction: column;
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
      padding: 0.7rem 1.25rem;
      border-bottom: 1px solid var(--lion-ui-border, #27272a);
      background: var(--lion-ui-surface-elevated, #181920);
    }
    .pg-brand {
      display: flex;
      align-items: center;
      gap: 0.85rem;
      font-weight: 700;
      font-size: 0.96rem;
      letter-spacing: -0.01em;
    }
    .pg-brand a {
      color: var(--lion-ui-muted, #a1a1aa);
      text-decoration: none;
      font-weight: 500;
      font-size: 0.82rem;
    }
    .pg-brand a:hover { color: var(--lion-ui-fg, #fafafa); }
    .pg-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .pg-select, .pg-btn {
      font: inherit;
      font-size: 0.8rem;
      border-radius: 7px;
      padding: 0.38rem 0.7rem;
      border: 1px solid var(--lion-ui-border-strong, #3f3f46);
      background: var(--lion-ui-surface-inset, rgba(6,6,8,0.78));
      color: var(--lion-ui-fg, #fafafa);
      cursor: pointer;
    }
    .pg-btn-primary {
      background: var(--lion-ui-accent, #f59e0b);
      border-color: transparent;
      color: #0b0d16;
      font-weight: 600;
    }
    .pg-btn[aria-pressed="true"] {
      border-color: var(--lion-ui-accent, #f59e0b);
      color: var(--lion-ui-accent, #f59e0b);
    }
    .pg-btn:hover { opacity: 0.92; }
    .pg-shell {
      flex: 1;
      display: grid;
      grid-template-columns: 270px minmax(0, 1fr);
      min-height: calc(100vh - 54px);
    }
    .pg-shell.is-code-open {
      grid-template-columns: 250px minmax(340px, 0.85fr) minmax(420px, 1.35fr);
    }
    @media (max-width: 1080px) {
      .pg-shell, .pg-shell.is-code-open { grid-template-columns: 1fr; }
      .pg-gallery { border-right: 0; border-bottom: 1px solid var(--lion-ui-border, #27272a); }
    }
    .pg-gallery {
      border-right: 1px solid var(--lion-ui-border, #27272a);
      background: var(--lion-ui-surface, rgba(255,255,255,0.02));
      padding: 1rem 0.85rem;
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
      overflow-y: auto;
    }
    .pg-gallery-heading {
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--lion-ui-muted, #a1a1aa);
      padding: 0 0.45rem 0.35rem;
    }
    .pg-card {
      text-align: left;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      width: 100%;
      padding: 0.65rem 0.75rem;
      border-radius: 9px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--lion-ui-fg, #fafafa);
      cursor: pointer;
      transition: background-color 0.12s ease, border-color 0.12s ease;
    }
    .pg-card:hover {
      background: var(--lion-ui-surface-elevated, #181920);
      border-color: var(--lion-ui-border, #27272a);
    }
    .pg-card.is-active {
      background: var(--lion-ui-surface-elevated, #181920);
      border-color: var(--lion-ui-accent, #f59e0b);
      box-shadow: inset 3px 0 0 var(--lion-ui-accent, #f59e0b);
    }
    .pg-card-cat {
      font-size: 0.68rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--lion-ui-accent, #f59e0b);
    }
    .pg-card-title {
      font-size: 0.86rem;
      font-weight: 600;
      color: var(--lion-ui-fg, #fafafa);
    }
    .pg-card-sum {
      font-size: 0.75rem;
      line-height: 1.38;
      color: var(--lion-ui-muted, #a1a1aa);
    }
    .pg-editor-pane {
      display: none;
      flex-direction: column;
      border-right: 1px solid var(--lion-ui-border, #27272a);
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
      padding: 0.5rem 1rem;
      font-size: 0.78rem;
      color: var(--lion-ui-muted, #a1a1aa);
      border-bottom: 1px solid var(--lion-ui-border, #27272a);
      background: var(--lion-ui-surface, rgba(255,255,255,0.025));
    }
    .pg-editor {
      flex: 1;
      width: 100%;
      border: 0;
      outline: none;
      resize: none;
      padding: 0.9rem 1rem;
      background: transparent;
      color: var(--lion-ui-fg, #fafafa);
      font-family: var(--lion-ui-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 0.78rem;
      line-height: 1.5;
      tab-size: 2;
    }
    .pg-preview-pane {
      display: flex;
      flex-direction: column;
      overflow: auto;
    }
    .pg-preview {
      max-width: 1080px;
      width: 100%;
      margin: 0 auto;
      padding: 1.5rem 1.5rem 3rem;
      flex: 1;
    }
    .pg-status {
      font-size: 0.78rem;
      color: var(--lion-ui-ok-fg, #34d399);
    }
    .pg-status[data-error="true"] {
      color: var(--lion-ui-error-fg, #f87171);
    }
    .pg-standalone-link {
      color: var(--lion-ui-accent, #f59e0b);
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
      <span>Lion Artifact Gallery &amp; Live Studio</span>
      <a href="./docs.html">Docs</a>
      <a href="./index.html">Home</a>
    </div>
    <div class="pg-toolbar">
      <select id="pg-preset" class="pg-select pg-sr-only" aria-label="Choose example preset">
        ${presets.map((p) => `<option value="${p.id}">${escapeHtml(p.title)}</option>`).join("\n        ")}
      </select>
      <button id="pg-toggle-code" class="pg-btn" type="button" aria-pressed="false">&lt;/&gt; View / Edit Lion JSON</button>
      <button id="pg-run" class="pg-btn pg-btn-primary" type="button">Run (Cmd+Enter)</button>
      <button id="pg-share" class="pg-btn" type="button">Share URL</button>
      <button id="pg-export" class="pg-btn" type="button">Export Public HTML</button>
      <button id="pg-theme" class="pg-btn" type="button">Light Theme</button>
    </div>
  </header>
  <main id="pg-shell" class="pg-shell">
    <aside class="pg-gallery" aria-label="Lion Graph-as-Code Artifact Gallery">
      <div class="pg-gallery-heading">8 Live Lion Blueprints</div>
      ${presets
        .map(
          (
            p
          ) => `<button type="button" class="pg-card" data-preset-id="${p.id}">
        <span class="pg-card-cat">${escapeHtml(p.category)}</span>
        <span class="pg-card-title">${escapeHtml(p.shortTitle)}</span>
        <span class="pg-card-sum">${escapeHtml(p.summary)}</span>
      </button>`
        )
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
      themeBtn.textContent = currentTheme === "dark" ? "Light Theme" : "Dark Theme";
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

const outputs: { readonly content: string; readonly path: string }[] = [
  ...presets.map((preset) => ({
    content: buildPublicArtifactHtml({
      css: uiCss,
      description: preset.description,
      galleryHref: "../playground.html",
      program: preset.program,
      runtimeScriptUrl: "../lion-artifact-runtime.js",
      studioHref: `../playground.html#preset=${preset.id}`,
      theme: "dark",
      title: preset.title,
    }),
    path: join(ARTIFACTS_DIR, preset.slug),
  })),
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
