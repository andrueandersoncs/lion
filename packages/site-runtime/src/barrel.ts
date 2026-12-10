/**
 * Declaratively synthesized static ESM barrel and renderer registry for @lionlang/site-runtime.
 */

import { ARTIFACT_SPECS as __barrel_0 } from "./site-catalog.ts";

export { type RenderIndexInput, renderIndexHtml } from "./render-index.ts";
export {
  renderUiNodeToHtml,
  renderUiNodeToMarkdown,
} from "./render-ui-html.ts";
export {
  ARTIFACT_SPECS,
  type ArtifactSpec,
  GITHUB_ICON,
  GITHUB_REPO_URL,
  type SiteNavLink,
} from "./site-catalog.ts";

/** Static ESM registry of site catalog datasets. */
export const SITE_CATALOG_EXPORTS: Readonly<Record<string, unknown>> = {
  artifacts: __barrel_0,
};
