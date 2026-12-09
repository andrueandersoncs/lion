// Generated from specs/metrics/qa-video-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified security and routing kernel for Mission Control automated Playwright QA video capture and loopback media streaming.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isSafeQaMediaCharCode strictly rejects slash (47), backslash (92), and NUL (0) (proved: true, proof/valid?: true)
 * - [prove] isQaMediaFilenameAllowed rejects traversal, slashes, hidden files, and executable scripts (proved: true, proof/valid?: true)
 * - [prove] clampHttpByteRangeStart and clampHttpByteRangeEnd always form a valid in-bounds inclusive byte range for non-empty files (proved: true, proof/valid?: true)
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

/** Fail-closed guard for ephemeral loopback QA static file paths: rejects parent traversal, backslashes, and NUL bytes. */
export const isSafeQaStaticRelPath = (relPath: string): boolean =>
  !((relPath).includes("..")) && !((relPath).includes("\\")) && !((relPath).includes("\u0000"));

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
