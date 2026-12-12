// Generated from specs/ui/share-contract-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single-source verified cross-runtime contract for zero-server #deflate-raw share fragments (format version, 16 KiB URL budget, and strict enum allowlist shared by @lionlang/cli, @lionlang/ui, and the compiled static viewer).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isShareableFormatVersion agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] exceedsShareUrlBudget strictly enforces the 16384-byte URL fragment ceiling (proved: true, proof/valid?: true)
 * - [prove] exceedsShareUrlBudget accepts all byte lengths at or below 16384 (proved: true, proof/valid?: true)
 * - [prove] isShareableFormatVersion accepts only SHARE_LINK_FORMAT (1) (proved: true, proof/valid?: true)
 * - [prove] isValidShareWord accepts canonical words and rejects XSS payloads or unknown fields (proved: true, proof/valid?: true)
 */

export const SHARE_LINK_FORMAT: number = 1;

export const SHARE_LINK_MAX_BYTES: number = 16_384;

/** Returns true iff a compressed base64url URL-fragment payload exceeds the 16 KiB cross-browser URL budget. */
export const exceedsShareUrlBudget = (encodedBytes: number): boolean =>
  encodedBytes > SHARE_LINK_MAX_BYTES;

/** Returns true iff a decoded URL-fragment payload format version is supported by the zero-server viewer. */
export const isShareableFormatVersion = (version: number): boolean =>
  version === SHARE_LINK_FORMAT;

/** Canonical allowlist validator for enum fields (kind, presence, ch) in untrusted decoded zero-server URL-fragment payloads. */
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
