/**
 * Shared key normalization, error code extraction, and lexicographic prefix
 * bound helpers for `@lionlang/store` adapters.
 */

export { normalizeObjectKey, toStoreError } from "./object-store.ts";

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
