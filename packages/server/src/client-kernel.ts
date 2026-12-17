/**
 * Pure OCC retry, HTTP status classification, and attempt-budget kernel for `@lionlang/server` `LionClient`.
 */

/** Clamps optimistic concurrency retry limits to a non-negative integer floor. */
export const clampMaxOccRetries = (maxRetries: number): number =>
  maxRetries < 0 ? 0 : maxRetries;

/** Returns true iff an HTTP error represents an optimistic concurrency conflict (HTTP 409 or ConflictError tag). */
export const isOccConflictError = (status: number, isConflictTag: boolean): boolean =>
  (status === 409) || isConflictTag;

/** Returns true iff a failed commit attempt should be retried under the configured maxRetries ceiling. */
export const shouldRetryOccConflict = (status: number, isConflictTag: boolean, attempt: number, maxRetries: number): boolean =>
  isOccConflictError(status, isConflictTag) && (attempt >= 1) && (attempt <= clampMaxOccRetries(maxRetries));

/** Returns the total maximum attempts (initial attempt + retries) for a given maxRetries setting. */
export const totalOccAttemptsBudget = (maxRetries: number): number =>
  clampMaxOccRetries(maxRetries) + 1;
