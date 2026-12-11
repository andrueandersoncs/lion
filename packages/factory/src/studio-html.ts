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
</head>
<body>
  <div id="lion-live-root" data-api-base="/api/ops" data-theme="dark" data-lion-tab-hash="1"></div>
  <script type="module" src="/assets/live-shell.js"></script>
</body>
</html>
`;
