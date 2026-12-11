/**
 * Shared object-key normalization and error conversion helpers for `@lionlang/cli` storage adapters.
 */

import { LogicError } from "@lionlang/core/errors";

const LEADING_SLASHES = /^\/+/;

/** Strips leading slashes from an object key and rejects path-traversal segments (`..`). */
export const normalizeObjectKey = (key: string): string => {
  const cleaned = key.replace(LEADING_SLASHES, "");
  for (const part of cleaned.split("/")) {
    if (part === "..") {
      throw new Error(
        `Invalid object key "${key}": path traversal is forbidden.`
      );
    }
  }
  return cleaned;
};

/** Extracts an error object's string `code` property if present. */
export const errorCode = (error: unknown): string | undefined => {
  if (
    typeof error === "object" &&
    error !== null &&
    Object.hasOwn(error, "code")
  ) {
    return String((error as { readonly code?: unknown }).code);
  }
  return undefined;
};

/** Wraps an unknown I/O or SQL error into a contextual LogicError. */
export const toLogicError = (context: string, error: unknown): LogicError => {
  const detail = error instanceof Error ? error.message : String(error);
  return new LogicError({ message: `${context}: ${detail}` });
};

/** Computes the exclusive lexicographic upper bound for a UTF-8/B-tree prefix range scan (skipping UTF-16 surrogates). */
export const nextLexPrefixBound = (prefix: string): string | undefined => {
  for (let i = prefix.length - 1; i >= 0; i -= 1) {
    const code = prefix.charCodeAt(i);
    if (code >= 0xd8_00 && code <= 0xdf_ff) {
      return undefined;
    }
    if (code < 0xff_ff) {
      const nextCode = code === 0xd7_ff ? 0xe0_00 : code + 1;
      return prefix.slice(0, i) + String.fromCharCode(nextCode);
    }
  }
  return undefined;
};
