/**
 * HTML renderer for the interactive Lion Browser Studio (`docs/playground.html`).
 */

import { escapeHtml, escapeScriptJson } from "@lionlang/ui/html";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { PLAYGROUND_CSS } from "./playground-styles.ts";
import { type ArtifactSpec, GITHUB_REPO_URL } from "./site-catalog.ts";

export const buildPlaygroundHtml = (
  css: string,
  presets: readonly (ArtifactSpec & { readonly program: unknown })[]
): string => {
  const flagshipCount = presets.filter((p) => p.group === "flagship").length;
  const blueprintCount = presets.length - flagshipCount;
  return `<!doctype html>
<html lang="en" data-lion-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lion Browser Studio</title>
  <meta name="description" content="Explore ${presets.length} interactive Lion apps (${flagshipCount} formal proof apps and ${blueprintCount} Graph-as-Code blueprints) running live in the browser, edit their JSON source, share URLs, or export standalone offline HTML artifacts.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style id="lion-ui-base-css">${css}</style>
  <style>
${PLAYGROUND_CSS}
  </style>
</head>
<body>
  <header class="pg-header">
    <div class="pg-brand">
      <h1 class="pg-sr-only">Lion Browser Studio</h1>
      <a class="pg-logo" href="./index.html"><span class="pg-logo-mark">[ ]</span><span>Lion</span></a>
      <span class="pg-brand-sep" aria-hidden="true"></span>
      <span class="pg-brand-sub">Browser Studio</span>
      ${renderUiToHtml(
        {
          $ui: "nav",
          children: [
            {
              $ui: "link",
              children: ["Docs"],
              props: { href: "./docs.html" },
            },
            {
              $ui: "link",
              children: ["Capabilities"],
              props: { href: "./artifacts/capability-atlas.html" },
            },
            {
              $ui: "link",
              children: ["llms.txt"],
              props: { href: "./llms.txt" },
            },
            {
              $ui: "link",
              children: ["GitHub"],
              props: { external: true, href: GITHUB_REPO_URL },
            },
          ],
          props: { label: "Site navigation" },
        },
        { unstyled: true }
      )}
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
          ["building-blocks", "Building Blocks"],
          ["flagship", "Proof apps"],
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
        planWorker:()=>new Worker("./lion-worker.js",{type:"module"}),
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
      if(new URLSearchParams(location.search).has("edit")){shell.classList.add("is-code-open");toggleCodeBtn.setAttribute("aria-pressed","true");toggleCodeBtn.textContent="Hide Lion JSON";}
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
};
