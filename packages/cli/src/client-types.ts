// Generated from specs/cli/client-types.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Typed HTTP and SSE client SDK interfaces, method options, and wire result types extracted from packages/cli/src/client.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { ProgramSchemaMode } from "@lionlang/core/logic/json-schema";
import type { EmptyFilterDiagnostic, ForeignKeyEdge, JoinHop, OntologySearchHit } from "@lionlang/core/logic/ontology";
import type { ProllyRoot } from "@lionlang/core/logic/prolly";
import type { QuorumStatus } from "@lionlang/core/logic/quorum";
import type { OssieBundle } from "./ossie";

export interface LionClientOptions {
  readonly authToken?: string;
  readonly baseUrl: string;
  readonly fetchFn?: FetchLike;
  /** Default max retries for `commitWithRetry` on 409 ConflictError (default 8). */
  readonly maxOccRetries?: number;
  readonly tenantId?: string;
}

export interface LionCommitResult {
  readonly changed: boolean;
  readonly deduplicated?: boolean;
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionCommitReceipt {
  readonly found: true;
  readonly idempotencyKey: string;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionEvalResult {
  readonly diagnostics?: readonly EmptyFilterDiagnostic[];
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionProllyDiffItem {
  readonly beforeForm?: unknown;
  readonly confluent?: boolean;
  readonly form: unknown;
  readonly key: string;
  readonly kind: "define" | "fact" | "invariant" | "relation" | "rule" | "schema";
  readonly relation?: string;
}

export interface LionProllyDiffResult {
  readonly added: readonly LionProllyDiffItem[];
  readonly confluentAdded: number;
  readonly coordinatedAdded: number;
  readonly fetchedBlocks: number;
  readonly identical: boolean;
  readonly localRoot: ProllyRoot;
  readonly remoteRoot: ProllyRoot;
  readonly removed: readonly LionProllyDiffItem[];
  readonly revision: number;
  readonly roundTrips: number;
  readonly updated: readonly LionProllyDiffItem[];
}

export interface LionWatchEvent {
  readonly added?: readonly unknown[];
  readonly answers?: readonly unknown[];
  readonly error?: string;
  readonly event: "delta" | "error" | "initial";
  readonly removed?: readonly unknown[];
  readonly revision?: number;
  readonly tag?: string;
}

export interface LionHealthResult {
  readonly mode: string;
  readonly ok: boolean;
  readonly revision: number;
}

export interface LionCommitOptions {
  readonly branch?: string;
  readonly expectedRevision?: number;
  readonly idempotencyKey?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface LionCommitRetryOptions {
  readonly branch?: string;
  readonly maxRetries?: number;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface LionBranchArgs {
  readonly action: "delete" | "fork" | "list" | "merge";
  readonly name?: string;
  readonly requireBaseRevision?: boolean;
}

export interface LionSchemaOptions {
  readonly branch?: string;
  readonly mode?: ProgramSchemaMode;
  readonly strict?: boolean;
}

export interface LionDiffProllyOptions {
  readonly branch?: string;
  readonly peerBranch?: string;
  readonly peerUrl?: string;
  readonly targetBranch?: string;
}

export interface LionSearchOntologyOptions {
  readonly branch?: string;
  readonly limit?: number;
  readonly seenRelations?: readonly string[];
}

export interface LionSearchOntologyResult {
  readonly hits: readonly OntologySearchHit[];
  readonly query: string;
  readonly revision: number;
}

export interface LionDiscoverFksOptions {
  readonly branch?: string;
  readonly includeInferred?: boolean;
}

export interface LionDiscoverFksResult {
  readonly foreignKeys: readonly ForeignKeyEdge[];
  readonly revision: number;
}

export interface LionJoinPathResult {
  readonly found: boolean;
  readonly from: string;
  readonly path: readonly JoinHop[];
  readonly revision: number;
  readonly to: string;
}

export interface LionExportOssieOptions {
  readonly branch?: string;
  readonly includeInferred?: boolean;
  readonly modelName?: string;
}

export interface LionExportOssieResult {
  readonly files: OssieBundle;
  readonly format: "ossie";
  readonly revision: number;
}

export interface LionListThreadsFilter {
  readonly actor?: string;
  readonly instance?: string;
}

export interface LionMergeThreadOptions {
  readonly idempotencyKey?: string;
  readonly requireBaseRevision?: boolean;
}

export interface LionWatchOptions {
  readonly branch?: string;
  readonly signal?: AbortSignal;
}

export type FetchLike = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) => Promise<Response>;

export type LionQuorumStatus = | { readonly enabled: false }
  | (QuorumStatus & { readonly enabled: true });

export type LionAllocateThreadOptions = | { readonly actor?: string; readonly instance: string; readonly name?: string }
  | { readonly forkState?: boolean; readonly name?: string; readonly parentThreadId: string };

export type LionImportOssieInput = | Partial<OssieBundle>
  | { readonly mappingYaml?: string; readonly ontologyYaml?: string; readonly semanticModelYaml: string };
