// Generated from specs/metrics/qa-video-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified security and routing kernel for Mission Control automated Playwright QA video capture and loopback media streaming.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isSafeQaMediaCharCode strictly rejects slash (47), backslash (92), and NUL (0) (proved: true, proof/valid?: true)
 * - [prove] isQaMediaFilenameAllowed rejects traversal, slashes, hidden files, and executable scripts (proved: true, proof/valid?: true)
 * - [prove] clampHttpByteRangeStart and clampHttpByteRangeEnd always form a valid in-bounds inclusive byte range for non-empty files (proved: true, proof/valid?: true)
 * - [prove] isQaPathWithinRoot allows root and descendants while rejecting sibling-prefix escapes (proved: true, proof/valid?: true)
 * - [prove] resolveQaStaticContentType serves ES modules, HTML, CSS, and unknown fallbacks safely (proved: true, proof/valid?: true)
 * - [prove] isSafeQaStaticRelPath rejects traversal/absolute paths and mimeTypeForQaStaticPath serves HTML, JS modules, and CSS with exact MIME types (proved: true, proof/valid?: true)
 * - [prove] isSafeQaStaticRelPath rejects traversal, absolute, hidden, backslash, and NUL paths while allowing docs asset subpaths (proved: true, proof/valid?: true)
 * - [prove] isSafeQaStaticRelPath rejects traversal, backslashes, and NUL while permitting nested docs paths (proved: true, proof/valid?: true)
 * - [prove] qaStaticContentType maps core web asset extensions and falls back safely (proved: true, proof/valid?: true)
 */

export const QA_VIDEO_WIDTH: number = 1280;

export const QA_VIDEO_HEIGHT: number = 720;

export const QA_MEDIA_MAX_BYTES: number = 52_428_800;

/** Returns true iff ASCII character code is in [A-Za-z0-9._-] for safe QA media filenames. */
const isSafeQaMediaCharCode = (code: number): boolean =>
  ((code >= 97) && (code <= 122)) || ((code >= 65) && (code <= 90)) || ((code >= 48) && (code <= 57)) || (code === 45) || (code === 46) || (code === 95);

/** Returns true iff filename ends with an allowed QA media extension (.webm, .mp4, .png, .webp). */
export const isSafeQaMediaExtension = (name: string): boolean =>
  (name).endsWith(".webm") || (name).endsWith(".mp4") || (name).endsWith(".png") || (name).endsWith(".webp");

/** Returns true iff a candidate filename contains path separators or parent traversal segments. */
export const hasPathTraversalSegment = (name: string): boolean =>
  (name).includes("..") || (name).includes("/") || (name).includes("\\") || (name).startsWith(".");

/** Fail-closed guard for GET /api/ops/qa-media/<filename>: rejects empty names, traversal/slash characters, overlong names (>140), or unsupported extensions. */
export const isQaMediaFilenameAllowed = (name: string): boolean =>
  ((name).length > 4) && ((name).length <= 140) && !(hasPathTraversalSegment(name)) && isSafeQaMediaExtension(name);

/** Clamps an HTTP Range start offset into [0, max(0, totalBytes - 1)]. */
export const clampHttpByteRangeStart = (start: number, totalBytes: number): number => {
  if (totalBytes <= 1) {
    return 0;
  }
  if (start < 0) {
    return 0;
  }
  if (start >= totalBytes) {
    return totalBytes - 1;
  }
  return start;
};

/** Clamps an HTTP Range inclusive end offset into [safeStart, max(safeStart, totalBytes - 1)]. */
export const clampHttpByteRangeEnd = (start: number, end: number, totalBytes: number): number => {
  const s = clampHttpByteRangeStart(start, totalBytes);
  const last = totalBytes <= 1 ? 0 : (totalBytes - 1);
  if (end < s) {
    return s;
  }
  if (end > last) {
    return last;
  }
  return end;
};

/** Fail-closed confinement check: returns true iff candidatePath equals rootDir or starts with rootDir + pathSep. */
export const isQaPathWithinRoot = (rootDir: string, candidatePath: string, pathSep: string): boolean =>
  ((rootDir).length > 0) && ((pathSep).length > 0) && ((candidatePath === rootDir) || (candidatePath).startsWith(`${rootDir}${pathSep}`));

/** Maps a lowercased static file path to its HTTP Content-Type header for ephemeral loopback QA static serving. */
export const resolveQaStaticContentType = (pathname: string): string => {
  if ((pathname).endsWith(".html") || (pathname).endsWith(".htm")) {
    return "text/html; charset=utf-8";
  }
  if ((pathname).endsWith(".js") || (pathname).endsWith(".mjs")) {
    return "text/javascript; charset=utf-8";
  }
  if ((pathname).endsWith(".css")) {
    return "text/css; charset=utf-8";
  }
  if ((pathname).endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  if ((pathname).endsWith(".svg")) {
    return "image/svg+xml";
  }
  if ((pathname).endsWith(".png")) {
    return "image/png";
  }
  if ((pathname).endsWith(".webp")) {
    return "image/webp";
  }
  if ((pathname).endsWith(".jpg") || (pathname).endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if ((pathname).endsWith(".woff2")) {
    return "font/woff2";
  }
  if ((pathname).endsWith(".wasm")) {
    return "application/wasm";
  }
  if ((pathname).endsWith(".txt") || (pathname).endsWith(".md")) {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
};

/** Fail-closed guard for ephemeral loopback QA static file requests: rejects empty paths, traversal segments, backslashes, NUL bytes, leading slashes, double slashes, hidden segments, or overlong paths (>260). */
export const isSafeQaStaticRelPath = (relPath: string): boolean =>
  ((relPath).length > 0) && ((relPath).length <= 260) && !((relPath).startsWith("/")) && !((relPath).startsWith(".")) && !((relPath).includes("..")) && !((relPath).includes("\\")) && !((relPath).includes("//")) && !((relPath).includes("/.")) && !((relPath).includes("\u0000"));

/** Maps static QA asset file extensions to safe HTTP Content-Type headers so ES modules, styles, and media load cleanly over loopback HTTP. */
export const mimeTypeForQaStaticPath = (filePath: string): string => {
  if ((filePath).endsWith(".html")) {
    return "text/html; charset=utf-8";
  }
  if ((filePath).endsWith(".js") || (filePath).endsWith(".mjs")) {
    return "application/javascript; charset=utf-8";
  }
  if ((filePath).endsWith(".css")) {
    return "text/css; charset=utf-8";
  }
  if ((filePath).endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  if ((filePath).endsWith(".svg")) {
    return "image/svg+xml";
  }
  if ((filePath).endsWith(".png")) {
    return "image/png";
  }
  if ((filePath).endsWith(".webp")) {
    return "image/webp";
  }
  if ((filePath).endsWith(".woff2")) {
    return "font/woff2";
  }
  if ((filePath).endsWith(".txt")) {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
};

/** Maps a lowercased file extension (including leading dot) to its Content-Type header for ephemeral loopback QA static serving. */
export const qaStaticContentType = (ext: string): string => {
  if (ext === ".html") {
    return "text/html; charset=utf-8";
  }
  if ((ext === ".js") || (ext === ".mjs")) {
    return "application/javascript; charset=utf-8";
  }
  if (ext === ".css") {
    return "text/css; charset=utf-8";
  }
  if (ext === ".json") {
    return "application/json; charset=utf-8";
  }
  if (ext === ".svg") {
    return "image/svg+xml";
  }
  if (ext === ".png") {
    return "image/png";
  }
  if (ext === ".webp") {
    return "image/webp";
  }
  if ((ext === ".jpg") || (ext === ".jpeg")) {
    return "image/jpeg";
  }
  if (ext === ".woff2") {
    return "font/woff2";
  }
  if (ext === ".txt") {
    return "text/plain; charset=utf-8";
  }
  if (ext === ".wasm") {
    return "application/wasm";
  }
  return "application/octet-stream";
};
