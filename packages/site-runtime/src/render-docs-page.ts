/**
 * HTML assembly helpers for `docs/docs.html` (map, sidebar, TOC, doc articles,
 * search heading identification, and internal anchor verification).
 */

import {
  decodeHtmlEntities,
  escapeHtml,
  escapeHtmlAttr,
  escapeScriptJson,
  slugifyHeading,
} from "@lionlang/ui/html";
import { buildStaticPageHtml } from "@lionlang/ui/ssr";
import type { DocBlock, DocQuadrant } from "./docs-model.ts";
import { renderSiteNav } from "./site-catalog.ts";
import { compileStaticDocsBm25Index } from "./static-bm25.ts";

export interface Heading {
  readonly id: string;
  readonly level: number;
  readonly text: string;
}

export interface BuiltDoc {
  body: string;
  headings: Heading[];
  readonly id: string;
  readonly kind: DocQuadrant | undefined;
  readonly summary: string;
  readonly title: string;
}

export interface SearchEntry {
  readonly d: string;
  readonly h: string;
  readonly k: string;
  readonly t: string;
}

const ATTRIBUTE = /([\w-]+)="([^"]*)"/g;
const HEADING = /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g;
const ENTRY = /<([a-z][\w-]*)((?:\s[^>]*)?\sdata-entry="([^"]*)"[^>]*)>/g;
const MAP_ORDER = ["tutorials", "how-to", "explanation", "reference"];
const ID = /\sid="([^"]+)"/g;
const LINK = /\shref="#([^"]*)"/g;

const fail = (message: string): never => {
  throw new Error(message);
};

const stripTags = (html: string): string =>
  decodeHtmlEntities(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();

const attributes = (text: string): Record<string, string | undefined> =>
  Object.fromEntries(
    [...text.matchAll(ATTRIBUTE)].map((match) => [
      match[1],
      decodeHtmlEntities(match[2] ?? ""),
    ])
  ) as Record<string, string | undefined>;

export const renderCodeBlockHtml = (block: DocBlock): string => {
  const lang = typeof block.payload.lang === "string" ? block.payload.lang : "";
  const code = typeof block.payload.code === "string" ? block.payload.code : "";
  const text = escapeHtml(code);
  return lang === "shell"
    ? `<div class="code-block terminal"><pre><code>${text}</code></pre></div>`
    : `<div class="code-block"><pre><code data-highlight>${text}</code></pre></div>`;
};

export const identifyDocHeadings = (
  doc: BuiltDoc,
  used: Set<string>,
  search: SearchEntry[]
): void => {
  const unique = (wanted: string): string => {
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

const kindLabel = (kind: DocQuadrant | undefined): string =>
  kind ? `${kind.label} · ${kind.purpose.toLowerCase()}` : "Start here";

const renderMapCard = (
  kind: DocQuadrant,
  docs: readonly BuiltDoc[]
): string => {
  const items = docs
    .filter((doc) => doc.kind?.id === kind.id)
    .map((doc) => `<li><a href="#${doc.id}">${escapeHtml(doc.title)}</a></li>`)
    .join("\n        ");
  return `<section class="docs-map-card docs-kind-${kind.id}" aria-labelledby="map-${kind.id}">\n      <p class="docs-map-purpose">${kind.purpose}</p>\n      <h2 id="map-${kind.id}">${kind.title}</h2>\n      <p>${kind.serves}</p>\n      <ul>\n        ${items}\n      </ul>\n    </section>`;
};

export const renderDocsMap = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[]
): string => {
  const cards = MAP_ORDER.map((id) => quadrants.find((q) => q.id === id))
    .filter((q): q is DocQuadrant => q !== undefined)
    .map((q) => renderMapCard(q, docs));
  return `<div class="docs-map" role="group" aria-label="The four kinds of documentation">\n    <span class="docs-map-axis is-top" aria-hidden="true">Practical · what to do</span>\n    <span class="docs-map-axis is-bottom" aria-hidden="true">Theoretical · what to know</span>\n    <span class="docs-map-axis is-left" aria-hidden="true">When you study</span>\n    <span class="docs-map-axis is-right" aria-hidden="true">When you work</span>\n    ${cards.join("\n    ")}\n  </div>`;
};

const renderToc = (doc: BuiltDoc): string => {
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

const renderPagerLink = (
  doc: BuiltDoc | undefined,
  direction: string
): string =>
  doc
    ? `<a class="doc-pager-link is-${direction}" href="#${doc.id}">\n        <span class="doc-pager-label">${direction === "next" ? "Next" : "Previous"} · ${escapeHtml(doc.kind?.label ?? "Overview")}</span>\n        <span class="doc-pager-title">${escapeHtml(doc.title)}</span>\n      </a>`
    : "<span></span>";

const renderDoc = (
  doc: BuiltDoc,
  previous?: BuiltDoc,
  next?: BuiltDoc
): string => {
  const kind = doc.kind?.id ?? "overview";
  return `<article class="doc docs-kind-${kind}" id="${doc.id}" data-doc data-title="${escapeHtmlAttr(doc.title)}" aria-labelledby="${doc.id}-title">\n  <div class="doc-main">\n    <header class="doc-header">\n      <p class="doc-kind">${kindLabel(doc.kind)}</p>\n      <h1 id="${doc.id}-title" tabindex="-1">${escapeHtml(doc.title)}</h1>\n      <p class="doc-summary">${escapeHtml(doc.summary)}</p>\n    </header>\n    <div class="doc-body">\n${doc.body.trim()}\n    </div>\n    <nav class="doc-pager" aria-label="More documents">\n      ${renderPagerLink(previous, "previous")}\n      ${renderPagerLink(next, "next")}\n    </nav>\n  </div>\n  ${renderToc(doc)}\n</article>`;
};

const renderSidebar = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[]
): string =>
  `<aside class="docs-sidebar" id="docs-sidebar" aria-label="Documentation">\n      <div class="docs-search" role="search">\n        <label class="docs-search-label" for="docs-search-input">Search the docs</label>\n        <input\n          id="docs-search-input"\n          class="docs-search-input"\n          type="search"\n          placeholder="Search docs"\n          autocomplete="off"\n          spellcheck="false"\n          role="combobox"\n          aria-expanded="false"\n          aria-controls="docs-search-results"\n          aria-autocomplete="list"\n        >\n        <kbd class="docs-search-key" aria-hidden="true">/</kbd>\n        <ul class="docs-search-results" id="docs-search-results" role="listbox" aria-label="Search results" hidden></ul>\n      </div>\n      <nav class="docs-nav" aria-label="Documents">\n        <a class="docs-nav-overview" href="#overview" data-doc-link="overview">Overview</a>\n${quadrants
    .map(
      (kind) =>
        `        <div class="docs-nav-group docs-kind-${kind.id}">\n          <p class="docs-nav-title"><span class="docs-kind-dot" aria-hidden="true"></span>${kind.title}</p>\n          <ul>\n${docs
          .filter((doc) => doc.kind?.id === kind.id)
          .map(
            (doc) =>
              `            <li><a href="#${doc.id}" data-doc-link="${doc.id}">${escapeHtml(doc.title)}</a></li>`
          )
          .join("\n")}\n          </ul>\n        </div>`
    )
    .join("\n")}\n      </nav>\n    </aside>`;

export const renderDocsPageHtml = (
  docs: readonly BuiltDoc[],
  quadrants: readonly DocQuadrant[],
  search: readonly SearchEntry[]
): string => {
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

export const checkInternalLinks = (html: string): void => {
  const ids = new Set([...html.matchAll(ID)].map((match) => match[1]));
  const broken = [
    ...new Set(
      [...html.matchAll(LINK)]
        .map((match) => decodeHtmlEntities(match[1] ?? ""))
        .filter((id) => !ids.has(id))
    ),
  ];
  if (broken.length > 0) {
    fail(
      `Links point at missing ids: ${broken.map((id) => `#${id}`).join(", ")}`
    );
  }
};
