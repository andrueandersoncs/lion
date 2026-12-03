// Generated from specs/ui/artifact.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Standalone interactive HTML artifact emitter for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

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
  /** Optional link to open this preset directly in the Playground Studio. */
  readonly studioHref?: string;
  /** Color theme preset (`"dark"` or `"light"`). */
  readonly theme?: "dark" | "light";
  /** Document `<title>` shown in browser tabs and link previews. */
  readonly title: string;
  /** Optional formal UI/UX verification summary emitted into the page footer. */
  readonly verification?: PublicArtifactVerificationBadge;
}

const escapeHtml = (text: string): string =>
  ((((text.replaceAll("&", "&amp;")).replaceAll("<", "&lt;")).replaceAll(">", "&gt;")).replaceAll("\"", "&quot;")).replaceAll("'", "&#39;");

const escapeScriptPayload = (text: string): string =>
  (text.replaceAll("<", "\\u003c")).replaceAll(">", "\\u003e");

const renderVerificationTag = (verification: PublicArtifactVerificationBadge | undefined): string => {
  if (!(verification)) {
    return "";
  }
  const suffix = verification.skillLabel ? ` (${escapeHtml(verification.skillLabel)})` : "";
  const label = verification.passed ? `Verified UI/UX${suffix}` : `UI/UX Issues: ${verification.violationCount}`;
  const stateClass = verification.passed ? "" : " is-failed";
  const flag = verification.passed ? "true" : "false";
  return `<span class="lion-artifact-verified${stateClass}" data-lion-ui-verified="${flag}">${label}</span>`;
};

export const buildPublicArtifactHtml = (options: PublicArtifactOptions): string => {
  const theme = options.theme ?? "dark";
  const sourceJson = (typeof options.program) === "string" ? options.program : JSON.stringify(options.program, null, 2);
  const runtimeTag = options.inlineRuntimeJs === undefined ? `<script type="module" src="${escapeHtml((options.runtimeScriptUrl ?? "./lion-artifact-runtime.js"))}"></script>` : `<script type="module">${options.inlineRuntimeJs.replaceAll("</script>", "<\\/script>")}</script>`;
  const leftNavLinks = ([(options.homeHref ? `<a class="is-brand" href="${escapeHtml(options.homeHref)}">[ ] Lion</a>` : ""), (options.galleryHref ? `<a href="${escapeHtml(options.galleryHref)}">&larr; All Lion Artifacts</a>` : ""), (options.docsHref ? `<a href="${escapeHtml(options.docsHref)}">Docs</a>` : "")]).filter(Boolean);
  const navBar = (leftNavLinks.length > 0) || options.studioHref ? `<nav class="lion-artifact-nav" aria-label="Artifact navigation">\n      <div class="lion-artifact-nav-group">${leftNavLinks.join("\n        ")}</div>\n      ${options.studioHref ? `<a class="is-studio" href="${escapeHtml(options.studioHref)}">Open in Live Studio &rarr;</a>` : ""}\n    </nav>` : "";
  const verificationTag = renderVerificationTag(options.verification);
  return `<!doctype html>\n<html lang="en" data-lion-theme="${theme}">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${escapeHtml(options.title)}</title>\n  ${options.description ? `<meta name="description" content="${escapeHtml(options.description)}">` : ""}\n  <link rel="preconnect" href="https://fonts.googleapis.com">\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n  <style>${options.css ?? ""}\n${SHELL_CSS}</style>\n</head>\n<body>\n  <main class="lion-artifact-shell">\n    ${navBar}\n    <div id="lion-artifact-root" data-lion-theme="${theme}">Loading Lion artifact…</div>\n    <details class="lion-artifact-source">\n      <summary>Inspect Lion Program Source (JSON)</summary>\n      <pre>${escapeHtml(sourceJson)}</pre>\n    </details>\n    <footer class="lion-artifact-footer">\n      <span>Generated &amp; executed live in-browser by <strong>Lion</strong> (Graph-as-Code + Declarative UI)</span>\n      ${verificationTag}\n      <button id="lion-artifact-copy" class="lion-artifact-copy" type="button">Copy Lion JSON</button>\n    </footer>\n  </main>\n  <script id="lion-artifact-program" type="application/json">${escapeScriptPayload(sourceJson)}</script>\n  ${runtimeTag}\n</body>\n</html>\n`;
};

const SHELL_CSS = "\n* { box-sizing: border-box; }\nbody {\n  margin: 0;\n  min-height: 100vh;\n  background-color: var(--lion-ui-bg, #0b0c10);\n  background-image: radial-gradient(\n    ellipse 78% 36% at 50% -6%,\n    rgba(245, 158, 11, 0.13),\n    transparent 70%\n  );\n  color: var(--lion-ui-fg, #f8f7f4);\n  font-family: var(--lion-ui-font-sans, system-ui, sans-serif);\n  -webkit-font-smoothing: antialiased;\n}\n[data-lion-theme=\"light\"] body {\n  background-image: radial-gradient(\n    ellipse 78% 36% at 50% -6%,\n    rgba(194, 101, 12, 0.08),\n    transparent 70%\n  );\n}\n.lion-artifact-shell {\n  max-width: 1120px;\n  margin: 0 auto;\n  padding: 1.5rem 1.25rem 3rem;\n  display: flex;\n  flex-direction: column;\n  gap: 1.25rem;\n}\n.lion-artifact-nav {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 0.75rem;\n  font-size: 0.82rem;\n  color: var(--lion-ui-muted, #a1a1aa);\n}\n.lion-artifact-nav-group {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 0.5rem;\n}\n.lion-artifact-nav a {\n  color: var(--lion-ui-muted, #a1a1aa);\n  text-decoration: none;\n  padding: 0.3rem 0.6rem;\n  border-radius: 6px;\n  border: 1px solid var(--lion-ui-border, #27272a);\n}\n.lion-artifact-nav a:hover {\n  color: var(--lion-ui-fg, #fafafa);\n  border-color: var(--lion-ui-border-strong, #3f3f46);\n}\n.lion-artifact-nav a.is-brand {\n  color: var(--lion-ui-fg, #fafafa);\n  font-weight: 600;\n}\n.lion-artifact-nav a.is-studio {\n  color: var(--lion-ui-accent-bright, #fbbf24);\n  border-color: rgba(245, 158, 11, 0.35);\n}\n.lion-artifact-footer {\n  margin-top: 1.5rem;\n  padding-top: 1rem;\n  border-top: 1px solid var(--lion-ui-border, #27272a);\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 0.75rem;\n  font-size: 0.8rem;\n  color: var(--lion-ui-muted, #a1a1aa);\n}\n.lion-artifact-source {\n  margin-top: 0.5rem;\n  border: 1px solid var(--lion-ui-border, #27272a);\n  border-radius: var(--lion-ui-radius, 10px);\n  padding: 0.75rem 1rem;\n  background: var(--lion-ui-surface, rgba(255,255,255,0.025));\n}\n.lion-artifact-source summary {\n  cursor: pointer;\n  font-weight: 600;\n  font-size: 0.85rem;\n}\n.lion-artifact-source pre {\n  margin: 0.75rem 0 0;\n  max-height: 360px;\n  overflow: auto;\n  font-family: var(--lion-ui-font-mono, monospace);\n  font-size: 0.78rem;\n  line-height: 1.45;\n  white-space: pre-wrap;\n  word-break: break-word;\n}\n.lion-artifact-copy {\n  cursor: pointer;\n  border: 1px solid var(--lion-ui-border-strong, #3f3f46);\n  background: transparent;\n  color: var(--lion-ui-fg, #fafafa);\n  border-radius: 6px;\n  padding: 0.3rem 0.65rem;\n  font-size: 0.78rem;\n}\n.lion-artifact-verified {\n  display: inline-flex;\n  align-items: center;\n  gap: 0.35rem;\n  padding: 0.2rem 0.55rem;\n  border-radius: 999px;\n  font-size: 0.75rem;\n  font-weight: 600;\n  border: 1px solid var(--lion-ui-ok-border, #10b981);\n  color: var(--lion-ui-ok, #34d399);\n}\n.lion-artifact-verified.is-failed {\n  border-color: var(--lion-ui-error-border, #f43f5e);\n  color: var(--lion-ui-error, #fda4af);\n}\n";
