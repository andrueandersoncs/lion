// Generated from specs/factory/inspector-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified MIME type, TypeSafe proxy route allowlist, and static asset path helpers for the Factory inspector.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] replMimeType maps known web extensions and falls back to application/octet-stream (proved: true, proof/valid?: true)
 * - [prove] typesafeProxyMethod permits only v1/models (GET) and v1/systemone (POST) and rejects other paths (proved: true, proof/valid?: true)
 * - [prove] isSafeStaticCandidate accepts root and nested paths while rejecting sibling prefix traversal (proved: true, proof/valid?: true)
 * - [prove] isSafeStaticCandidate normalizes trailing separators on rootDir and candidate without admitting sibling traversal (proved: true, proof/valid?: true)
 */

const REPL_MIME_TYPE_TABLE: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/** Maps a file extension (with leading dot) to its HTTP Content-Type for serving the built @lionlang/repl bundle. */
export const replMimeType = (ext: string): string =>
  REPL_MIME_TYPE_TABLE[ext] ?? "application/octet-stream";

const TYPESAFE_PROXY_METHOD_TABLE: Readonly<Record<string, string>> = {
  "v1/models": "GET",
  "v1/systemone": "POST",
};

/** Returns the allowed HTTP method for a normalized TypeSafe proxy route path, or empty string when disallowed. */
export const typesafeProxyMethod = (routePath: string): string =>
  TYPESAFE_PROXY_METHOD_TABLE[routePath] ?? "";

/** Removes redundant trailing path separators from dir while preserving a bare root separator. */
export const stripTrailingSep = (__init_dir: string, sep: string): string => {
  let dir = __init_dir;
  while (true) {
    if (((sep).length > 0) && ((dir).length > (sep).length) && (dir).endsWith(sep)) {
      dir = (dir).slice(0, ((dir).length - (sep).length));
      continue;
    }
    return dir;
  }
};

/** Returns true iff resolved candidate path stays within rootDir (exact root or strictly beneath rootDir + sep), independent of trailing separators on rootDir or candidate. */
export const isSafeStaticCandidate = (candidate: string, rootDir: string, sep: string): boolean => {
  if (sep === "") {
    return candidate === rootDir;
  }
  if (stripTrailingSep(rootDir, sep) === sep) {
    return (candidate).startsWith(sep);
  }
  return (stripTrailingSep(candidate, sep) === stripTrailingSep(rootDir, sep)) || (candidate).startsWith(`${stripTrailingSep(rootDir, sep)}${sep}`);
};
