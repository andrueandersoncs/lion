// Generated from specs/cli/mcp-protocol.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure MCP protocol schemas, tool definitions, JSON-RPC types, consistency metadata helpers, and Prolly diff entry classification for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { DatabasePermissions, ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { JournalStore, ReadConsistency } from "@lionlang/core/logic/journal";
import type { ObjectStoreJournalStore } from "@lionlang/core/logic/object-store";
import type { QuorumStateStore } from "@lionlang/core/logic/quorum";
import { FACTS_SINCE_WRITTEN_TOOL } from "./citation-ingest.ts";

export interface JsonRpcRequest {
  readonly id?: number | string | null;
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface JsonRpcResponse {
  readonly error?: {
    readonly code: number;
    readonly data?: unknown;
    readonly message: string;
  };
  readonly id: number | string | null;
  readonly jsonrpc: "2.0";
  readonly result?: unknown;
}

export interface QuorumPeerConfig {
  readonly fetchFn?: typeof fetch;
  readonly nodeId: string;
  readonly peers: Readonly<Record<string, string>>;
  readonly stateStore?: QuorumStateStore;
}

export interface LionMcpOptions {
  /** Optional bearer token forwarded when syncing with authenticated peers. */
  readonly authToken?: string;
  /** Auto-compact the journal after every N committed revisions (0 disables). */
  readonly compactEvery?: number;
  readonly environment?: Record<string, unknown>;
  /** Coalesce concurrent main-branch commits within this window (ms) into one batched WAL write. */
  readonly groupCommitMs?: number;
  readonly limits?: ExecutionLimits;
  /** Optional object-store journal handle enabling GC and zero-copy cloning. */
  readonly objectStoreJournal?: ObjectStoreJournalStore;
  /** Optional operator-only secret required to authorize lion_memory_approve HITL approvals/rejections. */
  readonly operatorToken?: string;
  readonly permissions?: DatabasePermissions;
  /** Optional Raft-style quorum WAL consensus cluster configuration. */
  readonly quorum?: QuorumPeerConfig;
  /** When true, opens an SWMR read-only `ReadReplica` instead of a writer. */
  readonly replica?: boolean;
  /** Optional domain scope confining reads and ui:// resources via native db/filter isolation. */
  readonly scopeDomain?: string;
  /** Automatically spill any base relation with at least this many facts into an out-of-core `LsmSpine` (0 disables). */
  readonly spillThreshold?: number;
  readonly store?: JournalStore;
}

export interface ProllyDiffItem {
  readonly beforeForm?: unknown;
  readonly confluent?: boolean;
  readonly form: unknown;
  readonly key: string;
  readonly kind: "define" | "fact" | "invariant" | "relation" | "rule" | "schema";
  readonly relation?: string;
}

export interface ConsistencyOptionBag {
  readonly allowFallback?: boolean;
  readonly consistency?: ReadConsistency;
  readonly maxStalenessMs?: number;
  readonly minRevision?: number;
}

export interface WriterConsistencyOptionBag {
  readonly consistency?: ReadConsistency;
  readonly minRevision?: number;
}

export const PROTOCOL_VERSION: string = "2024-11-05";

export const TRAILING_SLASHES: RegExp = /\/+$/;

export const TOOL_DEFINITIONS: readonly Readonly<Record<string, unknown>>[] = [{"description":"Statically check and lint a Lion JSON program without running it; returns diagnostics and RFC 6902 auto-fix patches.","inputSchema":{"properties":{"applyFixes":{"description":"If true, also returns the patched program.","type":"boolean"},"program":{"description":"Lion JSON expression to validate."}},"required":["program"],"type":"object"},"name":"lion_check"}, {"description":"Evaluate a read-only Lion expression (query, find, why, proof/*, or assuming counterfactual) against the database or a named branch.","inputSchema":{"properties":{"allowFallback":{"description":"On a replica, fall back to last-known-good local state with diagnostics if strong sync fails.","type":"boolean"},"branch":{"description":"Optional branch name created with lion_branch.","type":"string"},"consistency":{"description":"Replica read consistency: 'strong' (sync before read) or 'eventual' (default).","enum":["eventual","strong"],"type":"string"},"maxStalenessMs":{"description":"Maximum acceptable replica staleness in ms before triggering sync.","type":"number"},"minRevision":{"description":"Minimum journal revision required on the serving replica.","type":"integer"},"program":{"description":"Lion JSON expression to evaluate read-only."},"scopeDomain":{"description":"Optional domain slug isolating read evaluation via Lion db/filter.","type":"string"}},"required":["program"],"type":"object"},"name":"lion_eval"}, {"description":"Atomically commit a Lion program (relation, schema, rule, fact, retract, invariant) to the journaled database with optional optimistic concurrency.","inputSchema":{"properties":{"branch":{"description":"Optional branch name to commit to instead of main.","type":"string"},"expectedRevision":{"description":"Optional revision check; fails with ConflictError if stale.","type":"integer"},"idempotencyKey":{"description":"Optional idempotency key: retries with the same program reuse the recorded receipt.","type":"string"},"meta":{"description":"Optional metadata attached to the journal entry.","type":"object"},"program":{"description":"Lion JSON program to commit."}},"required":["program"],"type":"object"},"name":"lion_commit"}, {"description":"Generate a Draft 2020-12 JSON Schema for valid Lion programs tailored to this database's declared relations, schemas, and library functions—ready for LLM grammar-constrained decoding.","inputSchema":{"properties":{"branch":{"type":"string"},"mode":{"description":"Program mode: 'full' (all forms), 'query' (read-only), or 'mutation' (database updates).","enum":["full","query","mutation"],"type":"string"},"strictCalls":{"description":"When true, forbids unknown call heads so every call must be a special form, library function, or declared relation/schema.","type":"boolean"}},"type":"object"},"name":"lion_schema"}, {"description":"Inspect the current database revision, relations, schemas, counts, active branches, and Draft 2020-12 JSON Schemas for constrained decoding.","inputSchema":{"properties":{"branch":{"type":"string"}},"type":"object"},"name":"lion_inspect"}, {"description":"Manage persistent copy-on-write branches: fork a branch from main, list branches, merge a branch into main, or delete a branch.","inputSchema":{"properties":{"action":{"enum":["fork","list","merge","delete"],"type":"string"},"name":{"type":"string"},"requireBaseRevision":{"description":"For merge: fail if main advanced since fork (default true).","type":"boolean"}},"required":["action"],"type":"object"},"name":"lion_branch"}, {"description":"Run static CALM monotonicity analysis on the database to partition coordination-free confluent relations from non-monotonic points of order.","inputSchema":{"properties":{"branch":{"type":"string"}},"type":"object"},"name":"lion_calm"}, {"description":"Synchronize state: extract or merge coordination-free CALM monotonic deltas, run O(diff) Prolly Merkle range-sync against a peer URL, or pull new WAL entries on a read replica.","inputSchema":{"properties":{"action":{"enum":["extract","merge","prolly","pull"],"type":"string"},"branch":{"type":"string"},"delta":{"description":"MonotonicDelta payload for action='merge'.","type":"object"},"peerUrl":{"description":"Remote Lion server base URL for action='prolly'.","type":"string"},"relations":{"description":"Optional subset of confluent relation names for extract.","items":{"type":"string"},"type":"array"}},"required":["action"],"type":"object"},"name":"lion_sync"}, {"description":"Search the database ontology (concepts, synonyms, columns, join paths) and/or full-text fact content over relations declaring `fulltext` columns.","inputSchema":{"properties":{"allowSpilled":{"description":"For content search: explicitly allow scanning out-of-core LsmSpine relations.","type":"boolean"},"branch":{"type":"string"},"limit":{"description":"Maximum number of hits to return.","type":"integer"},"query":{"description":"Concept, synonym, relation, column, or full-text search query.","type":"string"},"relation":{"description":"Optional relation name to restrict content search to (defaults to all relations declaring fulltext columns).","type":"string"},"scope":{"description":"Search scope: 'ontology' (default), 'content' (BM25/TF-IDF full-text fact search), or 'all'.","enum":["ontology","content","all"],"type":"string"},"seenRelations":{"description":"Optional list of already-inspected relations to compute shortest join paths from.","items":{"type":"string"},"type":"array"}},"required":["query"],"type":"object"},"name":"lion_search"}, {"description":"Introspect observed column types, nested JSON payload fields, numeric bounds, row counts, and optional cursor-paginated samples for one relation or all relations.","inputSchema":{"properties":{"branch":{"type":"string"},"cursor":{"description":"Zero-based pagination offset into the relation rows (default 0).","type":"integer"},"includeSamples":{"description":"If true, include sampled tuples in the response (defaults to false to avoid leaking PII).","type":"boolean"},"limit":{"description":"Maximum number of rows to sample per page (default 100).","type":"integer"},"relation":{"description":"Optional relation name to describe; omit to summarize all declared relations.","type":"string"}},"type":"object"},"name":"lion_describe"}, {"description":"Pre-flight answerability check: grades how well the database ontology covers a natural-language question or list of required concepts, listing missing concepts and join paths.","inputSchema":{"properties":{"branch":{"type":"string"},"concepts":{"description":"Explicit list of required domain concepts.","items":{"type":"string"},"type":"array"},"question":{"description":"Natural-language question to grade for coverage.","type":"string"}},"type":"object"},"name":"lion_answerable"}, {"description":"Compact the journal into a snapshot checkpoint and optionally garbage-collect unpinned obsolete WAL/manifest objects.","inputSchema":{"properties":{"dryRun":{"description":"If true with gc, compute GC candidates without deleting objects.","type":"boolean"},"gc":{"description":"If true, also run object-store garbage collection.","type":"boolean"},"graceMs":{"description":"Minimum age in ms before obsolete snapshot or WAL objects are eligible for GC.","type":"number"},"orphanGraceMs":{"description":"Minimum age in ms before orphan unreferenced objects are eligible for GC.","type":"number"}},"type":"object"},"name":"lion_compact"}, FACTS_SINCE_WRITTEN_TOOL];

/** Returns true iff any replica read consistency option is specified. */
export const hasConsistencyOptions = (options?: ConsistencyOptionBag): boolean => {
  if (options === undefined) {
    return false;
  }
  return (options.consistency !== undefined) || (options.maxStalenessMs !== undefined) || (options.minRevision !== undefined) || (options.allowFallback !== undefined);
};

/** Builds read consistency diagnostic metadata for a primary writer session. */
export const buildWriterConsistencyMeta = (revision: number, options?: WriterConsistencyOptionBag): Record<string, unknown> => {
  if (options === undefined) {
    return {  };
  }
  return { "consistency": (options.consistency ?? "strong"), "consistencyFallback": ((options.minRevision !== undefined) && (revision < options.minRevision)), "stalenessMs": 0 };
};

/** Classifies a canonical Prolly Merkle tree key prefix into its database artifact kind. */
export const prollyEntryKind = (key: string): "define" | "fact" | "invariant" | "relation" | "rule" | "schema" => {
  if (key.startsWith("4:fact:")) {
    return "fact";
  }
  if (key.startsWith("0:rel:")) {
    return "relation";
  }
  if (key.startsWith("1:schema:")) {
    return "schema";
  }
  if (key.startsWith("2:def:")) {
    return "define";
  }
  if (key.startsWith("3:rule:")) {
    return "rule";
  }
  return "invariant";
};

/** Returns the value when it is a string, otherwise undefined. */
export const optionalString = (value: unknown): string | undefined =>
  typeof (value) === "string" ? value : undefined;
