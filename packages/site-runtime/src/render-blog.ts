// Generated from specs/site-runtime/render-blog.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declarative Lion blog loader and HTML renderer for lionlang.dev (docs/blog.html and docs/blog/<slug>.html) with OpenGraph and Twitter/X card metadata.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { escapeHtml, escapeHtmlAttr } from "@lionlang/ui/vdom";
import { GITHUB_REPO_URL, renderSiteNav } from "./site-catalog.ts";

export interface BlogMetricItem {
  readonly label: string;
  readonly note?: string;
  readonly value: string;
}

export interface BlogPost {
  readonly blocks: readonly BlogBlock[];
  readonly date: string;
  readonly slug: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly title: string;
}

export type BlogBlock = | { readonly kind: "heading"; readonly level?: 2 | 3; readonly text: string }
  | { readonly kind: "prose"; readonly text: string | readonly string[] }
  | { readonly items: readonly BlogMetricItem[]; readonly kind: "metrics" }
  | {
      readonly columns: readonly string[];
      readonly kind: "table";
      readonly rows: readonly (readonly string[])[];
    }
  | {
      readonly code: string;
      readonly kind: "code";
      readonly label?: string;
      readonly lang?: string;
    }
  | {
      readonly kind: "callout";
      readonly text: string;
      readonly title?: string;
      readonly tone?: "amber" | "info" | "warn";
    }
  | { readonly items: readonly string[]; readonly kind: "list"; readonly ordered?: boolean }
  | { readonly html: string; readonly kind: "html" };

export const BLOG_SITE_ORIGIN = "https://lionlang.dev";

const INLINE_CODE_RE = /`([^`]+)`/g;

const INLINE_BOLD_RE = /\*\*([^*]+)\*\*/g;

const INLINE_ITALIC_RE = /(^|[\s(])\*([^*\n<>]+)\*(?=[\s).,;:!?]|$)/g;

const SLUG_SEP_RE = /[^a-z0-9]+/g;

const SLUG_TRIM_RE = /^-+|-+$/g;

const WORD_SPLIT_RE = /\s+/;

const BLOG_CSS = ".blog-page { min-height: 100vh; display: flex; flex-direction: column; }\n.blog-main { flex: 1; width: 100%; max-width: 920px; margin: 0 auto; padding: 6.5rem 1.5rem 5rem; }\n.blog-main-article { max-width: 820px; }\n.blog-back { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.88rem; font-weight: 500; color: var(--muted); text-decoration: none; margin-bottom: 1.5rem; transition: color 0.2s; }\n.blog-back:hover { color: var(--accent-bright); }\n.blog-hero { margin-bottom: 2.75rem; padding-bottom: 2rem; border-bottom: 1px solid var(--border); }\n.blog-kicker { display: inline-flex; align-items: center; gap: 0.45rem; font-family: var(--font-mono); font-size: 0.78rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-bright); background: var(--accent-muted); border: 1px solid rgba(245, 158, 11, 0.28); border-radius: 999px; padding: 0.24rem 0.75rem; margin-bottom: 1rem; }\n.blog-title { font-size: clamp(1.95rem, 4.4vw, 3rem); font-weight: 800; line-height: 1.12; letter-spacing: -0.03em; color: var(--foreground); margin-bottom: 1rem; overflow-wrap: anywhere; }\n.blog-lead { font-size: 1.12rem; line-height: 1.68; color: var(--muted); max-width: 68ch; }\n.blog-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem 1.1rem; margin-top: 1.25rem; font-size: 0.86rem; color: var(--muted); font-family: var(--font-mono); }\n.blog-tags { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 1rem; }\n.blog-tag { font-family: var(--font-mono); font-size: 0.75rem; color: var(--accent-bright); background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.24); border-radius: 999px; padding: 0.16rem 0.62rem; }\n.blog-share-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.65rem; margin-top: 1.45rem; }\n.blog-btn { display: inline-flex; align-items: center; gap: 0.45rem; font-family: var(--font-sans); font-size: 0.85rem; font-weight: 600; padding: 0.5rem 0.95rem; border-radius: var(--radius-sm); text-decoration: none; cursor: pointer; transition: border-color 0.2s, background-color 0.2s, color 0.2s; border: 1px solid var(--border-strong); background: var(--card-solid); color: var(--foreground); }\n.blog-btn:hover { border-color: var(--accent); color: var(--accent-bright); }\n.blog-btn-primary { background: linear-gradient(135deg, var(--accent-bright), var(--accent)); border-color: transparent; color: var(--background); }\n.blog-btn-primary:hover { filter: brightness(1.06); color: var(--background); border-color: transparent; }\n.blog-index-grid { display: grid; gap: 1.35rem; }\n.blog-card { display: block; padding: 1.65rem; border-radius: var(--radius); border: 1px solid var(--border); background: var(--card); text-decoration: none; transition: border-color 0.2s, transform 0.2s; }\n.blog-card:hover { border-color: rgba(245, 158, 11, 0.5); transform: translateY(-2px); }\n.blog-card-meta { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; font-family: var(--font-mono); font-size: 0.8rem; color: var(--muted); margin-bottom: 0.65rem; }\n.blog-card-title { font-size: 1.38rem; font-weight: 700; line-height: 1.28; letter-spacing: -0.02em; color: var(--foreground); margin-bottom: 0.6rem; overflow-wrap: anywhere; }\n.blog-card-summary { font-size: 0.98rem; line-height: 1.65; color: var(--muted); margin-bottom: 1rem; }\n.blog-card-cta { display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.88rem; font-weight: 600; color: var(--accent-bright); }\n.blog-article { display: flex; flex-direction: column; gap: 1.15rem; font-size: 1.03rem; line-height: 1.78; color: #d4d4d8; }\n.blog-article h2 { font-size: 1.48rem; font-weight: 700; line-height: 1.25; letter-spacing: -0.02em; color: var(--foreground); margin: 1.85rem 0 0.2rem; padding-top: 0.35rem; border-top: 1px solid rgba(39, 39, 42, 0.7); }\n.blog-article h3 { font-size: 1.14rem; font-weight: 700; line-height: 1.35; color: var(--foreground); margin: 1.1rem 0 0.1rem; }\n.blog-article p { margin: 0; overflow-wrap: anywhere; }\n.blog-article strong { color: var(--foreground); font-weight: 650; }\n.blog-article a { color: var(--accent-bright); text-decoration: underline; text-underline-offset: 3px; }\n.blog-article a:hover { color: var(--foreground); }\n.blog-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.85rem; margin: 0.6rem 0; }\n.blog-metric { padding: 1rem 1.1rem; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--card-solid); min-width: 0; }\n.blog-metric-value { font-family: var(--font-mono); font-size: clamp(1.02rem, 1.9vw, 1.24rem); font-weight: 700; color: var(--accent-bright); line-height: 1.2; margin-bottom: 0.3rem; overflow-wrap: anywhere; }\n.blog-metric-label { font-size: 0.84rem; font-weight: 600; color: var(--foreground); overflow-wrap: anywhere; }\n.blog-metric-note { font-size: 0.78rem; color: var(--muted); margin-top: 0.22rem; line-height: 1.4; overflow-wrap: anywhere; }\n.blog-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--card-solid); margin: 0.5rem 0; }\n.blog-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; text-align: left; }\n.blog-table th, .blog-table td { padding: 0.7rem 0.9rem; border-bottom: 1px solid var(--border); vertical-align: top; }\n.blog-table th { font-family: var(--font-mono); font-size: 0.78rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); background: rgba(255, 255, 255, 0.025); }\n.blog-table tr:last-child td { border-bottom: none; }\n.blog-code-wrap { margin: 0.4rem 0; max-width: 100%; }\n.blog-code-label { font-family: var(--font-mono); font-size: 0.76rem; color: var(--muted); margin-bottom: 0.4rem; }\n.blog-code-wrap .code-block { max-width: 100%; overflow-x: auto; }\n.blog-code-wrap .code-block pre { overflow-x: auto; }\n.blog-code-wrap .code-block pre code { display: inline-block; min-width: 100%; }\n.blog-article :not(pre) > code { overflow-wrap: anywhere; }\n.blog-callout { padding: 1.05rem 1.2rem; border-radius: var(--radius-sm); border: 1px solid rgba(245, 158, 11, 0.3); border-left: 3px solid var(--accent); background: rgba(245, 158, 11, 0.06); margin: 0.5rem 0; }\n.blog-callout-warn { border-color: rgba(248, 113, 113, 0.32); border-left-color: #f87171; background: rgba(248, 113, 113, 0.06); }\n.blog-callout-info { border-color: var(--border-strong); border-left-color: #60a5fa; background: rgba(96, 165, 250, 0.06); }\n.blog-callout-title { font-weight: 700; font-size: 0.9rem; color: var(--foreground); margin-bottom: 0.35rem; }\n.blog-list { padding-left: 1.35rem; display: grid; gap: 0.55rem; margin: 0.25rem 0; }\n.blog-list li { overflow-wrap: anywhere; }\n.blog-cta-box { margin-top: 2.5rem; padding: 1.5rem; border-radius: var(--radius); border: 1px solid var(--border); background: var(--card); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1rem; }\n.blog-cta-copy h2 { font-size: 1.1rem; font-weight: 700; color: var(--foreground); margin-bottom: 0.25rem; }\n.blog-cta-copy p { font-size: 0.9rem; color: var(--muted); }\n.blog-page .footer-bottom a { color: var(--accent-bright); text-decoration: none; }\n.blog-page .footer-bottom a:hover { text-decoration: underline; }\n@media (max-width: 640px) {\n  .blog-main { padding: 5.5rem 1rem 3.5rem; }\n  .blog-card { padding: 1.2rem; }\n  .blog-table th, .blog-table td { padding: 0.55rem 0.65rem; font-size: 0.84rem; }\n}";

const formatInlineText = (raw: string): string => {
  const escaped = escapeHtml(raw);
  const withCode = escaped.replace(INLINE_CODE_RE, "<code>$1</code>");
  const withBold = withCode.replace(INLINE_BOLD_RE, "<strong>$1</strong>");
  return withBold.replace(INLINE_ITALIC_RE, "$1<em>$2</em>");
};

const slugifyHeading = (text: string): string => {
  return ((text.toLowerCase()).replace(SLUG_SEP_RE, "-")).replace(SLUG_TRIM_RE, "");
};

const blogAssetHref = (basePrefix: string, file: string, version?: string): string => {
  const suffix = version && (version.length > 0) ? `?v=${encodeURIComponent(version)}` : "";
  return `${basePrefix}${file}${suffix}`;
};

const countWords = (text: string): number => {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return (trimmed.split(WORD_SPLIT_RE)).length;
};

const estimateReadMinutes = (post: BlogPost): number => {
  let words = countWords(post.summary);
  for (const block of post.blocks) {
    if (block.kind === "prose") {
      const joined = Array.isArray(block.text) ? block.text.join(" ") : (block.text as string);
      words += countWords(joined);
    }
    if (block.kind === "heading") {
      words += countWords(block.text);
    }
    if (block.kind === "callout") {
      words += countWords(block.text);
    }
    if (block.kind === "list") {
      words += countWords(block.items.join(" "));
    }
    if (block.kind === "code") {
      words += countWords(block.code);
    }
  }
  return Math.max(1, Math.ceil((words / 220)));
};

/** Renders a single structured Lion blog block to sanitized HTML. */
export const renderBlogBlockHtml = (block: BlogBlock): string => {
  if (block.kind === "heading") {
    const tag = block.level === 3 ? "h3" : "h2";
    const hid = slugifyHeading(block.text);
    return `<${tag} id="${escapeHtmlAttr(hid)}">${formatInlineText(block.text)}</${tag}>`;
  }
  if (block.kind === "prose") {
    const paragraphs = Array.isArray(block.text) ? block.text : [(block.text as string)];
    return (paragraphs.map(((p) => `<p>${formatInlineText(p)}</p>`))).join("\n");
  }
  if (block.kind === "metrics") {
    const cards = (block.items.map(((item) => {
  const noteHtml = item.note ? `<div class="blog-metric-note">${formatInlineText(item.note)}</div>` : "";
  return `<div class="blog-metric"><div class="blog-metric-value">${escapeHtml(item.value)}</div><div class="blog-metric-label">${escapeHtml(item.label)}</div>${noteHtml}</div>`;
}))).join("\n");
    return `<div class="blog-metrics">\n${cards}\n</div>`;
  }
  if (block.kind === "table") {
    const ths = (block.columns.map(((col) => `<th>${escapeHtml(col)}</th>`))).join("");
    const trs = (block.rows.map(((row) => {
  const tds = (row.map(((cell) => `<td>${formatInlineText(cell)}</td>`))).join("");
  return `<tr>${tds}</tr>`;
}))).join("\n");
    return `<div class="blog-table-wrap"><table class="blog-table"><thead><tr>${ths}</tr></thead><tbody>\n${trs}\n</tbody></table></div>`;
  }
  if (block.kind === "code") {
    const lang = block.lang ?? "";
    const labelHtml = block.label ? `<div class="blog-code-label">${escapeHtml(block.label)}</div>` : "";
    const codeAttr = lang === "json" ? " data-highlight=\"lion\"" : "";
    const blockClass = (lang === "bash") || (lang === "sh") ? "code-block terminal" : "code-block";
    return `<div class="blog-code-wrap">${labelHtml}<div class="${blockClass}"><pre><code${codeAttr}>${escapeHtml(block.code)}</code></pre></div></div>`;
  }
  if (block.kind === "callout") {
    const toneClass = block.tone === "warn" ? "blog-callout blog-callout-warn" : (block.tone === "info" ? "blog-callout blog-callout-info" : "blog-callout");
    const titleHtml = block.title ? `<div class="blog-callout-title">${escapeHtml(block.title)}</div>` : "";
    return `<aside class="${toneClass}">${titleHtml}<p>${formatInlineText(block.text)}</p></aside>`;
  }
  if (block.kind === "list") {
    const tag = block.ordered ? "ol" : "ul";
    const lis = (block.items.map(((item) => `<li>${formatInlineText(item)}</li>`))).join("\n");
    return `<${tag} class="blog-list">\n${lis}\n</${tag}>`;
  }
  return block.html;
};

const renderBlogFooterHtml = (basePrefix: string): string => {
  return `<footer class="footer">\n      <div class="footer-content">\n        <div class="footer-logo">\n          <span class="logo-icon">Lion</span>\n          <p>Executable JSON. Verifiable logic.</p>\n        </div>\n        <div class="footer-links">\n          <div class="footer-column">\n            <h4>Resources</h4>\n            <a href="${basePrefix}playground.html">Lion Studio</a>\n            <a href="${basePrefix}docs.html">Documentation</a>\n            <a href="${basePrefix}blog.html">Blog</a>\n            <a href="${basePrefix}research.html">Research</a>\n            <a href="${basePrefix}llms.txt">llms.txt</a>\n            <a href="${basePrefix}changelog.html">Changelog</a>\n          </div>\n          <div class="footer-column">\n            <h4>Community</h4>\n            <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub</a>\n            <a href="${GITHUB_REPO_URL}/issues" target="_blank" rel="noopener">Issues</a>\n            <a href="${GITHUB_REPO_URL}/pulls" target="_blank" rel="noopener">Contribute</a>\n          </div>\n        </div>\n      </div>\n      <div class="footer-bottom">\n        <p>Lion is released under the MIT License. Blog posts are authored in Lion under <a href="${GITHUB_REPO_URL}/tree/main/docs-model/blog" target="_blank" rel="noopener">docs-model/blog/</a> and generated via <code>bun run docs</code>.</p>\n      </div>\n    </footer>`;
};

/** Renders docs/blog.html indexing all published Lion blog posts newest-first with OpenGraph and Twitter/X metadata. */
export const renderBlogIndexHtml = (posts: readonly BlogPost[], version?: string): string => {
  const canonicalUrl = `${BLOG_SITE_ORIGIN}/blog.html`;
  const description = "Engineering announcements, benchmarks, and verifiable architecture notes from the Lion project — authored as Lion programs and published live on lionlang.dev.";
  const cards = posts.length === 0 ? "<p class=\"blog-lead\">No posts published yet.</p>" : (posts.map(((post) => {
  const mins = estimateReadMinutes(post);
  const tagsHtml = (post.tags.map(((tag) => `<span class="blog-tag">${escapeHtml(tag)}</span>`))).join("");
  const href = `blog/${encodeURIComponent(post.slug)}.html`;
  return `<a class="blog-card" href="${escapeHtmlAttr(href)}">\n          <div class="blog-card-meta"><time datetime="${escapeHtmlAttr(post.date)}">${escapeHtml(post.date)}</time><span>·</span><span>${mins} min read</span></div>\n          <h2 class="blog-card-title">${escapeHtml(post.title)}</h2>\n          <p class="blog-card-summary">${escapeHtml(post.summary)}</p>\n          <div class="blog-tags">${tagsHtml}</div>\n          <span class="blog-card-cta" style="margin-top: 1rem;">Read post →</span>\n        </a>`;
}))).join("\n");
  return `<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n    <title>Lion Blog — Engineering &amp; Research Announcements</title>\n    <meta name="description" content="${escapeHtmlAttr(description)}">\n    <meta name="theme-color" content="#09090b">\n    <link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">\n    <meta property="og:type" content="website">\n    <meta property="og:site_name" content="Lion">\n    <meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">\n    <meta property="og:title" content="Lion Blog — Engineering &amp; Research Announcements">\n    <meta property="og:description" content="${escapeHtmlAttr(description)}">\n    <meta name="twitter:card" content="summary_large_image">\n    <meta name="twitter:title" content="Lion Blog — Engineering &amp; Research Announcements">\n    <meta name="twitter:description" content="${escapeHtmlAttr(description)}">\n    <link rel="preconnect" href="https://fonts.googleapis.com">\n    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n    <link rel="stylesheet" href="${escapeHtmlAttr(blogAssetHref("", "styles.css", version))}">\n    <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦁</text></svg>">\n    <style>\n${BLOG_CSS}\n    </style>\n    <script type="module" src="${escapeHtmlAttr(blogAssetHref("", "script.js", version))}"></script>\n  </head>\n  <body class="blog-page">\n    <!-- Generated from Lion docs-model/blog/ by \`bun run docs\`. Edit \`docs-model/blog/*.json\`, not this file. -->\n    <div class="vignette" aria-hidden="true"></div>\n    ${renderSiteNav({ "page": "blog", "scrolled": true })}\n    <main class="blog-main">\n      <header class="blog-hero">\n        <span class="blog-kicker">Lion Blog</span>\n        <h1 class="blog-title">Engineering &amp; Research Announcements</h1>\n        <p class="blog-lead">Measured releases, runnable Lion proofs, and architecture deep dives — compiled directly from Lion facts in <code>docs-model/blog/</code>.</p>\n      </header>\n      <section class="blog-index-grid" aria-label="Blog posts">\n${cards}\n      </section>\n    </main>\n    ${renderBlogFooterHtml("")}\n  </body>\n</html>\n`;
};

/** Renders an individual blog post page (docs/blog/<slug>.html) with OpenGraph article metadata, Twitter/X link-card tags, and Share on X button. */
export const renderBlogPostHtml = (post: BlogPost, version?: string): string => {
  const slugEncoded = encodeURIComponent(post.slug);
  const canonicalUrl = `${BLOG_SITE_ORIGIN}/blog/${slugEncoded}.html`;
  const shareUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(canonicalUrl)}`;
  const mins = estimateReadMinutes(post);
  const tagsHtml = (post.tags.map(((tag) => `<span class="blog-tag">${escapeHtml(tag)}</span>`))).join("");
  const blocksHtml = (post.blocks.map(((b) => renderBlogBlockHtml(b)))).join("\n");
  return `<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n    <title>${escapeHtml(post.title)} — Lion Blog</title>\n    <meta name="description" content="${escapeHtmlAttr(post.summary)}">\n    <meta name="theme-color" content="#09090b">\n    <link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">\n    <meta property="og:type" content="article">\n    <meta property="og:site_name" content="Lion">\n    <meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">\n    <meta property="og:title" content="${escapeHtmlAttr(post.title)}">\n    <meta property="og:description" content="${escapeHtmlAttr(post.summary)}">\n    <meta property="article:published_time" content="${escapeHtmlAttr(post.date)}">\n    <meta name="twitter:card" content="summary_large_image">\n    <meta name="twitter:title" content="${escapeHtmlAttr(post.title)}">\n    <meta name="twitter:description" content="${escapeHtmlAttr(post.summary)}">\n    <link rel="preconnect" href="https://fonts.googleapis.com">\n    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n    <link rel="stylesheet" href="${escapeHtmlAttr(blogAssetHref("../", "styles.css", version))}">\n    <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦁</text></svg>">\n    <style>\n${BLOG_CSS}\n    </style>\n    <script type="module" src="${escapeHtmlAttr(blogAssetHref("../", "script.js", version))}"></script>\n  </head>\n  <body class="blog-page">\n    <!-- Generated from Lion docs-model/blog/${escapeHtml(post.slug)}.json by \`bun run docs\`. Edit the Lion source, not this file. -->\n    <div class="vignette" aria-hidden="true"></div>\n    ${renderSiteNav({ "basePrefix": "../", "page": "blog", "scrolled": true })}\n    <main class="blog-main blog-main-article">\n      <a class="blog-back" href="../blog.html">← All blog posts</a>\n      <header class="blog-hero">\n        <span class="blog-kicker">Lion Engineering</span>\n        <h1 class="blog-title">${escapeHtml(post.title)}</h1>\n        <p class="blog-lead">${escapeHtml(post.summary)}</p>\n        <div class="blog-meta"><time datetime="${escapeHtmlAttr(post.date)}">${escapeHtml(post.date)}</time><span>·</span><span>${mins} min read</span></div>\n        <div class="blog-tags">${tagsHtml}</div>\n        <div class="blog-share-bar">\n          <a class="blog-btn blog-btn-primary" href="${escapeHtmlAttr(shareUrl)}" target="_blank" rel="noopener">Share on X →</a>\n          <button type="button" class="blog-btn" data-copy-text="${escapeHtmlAttr(canonicalUrl)}">Copy link</button>\n        </div>\n      </header>\n      <article class="blog-article">\n${blocksHtml}\n      </article>\n      <aside class="blog-cta-box" aria-label="Share and explore">\n        <div class="blog-cta-copy">\n          <h2>Try it or share this post</h2>\n          <p>Every benchmark, proof, and spec in this post lives in the Lion monorepo.</p>\n        </div>\n        <div class="blog-share-bar" style="margin-top: 0;">\n          <a class="blog-btn blog-btn-primary" href="${escapeHtmlAttr(shareUrl)}" target="_blank" rel="noopener">Share on X →</a>\n          <a class="blog-btn" href="../blog.html">All posts</a>\n          <a class="blog-btn" href="../docs.html">Read docs</a>\n        </div>\n      </aside>\n    </main>\n    ${renderBlogFooterHtml("../")}\n  </body>\n</html>\n`;
};

/** Produces all generated blog HTML file pairs ([relativePath, html]) for build-docs.ts. */
export const renderBlogFiles = (posts: readonly BlogPost[], version?: string): readonly (readonly [string, string])[] => {
  const files: (readonly [string, string])[] = [["docs/blog.html", renderBlogIndexHtml(posts, version)]];
  for (const post of posts) {
    files.push([`docs/blog/${post.slug}.html`, renderBlogPostHtml(post, version)]);
  }
  return files;
};

/** Evaluates every docs-model/blog/*.json file into the docs LogicDatabase and returns all blog_post rows newest-first. */
export const loadBlogPosts = async (modelDir: string, database: LogicDatabase): Promise<readonly BlogPost[]> => {
  const blogDir = join(modelDir, "blog");
  if (existsSync(blogDir)) {
    const entries = ((readdirSync(blogDir, { "withFileTypes": true })).filter(((e) => e.isFile() && e.name.endsWith(".json")))).sort(((a, b) => a.name.localeCompare(b.name)));
    for (const entry of entries) {
      const raw = JSON.parse(readFileSync(join(blogDir, entry.name), "utf8"));
      await Effect.runPromise(run(raw, stdlib, { database }));
    }
  }
  const rows = (await Effect.runPromise(run(["query", ["blog_post", "?slug", "?date", "?title", "?summary", "?tags", "?blocks"]], stdlib, { database }))) as BlogPost[];
  return ([...(rows)]).sort(((a, b) => {
  const dateCmp = b.date.localeCompare(a.date);
  return dateCmp !== 0 ? dateCmp : a.slug.localeCompare(b.slug);
}));
};
