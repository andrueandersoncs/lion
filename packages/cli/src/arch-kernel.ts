// Generated from specs/cli/arch-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure architecture-as-code, Reflexion classification, snippet-cap, share-link budget/allowlist, and canonical-formatting safety kernel for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyReflexionEdgeStatus detects every unmodeled static edge as divergent and every modeled static edge as convergent (proved: true, proof/valid?: true)
 * - [prove] isDeclarativeCommutativeHead never marks imperative forms (define, set!, begin, let) as reorderable (proved: true, proof/valid?: true)
 * - [prove] exceedsShareUrlBudget strictly enforces the 16384-byte URL fragment ceiling (proved: true, proof/valid?: true)
 * - [prove] isValidShareWord accepts canonical node/edge/change words and rejects XSS or arbitrary strings (proved: true, proof/valid?: true)
 * - [prove] effectiveSnippetCap is always at least 20 for every integer input (proved: true, proof/valid?: true)
 */

/** Current zero-server deflate-raw fragment payload schema version. */
export const SHARE_LINK_FORMAT: number = 1;

/** Safe URL-fragment byte budget (16 KiB) above which CLI falls back to --out <file>.html. */
export const SHARE_LINK_MAX_BYTES: number = 16_384;

/** Maximum verbatim snippet excerpt length rendered into PR Markdown reports. */
export const SNIPPET_MAX_CHARS: number = 120;

/** Returns true iff the base64url-encoded fragment payload exceeds the 16 KiB safe URL budget. */
export const exceedsShareUrlBudget = (encodedBytes: number): boolean =>
  encodedBytes > SHARE_LINK_MAX_BYTES;

/** Returns true iff a decoded zero-server fragment payload matches the supported format version. */
export const isShareableFormatVersion = (version: number): boolean =>
  version === SHARE_LINK_FORMAT;

/** Returns true iff a Lion form head is purely declarative and safe for canonical deterministic sorting in lion fmt (never reorders imperative define/set!/begin forms). */
export const isDeclarativeCommutativeHead = (head: string): boolean =>
  (head === "fact") || (head === "relation") || (head === "rule") || (head === "schema") || (head === "invariant");

/** Classifies an architectural edge under Murphy-Notkin-Sullivan Software Reflexion Models: convergent (modeled + in code), divergent (in code only — unmodeled rogue edge), absent (modeled only), or none. */
export const classifyReflexionEdgeStatus = (inModel: boolean, inStaticCode: boolean): string => {
  if (inModel && inStaticCode) {
    return "convergent";
  }
  if (!(inModel) && inStaticCode) {
    return "divergent";
  }
  if (inModel && !(inStaticCode)) {
    return "absent";
  }
  return "none";
};

/** Allowlist validator for enum fields (kind, presence, ch) in untrusted decoded zero-server URL-fragment payloads. */
export const isValidShareWord = (field: string, value: string): boolean => {
  if (field === "kind") {
    return (value === "actor") || (value === "service") || (value === "job") || (value === "store") || (value === "channel") || (value === "queue") || (value === "external") || (value === "library") || (value === "ui") || (value === "module") || (value === "package") || (value === "call") || (value === "read") || (value === "write") || (value === "publish") || (value === "consume") || (value === "import") || (value === "via");
  }
  if (field === "presence") {
    return (value === "built") || (value === "observed") || (value === "outside") || (value === "planned") || (value === "removed");
  }
  if (field === "ch") {
    return (value === "add") || (value === "del") || (value === "mod") || (value === "same");
  }
  return false;
};

/** Computes a safe positive snippet cap bounded to at least 20 characters and at most SNIPPET_MAX_CHARS when requested is non-positive. */
export const effectiveSnippetCap = (requested: number): number => {
  if (requested <= 0) {
    return SNIPPET_MAX_CHARS;
  }
  if (requested < 20) {
    return 20;
  }
  return requested;
};
