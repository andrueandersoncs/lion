// Generates shareable public Lion UI artifacts (docs/artifacts/*.html) and the
// interactive Lion Playground & Artifact Studio (docs/playground.html) from the
// flagship JSON programs in packages/examples/.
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
  readonly description: string;
  readonly exampleFile: string;
  readonly id: string;
  readonly slug: string;
  readonly title: string;
}

const ARTIFACT_SPECS: readonly ArtifactSpec[] = [
  {
    description:
      "Omnigraph-inspired operational agent knowledge graph: schema as code, assuming counterfactual branch diffs, SMT forall + arrays, PDR strengthening, and interactive Lion UI.",
    exampleFile: "graph-as-code-agent-memory.json",
    id: "graph-as-code",
    slug: "graph-as-code.html",
    title: "Agent Operational Knowledge Graph (Lion Graph-as-Code)",
  },
  {
    description:
      "Interactive formal verification studio in Lion: live QF_AUFLIA array proofs, k-induction invariants, and bounded model checking counterexamples.",
    exampleFile: "verified-escrow-protocol.json",
    id: "verified-escrow",
    slug: "verified-escrow.html",
    title: "Verified Escrow Protocol Studio (Lion SMT + k-Induction)",
  },
  {
    description:
      "Foreign-key governed enterprise supply-chain ontology with fanout-safe pre-aggregation, interactive region filtering, and schema lineage graph.",
    exampleFile: "governed-enterprise-ontology.json",
    id: "governed-ontology",
    slug: "governed-ontology.html",
    title: "Governed Supply Chain Ontology (Lion Semantic Layer)",
  },
];

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

const buildPlaygroundHtml = (
  css: string,
  presets: readonly {
    readonly description: string;
    readonly id: string;
    readonly program: unknown;
    readonly slug: string;
    readonly title: string;
  }[]
): string => `<!doctype html>
<html lang="en" data-lion-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lion Playground &amp; Public Artifact Studio</title>
  <meta name="description" content="Write Lion Graph-as-Code programs, run live Datalog + SMT + PDR proofs in the browser, and export standalone shareable HTML artifacts.">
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
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.75rem 1.25rem;
      border-bottom: 1px solid var(--lion-ui-border, #27272a);
      background: var(--lion-ui-surface-elevated, #181920);
    }
    .pg-brand {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      font-weight: 700;
      font-size: 0.98rem;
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
      font-size: 0.82rem;
      border-radius: 7px;
      padding: 0.4rem 0.72rem;
      border: 1px solid var(--lion-ui-border-strong, #3f3f46);
      background: var(--lion-ui-surface-inset, rgba(6,6,8,0.78));
      color: var(--lion-ui-fg, #fafafa);
      cursor: pointer;
    }
    .pg-btn-primary {
      background: var(--lion-ui-accent, #7c8cff);
      border-color: transparent;
      color: #0b0d16;
      font-weight: 600;
    }
    .pg-btn:hover { opacity: 0.9; }
    .pg-main {
      flex: 1;
      display: grid;
      grid-template-columns: minmax(340px, 0.95fr) minmax(420px, 1.35fr);
      min-height: calc(100vh - 58px);
    }
    @media (max-width: 960px) {
      .pg-main { grid-template-columns: 1fr; }
    }
    .pg-editor-pane {
      display: flex;
      flex-direction: column;
      border-right: 1px solid var(--lion-ui-border, #27272a);
      min-height: 460px;
    }
    .pg-pane-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.5rem 0.9rem;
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
      font-size: 0.8rem;
      line-height: 1.5;
      tab-size: 2;
    }
    .pg-preview-pane {
      display: flex;
      flex-direction: column;
      overflow: auto;
    }
    .pg-preview {
      padding: 1.25rem;
      flex: 1;
    }
    .pg-status {
      font-size: 0.78rem;
      color: var(--lion-ui-ok, #34d399);
    }
    .pg-status[data-error="true"] {
      color: var(--lion-ui-danger, #f87171);
    }
    .pg-links {
      display: flex;
      gap: 0.75rem;
      align-items: center;
      font-size: 0.78rem;
    }
    .pg-links a {
      color: var(--lion-ui-accent, #7c8cff);
      text-decoration: none;
    }
    .pg-links a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <header class="pg-header">
    <div class="pg-brand">
      <span>Lion Playground &amp; Artifact Studio</span>
      <a href="./docs.html">Docs</a>
      <a href="./index.html">Home</a>
    </div>
    <div class="pg-toolbar">
      <select id="pg-preset" class="pg-select" aria-label="Choose example preset">
        ${presets.map((p) => `<option value="${p.id}">${p.title}</option>`).join("\n        ")}
      </select>
      <button id="pg-run" class="pg-btn pg-btn-primary" type="button">Run (Cmd+Enter)</button>
      <button id="pg-share" class="pg-btn" type="button">Share URL</button>
      <button id="pg-export" class="pg-btn" type="button">Export Public HTML</button>
      <button id="pg-theme" class="pg-btn" type="button">Light Theme</button>
    </div>
  </header>
  <main class="pg-main">
    <section class="pg-editor-pane">
      <div class="pg-pane-bar">
        <span>Lion JSON Program</span>
        <span id="pg-status" class="pg-status">Ready</span>
      </div>
      <textarea id="pg-editor" class="pg-editor" spellcheck="false" aria-label="Lion JSON source code"></textarea>
    </section>
    <section class="pg-preview-pane">
      <div class="pg-pane-bar">
        <span>Live Rendered Lion UI Artifact</span>
        <div class="pg-links">
          <span>Public Artifacts:</span>
          ${presets.map((p) => `<a href="./artifacts/${p.slug}">${p.id}</a>`).join("\n          ")}
        </div>
      </div>
      <div id="pg-preview" class="pg-preview" data-lion-theme="dark"></div>
    </section>
  </main>
  <script id="pg-presets-data" type="application/json">${escapeScriptJson(presets)}</script>
  <script type="module">
    import { buildPublicArtifactHtml, mountLionArtifact } from "./lion-artifact-runtime.js";

    const presets = JSON.parse(document.getElementById("pg-presets-data").textContent);
    const presetSelect = document.getElementById("pg-preset");
    const editor = document.getElementById("pg-editor");
    const preview = document.getElementById("pg-preview");
    const statusEl = document.getElementById("pg-status");
    const runBtn = document.getElementById("pg-run");
    const shareBtn = document.getElementById("pg-share");
    const exportBtn = document.getElementById("pg-export");
    const themeBtn = document.getElementById("pg-theme");

    let currentTheme = "dark";
    let handle = null;

    const setStatus = (text, isError = false) => {
      statusEl.textContent = text;
      statusEl.dataset.error = isError ? "true" : "false";
    };

    const runSource = () => {
      const text = editor.value;
      const t0 = performance.now();
      setStatus("Running...");
      handle = mountLionArtifact(preview, text, {
        theme: currentTheme,
        onError: (msg) => setStatus("Error: " + msg, true),
        onProgramLoaded: () => {
          const ms = Math.max(1, Math.round(performance.now() - t0));
          setStatus("Rendered live in " + ms + " ms");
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
      presetSelect.value = found.id;
      editor.value = JSON.stringify(found.program, null, 2);
      runSource();
    };

    presetSelect.addEventListener("change", () => loadPreset(presetSelect.value));
    runBtn.addEventListener("click", runSource);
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
      setStatus("Packaging standalone HTML artifact...");
      try {
        const res = await fetch("./lion-artifact-runtime.js");
        const inlineRuntimeJs = res.ok ? await res.text() : undefined;
        const css = document.getElementById("lion-ui-base-css")?.textContent ?? "";
        const preset = presets.find((p) => p.id === presetSelect.value);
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

    // Boot from #code=... hash or default preset
    const hashMatch = location.hash.match(/^#code=([A-Za-z0-9_-]+)$/);
    if (hashMatch) {
      try {
        editor.value = decodeHash(hashMatch[1]);
        runSource();
      } catch {
        loadPreset(presets[0].id);
      }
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
      program: preset.program,
      runtimeScriptUrl: "../lion-artifact-runtime.js",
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
