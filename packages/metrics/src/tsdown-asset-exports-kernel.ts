/**
 * Decision kernel identifying non-TS asset subpath exports that tsdown exports
 * auto-generation would strip unless preserved via customExports.
 */

/** Returns true iff a package.json export subpath points to a non-TS static asset (.css, .json other than ./package.json, .svg, .wasm, .txt, .html). */
export const isNonTsAssetSubpath = (subpath: string): boolean =>
  (subpath !== "./package.json") && ((subpath).endsWith(".css") || (subpath).endsWith(".json") || (subpath).endsWith(".svg") || (subpath).endsWith(".wasm") || (subpath).endsWith(".txt") || (subpath).endsWith(".html"));

/** Returns true iff a package's tsdown exports configuration preserves the required asset subpath: either tsdown exports auto-gen is disabled, or customExports preserves the subpath. */
export const tsdownExportsPreservesAsset = (tsdownAutoExports: boolean, hasCustomExportsForSubpath: boolean): boolean =>
  !(tsdownAutoExports) || hasCustomExportsForSubpath;
