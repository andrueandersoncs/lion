/**
 * Minimal HTML shell mounting `@lionlang/ui/live-shell.js` and `@lionlang/ui/src/styles.css`
 * for the live Lion Software Factory operational console.
 */

import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const requireFromHere = createRequire(import.meta.url);

/** Resolves an absolute path to a static asset shipped inside `@lionlang/ui`. */
export const resolveLionUiAssetPath = (
  asset: "live-shell.js" | "styles.css"
): string => {
  const pkgDir = dirname(requireFromHere.resolve("@lionlang/ui/package.json"));
  return asset === "live-shell.js"
    ? join(pkgDir, "dist", "live-shell.js")
    : join(pkgDir, "src", "styles.css");
};

/** Renders the live-shell bootstrap HTML page for `GET /`. */
export const renderLiveShellPageHtml = (
  title = "Lion Software Factory"
): string => `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/assets/styles.css">
  <style>
    body {
      margin: 0;
      padding: 1.15rem 1.4rem 2.5rem;
      font-family: var(--lion-ui-font-sans);
      color: var(--lion-ui-fg);
      background: var(--lion-ui-bg, #0d1016);
    }
    .lion-ui-table, .lion-ui-table th, .lion-ui-table td, .lion-ui-table-title {
      font-family: var(--lion-ui-font-sans);
    }
    .lion-ui-table tbody tr.is-clickable {
      cursor: pointer;
    }
    .lion-ui-table tbody tr.is-clickable:hover {
      background: rgba(255, 255, 255, 0.04);
    }
    .lion-ui-table tbody tr.is-selected {
      background: rgba(245, 165, 36, 0.13);
    }
    .lion-ui-table tbody tr.is-selected td:first-child {
      box-shadow: inset 3px 0 0 var(--lion-ui-accent, #f5a524);
    }
    [data-ui-key="runs-queue-table"] td:nth-child(4),
    [data-ui-key="runs-queue-table"] th:nth-child(4) {
      white-space: nowrap;
    }
    .lion-ui-button.is-secondary.is-accent {
      color: var(--lion-ui-fg);
      background: var(--lion-ui-accent-soft, rgba(245, 158, 11, 0.14));
      border-color: var(--lion-ui-accent-border, rgba(245, 158, 11, 0.52));
    }
    .lion-ui-button.is-secondary.is-ok {
      border-color: rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.1);
    }
    .lion-ui-button.is-secondary.is-warn {
      border-color: rgba(245, 158, 11, 0.48);
      background: rgba(245, 158, 11, 0.11);
    }
    .lion-ui-button.is-secondary.is-error {
      border-color: rgba(244, 63, 94, 0.55);
      background: rgba(244, 63, 94, 0.14);
    }
    .lion-ui-card-subtitle {
      max-width: none;
      overflow-wrap: anywhere;
    }
    [data-ui-key="ops-live-worker-log-code"] {
      max-height: 26rem;
      overflow-y: auto;
    }
    [data-ui-key="run-summary-prose"],
    [data-ui-key="gate-brief-prose"] {
      max-height: 22rem;
      overflow-y: auto;
    }
    [data-ui-key="run-summary-prose"] p,
    [data-ui-key="gate-brief-prose"] p {
      margin: 0.35rem 0;
      font-size: 0.88rem;
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <nav aria-label="Factory tools" style="display:flex;justify-content:flex-end;margin-bottom:.5rem"><a style="color:inherit;margin-right:1.5rem" href="/project/">Project database</a><a style="color:inherit;margin-right:1.5rem" href="/plan/">Make this true ↗</a><a style="color:inherit" href="/inspect/">Inspect Lion graph &amp; proofs ↗</a></nav>
  <main id="lion-live-root" data-api-base="/api/ops" data-theme="dark" data-lion-tab-hash="1" data-lion-default-tab="runs"></main>
  <script type="module">
    const fresh = performance.getEntriesByType("navigation")[0]?.type === "navigate";
    const client = (!fresh && sessionStorage.getItem("lion-studio-client")) || crypto.randomUUID();
    sessionStorage.setItem("lion-studio-client",client);
    document.getElementById("lion-live-root").dataset.lionClient = client;
    await import("/assets/live-shell.js");
  </script>
</body>
</html>
`;
