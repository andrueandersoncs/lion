// Generated from specs/cli/admission-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified HTTP error code mapping, unknown-outcome non-retryable safety invariant, and loopback host check for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] unknown outcome always forces retryable=false regardless of code or override (proved: true, proof/valid?: true)
 * - [prove] unknown_outcome is never retryable by default and maps to 504 (proved: true, proof/valid?: true)
 * - [prove] tag-to-code-to-tag round-trips across core semantic error tags (proved: true, proof/valid?: true)
 * - [prove] all error codes map to valid 4xx or 5xx HTTP status codes (proved: true, proof/valid?: true)
 * - [prove] isLoopbackHostNormalized accepts loopback addresses and rejects 0.0.0.0 and external hosts (proved: true, proof/valid?: true)
 */

const ERROR_STATUS_FOR_CODE_TABLE: Readonly<Record<string, number>> = {
  "bad_request": 400,
  "conflict": 409,
  "forbidden": 403,
  "internal_error": 500,
  "misdirected_request": 421,
  "not_found": 404,
  "overloaded": 429,
  "payload_too_large": 413,
  "rate_limited": 429,
  "service_unavailable": 503,
  "unauthorized": 401,
  "unknown_outcome": 504,
};

/** Maps a canonical API error code to its HTTP status code. */
export const errorStatusForCode = (code: string): number =>
  ERROR_STATUS_FOR_CODE_TABLE[code] ?? 400;

/** Returns whether an API error code is retryable by default. */
export const defaultRetryableForCode = (code: string): boolean =>
  (code === "conflict") || (code === "overloaded") || (code === "rate_limited") || (code === "service_unavailable");

/** Computes final retryable flag: unknown commit outcomes ALWAYS force retryable = false so clients never blindly retry ambiguous mutations. */
export const effectiveRetryable = (outcomeUnknown: boolean, hasOverride: boolean, overrideRetryable: boolean, code: string): boolean => {
  if (outcomeUnknown) {
    return false;
  }
  if (hasOverride) {
    return overrideRetryable;
  }
  return defaultRetryableForCode(code);
};

const DEFAULT_TAG_FOR_CODE_TABLE: Readonly<Record<string, string>> = {
  "conflict": "ConflictError",
  "forbidden": "PermissionError",
  "internal_error": "InternalError",
  "misdirected_request": "MisdirectedRequestError",
  "not_found": "NotFoundError",
  "overloaded": "ResourceLimitError",
  "payload_too_large": "PayloadTooLargeError",
  "rate_limited": "ResourceLimitError",
  "service_unavailable": "ServiceUnavailableError",
  "unauthorized": "UnauthorizedError",
  "unknown_outcome": "UnknownOutcomeError",
};

/** Maps a canonical API error code to its default Lion error tag. */
export const defaultTagForCode = (code: string): string =>
  DEFAULT_TAG_FOR_CODE_TABLE[code] ?? "BadRequestError";

const MAP_TAG_TO_ERROR_CODE_TABLE: Readonly<Record<string, string>> = {
  "ConflictError": "conflict",
  "MisdirectedRequestError": "misdirected_request",
  "NotFoundError": "not_found",
  "OverloadedError": "overloaded",
  "PayloadTooLargeError": "payload_too_large",
  "PermissionError": "forbidden",
  "ResourceLimitError": "rate_limited",
  "ServiceUnavailableError": "service_unavailable",
  "UnauthorizedError": "unauthorized",
  "UnknownOutcomeError": "unknown_outcome",
};

/** Maps a Lion runtime error tag to its canonical API error code. */
export const mapTagToErrorCode = (tag: string): string =>
  MAP_TAG_TO_ERROR_CODE_TABLE[tag] ?? "bad_request";

/** Returns true iff a trimmed lowercased host string is a loopback address. */
export const isLoopbackHostNormalized = (normalizedHost: string): boolean =>
  (normalizedHost === "127.0.0.1") || (normalizedHost === "localhost") || (normalizedHost === "::1") || (normalizedHost === "[::1]");
