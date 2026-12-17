/**
 * Typed HTTP, SSE, and DIS client SDK interfaces, method options, and wire
 * result types for `@lionlang/server` (`./client`).
 */

import type { ProgramSchemaMode, Val } from "@lionlang/core";

export type {
  BranchRef,
  CommitAuditReport,
  CommitDiff,
  CommitRecord,
  GcOptions,
  GcResult,
  GcRootPin,
  MergeResult,
} from "@lionlang/store/browser";
export type { CalmReport, MonotonicDeltaPayload } from "./session-helpers.ts";

export interface LionClientOptions {
  readonly authToken?: string;
  readonly baseUrl: string;
  readonly fetchFn?: FetchLike;
  /** Default max retries for `commitWithRetry` on 409 ConflictError (default 8). */
  readonly maxOccRetries?: number;
}

export interface LionCommitResult {
  readonly changed: boolean;
  readonly commitId: string;
  readonly deduplicated?: boolean;
  readonly merkleRoot: string;
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionCommitReceipt {
  readonly commitId: string;
  readonly found: true;
  readonly idempotencyKey: string;
  readonly merkleRoot: string;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionEvalResult {
  readonly complete?: boolean;
  readonly error?: string;
  readonly holes?: readonly unknown[];
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionEvalValResult {
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: Val;
}

export interface LionMerkleResult {
  readonly baseFactCount: number;
  readonly hash: string;
  readonly headCommitId: string | null;
  readonly merkleRoot: string;
  readonly revision: number;
  readonly ruleCount: number;
}

export interface LionWatchEvent {
  readonly added?: readonly unknown[];
  readonly answers?: readonly unknown[];
  readonly error?: string;
  readonly event: "delta" | "error" | "initial";
  readonly missedRevisions?: number;
  readonly removed?: readonly unknown[];
  readonly resumedFromRevision?: number;
  readonly revision?: number;
  readonly tag?: string;
}

export interface LionHealthResult {
  readonly mode: string;
  readonly ok: boolean;
  readonly revision: number;
}

export interface LionEvalOptions {
  readonly branch?: string;
  readonly incomplete?: boolean;
}

export interface LionCommitOptions {
  readonly branch?: string;
  readonly expectedParent?: string | null;
  readonly expectedRevision?: number;
  readonly idempotencyKey?: string;
  readonly message?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface LionCommitRetryOptions {
  readonly branch?: string;
  readonly maxRetries?: number;
  readonly message?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface LionBranchArgs {
  readonly action: "delete" | "fork" | "list" | "merge";
  readonly conflictStrategy?: "fail" | "ours" | "theirs";
  readonly from?: string;
  readonly keepBranch?: boolean;
  readonly name?: string;
  readonly target?: string;
}

export interface LionSchemaOptions {
  readonly mode?: ProgramSchemaMode;
}

export interface LionWatchOptions {
  readonly branch?: string;
  readonly lastEventId?: number | string;
  readonly signal?: AbortSignal;
}

export type FetchLike = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) => Promise<Response>;
