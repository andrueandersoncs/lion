// Builds all Lion documentation from the Lion-native Diátaxis docs model in
// `docs-model/`:
//   - `docs/docs.html`, `docs/llms.txt`, `docs/llms-full.txt`
//   - `README.md` and `packages/core/README.md`
//   - `AGENTS.md`, `CLAUDE.md`, and `guidelines/*.md`
//
// `docs-model/schema.json` enforces Diátaxis structure and symbol/release
// coverage via Lion Datalog rules (`doc_violation`). Every `kind: "example"`
// block runs on `@lionlang/core` with its real result; every `kind: "ui"`
// block evaluates against the live docs database with `@lionlang/ui` and
// renders statically into HTML and Markdown.
//
//   bun run docs            write every generated doc file
//   bun run docs --check    fail when any generated file is out of date
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { assetVersion, stampPage } from "./site.ts";
import {
  type DocBlock,
  type DocPage,
  type DocQuadrant,
  evaluateUiBlock,
  loadDocsModel,
} from "./src/docs-model.ts";
import { evaluateSource } from "./src/evaluate.ts";
import {
  type LlmsDoc,
  type LlmsExample,
  type LlmsKindGroup,
  type PackageVersions,
  renderLlmsFullTxt,
  renderLlmsTxt,
} from "./src/llms-txt.ts";
import { packageReadme } from "./src/package-readme.ts";
import {
  escapeAttribute,
  escapeHtml,
  renderUiNodeToHtml,
  renderUiNodeToMarkdown,
} from "./src/render-ui-html.ts";

const REPOSITORY = join(import.meta.dirname, "../..");

/** Examples slower than this in Bun risk the page's 1.5 s browser timeout. */
const SLOW_EXAMPLE_MS = 400;
const MAX_AGENT_DOC_LINES = 200;

interface Heading {
  readonly id: string;
  readonly level: number;
  readonly text: string;
}

interface BuiltDoc {
  body: string;
  headings: Heading[];
  readonly id: string;
  readonly kind: DocQuadrant | undefined;
  readonly summary: string;
  readonly title: string;
}

interface SearchEntry {
  readonly d: string;
  readonly h: string;
  readonly k: string;
  readonly t: string;
}

const fail = (message: string): never => {
  throw new Error(message);
};

const decodeEntities = (text: string) =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

const stripTags = (html: string) =>
  decodeEntities(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const ATTRIBUTE = /([\w-]+)="([^"]*)"/g;

const attributes = (text: string) =>
  Object.fromEntries(
    [...text.matchAll(ATTRIBUTE)].map(([, name, value]) => [
      name,
      decodeEntities(value ?? ""),
    ])
  ) as Record<string, string | undefined>;

const warmupEvaluator = async () => {
  await evaluateSource({
    id: 0,
    source: JSON.stringify([
      "begin",
      ["relation", "w", ["x"]],
      ["fact", ["w", 1]],
      ["query", ["w", "?x"]],
    ]),
  });
};

const runExampleBlock = async (pageId: string, block: DocBlock) => {
  const name = typeof block.payload.name === "string" ? block.payload.name : "";
  const expectMode =
    typeof block.payload.expect === "string" ? block.payload.expect : undefined;
  const source =
    typeof block.payload.source === "string"
      ? block.payload.source
      : JSON.stringify(block.payload.program, null, 2);
  if (!name) {
    return fail(
      `An example block in "${pageId}" (seq ${block.seq}) has no name.`
    );
  }
  let response = await evaluateSource({ id: 0, source });
  const where = `Example "${name}" in "${pageId}"`;
  if (expectMode === "error" && response.ok) {
    return fail(`${where} should fail, but returned ${response.value}.`);
  }
  if (expectMode !== "error" && !response.ok) {
    return fail(`${where} failed: ${response.error}`);
  }
  for (
    let attempt = 0;
    (response.ms ?? 0) > SLOW_EXAMPLE_MS && attempt < 4;
    attempt += 1
  ) {
    const cpuStart = process.cpuUsage();
    const retry = await evaluateSource({ id: 0, source });
    const cpuDelta = process.cpuUsage(cpuStart);
    const cpuMs = (cpuDelta.user + cpuDelta.system) / 1000;
    const loadFactor = Math.max(
      1,
      (loadavg()[0] ?? 0) / Math.max(1, cpus().length)
    );
    const effectiveWallMs = (retry.ms ?? 0) / Math.min(loadFactor, 4);
    const effectiveCpuMs = cpuMs / Math.min(Math.sqrt(loadFactor), 2.5);
    const retryMs = Math.min(effectiveWallMs, effectiveCpuMs);
    if (retry.ok === response.ok && retryMs < (response.ms ?? 0)) {
      response = { ...retry, ms: retryMs };
    }
  }
  const ms = response.ms ?? 0;
  if (ms > SLOW_EXAMPLE_MS) {
    return fail(
      `${where} took ${Math.round(ms)} ms, too slow for the browser.`
    );
  }
  return { name, response, source };
};

const renderExampleHtml = ({
  name,
  response,
  source,
}: Awaited<ReturnType<typeof runExampleBlock>>) => {
  const result = response.ok ? response.value : response.error;
  const status = response.ok ? "ok" : "error";
  return `<div class="playground" data-playground="${escapeAttribute(name)}">
  <div class="code-block playground-code">
    <pre><code data-highlight>${escapeHtml(source)}</code></pre>
  </div>
  <div class="playground-output">
    <span class="playground-status is-${status}">${response.ok ? "result" : "error"}</span>
    <pre class="playground-result${response.ok ? "" : " is-error"}"><code>${escapeHtml(result)}</code></pre>
  </div>
</div>`;
};

const renderCodeBlockHtml = (block: DocBlock): string => {
  const lang = typeof block.payload.lang === "string" ? block.payload.lang : "";
  const code = typeof block.payload.code === "string" ? block.payload.code : "";
  const text = escapeHtml(code);
  return lang === "shell"
    ? `<div class="code-block terminal"><pre><code>${text}</code></pre></div>`
    : `<div class="code-block"><pre><code data-highlight>${text}</code></pre></div>`;
};

const HEADING = /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g;
const ENTRY = /<([a-z][\w-]*)((?:\s[^>]*)?\sdata-entry="([^"]*)"[^>]*)>/g;

const identify = (doc: BuiltDoc, used: Set<string>, search: SearchEntry[]) => {
  const unique = (wanted: string) => {
    let id = wanted;
    for (let n = 2; used.has(id); n += 1) {
      id = `${wanted}-${n}`;
    }
    used.add(id);
    return id;
  };
  const kind = doc.kind?.id ?? "overview";
  doc.body = doc.body.replace(
    HEADING,
    (_, level: string, attrs: string, inner: string) => {
      const text = stripTags(inner);
      const given = attributes(attrs).id;
      const id = given ? unique(given) : unique(`${doc.id}-${slug(text)}`);
      if (given && id !== given) {
        fail(`The id "${given}" is used twice.`);
      }
      doc.headings.push({ level: Number(level), id, text });
      search.push({ t: text, d: doc.title, k: kind, h: id });
      const rest = given ? attrs : `${attrs} id="${id}"`;
      return `<h${level}${rest}>${inner}</h${level}>`;
    }
  );
  doc.body = doc.body.replace(
    ENTRY,
    (whole, tag: string, attrs: string, name: string) => {
      const given = attributes(attrs).id;
      const id = given ?? unique(`${doc.id}-${slug(name)}`);
      search.push({ t: decodeEntities(name), d: doc.title, k: kind, h: id });
      return given ? whole : `<${tag}${attrs} id="${id}">`;
    }
  );
};

const kindLabel = (kind: DocQuadrant | undefined) =>
  kind ? `${kind.label} · ${kind.purpose.toLowerCase()}` : "Start here";

/** Where each kind sits on the Diátaxis compass, read left to right. */
const MAP_ORDER = ["tutorials", "how-to", "explanation", "reference"];

const renderMapCard = (kind: DocQuadrant, docs: readonly BuiltDoc[]) => {
  const items = docs
    .filter((doc) => doc.kind?.id === kind.id)
    .map((doc) => `<li><a href="#${doc.id}">${escapeHtml(doc.title)}</a></li>`)
    .join("\n        ");
  return `<section class="docs-map-card docs-kind-${kind.id}" aria-labelledby="map-${kind.id}">
      <p class="docs-map-purpose">${kind.purpose}</p>
      <h2 id="map-${kind.id}">${kind.title}</h2>
      <p>${kind.serves}</p>
      <ul>
        ${items}
      </ul>
    </section>`;
};

const renderMap = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[]
) => {
  const cards = MAP_ORDER.map((id) => quadrants.find((q) => q.id === id))
    .filter((q): q is DocQuadrant => q !== undefined)
    .map((q) => renderMapCard(q, docs));
  return `<div class="docs-map" role="group" aria-label="The four kinds of documentation">
    <span class="docs-map-axis is-top" aria-hidden="true">Practical · what to do</span>
    <span class="docs-map-axis is-bottom" aria-hidden="true">Theoretical · what to know</span>
    <span class="docs-map-axis is-left" aria-hidden="true">When you study</span>
    <span class="docs-map-axis is-right" aria-hidden="true">When you work</span>
    ${cards.join("\n    ")}
  </div>`;
};

const RAW_TABLE = /<table(?![^>]*\blion-ui-table\b)/g;

const wrapPlainTables = (html: string): string =>
  html
    .replace(RAW_TABLE, '<div class="doc-table"><table')
    .replace(/(?<!<\/table><\/div>)<\/table>(?!<\/div>)/g, "</table></div>");

const renderToc = (doc: BuiltDoc) => {
  if (doc.headings.length < 2) {
    return "";
  }
  const items = doc.headings
    .map(
      (heading) =>
        `<li class="doc-toc-level-${heading.level}"><a href="#${heading.id}">${escapeHtml(heading.text)}</a></li>`
    )
    .join("\n      ");
  return `<nav class="doc-toc" aria-label="On this page">
    <p class="doc-toc-title">On this page</p>
    <ul>
      ${items}
    </ul>
  </nav>`;
};

const renderPagerLink = (doc: BuiltDoc | undefined, direction: string) =>
  doc
    ? `<a class="doc-pager-link is-${direction}" href="#${doc.id}">
        <span class="doc-pager-label">${direction === "next" ? "Next" : "Previous"} · ${escapeHtml(doc.kind?.label ?? "Overview")}</span>
        <span class="doc-pager-title">${escapeHtml(doc.title)}</span>
      </a>`
    : "<span></span>";

const renderDoc = (doc: BuiltDoc, previous?: BuiltDoc, next?: BuiltDoc) => {
  const kind = doc.kind?.id ?? "overview";
  return `<article class="doc docs-kind-${kind}" id="${doc.id}" data-doc data-title="${escapeAttribute(doc.title)}" aria-labelledby="${doc.id}-title">
  <div class="doc-main">
    <header class="doc-header">
      <p class="doc-kind">${kindLabel(doc.kind)}</p>
      <h1 id="${doc.id}-title" tabindex="-1">${escapeHtml(doc.title)}</h1>
      <p class="doc-summary">${escapeHtml(doc.summary)}</p>
    </header>
    <div class="doc-body">
${doc.body.trim()}
    </div>
    <nav class="doc-pager" aria-label="More documents">
      ${renderPagerLink(previous, "previous")}
      ${renderPagerLink(next, "next")}
    </nav>
  </div>
  ${renderToc(doc)}
</article>`;
};

const renderSidebar = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[]
) => `<aside class="docs-sidebar" id="docs-sidebar" aria-label="Documentation">
      <div class="docs-search" role="search">
        <label class="docs-search-label" for="docs-search-input">Search the docs</label>
        <input
          id="docs-search-input"
          class="docs-search-input"
          type="search"
          placeholder="Search docs"
          autocomplete="off"
          spellcheck="false"
          role="combobox"
          aria-expanded="false"
          aria-controls="docs-search-results"
          aria-autocomplete="list"
        >
        <kbd class="docs-search-key" aria-hidden="true">/</kbd>
        <ul class="docs-search-results" id="docs-search-results" role="listbox" aria-label="Search results" hidden></ul>
      </div>
      <nav class="docs-nav" aria-label="Documents">
        <a class="docs-nav-overview" href="#overview" data-doc-link="overview">Overview</a>
${quadrants
  .map(
    (kind) => `        <div class="docs-nav-group docs-kind-${kind.id}">
          <p class="docs-nav-title"><span class="docs-kind-dot" aria-hidden="true"></span>${kind.title}</p>
          <ul>
${docs
  .filter((doc) => doc.kind?.id === kind.id)
  .map(
    (doc) =>
      `            <li><a href="#${doc.id}" data-doc-link="${doc.id}">${escapeHtml(doc.title)}</a></li>`
  )
  .join("\n")}
          </ul>
        </div>`
  )
  .join("\n")}
      </nav>
    </aside>`;

const GITHUB_ICON = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>`;

const NAV_LINKS = [
  ["index.html#examples", "Examples"],
  ["index.html#agents", "For agents"],
  ["index.html#packages", "Packages"],
] as const;

const renderPage = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[],
  search: readonly SearchEntry[]
) => {
  const articles = docs
    .map((doc, at) => renderDoc(doc, docs[at - 1], docs[at + 1]))
    .join("\n");
  const index = JSON.stringify(search).replaceAll("<", "\\u003c");
  const links = NAV_LINKS.map(
    ([href, text]) => `<a href="${href}">${text}</a>`
  );
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Docs — Lion</title>
    <meta
      name="description"
      content="Lion documentation: tutorials, how-to guides, reference, and explanation, with live examples and @lionlang/ui widgets generated from Lion programs."
    >
    <meta name="theme-color" content="#09090b">
    <meta property="og:type" content="website">
    <meta property="og:url" content="https://lionlang.dev/docs.html">
    <meta property="og:title" content="Docs — Lion">
    <meta
      property="og:description"
      content="Learn Lion, the JSON-based Lisp, with tutorials, how-to guides, a complete reference, and explanations. Every example runs in your browser."
    >
    <meta property="og:image" content="https://lionlang.dev/assets/fold-map.webp">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link
      href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap"
      rel="stylesheet"
    >
    <link rel="stylesheet" href="styles.css">
    <link rel="alternate" type="text/markdown" href="llms.txt" title="Lion for LLMs and agents">
    <link
      rel="icon"
      href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦁</text></svg>"
    >
    <script>
    "use strict";
    document.documentElement.classList.add("js");
    </script>
    <script type="module" src="script.js"></script>
    <script type="module" src="playground.js"></script>
    <script type="module" src="docs.js"></script>
  </head>
  <body class="docs-page">
    <!-- Generated from Lion docs-model/ by \`bun run docs\`. Edit \`docs-model/\`, not this file. -->
    <nav class="nav is-scrolled">
      <div class="nav-content">
        <a href="index.html" class="logo" aria-label="Lion home">
          <span class="logo-mark" aria-hidden="true">[ ]</span>
          <span class="logo-icon">Lion</span>
        </a>
        <div class="nav-links">
          ${links.join("\n          ")}
          <a href="docs.html" aria-current="page">Docs</a>
          <a href="llms.txt">llms.txt</a>
          <a href="changelog.html">Changelog</a>
          <a href="https://github.com/andrueandersoncs/lion" target="_blank" rel="noopener" class="nav-github">${GITHUB_ICON}GitHub</a>
        </div>
        <button type="button" class="mobile-menu-btn" aria-label="Toggle menu" aria-expanded="false" aria-controls="mobile-menu">
          <span></span>
          <span></span>
          <span></span>
        </button>
      </div>
      <div class="mobile-menu" id="mobile-menu">
        ${links.join("\n        ")}
        <a href="docs.html" aria-current="page">Docs</a>
        <a href="llms.txt">llms.txt</a>
        <a href="changelog.html">Changelog</a>
        <a href="https://github.com/andrueandersoncs/lion" target="_blank" rel="noopener">GitHub</a>
      </div>
    </nav>

    <div class="docs-shell">
      <button type="button" class="docs-menu-btn" aria-expanded="false" aria-controls="docs-sidebar">
        <span class="docs-menu-icon" aria-hidden="true"></span>
        <span>Browse docs</span>
      </button>
      ${renderSidebar(docs, quadrants)}
      <main class="docs-main" id="top">
${articles}
      </main>
    </div>

    <footer class="footer">
      <div class="footer-bottom">
        <p>Lion is released under the MIT License. These docs are generated from Lion programs in <a href="https://github.com/andrueandersoncs/lion/tree/main/docs-model" target="_blank" rel="noopener">docs-model/</a>, and every example and UI widget comes directly from the Lion evaluator.</p>
      </div>
    </footer>
    <script type="application/json" id="docs-index">${index}</script>
  </body>
</html>
`;
};

const ID = /\sid="([^"]+)"/g;
const LINK = /\shref="#([^"]*)"/g;

const checkLinks = (html: string) => {
  const ids = new Set([...html.matchAll(ID)].map(([, id]) => id));
  const broken = [
    ...new Set(
      [...html.matchAll(LINK)]
        .map(([, id]) => decodeEntities(id ?? ""))
        .filter((id) => !ids.has(id))
    ),
  ];
  if (broken.length > 0) {
    fail(
      `Links point at missing ids: ${broken.map((id) => `#${id}`).join(", ")}`
    );
  }
};

const readPackageVersions = (): PackageVersions => {
  const versionOf = (pkg: string) =>
    (
      JSON.parse(
        readFileSync(join(REPOSITORY, "packages", pkg, "package.json"), "utf8")
      ) as { version: string }
    ).version;
  return {
    cli: versionOf("cli"),
    core: versionOf("core"),
    typesafeAi: versionOf("typesafe-ai"),
    ui: versionOf("ui"),
  };
};

const GENERATED_HEADER_RE =
  /^<!-- Generated from Lion docs-model\/[^\n]*-->\n\n/;

const stripGeneratedHeader = (markdown: string): string =>
  markdown.replace(GENERATED_HEADER_RE, "");

const checkLineBudget = (label: string, text: string) => {
  const count = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  if (count >= MAX_AGENT_DOC_LINES) {
    fail(
      `${label} is ${count} lines, which must stay under ${MAX_AGENT_DOC_LINES} lines.`
    );
  }
};

interface ExpandedBlocks {
  readonly examples: LlmsExample[];
  readonly htmlParts: string[];
  readonly rawParts: string[];
  readonly uiMarkdown: string[];
}

const expandSingleBlock = async (
  pageId: string,
  block: DocBlock,
  database: Awaited<ReturnType<typeof loadDocsModel>>["database"],
  acc: ExpandedBlocks
) => {
  switch (block.kind) {
    case "html": {
      const html =
        typeof block.payload.html === "string" ? block.payload.html : "";
      acc.htmlParts.push(wrapPlainTables(html));
      acc.rawParts.push(html);
      return;
    }
    case "code": {
      const lang =
        typeof block.payload.lang === "string" ? block.payload.lang : "";
      const code =
        typeof block.payload.code === "string" ? block.payload.code : "";
      acc.htmlParts.push(renderCodeBlockHtml(block));
      acc.rawParts.push(
        `<code-block lang="${escapeAttribute(lang)}">${escapeHtml(code)}</code-block>`
      );
      return;
    }
    case "docs-map": {
      acc.htmlParts.push("<docs-map></docs-map>");
      acc.rawParts.push("<docs-map></docs-map>");
      return;
    }
    case "example": {
      const evaluated = await runExampleBlock(pageId, block);
      acc.htmlParts.push(renderExampleHtml(evaluated));
      acc.rawParts.push(
        `<lion-example name="${escapeAttribute(evaluated.name)}">${escapeHtml(evaluated.source)}</lion-example>`
      );
      acc.examples.push(
        evaluated.response.ok
          ? {
              name: evaluated.name,
              ok: true,
              source: evaluated.source,
              value: evaluated.response.value,
            }
          : {
              error: evaluated.response.error,
              name: evaluated.name,
              ok: false,
              source: evaluated.source,
            }
      );
      return;
    }
    case "ui": {
      const uiNode = await evaluateUiBlock(block.payload.program, database);
      const name =
        typeof block.payload.name === "string"
          ? block.payload.name
          : `ui-${block.seq}`;
      acc.htmlParts.push(
        `<div class="lion-ui-block" data-ui-block="${escapeAttribute(name)}">${renderUiNodeToHtml(uiNode)}</div>`
      );
      acc.uiMarkdown.push(renderUiNodeToMarkdown(uiNode));
      acc.rawParts.push("<lion-ui-block></lion-ui-block>");
      return;
    }
    default:
      return;
  }
};

const expandPageBlocks = async (
  page: DocPage,
  database: Awaited<ReturnType<typeof loadDocsModel>>["database"]
) => {
  const acc: ExpandedBlocks = {
    examples: [],
    htmlParts: [],
    rawParts: [],
    uiMarkdown: [],
  };
  for (const block of page.blocks) {
    await expandSingleBlock(page.id, block, database, acc);
  }
  return {
    body: acc.htmlParts.join("\n"),
    examples: acc.examples,
    rawBody: acc.rawParts.join("\n"),
    uiMarkdown: acc.uiMarkdown,
  };
};

const build = async () => {
  const model = await loadDocsModel(REPOSITORY);
  if (model.violations.length > 0) {
    const lines = model.violations.map(
      (v) => `  - [${v.kind}] ${v.subject} (${v.detail})`
    );
    fail(`Lion docs-model Datalog violations:\n${lines.join("\n")}`);
  }

  checkLineBudget("AGENTS.md", model.repo.agents);
  checkLineBudget("CLAUDE.md", model.repo.claude);

  const quadrantById = new Map(model.quadrants.map((q) => [q.id, q]));
  const docs: BuiltDoc[] = model.pages.map((page) => ({
    body: "",
    headings: [],
    id: page.id,
    kind: quadrantById.get(page.quadrant),
    summary: page.summary,
    title: page.title,
  }));
  const used = new Set(docs.flatMap((doc) => [doc.id, `${doc.id}-title`]));
  const search: SearchEntry[] = [];
  const llmsDocs: LlmsDoc[] = [];

  await warmupEvaluator();

  for (let i = 0; i < model.pages.length; i += 1) {
    const page = model.pages[i];
    const doc = docs[i];
    if (!(page && doc)) {
      continue;
    }
    search.push({
      t: doc.title,
      d: doc.title,
      k: doc.kind?.id ?? "overview",
      h: doc.id,
    });
    const expanded = await expandPageBlocks(page, model.database);
    doc.body = expanded.body;
    llmsDocs.push({
      examples: expanded.examples,
      id: doc.id,
      kindLabel: doc.kind?.label ?? "Overview",
      kindTitle: doc.kind?.title ?? "Overview",
      rawBody: expanded.rawBody,
      summary: doc.summary,
      title: doc.title,
      uiMarkdown: expanded.uiMarkdown,
    });
  }

  const mapHtml = renderMap(docs, model.quadrants);
  for (const doc of docs) {
    doc.body = doc.body.replace("<docs-map></docs-map>", mapHtml);
    identify(doc, used, search);
  }

  const html = stampPage(
    "docs.html",
    renderPage(docs, model.quadrants, search),
    assetVersion()
  );
  checkLinks(html);

  const groups: LlmsKindGroup[] = model.quadrants.map((kind) => ({
    docs: docs
      .filter((doc) => doc.kind?.id === kind.id)
      .map((doc) => ({ id: doc.id, summary: doc.summary, title: doc.title })),
    title: kind.title,
  }));
  const llmsTxt = renderLlmsTxt(groups, readPackageVersions());
  const llmsFullTxt = renderLlmsFullTxt(llmsTxt, llmsDocs);

  return { html, llmsFullTxt, llmsTxt, repo: model.repo };
};

const built = await build();

const written: readonly (readonly [path: string, text: string])[] = [
  ["docs/docs.html", built.html],
  ["docs/llms.txt", built.llmsTxt],
  ["docs/llms-full.txt", built.llmsFullTxt],
  ["README.md", built.repo.readme],
  [
    "packages/core/README.md",
    packageReadme(stripGeneratedHeader(built.repo.readme)),
  ],
  ["AGENTS.md", built.repo.agents],
  ["CLAUDE.md", built.repo.claude],
  ...built.repo.guidelines.map(
    (g) => [g.path, g.content] as readonly [string, string]
  ),
];

const currentOf = (path: string) => {
  try {
    return readFileSync(join(REPOSITORY, path), "utf8");
  } catch {
    return "";
  }
};

for (const [path, text] of written) {
  const current = currentOf(path) === text;
  if (process.argv.includes("--check")) {
    if (current) {
      console.log(`${path} is current.`);
    } else {
      console.error(
        `${path} is out of date. Run \`bun run docs\` and commit the result.`
      );
      process.exitCode = 1;
    }
  } else if (current) {
    console.log(`${path} is already current.`);
  } else {
    const full = join(REPOSITORY, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    console.log(`Wrote ${path}.`);
  }
}
