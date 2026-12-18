/**
 * Standalone interactive HTML artifact emitter for @lionlang/ui.
 */

import { formatLionProgram, type JsonExpr } from "@lionlang/core";
import { escapeHtml, escapeInlineScript, escapeScriptPayload } from "./html.ts";

export {
  exceedsShareUrlBudget,
  isShareableFormatVersion,
  isValidShareWord,
  SHARE_LINK_FORMAT,
  SHARE_LINK_MAX_BYTES,
} from "./share-contract-kernel.ts";

export interface PublicArtifactVerificationBadge {
  readonly passed: boolean;
  readonly skillLabel?: string;
  readonly violationCount: number;
}

export interface PublicArtifactOptions {
  /** Optional CSS stylesheet content to inline into `<style>`. */
  readonly css?: string;
  /** Short meta description for shared links. */
  readonly description?: string;
  /** Optional link to documentation (e.g. `../docs.html`). */
  readonly docsHref?: string;
  /** Optional link back to an artifact gallery (e.g. `../playground.html`). */
  readonly galleryHref?: string;
  /** Optional link back to the main site home page (e.g. `../index.html`). */
  readonly homeHref?: string;
  /** Optional inline JS bundle for 100% offline single-file HTML export. */
  readonly inlineRuntimeJs?: string;
  /** Lion program (parsed JSON value or raw JSON string). */
  readonly program: unknown;
  /** External module URL when not inlining the runtime (default: `./lion-artifact-runtime.js`). */
  readonly runtimeScriptUrl?: string;
  /** Optional site-wide top navbar CSS when hosted inside a Lion documentation site. */
  readonly siteNavCss?: string;
  /** Optional site-wide top navbar HTML rendered above `<main class="lion-artifact-shell">`. */
  readonly siteNavHtml?: string;
  /** Optional inline script for the site-wide navbar (e.g. mobile menu toggle). */
  readonly siteNavScript?: string;
  /** Optional link to open this preset directly in the Playground Studio. */
  readonly studioHref?: string;
  /** Color theme preset (`"dark"` or `"light"`). */
  readonly theme?: "dark" | "light";
  /** Document `<title>` shown in browser tabs and link previews. */
  readonly title: string;
  /** Optional formal UI/UX verification summary emitted into the page footer. */
  readonly verification?: PublicArtifactVerificationBadge;
}

export interface HostedFragmentViewerOptions {
  readonly embeddedPayload?: unknown;
  readonly inlineViewerJs?: string;
  readonly theme?: "dark" | "light";
  readonly title?: string;
  readonly viewerScriptUrl?: string;
}

export interface StaticGraphArtifactOptions {
  readonly inlineViewerJs?: string;
  readonly lionVersion?: string;
  readonly payload: unknown;
  readonly theme?: "dark" | "light";
  readonly title: string;
  readonly viewerScriptUrl?: string;
}

const renderVerificationTag = (
  verification: PublicArtifactVerificationBadge | undefined
): string => {
  if (!verification) {
    return "";
  }
  const suffix = verification.skillLabel
    ? ` (${escapeHtml(verification.skillLabel)})`
    : "";
  const label = verification.passed
    ? `Verified UI/UX${suffix}`
    : `UI/UX Issues: ${verification.violationCount}`;
  const stateClass = verification.passed ? "" : " is-failed";
  const flag = verification.passed ? "true" : "false";
  return `<span class="lion-artifact-verified${stateClass}" data-lion-ui-verified="${flag}">${label}</span>`;
};

export const buildPublicArtifactHtml = (
  options: PublicArtifactOptions
): string => {
  const theme = options.theme ?? "dark";
  const sourceJson =
    typeof options.program === "string"
      ? options.program
      : formatLionProgram(options.program as JsonExpr).trimEnd();
  const runtimeTag =
    options.inlineRuntimeJs === undefined
      ? `<script type="module" src="${escapeHtml(options.runtimeScriptUrl ?? "./lion-artifact-runtime.js")}"></script>`
      : `<script type="module">${escapeInlineScript(options.inlineRuntimeJs)}</script>`;
  const hasSiteNav = Boolean(options.siteNavHtml);
  const leftNavLinks = hasSiteNav
    ? [
        options.galleryHref
          ? `<a href="${escapeHtml(options.galleryHref)}">&larr; All apps in Studio</a>`
          : "",
      ].filter(Boolean)
    : [
        options.homeHref
          ? `<a class="is-brand" href="${escapeHtml(options.homeHref)}">[ ] Lion</a>`
          : "",
        options.galleryHref
          ? `<a href="${escapeHtml(options.galleryHref)}">&larr; All Lion Artifacts</a>`
          : "",
        options.docsHref
          ? `<a href="${escapeHtml(options.docsHref)}">Docs</a>`
          : "",
      ].filter(Boolean);
  const navBar =
    leftNavLinks.length > 0 || options.studioHref
      ? `<nav class="lion-artifact-nav" aria-label="Artifact navigation">\n      <div class="lion-artifact-nav-group">${leftNavLinks.join("\n        ")}</div>\n      ${options.studioHref ? `<a class="is-studio" href="${escapeHtml(options.studioHref)}">Open in Live Studio &rarr;</a>` : ""}\n    </nav>`
      : "";
  const siteNavCss = options.siteNavCss ? `\n${options.siteNavCss}` : "";
  const siteNavHtml = options.siteNavHtml ? `${options.siteNavHtml}\n  ` : "";
  const siteNavScriptTag = options.siteNavScript
    ? `\n  <script>${escapeInlineScript(options.siteNavScript)}</script>`
    : "";
  const verificationTag = renderVerificationTag(options.verification);
  return `<!doctype html>\n<html lang="en" data-lion-theme="${theme}">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${escapeHtml(options.title)}</title>\n  ${options.description ? `<meta name="description" content="${escapeHtml(options.description)}">` : ""}\n  <style>${options.css ?? ""}\n${SHELL_CSS}${siteNavCss}</style>\n</head>\n<body>\n  ${siteNavHtml}<main class="lion-artifact-shell">\n    ${navBar}\n    <div id="lion-artifact-root" data-lion-theme="${theme}">Loading Lion artifact…</div>\n    <details class="lion-artifact-source">\n      <summary>Inspect Lion Program Source (JSON)</summary>\n      <pre>${escapeHtml(sourceJson)}</pre>\n    </details>\n    <footer class="lion-artifact-footer">\n      <span>Generated &amp; executed live in-browser by <strong>Lion</strong> (Graph-as-Code + Declarative UI)</span>\n      ${verificationTag}\n      <button id="lion-artifact-copy" class="lion-artifact-copy" type="button">Copy Lion JSON</button>\n    </footer>\n  </main>\n  <script id="lion-artifact-program" type="application/json">${escapeScriptPayload(sourceJson)}</script>\n  ${runtimeTag}${siteNavScriptTag}\n</body>\n</html>\n`;
};

/** Emits a compact, 100% offline zero-server HTML viewer whose compiled static-viewer.js bundle decodes #deflate-raw URL fragments via native DecompressionStream("deflate-raw") with strict allowlist validation. */
export const buildHostedFragmentViewerHtml = (
  options: HostedFragmentViewerOptions = {}
): string => {
  const theme = options.theme ?? "dark";
  const title = options.title ?? "Lion Zero-Server Architecture Viewer";
  const hasEmb = !(options.embeddedPayload === undefined);
  const embTag = hasEmb
    ? `<script id="lion-static-payload" type="application/json">${escapeScriptPayload(JSON.stringify(options.embeddedPayload))}</script>`
    : "";
  const inlineJs = options.inlineViewerJs;
  const scriptTag =
    inlineJs === undefined
      ? `<script src="${escapeHtml(options.viewerScriptUrl ?? "./static-viewer.js")}"></script>`
      : `<script>${escapeInlineScript(inlineJs)}</script>`;
  return `<!doctype html>\n<html lang="en" data-lion-theme="${theme}">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${escapeHtml(title)}</title>\n  <style>${SHELL_CSS}\n${FRAGMENT_VIEWER_CSS}</style>\n</head>\n<body>\n  <main id="lion-viewer-root" class="lion-fv-shell" data-lion-theme="${theme}" data-deflate-raw="DecompressionStream">Loading Lion viewer…</main>\n  ${embTag}\n  ${scriptTag}\n</body>\n</html>\n`;
};

/** Emits a compact (~10 KB) offline single-file interactive graph/diff HTML artifact with zero external runtime bundle or network requests. */
export const buildStaticGraphArtifactHtml = (
  options: StaticGraphArtifactOptions
): string => {
  const opts = {
    embeddedPayload: {
      format: 1,
      lion: options.lionVersion ?? "0.25.0",
      page: options.payload,
    },
    theme: options.theme ?? "dark",
    title: options.title,
  } as Record<string, unknown>;
  if (!(options.inlineViewerJs === undefined)) {
    opts.inlineViewerJs = options.inlineViewerJs;
  }
  if (!(options.viewerScriptUrl === undefined)) {
    opts.viewerScriptUrl = options.viewerScriptUrl;
  }
  return buildHostedFragmentViewerHtml(
    opts as unknown as HostedFragmentViewerOptions
  );
};

const SHELL_CSS =
  '\n* { box-sizing: border-box; }\nbody {\n  margin: 0;\n  min-height: 100vh;\n  background-color: var(--lion-ui-bg, #09090b);\n  background-image: radial-gradient(\n    ellipse 70% 42% at 50% -10%,\n    rgba(245, 158, 11, 0.1),\n    transparent 70%\n  );\n  background-repeat: no-repeat;\n  color: var(--lion-ui-fg, #fafafa);\n  font-family: var(--lion-ui-font-sans, "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);\n  -webkit-font-smoothing: antialiased;\n}\n[data-lion-theme="light"] body {\n  background-image: radial-gradient(\n    ellipse 70% 42% at 50% -10%,\n    rgba(194, 101, 12, 0.08),\n    transparent 70%\n  );\n}\n.lion-artifact-shell {\n  max-width: 1120px;\n  margin: 0 auto;\n  padding: 1.5rem 1.25rem 3.5rem;\n  display: flex;\n  flex-direction: column;\n  gap: 1.25rem;\n}\n.lion-artifact-nav {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 0.75rem;\n  font-size: 0.82rem;\n  color: var(--lion-ui-muted, #a1a1aa);\n}\n.lion-artifact-nav-group {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 0.5rem;\n}\n.lion-artifact-nav a {\n  color: var(--lion-ui-muted, #a1a1aa);\n  text-decoration: none;\n  padding: 0.35rem 0.7rem;\n  border-radius: 8px;\n  border: 1px solid var(--lion-ui-border, #27272a);\n  background: var(--lion-ui-surface-elevated, #121214);\n  transition: color 0.15s ease, border-color 0.15s ease;\n}\n.lion-artifact-nav a:hover {\n  color: var(--lion-ui-fg, #fafafa);\n  border-color: var(--lion-ui-border-strong, #3f3f46);\n}\n.lion-artifact-nav a.is-brand {\n  color: var(--lion-ui-fg, #fafafa);\n  font-weight: 600;\n}\n.lion-artifact-nav a.is-studio {\n  color: var(--lion-ui-accent-bright, #fbbf24);\n  border-color: rgba(245, 158, 11, 0.35);\n}\n.lion-artifact-nav a.is-studio:hover {\n  border-color: rgba(245, 158, 11, 0.65);\n}\n.lion-artifact-footer {\n  margin-top: 1.5rem;\n  padding-top: 1rem;\n  border-top: 1px solid var(--lion-ui-border, #27272a);\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 0.75rem;\n  font-size: 0.8rem;\n  color: var(--lion-ui-muted, #a1a1aa);\n}\n.lion-artifact-source {\n  margin-top: 0.5rem;\n  border: 1px solid var(--lion-ui-border, #27272a);\n  border-radius: var(--lion-ui-radius, 12px);\n  padding: 0.75rem 1rem;\n  background: var(--lion-ui-surface, rgba(18, 18, 20, 0.82));\n}\n.lion-artifact-source summary {\n  cursor: pointer;\n  font-weight: 600;\n  font-size: 0.85rem;\n}\n.lion-artifact-source pre {\n  margin: 0.75rem 0 0;\n  max-height: 360px;\n  overflow: auto;\n  font-family: var(--lion-ui-font-mono, monospace);\n  font-size: 0.78rem;\n  line-height: 1.55;\n  white-space: pre-wrap;\n  word-break: break-word;\n}\n.lion-artifact-copy {\n  cursor: pointer;\n  border: 1px solid var(--lion-ui-border-strong, #3f3f46);\n  background: var(--lion-ui-surface-elevated, #121214);\n  color: var(--lion-ui-fg, #fafafa);\n  border-radius: 8px;\n  padding: 0.35rem 0.7rem;\n  font-size: 0.78rem;\n}\n.lion-artifact-verified {\n  display: inline-flex;\n  align-items: center;\n  gap: 0.35rem;\n  padding: 0.2rem 0.55rem;\n  border-radius: 999px;\n  font-size: 0.75rem;\n  font-weight: 600;\n  border: 1px solid var(--lion-ui-ok-border, #10b981);\n  color: var(--lion-ui-ok, #34d399);\n}\n.lion-artifact-verified.is-failed {\n  border-color: var(--lion-ui-error-border, #f43f5e);\n  color: var(--lion-ui-error, #fda4af);\n}\n';

const FRAGMENT_VIEWER_CSS =
  "\n.lion-fv-shell { max-width: 1180px; margin: 0 auto; padding: 1.5rem 1.25rem 3rem; display: flex; flex-direction: column; gap: 1rem; }\n.lion-fv-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }\n.lion-fv-title { margin: 0; font-size: 1.35rem; font-weight: 700; letter-spacing: -0.02em; }\n.lion-fv-sub { margin: 0.2rem 0 0; font-size: 0.84rem; color: var(--lion-ui-muted, #a1a1aa); }\n.lion-fv-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.55rem; padding: 0.6rem 0.8rem; border: 1px solid var(--lion-ui-border, #27272a); border-radius: 10px; background: var(--lion-ui-surface, rgba(255,255,255,0.03)); }\n.lion-fv-toolbar-group { display: inline-flex; align-items: center; gap: 0.35rem; padding-left: 0.55rem; border-left: 1px solid var(--lion-ui-border, #27272a); }\n.lion-fv-label { font-size: 0.74rem; font-weight: 600; color: var(--lion-ui-muted, #a1a1aa); text-transform: uppercase; letter-spacing: 0.04em; }\n.lion-fv-select { cursor: pointer; border: 1px solid var(--lion-ui-border-strong, #3f3f46); background: var(--lion-ui-surface-elevated, #18181b); color: var(--lion-ui-fg, #fafafa); border-radius: 7px; padding: 0.32rem 0.6rem; font-size: 0.8rem; font-weight: 600; }\n.lion-fv-btn { cursor: pointer; border: 1px solid var(--lion-ui-border-strong, #3f3f46); background: var(--lion-ui-surface-elevated, #18181b); color: var(--lion-ui-fg, #fafafa); border-radius: 7px; padding: 0.35rem 0.75rem; font-size: 0.8rem; font-weight: 600; }\n.lion-fv-btn:hover { border-color: #f59e0b; }\n.lion-fv-btn.is-primary, .lion-fv-btn.is-active { background: rgba(245, 158, 11, 0.16); border-color: rgba(245, 158, 11, 0.5); color: #fbbf24; }\n.lion-fv-range { flex: 1 1 200px; accent-color: #f59e0b; cursor: pointer; }\n.lion-fv-pct { min-width: 3rem; text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; color: #a1a1aa; }\n.lion-fv-pills { display: flex; flex-wrap: wrap; gap: 0.4rem; }\n.lion-fv-pill { padding: 0.2rem 0.55rem; border-radius: 999px; font-size: 0.74rem; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; border: 1px solid #27272a; background: #18181b; }\n.lion-fv-pill.is-add { color: #34d399; border-color: rgba(16, 185, 129, 0.45); }\n.lion-fv-pill.is-del { color: #fda4af; border-color: rgba(244, 63, 94, 0.45); }\n.lion-fv-pill.is-mod { color: #fbbf24; border-color: rgba(245, 158, 11, 0.45); }\n.lion-fv-pill.is-err { color: #ffffff; background: #e11d48; border-color: #f43f5e; }\n.lion-fv-stage { display: grid; grid-template-columns: minmax(0, 1fr) 290px; gap: 1rem; align-items: start; }\n@media (max-width: 860px) { .lion-fv-stage { grid-template-columns: 1fr; } }\n.lion-fv-canvas { border: 1px solid #27272a; border-radius: 12px; background: #0f1117; padding: 0.85rem; overflow: auto; }\n.lion-fv-canvas svg { width: 100%; height: auto; display: block; }\n.lion-fv-panel { border: 1px solid #27272a; border-radius: 12px; background: rgba(255,255,255,0.025); padding: 0.9rem; font-size: 0.82rem; display: flex; flex-direction: column; gap: 0.55rem; }\n.lion-fv-panel h3 { margin: 0; font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.05em; color: #a1a1aa; }\n.lion-fv-kv { display: flex; justify-content: space-between; gap: 0.5rem; border-bottom: 1px dashed #27272a; padding-bottom: 0.3rem; }\n.lion-fv-err { padding: 0.9rem 1rem; border-radius: 10px; border: 1px solid #f43f5e; background: rgba(244, 63, 94, 0.12); color: #fecdd3; font-size: 0.88rem; }\n.lion-fv-gbox { fill: rgba(148, 163, 184, 0.06); stroke: #3f3f46; stroke-dasharray: 4 3; stroke-width: 1.25; }\n.lion-fv-gbox-d1 { fill: rgba(245, 158, 11, 0.05); stroke: rgba(245, 158, 11, 0.35); }\n.lion-fv-swimlane { fill: rgba(56, 189, 248, 0.05); stroke: rgba(56, 189, 248, 0.38); stroke-width: 1.4; }\n.lion-fv-glabel { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; font-weight: 600; fill: #a1a1aa; letter-spacing: 0.05em; text-transform: uppercase; }\n.lion-fv-nrect { fill: #18181b; stroke: #52525b; stroke-width: 1.6; cursor: pointer; }\n.lion-fv-nrect.is-add { stroke: #10b981; stroke-width: 2.4; }\n.lion-fv-nrect.is-del { stroke: #f43f5e; stroke-dasharray: 5 3; stroke-width: 2; }\n.lion-fv-nrect.is-mod { stroke: #f59e0b; stroke-width: 2.4; }\n.lion-fv-nrect.is-selected { filter: drop-shadow(0 0 8px rgba(245, 158, 11, 0.45)); stroke: #fbbf24; stroke-width: 2.8; }\n.lion-fv-nlabel { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; font-weight: 600; fill: #fafafa; pointer-events: none; }\n.lion-fv-nsub { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; fill: #a1a1aa; pointer-events: none; }\n.lion-fv-edge { fill: none; stroke: #71717a; stroke-width: 1.9; }\n.lion-fv-edge.is-add { stroke: #10b981; stroke-width: 2.4; }\n.lion-fv-edge.is-del { stroke: #f43f5e; stroke-dasharray: 5 3; stroke-width: 2; }\n.lion-fv-edge.is-broken { stroke: #f43f5e; stroke-width: 2.5; }\n.lion-fv-epill { fill: #18181b; stroke: #3f3f46; stroke-width: 1; }\n.lion-fv-elabel { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; fill: #d4d4d8; }\n.lion-fv-vpill { fill: #e11d48; }\n.lion-fv-vtext { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9.5px; font-weight: 700; fill: #ffffff; }\n";
