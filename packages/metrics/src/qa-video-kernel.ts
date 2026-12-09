// Generated from specs/metrics/qa-video-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified security and routing kernel for Mission Control automated Playwright QA video capture and loopback media streaming.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isSafeQaMediaCharCode strictly rejects slash (47), backslash (92), and NUL (0) (proved: true, proof/valid?: true)
 * - [prove] isQaMediaFilenameAllowed rejects traversal, slashes, hidden files, and executable scripts (proved: true, proof/valid?: true)
 * - [prove] clampHttpByteRangeStart and clampHttpByteRangeEnd always form a valid in-bounds inclusive byte range for non-empty files (proved: true, proof/valid?: true)
 * - [prove] isSafeQaStaticRelPath rejects traversal, absolute, hidden, backslash, and NUL paths while allowing docs asset subpaths (proved: true, proof/valid?: true)
 * - [prove] resolveQaStaticContentType maps html, css, js, and unknown extensions deterministically (proved: true, proof/valid?: true)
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

/** Fail-closed guard for ephemeral loopback QA static file requests: rejects empty paths, traversal segments, backslashes, NUL bytes, leading slashes, double slashes, hidden segments, or overlong paths (>260). */
export const isSafeQaStaticRelPath = (relPath: string): boolean =>
  ((relPath).length > 0) && ((relPath).length <= 260) && !((relPath).startsWith("/")) && !((relPath).startsWith(".")) && !((relPath).includes("..")) && !((relPath).includes("\\")) && !((relPath).includes("//")) && !((relPath).includes("/.")) && !((relPath).includes("\u0000"));

/** Maps a local QA static asset path to its HTTP Content-Type header value for loopback Playwright QA capture. */
export const resolveQaStaticContentType = (filePath: string): string => {
  if ((filePath).endsWith(".html") || (filePath).endsWith(".htm")) {
    return "text/html; charset=utf-8";
  }
  if ((filePath).endsWith(".css")) {
    return "text/css; charset=utf-8";
  }
  if ((filePath).endsWith(".js") || (filePath).endsWith(".mjs")) {
    return "application/javascript; charset=utf-8";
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
  if ((filePath).endsWith(".jpg") || (filePath).endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if ((filePath).endsWith(".txt")) {
    return "text/plain; charset=utf-8";
  }
  if ((filePath).endsWith(".wasm")) {
    return "application/wasm";
  }
  if ((filePath).endsWith(".woff2")) {
    return "font/woff2";
  }
  return "application/octet-stream";
};
