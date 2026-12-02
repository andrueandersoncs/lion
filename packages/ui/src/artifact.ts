/**
 * Pure, zero-I/O standalone public HTML artifact builder (`@lionlang/ui/artifact`).
 *
 * Generates a self-contained, shareable HTML document whose entire interactive
 * UI, Datalog queries, and formal proofs are evaluated and rendered by Lion in
 * the browser. Works in Node, Bun, and browser environments alike.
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
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** Escapes `</script>` and HTML comment markers inside embedded `<script>` blocks. */
const escapeScriptPayload = (text: string): string =>
  text.replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

const SHELL_CSS = `
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  background-color: var(--lion-ui-bg, #0b0c10);
  background-image: radial-gradient(
    ellipse 78% 36% at 50% -6%,
    rgba(245, 158, 11, 0.13),
    transparent 70%
  );
  color: var(--lion-ui-fg, #f8f7f4);
  font-family: var(--lion-ui-font-sans, system-ui, sans-serif);
  -webkit-font-smoothing: antialiased;
}
[data-lion-theme="light"] body {
  background-image: radial-gradient(
    ellipse 78% 36% at 50% -6%,
    rgba(194, 101, 12, 0.08),
    transparent 70%
  );
}
.lion-artifact-shell {
  max-width: 1120px;
  margin: 0 auto;
  padding: 1.5rem 1.25rem 3rem;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}
.lion-artifact-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  font-size: 0.82rem;
  color: var(--lion-ui-muted, #a1a1aa);
}
.lion-artifact-nav-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.lion-artifact-nav a {
  color: var(--lion-ui-muted, #a1a1aa);
  text-decoration: none;
  padding: 0.3rem 0.6rem;
  border-radius: 6px;
  border: 1px solid var(--lion-ui-border, #27272a);
}
.lion-artifact-nav a:hover {
  color: var(--lion-ui-fg, #fafafa);
  border-color: var(--lion-ui-border-strong, #3f3f46);
}
.lion-artifact-nav a.is-brand {
  color: var(--lion-ui-fg, #fafafa);
  font-weight: 600;
}
.lion-artifact-nav a.is-studio {
  color: var(--lion-ui-accent-bright, #fbbf24);
  border-color: rgba(245, 158, 11, 0.35);
}
.lion-artifact-footer {
  margin-top: 1.5rem;
  padding-top: 1rem;
  border-top: 1px solid var(--lion-ui-border, #27272a);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  font-size: 0.8rem;
  color: var(--lion-ui-muted, #a1a1aa);
}
.lion-artifact-source {
  margin-top: 0.5rem;
  border: 1px solid var(--lion-ui-border, #27272a);
  border-radius: var(--lion-ui-radius, 10px);
  padding: 0.75rem 1rem;
  background: var(--lion-ui-surface, rgba(255,255,255,0.025));
}
.lion-artifact-source summary {
  cursor: pointer;
  font-weight: 600;
  font-size: 0.85rem;
}
.lion-artifact-source pre {
  margin: 0.75rem 0 0;
  max-height: 360px;
  overflow: auto;
  font-family: var(--lion-ui-font-mono, monospace);
  font-size: 0.78rem;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.lion-artifact-copy {
  cursor: pointer;
  border: 1px solid var(--lion-ui-border-strong, #3f3f46);
  background: transparent;
  color: var(--lion-ui-fg, #fafafa);
  border-radius: 6px;
  padding: 0.3rem 0.65rem;
  font-size: 0.78rem;
}
.lion-artifact-verified {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.55rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  border: 1px solid var(--lion-ui-ok-border, #10b981);
  color: var(--lion-ui-ok, #34d399);
}
.lion-artifact-verified.is-failed {
  border-color: var(--lion-ui-error-border, #f43f5e);
  color: var(--lion-ui-error, #fda4af);
}
`;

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

/** Builds a complete, shareable public HTML page driven by a Lion UI program. */
export const buildPublicArtifactHtml = (
  options: PublicArtifactOptions
): string => {
  const theme = options.theme ?? "dark";
  const sourceJson =
    typeof options.program === "string"
      ? options.program
      : JSON.stringify(options.program, null, 2);
  const runtimeTag =
    options.inlineRuntimeJs === undefined
      ? `<script type="module" src="${escapeHtml(options.runtimeScriptUrl ?? "./lion-artifact-runtime.js")}"></script>`
      : `<script type="module">${options.inlineRuntimeJs.replaceAll("</script>", "<\\/script>")}</script>`;

  const leftNavLinks = [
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
      ? `<nav class="lion-artifact-nav" aria-label="Artifact navigation">
      <div class="lion-artifact-nav-group">${leftNavLinks.join("\n        ")}</div>
      ${options.studioHref ? `<a class="is-studio" href="${escapeHtml(options.studioHref)}">Open in Live Studio &rarr;</a>` : ""}
    </nav>`
      : "";

  const verificationTag = renderVerificationTag(options.verification);

  return `<!doctype html>
<html lang="en" data-lion-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(options.title)}</title>
  ${options.description ? `<meta name="description" content="${escapeHtml(options.description)}">` : ""}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>${options.css ?? ""}\n${SHELL_CSS}</style>
</head>
<body>
  <main class="lion-artifact-shell">
    ${navBar}
    <div id="lion-artifact-root" data-lion-theme="${theme}">Loading Lion artifact…</div>
    <details class="lion-artifact-source">
      <summary>Inspect Lion Program Source (JSON)</summary>
      <pre>${escapeHtml(sourceJson)}</pre>
    </details>
    <footer class="lion-artifact-footer">
      <span>Generated &amp; executed live in-browser by <strong>Lion</strong> (Graph-as-Code + Declarative UI)</span>
      ${verificationTag}
      <button id="lion-artifact-copy" class="lion-artifact-copy" type="button">Copy Lion JSON</button>
    </footer>
  </main>
  <script id="lion-artifact-program" type="application/json">${escapeScriptPayload(sourceJson)}</script>
  ${runtimeTag}
</body>
</html>
`;
};
