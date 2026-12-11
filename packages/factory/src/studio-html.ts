/**
 * Minimal @lionlang/ui host HTML emitters for Lion Factory Studio:
 * - renderLiveShellPageHtml(): mounts @lionlang/ui/live-shell.js over loopback HTTP+SSE
 * - renderFactoryStudioHtml(): static DOM-free SSR snapshot via @lionlang/ui/ssr
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { buildStaticPageHtml } from "@lionlang/ui/ssr";
import type { StudioSnapshot } from "./studio-types.ts";
import { createInitialUiState, evaluateFactoryUiTree } from "./studio-ui.ts";

export interface RenderStudioOptions {
  readonly liveApi?: boolean;
  readonly mode?: "artifact" | "standalone";
  readonly theme?: "dark" | "light";
}

const require = createRequire(import.meta.url);

/** Resolves the absolute path of a bundled @lionlang/ui static asset (`styles.css` or `live-shell.js`). */
export const resolveLionUiAssetPath = (
  asset: "live-shell.js" | "styles.css"
): string => require.resolve(`@lionlang/ui/${asset}`);

/** Renders the minimal live-shell host HTML powered by @lionlang/ui/live-shell.js + @lionlang/ui/styles.css. */
export const renderLiveShellPageHtml = (
  theme: "dark" | "light" = "dark"
): string => `<!DOCTYPE html>
<html lang="en" data-lion-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Lion Software Factory — Open Factory Spec v0.1 (@lionlang/ui)</title>
  <link rel="stylesheet" href="/assets/styles.css" />
  <style>
    body { margin: 0; padding: 0; background: var(--lion-bg, #0d1117); color: var(--lion-fg, #e6edf3); }
    #lion-live-root { max-width: 1440px; margin: 0 auto; padding: 20px; }
  </style>
</head>
<body>
  <div id="lion-live-root" data-api-base="/api/ops" data-theme="${theme}" data-lion-tab-hash="1"></div>
  <script defer src="/assets/live-shell.js"></script>
</body>
</html>
`;

/** Renders a static self-contained SSR HTML snapshot of Lion Factory Studio using @lionlang/ui/ssr. */
export const renderFactoryStudioHtml = async (
  snapshot: StudioSnapshot,
  options?: RenderStudioOptions
): Promise<string> => {
  const uiState = createInitialUiState(snapshot);
  uiState.activeTab = "blueprint";
  const tree = await evaluateFactoryUiTree(snapshot, [], uiState);
  const inlineCss = readFileSync(resolveLionUiAssetPath("styles.css"), "utf8");
  return buildStaticPageHtml({
    body: tree,
    inlineCss,
    theme: options?.theme ?? "dark",
    title: "Lion Software Factory — Open Factory Spec v0.1",
  });
};
