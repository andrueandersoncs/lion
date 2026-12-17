/**
 * DOM-free server-side and static HTML renderer for @lionlang/ui (all UI_KINDS via lowerUiToVNode + vnodeToHtml, plus SEO/OpenGraph-preserving buildStaticPageHtml).
 */

import { lowerUiToVNode } from "./lower-ui.ts";
import { isUiNode, type UiNode } from "./types.ts";
import { escapeHtml, escapeHtmlAttr, vnodeToHtml } from "./vdom.ts";

export { makeUiBindings, makeUiKernelBindings } from "./bindings.ts";
export { parseInlineProse } from "./render-rich.ts";
export {
  isPropsRecord,
  isUiKind,
  isUiNode,
  normalizeChildren,
  UI_KINDS,
  type UiChild,
  type UiKind,
  type UiNode,
  type UiProps,
} from "./types.ts";
export { escapeHtml, escapeHtmlAttr } from "./vdom.ts";

export interface SsrRenderOptions {
  readonly classes?: Readonly<Partial<Record<string, string>>>;
  readonly unstyled?: boolean;
}

export interface StaticPageMeta {
  readonly alternateLlmsHref?: string;
  readonly articlePublishedTime?: string;
  readonly canonicalUrl?: string;
  readonly description?: string;
  readonly ogDescription?: string;
  readonly ogImage?: string;
  readonly ogSiteName?: string;
  readonly ogTitle?: string;
  readonly ogType?: "article" | "website";
  readonly ogUrl?: string;
  readonly themeColor?: string;
  readonly twitterCard?: "summary" | "summary_large_image";
  readonly twitterDescription?: string;
  readonly twitterTitle?: string;
}

export interface StaticPageScript {
  readonly defer?: boolean;
  readonly src: string;
  readonly type?: "classic" | "module";
}

export interface StaticPageOptions {
  readonly body: UiNode | string;
  readonly bodyClass?: string;
  readonly faviconHref?: string;
  readonly footerHtml?: string;
  readonly generatedComment?: string;
  readonly headHtml?: string;
  readonly inlineCss?: string;
  readonly lang?: string;
  readonly mainClass?: string;
  readonly mainId?: string;
  readonly meta?: StaticPageMeta;
  readonly navHtml?: string;
  readonly preambleHtml?: string;
  readonly preconnectFonts?: boolean;
  readonly scripts?: readonly StaticPageScript[];
  readonly ssrOptions?: SsrRenderOptions;
  readonly stylesheets?: readonly string[];
  readonly theme?: "dark" | "light";
  readonly title: string;
  readonly trailingHtml?: string;
  readonly wrapMain?: boolean;
}

const DEFAULT_FAVICON_HREF: string =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦁</text></svg>";

const DEFAULT_GOOGLE_FONTS_HREF: string =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap";

/** Normalizes an optional BCP-47 language tag, defaulting to 'en'. */
export const resolveStaticPageLang = (lang: string): string =>
  lang === "" ? "en" : lang;

/** DOM-free static HTML rendering for any UiNode across all UI_KINDS via lowerUiToVNode + vnodeToHtml. */
export const renderUiToHtml = (
  node: UiNode,
  options: SsrRenderOptions = {}
): string =>
  vnodeToHtml(
    lowerUiToVNode(node, {
      ...(options.classes === undefined ? {} : { classes: options.classes }),
      ...(options.unstyled === undefined ? {} : { unstyled: options.unstyled }),
    })
  );

const renderMetaTags = (meta: StaticPageMeta | undefined): string => {
  if (meta === undefined) {
    return "";
  }
  const lines = [] as string[];
  if (meta.description) {
    lines.push(
      `    <meta name="description" content="${escapeHtmlAttr(meta.description)}">`
    );
  }
  if (meta.themeColor) {
    lines.push(
      `    <meta name="theme-color" content="${escapeHtmlAttr(meta.themeColor)}">`
    );
  }
  if (meta.canonicalUrl) {
    lines.push(
      `    <link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}">`
    );
  }
  if (meta.ogType) {
    lines.push(
      `    <meta property="og:type" content="${escapeHtmlAttr(meta.ogType)}">`
    );
  }
  if (meta.ogSiteName) {
    lines.push(
      `    <meta property="og:site_name" content="${escapeHtmlAttr(meta.ogSiteName)}">`
    );
  }
  if (meta.ogUrl) {
    lines.push(
      `    <meta property="og:url" content="${escapeHtmlAttr(meta.ogUrl)}">`
    );
  }
  if (meta.ogTitle) {
    lines.push(
      `    <meta property="og:title" content="${escapeHtmlAttr(meta.ogTitle)}">`
    );
  }
  if (meta.ogDescription) {
    lines.push(
      `    <meta property="og:description" content="${escapeHtmlAttr(meta.ogDescription)}">`
    );
  }
  if (meta.ogImage) {
    lines.push(
      `    <meta property="og:image" content="${escapeHtmlAttr(meta.ogImage)}">`
    );
  }
  if (meta.articlePublishedTime) {
    lines.push(
      `    <meta property="article:published_time" content="${escapeHtmlAttr(meta.articlePublishedTime)}">`
    );
  }
  if (meta.twitterCard) {
    lines.push(
      `    <meta name="twitter:card" content="${escapeHtmlAttr(meta.twitterCard)}">`
    );
  }
  if (meta.twitterTitle) {
    lines.push(
      `    <meta name="twitter:title" content="${escapeHtmlAttr(meta.twitterTitle)}">`
    );
  }
  if (meta.twitterDescription) {
    lines.push(
      `    <meta name="twitter:description" content="${escapeHtmlAttr(meta.twitterDescription)}">`
    );
  }
  if (meta.alternateLlmsHref) {
    lines.push(
      `    <link rel="alternate" type="text/markdown" href="${escapeHtmlAttr(meta.alternateLlmsHref)}" title="Lion for LLMs and agents">`
    );
  }
  return lines.join("\n");
};

/** Builds a zero-JS-by-default SSR HTML5 document from a @lionlang/ui UiNode or pre-rendered body, preserving SEO, OpenGraph, and Twitter/X card metadata and optional lightweight DOM-only chrome scripts. */
export const buildStaticPageHtml = (options: StaticPageOptions): string => {
  const lang = resolveStaticPageLang(options.lang ?? "en");
  const themeAttr = options.theme
    ? ` data-lion-theme="${escapeHtmlAttr(options.theme)}"`
    : "";
  const headParts = [
    '    <meta charset="UTF-8">',
    '    <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `    <title>${escapeHtml(options.title)}</title>`,
  ] as string[];
  const metaHtml = renderMetaTags(options.meta);
  if (metaHtml) {
    headParts.push(metaHtml);
  }
  if (options.preconnectFonts === true) {
    headParts.push(
      '    <link rel="preconnect" href="https://fonts.googleapis.com">'
    );
    headParts.push(
      '    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
    );
    headParts.push(
      `    <link href="${DEFAULT_GOOGLE_FONTS_HREF}" rel="stylesheet">`
    );
  }
  for (const href of options.stylesheets ?? []) {
    headParts.push(
      `    <link rel="stylesheet" href="${escapeHtmlAttr(href)}">`
    );
  }
  const favicon = options.faviconHref ?? DEFAULT_FAVICON_HREF;
  if (favicon) {
    headParts.push(`    <link rel="icon" href="${escapeHtmlAttr(favicon)}">`);
  }
  if (options.inlineCss) {
    headParts.push(
      `    <style>\n${options.inlineCss.replaceAll("</style>", "<\\/style>")}\n    </style>`
    );
  }
  if (options.headHtml) {
    headParts.push(options.headHtml);
  }
  for (const script of options.scripts ?? []) {
    const typeAttr = script.type === "classic" ? "" : ' type="module"';
    const deferAttr = script.defer === true ? " defer" : "";
    headParts.push(
      `    <script${typeAttr}${deferAttr} src="${escapeHtmlAttr(script.src)}"></script>`
    );
  }
  const renderedBody = isUiNode(options.body)
    ? renderUiToHtml(options.body, options.ssrOptions ?? {})
    : (options.body as string);
  const bodyClassAttr = options.bodyClass
    ? ` class="${escapeHtmlAttr(options.bodyClass)}"`
    : "";
  const bodyParts = [] as string[];
  if (options.generatedComment) {
    bodyParts.push(
      `    <!-- ${(escapeHtml(options.generatedComment)).replaceAll("--", "&#45;&#45;")} -->`
    );
  }
  if (options.preambleHtml) {
    bodyParts.push(options.preambleHtml);
  }
  if (options.navHtml) {
    bodyParts.push(options.navHtml);
  }
  if (options.wrapMain === false) {
    bodyParts.push(renderedBody);
  } else {
    const mClass = options.mainClass
      ? ` class="${escapeHtmlAttr(options.mainClass)}"`
      : "";
    const mId = options.mainId ? ` id="${escapeHtmlAttr(options.mainId)}"` : "";
    bodyParts.push(`    <main${mClass}${mId}>\n${renderedBody}\n    </main>`);
  }
  if (options.footerHtml) {
    bodyParts.push(options.footerHtml);
  }
  if (options.trailingHtml) {
    bodyParts.push(options.trailingHtml);
  }
  return `<!DOCTYPE html>\n<html lang="${escapeHtmlAttr(lang)}"${themeAttr}>\n  <head>\n${headParts.join("\n")}\n  </head>\n  <body${bodyClassAttr}>\n${bodyParts.join("\n")}\n  </body>\n</html>\n`;
};
