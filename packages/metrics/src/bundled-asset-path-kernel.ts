/**
 * Decision kernel identifying relative new URL(..., import.meta.url) asset paths
 * that break when tsdown bundles src/ into dist/ unless explicitly copied or pointing to ../dist/.
 */

/** Returns true iff a URL string passed to new URL(spec, import.meta.url) is a relative path starting with ./ or ../. */
export const isRelativeAssetUrl = (urlSpec: string): boolean =>
  (urlSpec).startsWith("./") || (urlSpec).startsWith("../");

/** Strips a single leading ./ prefix from a relative URL string. */
export const stripLeadingDotSlash = (urlSpec: string): string =>
  (urlSpec).startsWith("./") ? (urlSpec).slice(2) : urlSpec;

/** Returns the first path segment after ./ for a relative URL string. */
export const relativeUrlFirstSegment = (urlSpec: string): string =>
  (stripLeadingDotSlash(urlSpec)).indexOf("/") >= 0 ? (stripLeadingDotSlash(urlSpec)).slice(0, (stripLeadingDotSlash(urlSpec)).indexOf("/")) : stripLeadingDotSlash(urlSpec);

/** Returns true iff a new URL(urlSpec, import.meta.url) call inside a tsdown-bundled package resolves safely at runtime: either non-relative, targeting ../dist/, or targeting a ./<target> explicitly copied into dist/ by tsdown.config.ts. */
export const isBundledAssetUrlSafe = (urlSpec: string, copiedTargets: readonly string[]): boolean =>
  !(isRelativeAssetUrl(urlSpec)) || (urlSpec).startsWith("../dist/") || ((urlSpec).startsWith("./") && (copiedTargets).includes(relativeUrlFirstSegment(urlSpec)));
