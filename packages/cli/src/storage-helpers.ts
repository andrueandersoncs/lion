/**
 * Shared object-key normalization and error conversion helpers for `@lionlang/cli` storage adapters.
 */

import { LogicError } from "@lionlang/core/errors/evaluation";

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
