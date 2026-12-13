import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  decodeHtmlEntities,
  escapeHtml,
  escapeHtmlAttr,
  escapeScriptJson,
  slugifyHeading,
} from "@lionlang/ui/html";
import { buildStaticPageHtml, renderUiToHtml } from "@lionlang/ui/ssr";
import { assetVersion, stampPage, syncStaticAssets } from "./site.ts";
import {
  type DocBlock,
  type DocPage,
  type DocQuadrant,
  evaluateUiBlock,
  loadDocsModel,
} from "./src/docs-model.ts";
import { evaluateSource } from "./src/evaluate.ts";
import {
  effectiveExampleMs,
  formatSlowExampleDetail,
  HARD_WALL_EXAMPLE_MS,
  MAX_SLOW_EXAMPLE_RETRIES,
  slowExampleBudgetMs,
  slowExampleRetryDelayMs,
} from "./src/example-speed.ts";
import {
  htmlToMarkdown,
  type LlmsDoc,
  type LlmsExample,
  type LlmsKindGroup,
  type PackageVersions,
  renderLlmsFullTxt,
  renderLlmsTxt,
} from "./src/llms-txt.ts";
import { packageReadme } from "./src/package-readme.ts";
import { renderBlogFiles } from "./src/render-blog.ts";
import { renderIndexHtml } from "./src/render-index.ts";
import {
  renderUiNodeToHtml,
  renderUiNodeToMarkdown,
} from "./src/render-ui-html.ts";
import {
  ARTIFACT_SPECS,
  countUiPrimitives,
  expandSiteCatalogTokens,
  renderArtifactCatalogHtml,
  renderSiteNav,
} from "./src/site-catalog.ts";
import { compileStaticDocsBm25Index } from "./src/static-bm25.ts";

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

interface ExpandedBlocks {
  readonly examples: LlmsExample[];
  readonly htmlParts: string[];
  readonly rawParts: string[];
  readonly uiMarkdown: string[];
}

const REPOSITORY = join(import.meta.dirname, "../..");

const MAX_AGENT_DOC_LINES = 200;

const ATTRIBUTE = /([\w-]+)="([^"]*)"/g;

const HEADING = /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g;

const ENTRY = /<([a-z][\w-]*)((?:\s[^>]*)?\sdata-entry="([^"]*)"[^>]*)>/g;

const MAP_ORDER = ["tutorials", "how-to", "explanation", "reference"];

const ID = /\sid="([^"]+)"/g;

const LINK = /\shref="#([^"]*)"/g;

const GENERATED_HEADER_RE =
  /^<!-- Generated from Lion docs-model\/[^\n]*-->\n\n/;

const changedPaths: string[] = [];

const fail = (message: string): never => {
  throw new Error(message);
};

const stripTags = (html: string) =>
  decodeHtmlEntities(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();

const attributes = (text: string) =>
  Object.fromEntries(
    [...text.matchAll(ATTRIBUTE)].map((__p0) => {
      const name = __p0[1];
      const value = __p0[2];
      return [name, decodeHtmlEntities(value ?? "")];
    })
  ) as Record<string, string | undefined>;

const warmupEvaluator = async () => {
  return await evaluateSource({
    id: 0,
    source: JSON.stringify([
      "begin",
      ["relation", "w", ["x"]],
      ["fact", ["w", 1]],
      ["query", ["w", "?x"]],
      [
        "proof/prove",
        [
          "not",
          [
            "exists",
            ["?n"],
            [
              "and",
              ["value/integer?", "?n"],
              ["number/greaterThanOrEqualTo", "?n", 0],
              ["number/lessThan", ["number/add", "?n", 1], 1],
            ],
          ],
        ],
      ],
    ]),
  });
};

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    return setTimeout(resolve, ms);
  });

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
  const runTimed = async () => {
    const cpuStart = process.cpuUsage();
    const res = await evaluateSource({ id: 0, source });
    const cpuDelta = process.cpuUsage(cpuStart);
    const cpuMs = (cpuDelta.user + cpuDelta.system) / 1000;
    const wallMs = res.ms ?? 0;
    return {
      cpuMs,
      effectiveMs: effectiveExampleMs(wallMs, cpuMs),
      res,
      wallMs,
    };
  };
  let attempts = 1;
  let best = await runTimed();
  let response = best.res;
  const where = `Example "${name}" in "${pageId}"`;
  if (expectMode === "error" && response.ok) {
    return fail(`${where} should fail, but returned ${response.value}.`);
  }
  if (expectMode !== "error" && !response.ok) {
    return fail(`${where} failed: ${response.error}`);
  }
  const SLOW_EXAMPLE_MS = slowExampleBudgetMs();
  for (
    let attempt = 0;
    best.effectiveMs > SLOW_EXAMPLE_MS &&
    best.wallMs <= HARD_WALL_EXAMPLE_MS &&
    attempt < MAX_SLOW_EXAMPLE_RETRIES;
    attempt += 1
  ) {
    await sleepMs(slowExampleRetryDelayMs(attempt));
    attempts += 1;
    const retry = await runTimed();
    if (retry.res.ok === response.ok && retry.effectiveMs < best.effectiveMs) {
      best = retry;
      response = retry.res;
    }
  }
  const ms = best.effectiveMs;
  if (ms > SLOW_EXAMPLE_MS) {
    return fail(
      `${where} took ${formatSlowExampleDetail({ attempts, cpuMs: best.cpuMs, effectiveMs: ms, wallMs: best.wallMs })} (budget ${SLOW_EXAMPLE_MS} ms), too slow for the browser.`
    );
  }
  return { name, response, source };
};

const renderExampleHtml = (
  __p0: Awaited<ReturnType<typeof runExampleBlock>>
) => {
  const name = __p0.name;
  const response = __p0.response;
  const source = __p0.source;
  const result = response.ok ? response.value : response.error;
  const status = response.ok ? "ok" : "error";
  return renderUiToHtml({
    $ui: "playground",
    children: [],
    props: { name, result, source, status },
  });
};

const renderCodeBlockHtml = (block: DocBlock): string => {
  const lang = typeof block.payload.lang === "string" ? block.payload.lang : "";
  const code = typeof block.payload.code === "string" ? block.payload.code : "";
  const text = escapeHtml(code);
  return lang === "shell"
    ? `<div class="code-block terminal"><pre><code>${text}</code></pre></div>`
    : `<div class="code-block"><pre><code data-highlight>${text}</code></pre></div>`;
};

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
      const id = given
        ? unique(given)
        : unique(`${doc.id}-${slugifyHeading(text)}`);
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
      const id = given ?? unique(`${doc.id}-${slugifyHeading(name)}`);
      search.push({
        t: decodeHtmlEntities(name),
        d: doc.title,
        k: kind,
        h: id,
      });
      return given ? whole : `<${tag}${attrs} id="${id}">`;
    }
  );
};

const kindLabel = (kind: DocQuadrant | undefined) =>
  kind ? `${kind.label} · ${kind.purpose.toLowerCase()}` : "Start here";

const renderMapCard = (kind: DocQuadrant, docs: readonly BuiltDoc[]) => {
  const items = docs
    .filter((doc) => doc.kind?.id === kind.id)
    .map((doc) => `<li><a href="#${doc.id}">${escapeHtml(doc.title)}</a></li>`)
    .join("\n        ");
  return `<section class="docs-map-card docs-kind-${kind.id}" aria-labelledby="map-${kind.id}">\n      <p class="docs-map-purpose">${kind.purpose}</p>\n      <h2 id="map-${kind.id}">${kind.title}</h2>\n      <p>${kind.serves}</p>\n      <ul>\n        ${items}\n      </ul>\n    </section>`;
};

const renderMap = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[]
) => {
  const cards = MAP_ORDER.map((id) => quadrants.find((q) => q.id === id))
    .filter((q): q is DocQuadrant => q !== undefined)
    .map((q) => renderMapCard(q, docs));
  return `<div class="docs-map" role="group" aria-label="The four kinds of documentation">\n    <span class="docs-map-axis is-top" aria-hidden="true">Practical · what to do</span>\n    <span class="docs-map-axis is-bottom" aria-hidden="true">Theoretical · what to know</span>\n    <span class="docs-map-axis is-left" aria-hidden="true">When you study</span>\n    <span class="docs-map-axis is-right" aria-hidden="true">When you work</span>\n    ${cards.join("\n    ")}\n  </div>`;
};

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
  return `<nav class="doc-toc" aria-label="On this page">\n    <p class="doc-toc-title">On this page</p>\n    <ul>\n      ${items}\n    </ul>\n  </nav>`;
};

const renderPagerLink = (doc: BuiltDoc | undefined, direction: string) =>
  doc
    ? `<a class="doc-pager-link is-${direction}" href="#${doc.id}">\n        <span class="doc-pager-label">${direction === "next" ? "Next" : "Previous"} · ${escapeHtml(doc.kind?.label ?? "Overview")}</span>\n        <span class="doc-pager-title">${escapeHtml(doc.title)}</span>\n      </a>`
    : "<span></span>";

const renderDoc = (doc: BuiltDoc, previous?: BuiltDoc, next?: BuiltDoc) => {
  const kind = doc.kind?.id ?? "overview";
  return `<article class="doc docs-kind-${kind}" id="${doc.id}" data-doc data-title="${escapeHtmlAttr(doc.title)}" aria-labelledby="${doc.id}-title">\n  <div class="doc-main">\n    <header class="doc-header">\n      <p class="doc-kind">${kindLabel(doc.kind)}</p>\n      <h1 id="${doc.id}-title" tabindex="-1">${escapeHtml(doc.title)}</h1>\n      <p class="doc-summary">${escapeHtml(doc.summary)}</p>\n    </header>\n    <div class="doc-body">\n${doc.body.trim()}\n    </div>\n    <nav class="doc-pager" aria-label="More documents">\n      ${renderPagerLink(previous, "previous")}\n      ${renderPagerLink(next, "next")}\n    </nav>\n  </div>\n  ${renderToc(doc)}\n</article>`;
};

const renderSidebar = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[]
) =>
  `<aside class="docs-sidebar" id="docs-sidebar" aria-label="Documentation">\n      <div class="docs-search" role="search">\n        <label class="docs-search-label" for="docs-search-input">Search the docs</label>\n        <input\n          id="docs-search-input"\n          class="docs-search-input"\n          type="search"\n          placeholder="Search docs"\n          autocomplete="off"\n          spellcheck="false"\n          role="combobox"\n          aria-expanded="false"\n          aria-controls="docs-search-results"\n          aria-autocomplete="list"\n        >\n        <kbd class="docs-search-key" aria-hidden="true">/</kbd>\n        <ul class="docs-search-results" id="docs-search-results" role="listbox" aria-label="Search results" hidden></ul>\n      </div>\n      <nav class="docs-nav" aria-label="Documents">\n        <a class="docs-nav-overview" href="#overview" data-doc-link="overview">Overview</a>\n${(quadrants.map((kind) => `        <div class="docs-nav-group docs-kind-${kind.id}">\n          <p class="docs-nav-title"><span class="docs-kind-dot" aria-hidden="true"></span>${kind.title}</p>\n          <ul>\n${(docs.filter((doc) => doc.kind?.id === kind.id).map((doc) => `            <li><a href="#${doc.id}" data-doc-link="${doc.id}">${escapeHtml(doc.title)}</a></li>`)).join("\n")}\n          </ul>\n        </div>`)).join("\n")}\n      </nav>\n    </aside>`;

const renderPage = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[],
  search: readonly SearchEntry[]
) => {
  const articles = docs
    .map((doc, at) => renderDoc(doc, docs[at - 1], docs[at + 1]))
    .join("\n");
  const index = escapeScriptJson(compileStaticDocsBm25Index(search));
  return buildStaticPageHtml({
    body: `    <div class="docs-shell">\n      <button type="button" class="docs-menu-btn" aria-expanded="false" aria-controls="docs-sidebar">\n        <span class="docs-menu-icon" aria-hidden="true"></span>\n        <span>Browse docs</span>\n      </button>\n      ${renderSidebar(docs, quadrants)}\n      <main class="docs-main" id="top">\n${articles}\n      </main>\n    </div>`,
    bodyClass: "docs-page",
    footerHtml:
      '    <footer class="footer">\n      <div class="footer-bottom">\n        <p>Lion is released under the MIT License. These docs are generated from Lion programs in <a href="https://github.com/andrueandersoncs/lion/tree/main/docs-model" target="_blank" rel="noopener">docs-model/</a>, and every example and UI widget comes directly from the Lion evaluator.</p>\n      </div>\n    </footer>',
    generatedComment:
      "Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file.",
    headHtml:
      '    <script>\n    "use strict";\n    document.documentElement.classList.add("js");\n    </script>',
    meta: {
      alternateLlmsHref: "llms.txt",
      description:
        "Lion documentation: tutorials, how-to guides, reference, and explanation, with live examples and @lionlang/ui widgets generated from Lion programs.",
      ogDescription:
        "Learn Lion, the JSON-based Lisp, with tutorials, how-to guides, a complete reference, and explanations. Every example runs in your browser.",
      ogImage: "https://lionlang.dev/assets/fold-map.webp",
      ogTitle: "Docs — Lion",
      ogType: "website",
      ogUrl: "https://lionlang.dev/docs.html",
      themeColor: "#09090b",
    },
    navHtml: renderSiteNav({ page: "docs", scrolled: true }),
    preconnectFonts: true,
    scripts: [
      { src: "script.js", type: "module" },
      { src: "playground.js", type: "module" },
      { src: "docs.js", type: "module" },
    ],
    stylesheets: ["styles.css"],
    title: "Docs — Lion",
    trailingHtml: `    <script type="application/json" id="docs-index">${index}</script>`,
    wrapMain: false,
  });
};

const checkLinks = (html: string) => {
  const ids = new Set(
    [...html.matchAll(ID)].map((__p0) => {
      const id = __p0[1];
      return id;
    })
  );
  const broken = [
    ...new Set(
      [...html.matchAll(LINK)]
        .map((__p0) => {
          const id = __p0[1];
          return decodeHtmlEntities(id ?? "");
        })
        .filter((id) => !ids.has(id))
    ),
  ];
  if (broken.length > 0) {
    fail(
      `Links point at missing ids: ${(broken.map((id) => `#${id}`)).join(", ")}`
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

const expandSingleBlock = async (
  pageId: string,
  block: DocBlock,
  database: Awaited<ReturnType<typeof loadDocsModel>>["database"],
  acc: ExpandedBlocks
) => {
  switch (block.kind) {
    case "code": {
      const lang =
        typeof block.payload.lang === "string" ? block.payload.lang : "";
      const code =
        typeof block.payload.code === "string" ? block.payload.code : "";
      acc.htmlParts.push(renderCodeBlockHtml(block));
      acc.rawParts.push(
        `<code-block lang="${escapeHtmlAttr(lang)}">${escapeHtml(code)}</code-block>`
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
        `<lion-example name="${escapeHtmlAttr(evaluated.name)}">${escapeHtml(evaluated.source)}</lion-example>`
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
      const uiCount = countUiPrimitives();
      const renderedHtml = expandSiteCatalogTokens(
        renderUiNodeToHtml(uiNode),
        ARTIFACT_SPECS,
        uiCount
      );
      let renderedMd = renderUiNodeToMarkdown(uiNode);
      if (renderedMd.includes("{{ARTIFACT_CATALOG_HTML}}")) {
        renderedMd = renderedMd.replaceAll(
          "{{ARTIFACT_CATALOG_HTML}}",
          htmlToMarkdown(renderArtifactCatalogHtml(ARTIFACT_SPECS))
        );
      }
      if (renderedMd.includes("{{UI_PRIMITIVE_COUNT}}")) {
        renderedMd = renderedMd.replaceAll(
          "{{UI_PRIMITIVE_COUNT}}",
          String(uiCount)
        );
      }
      acc.htmlParts.push(
        `<div class="lion-ui-block" data-ui-block="${escapeHtmlAttr(name)}">${renderedHtml}</div>`
      );
      acc.uiMarkdown.push(renderedMd);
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
  const search: SearchEntry[] = [] as SearchEntry[];
  const llmsDocs: LlmsDoc[] = [] as LlmsDoc[];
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
  const version = assetVersion();
  const packageVersions = readPackageVersions();
  const html = stampPage(
    "docs.html",
    renderPage(docs, model.quadrants, search),
    version
  );
  checkLinks(html);
  const indexHtml = stampPage(
    "index.html",
    renderIndexHtml({
      artifacts: ARTIFACT_SPECS,
      starter: JSON.parse(
        readFileSync(
          join(REPOSITORY, "packages/examples/approval-tasks.json"),
          "utf8"
        )
      ),
      packageVersions,
      uiPrimitiveCount: countUiPrimitives(),
    }),
    version
  );
  checkLinks(indexHtml);
  const groups: LlmsKindGroup[] = model.quadrants.map((kind) => ({
    docs: docs
      .filter((doc) => doc.kind?.id === kind.id)
      .map((doc) => ({ id: doc.id, summary: doc.summary, title: doc.title })),
    title: kind.title,
  }));
  const llmsTxt = renderLlmsTxt(groups, packageVersions);
  const llmsFullTxt = renderLlmsFullTxt(llmsTxt, llmsDocs);
  const blogFiles = renderBlogFiles(model.blogPosts, version);
  return {
    blogFiles,
    html,
    indexHtml,
    llmsFullTxt,
    llmsTxt,
    repo: model.repo,
  };
};

const repoOnly = process.argv.includes("--repo-only");
const checkOnly = process.argv.includes("--check");

const buildRepoOnly = async () => {
  const model = await loadDocsModel(REPOSITORY);
  if (model.violations.length > 0) {
    const lines = model.violations.map(
      (v) => `  - [${v.kind}] ${v.subject} (${v.detail})`
    );
    fail(`Lion docs-model Datalog violations:\n${lines.join("\n")}`);
  }
  checkLineBudget("AGENTS.md", model.repo.agents);
  checkLineBudget("CLAUDE.md", model.repo.claude);
  return model.repo;
};

const buildOutputs = async (): Promise<
  readonly (readonly [path: string, text: string])[]
> => {
  if (repoOnly) {
    const repo = await buildRepoOnly();
    return [
      ["README.md", repo.readme],
      [
        "packages/core/README.md",
        packageReadme(stripGeneratedHeader(repo.readme)),
      ],
      ["AGENTS.md", repo.agents],
      ["CLAUDE.md", repo.claude],
      ...repo.guidelines.map(
        (g) => [g.path, g.content] as readonly [string, string]
      ),
    ];
  }
  if (!checkOnly) {
    syncStaticAssets();
  }
  const built = await build();
  return [
    ["docs/index.html", built.indexHtml],
    ["docs/docs.html", built.html],
    ...built.blogFiles,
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
};

const currentOf = (path: string) => {
  try {
    return readFileSync(join(REPOSITORY, path), "utf8");
  } catch (_err) {
    return "";
  }
};

const outputEntries = await buildOutputs();

for (const __item0 of outputEntries) {
  const path = __item0[0];
  const text = __item0[1];
  const current = currentOf(path) === text;
  if (checkOnly) {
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
    changedPaths.push(path);
    console.log(`Wrote ${path}.`);
  }
}
