/**
 * First-class Model Context Protocol (MCP) JSON-RPC 2.0 server for Lion.
 *
 * Exposes a sandboxed, journaled Lion logic database (writer or SWMR read
 * replica) to AI agents over stdio (`lion mcp`) or HTTP (`POST /v1/mcp` in
 * `lion serve`) with tools for:
 * - `lion_check`: static analysis, Lion lints, and RFC 6902 auto-fix patches
 * - `lion_eval`: read-only expression, query, `find`, `why`, `proof/*`, and `assuming`
 * - `lion_commit`: atomic WAL-backed mutation with optional `expectedRevision` OCC
 * - `lion_inspect`: ontology, counts, revision, and Draft 2020-12 JSON Schemas
 * - `lion_branch`: persistent copy-on-write branching (`fork`, `eval`, `commit`, `merge`)
 * - `lion_calm`: static CALM monotonicity analysis (confluent vs. coordinated relations)
 * - `lion_sync`: coordination-free monotonic delta extract/merge and SWMR replica pull
 * - `lion_compact`: checkpoint compaction and optional object-store garbage collection
 */
import { createInterface } from "node:readline";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  applyJsonPatches,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { lint } from "@lionlang/core/analysis/lint";
import { LogicError, PermissionError } from "@lionlang/core/errors/evaluation";
import { runWithMetrics } from "@lionlang/core/evaluation/evaluate";
import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation/sandbox";
import { countBaseFacts } from "@lionlang/core/evaluation/sandbox";
import { decodeWire, encodeWire } from "@lionlang/core/evaluation/wire";
import {
  analyzeCalm,
  extractMonotonicDelta,
  type MonotonicDelta,
} from "@lionlang/core/logic/calm";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import {
  type DescribeRelationOptions,
  describeRelation,
  type SearchRelationOptions,
  searchRelation,
} from "@lionlang/core/logic/fts";
import {
  type Branch,
  type JournaledDatabase,
  type JournalStore,
  MemoryJournalStore,
  openJournal,
  openReadReplica,
  type ReadConsistency,
  type ReadReplica,
} from "@lionlang/core/logic/journal";
import {
  databaseToJsonSchema,
  lionProgramJsonSchema,
  type ProgramSchemaMode,
} from "@lionlang/core/logic/json-schema";
import type {
  GcOptions,
  ObjectStoreJournalStore,
} from "@lionlang/core/logic/object-store";
import {
  checkAnswerable,
  discoverForeignKeys,
  findJoinPath,
  probeEmptyQuery,
  searchOntology,
} from "@lionlang/core/logic/ontology";
import {
  extractProllyDeltaFacts,
  MemoryBlockStore,
  type ProllyBlockFetcher,
  type ProllyDiff,
  type ProllyNode,
  type ProllyRoot,
  syncProllyTrees,
} from "@lionlang/core/logic/prolly";
import {
  type AppendEntriesRequest,
  type AppendEntriesResponse,
  type InstallSnapshotRequest,
  type InstallSnapshotResponse,
  ObjectStoreQuorumStateStore,
  type QuorumCompactResult,
  QuorumNode,
  type QuorumStateStore,
  type QuorumTransport,
  type VoteRequest,
  type VoteResponse,
} from "@lionlang/core/logic/quorum";
import {
  type ActPreview,
  previewActs as previewActsInJournal,
} from "@lionlang/core/logic/reconcile";
import { spillRelation } from "@lionlang/core/logic/spine";
import { safeStdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Cause, Effect, Exit } from "effect";
import {
  computeFactsSinceWritten,
  FACTS_SINCE_WRITTEN_TOOL,
  type FactsSinceWrittenResult,
  type ParsedFactsSinceWrittenArgs,
  parseFactsSinceWrittenArgs,
} from "./citation-ingest.ts";
import {
  exportOssieBundle,
  importOssieBundle,
  type OssieBundle,
} from "./ossie";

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
  readonly permissions?: DatabasePermissions;
  /** Optional Raft-style quorum WAL consensus cluster configuration. */
  readonly quorum?: QuorumPeerConfig;
  /** When true, opens an SWMR read-only `ReadReplica` instead of a writer. */
  readonly replica?: boolean;
  /** Automatically spill any base relation with at least this many facts into an out-of-core `LsmSpine` (0 disables). */
  readonly spillThreshold?: number;
  readonly store?: JournalStore;
}

const hasConsistencyOptions = (options?: {
  readonly allowFallback?: boolean;
  readonly consistency?: ReadConsistency;
  readonly maxStalenessMs?: number;
  readonly minRevision?: number;
}): boolean =>
  options !== undefined &&
  (options.consistency !== undefined ||
    options.maxStalenessMs !== undefined ||
    options.minRevision !== undefined ||
    options.allowFallback !== undefined);

const buildWriterConsistencyMeta = (
  revision: number,
  options?: {
    readonly consistency?: ReadConsistency;
    readonly minRevision?: number;
  }
): Record<string, unknown> =>
  options === undefined
    ? {}
    : {
        consistency: options.consistency ?? "strong",
        consistencyFallback:
          options.minRevision !== undefined && revision < options.minRevision,
        stalenessMs: 0,
      };
const PROTOCOL_VERSION = "2024-11-05";
const TRAILING_SLASHES = /\/+$/;

const TOOL_DEFINITIONS = [
  {
    description:
      "Statically check and lint a Lion JSON program without running it; returns diagnostics and RFC 6902 auto-fix patches.",
    inputSchema: {
      properties: {
        applyFixes: {
          description: "If true, also returns the patched program.",
          type: "boolean",
        },
        program: { description: "Lion JSON expression to validate." },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_check",
  },
  {
    description:
      "Evaluate a read-only Lion expression (query, find, why, proof/*, or assuming counterfactual) against the database or a named branch.",
    inputSchema: {
      properties: {
        allowFallback: {
          description:
            "On a replica, fall back to last-known-good local state with diagnostics if strong sync fails.",
          type: "boolean",
        },
        branch: {
          description: "Optional branch name created with lion_branch.",
          type: "string",
        },
        consistency: {
          description:
            "Replica read consistency: 'strong' (sync before read) or 'eventual' (default).",
          enum: ["eventual", "strong"],
          type: "string",
        },
        maxStalenessMs: {
          description:
            "Maximum acceptable replica staleness in ms before triggering sync.",
          type: "number",
        },
        minRevision: {
          description:
            "Minimum journal revision required on the serving replica.",
          type: "integer",
        },
        program: { description: "Lion JSON expression to evaluate read-only." },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_eval",
  },
  {
    description:
      "Atomically commit a Lion program (relation, schema, rule, fact, retract, invariant) to the journaled database with optional optimistic concurrency.",
    inputSchema: {
      properties: {
        branch: {
          description: "Optional branch name to commit to instead of main.",
          type: "string",
        },
        expectedRevision: {
          description:
            "Optional revision check; fails with ConflictError if stale.",
          type: "integer",
        },
        idempotencyKey: {
          description:
            "Optional idempotency key: retries with the same program reuse the recorded receipt.",
          type: "string",
        },
        meta: {
          description: "Optional metadata attached to the journal entry.",
          type: "object",
        },
        program: { description: "Lion JSON program to commit." },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_commit",
  },
  {
    description:
      "Generate a Draft 2020-12 JSON Schema for valid Lion programs tailored to this database's declared relations, schemas, and library functions—ready for LLM grammar-constrained decoding.",
    inputSchema: {
      properties: {
        branch: { type: "string" },
        mode: {
          description:
            "Program mode: 'full' (all forms), 'query' (read-only), or 'mutation' (database updates).",
          enum: ["full", "query", "mutation"],
          type: "string",
        },
        strictCalls: {
          description:
            "When true, forbids unknown call heads so every call must be a special form, library function, or declared relation/schema.",
          type: "boolean",
        },
      },
      type: "object",
    },
    name: "lion_schema",
  },
  {
    description:
      "Inspect the current database revision, relations, schemas, counts, active branches, and Draft 2020-12 JSON Schemas for constrained decoding.",
    inputSchema: {
      properties: {
        branch: { type: "string" },
      },
      type: "object",
    },
    name: "lion_inspect",
  },
  {
    description:
      "Manage persistent copy-on-write branches: fork a branch from main, list branches, merge a branch into main, or delete a branch.",
    inputSchema: {
      properties: {
        action: { enum: ["fork", "list", "merge", "delete"], type: "string" },
        name: { type: "string" },
        requireBaseRevision: {
          description:
            "For merge: fail if main advanced since fork (default true).",
          type: "boolean",
        },
      },
      required: ["action"],
      type: "object",
    },
    name: "lion_branch",
  },
  {
    description:
      "Run static CALM monotonicity analysis on the database to partition coordination-free confluent relations from non-monotonic points of order.",
    inputSchema: {
      properties: {
        branch: { type: "string" },
      },
      type: "object",
    },
    name: "lion_calm",
  },
  {
    description:
      "Synchronize state: extract or merge coordination-free CALM monotonic deltas, run O(diff) Prolly Merkle range-sync against a peer URL, or pull new WAL entries on a read replica.",
    inputSchema: {
      properties: {
        action: {
          enum: ["extract", "merge", "prolly", "pull"],
          type: "string",
        },
        branch: { type: "string" },
        delta: {
          description: "MonotonicDelta payload for action='merge'.",
          type: "object",
        },
        peerUrl: {
          description: "Remote Lion server base URL for action='prolly'.",
          type: "string",
        },
        relations: {
          description:
            "Optional subset of confluent relation names for extract.",
          items: { type: "string" },
          type: "array",
        },
      },
      required: ["action"],
      type: "object",
    },
    name: "lion_sync",
  },
  {
    description:
      "Search the database ontology (concepts, synonyms, columns, join paths) and/or full-text fact content over relations declaring `fulltext` columns.",
    inputSchema: {
      properties: {
        allowSpilled: {
          description:
            "For content search: explicitly allow scanning out-of-core LsmSpine relations.",
          type: "boolean",
        },
        branch: { type: "string" },
        limit: {
          description: "Maximum number of hits to return.",
          type: "integer",
        },
        query: {
          description:
            "Concept, synonym, relation, column, or full-text search query.",
          type: "string",
        },
        relation: {
          description:
            "Optional relation name to restrict content search to (defaults to all relations declaring fulltext columns).",
          type: "string",
        },
        scope: {
          description:
            "Search scope: 'ontology' (default), 'content' (BM25/TF-IDF full-text fact search), or 'all'.",
          enum: ["ontology", "content", "all"],
          type: "string",
        },
        seenRelations: {
          description:
            "Optional list of already-inspected relations to compute shortest join paths from.",
          items: { type: "string" },
          type: "array",
        },
      },
      required: ["query"],
      type: "object",
    },
    name: "lion_search",
  },
  {
    description:
      "Introspect observed column types, nested JSON payload fields, numeric bounds, row counts, and optional cursor-paginated samples for one relation or all relations.",
    inputSchema: {
      properties: {
        branch: { type: "string" },
        cursor: {
          description:
            "Zero-based pagination offset into the relation rows (default 0).",
          type: "integer",
        },
        includeSamples: {
          description:
            "If true, include sampled tuples in the response (defaults to false to avoid leaking PII).",
          type: "boolean",
        },
        limit: {
          description:
            "Maximum number of rows to sample per page (default 100).",
          type: "integer",
        },
        relation: {
          description:
            "Optional relation name to describe; omit to summarize all declared relations.",
          type: "string",
        },
      },
      type: "object",
    },
    name: "lion_describe",
  },
  {
    description:
      "Pre-flight answerability check: grades how well the database ontology covers a natural-language question or list of required concepts, listing missing concepts and join paths.",
    inputSchema: {
      properties: {
        branch: { type: "string" },
        concepts: {
          description: "Explicit list of required domain concepts.",
          items: { type: "string" },
          type: "array",
        },
        question: {
          description: "Natural-language question to grade for coverage.",
          type: "string",
        },
      },
      type: "object",
    },
    name: "lion_answerable",
  },
  {
    description:
      "Compact the journal into a snapshot checkpoint and optionally garbage-collect unpinned obsolete WAL/manifest objects.",
    inputSchema: {
      properties: {
        gc: {
          description: "If true, also run object-store garbage collection.",
          type: "boolean",
        },
      },
      type: "object",
    },
    name: "lion_compact",
  },
  FACTS_SINCE_WRITTEN_TOOL,
] as const;

export const extractErrorInfo = (
  cause: Cause.Cause<unknown>
): { readonly message: string; readonly tag: string } => {
  const err = Cause.squash(cause);
  if (err instanceof Error) {
    const tag = (err as { readonly _tag?: string })._tag ?? err.name;
    return { message: err.message, tag };
  }
  return { message: String(err), tag: "Error" };
};

const replicaWriteError = (action: string) =>
  new PermissionError({
    action,
    message: `Action "${action}" is not allowed on a read-only SWMR replica.`,
  });

interface QueuedCommit {
  readonly options: {
    readonly expectedRevision?: number;
    readonly idempotencyKey?: string;
    readonly meta?: Readonly<Record<string, unknown>>;
  };
  readonly program: unknown;
  readonly reject: (err: unknown) => void;
  readonly resolve: (res: Record<string, unknown>) => void;
}

const createHttpQuorumTransport = (
  peers: Readonly<Record<string, string>>,
  authToken: string | undefined,
  fetchFn: typeof fetch = globalThis.fetch
): QuorumTransport => {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(authToken === undefined
      ? {}
      : { authorization: `Bearer ${authToken}` }),
  };
  const postJson = <T>(
    peerId: string,
    path: string,
    body: unknown
  ): Effect.Effect<T | undefined> => {
    const rawUrl = peers[peerId];
    if (rawUrl === undefined) {
      return Effect.succeed(undefined);
    }
    const url = `${rawUrl.replace(TRAILING_SLASHES, "")}${path}`;
    return Effect.tryPromise({
      catch: () => undefined,
      try: async () => {
        const res = await fetchFn(url, {
          body: JSON.stringify(body),
          headers,
          method: "POST",
        });
        if (!res.ok) {
          return undefined;
        }
        return (await res.json()) as T;
      },
    }).pipe(Effect.catch(() => Effect.succeed(undefined)));
  };
  return {
    appendEntries: (peerId, request) =>
      postJson<AppendEntriesResponse>(peerId, "/v1/quorum/append", request),
    installSnapshot: (peerId, request) =>
      postJson<InstallSnapshotResponse>(peerId, "/v1/quorum/snapshot", request),
    requestVote: (peerId, request) =>
      postJson<VoteResponse>(peerId, "/v1/quorum/vote", request),
  };
};

interface ProllyDiffItem {
  readonly beforeForm?: unknown;
  readonly confluent?: boolean;
  readonly form: unknown;
  readonly key: string;
  readonly kind:
    | "define"
    | "fact"
    | "invariant"
    | "relation"
    | "rule"
    | "schema";
  readonly relation?: string;
}

const prollyEntryKind = (
  key: string
): "define" | "fact" | "invariant" | "relation" | "rule" | "schema" => {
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

const parseDiffValue = (raw: string): Effect.Effect<unknown, unknown> =>
  Effect.gen(function* () {
    const parsed = JSON.parse(raw) as unknown;
    return yield* decodeWire(parsed);
  });

const buildDiffItem = (
  key: string,
  value: string,
  confluentSet: ReadonlySet<string>,
  beforeValue?: string
): Effect.Effect<ProllyDiffItem, unknown> =>
  Effect.gen(function* () {
    const kind = prollyEntryKind(key);
    const form = yield* parseDiffValue(value);
    const beforeForm =
      beforeValue === undefined
        ? undefined
        : yield* parseDiffValue(beforeValue);
    const relation =
      kind === "fact" && Array.isArray(form) && typeof form[0] === "string"
        ? form[0]
        : undefined;
    return {
      ...(beforeForm === undefined ? {} : { beforeForm }),
      ...(relation === undefined
        ? {}
        : { confluent: confluentSet.has(relation), relation }),
      form,
      key,
      kind,
    };
  });

const summarizeProllyDiff = (
  diff: ProllyDiff,
  confluentSet: ReadonlySet<string>
): Effect.Effect<
  {
    readonly added: readonly ProllyDiffItem[];
    readonly confluentAdded: number;
    readonly coordinatedAdded: number;
    readonly removed: readonly ProllyDiffItem[];
    readonly updated: readonly ProllyDiffItem[];
  },
  unknown
> =>
  Effect.gen(function* () {
    const added: ProllyDiffItem[] = [];
    const removed: ProllyDiffItem[] = [];
    const updated: ProllyDiffItem[] = [];
    let confluentAdded = 0;
    let coordinatedAdded = 0;

    for (const entry of diff.added) {
      const item = yield* buildDiffItem(entry.key, entry.value, confluentSet);
      added.push(item);
      if (item.kind === "fact") {
        if (item.confluent) {
          confluentAdded += 1;
        } else {
          coordinatedAdded += 1;
        }
      }
    }
    for (const entry of diff.removed) {
      removed.push(yield* buildDiffItem(entry.key, entry.value, confluentSet));
    }
    for (const entry of diff.updated) {
      const item = yield* buildDiffItem(
        entry.key,
        entry.after,
        confluentSet,
        entry.before
      );
      updated.push(item);
      if (item.kind === "fact") {
        if (item.confluent) {
          confluentAdded += 1;
        } else {
          coordinatedAdded += 1;
        }
      }
    }
    return { added, confluentAdded, coordinatedAdded, removed, updated };
  });

/** Stateful sandboxed Lion session shared by both MCP and HTTP servers. */
const openSessionQuorumNode = (
  journal: JournaledDatabase,
  options: LionMcpOptions
): Effect.Effect<QuorumNode | undefined, unknown> => {
  if (options.quorum === undefined) {
    return Effect.succeed(undefined);
  }
  const stateStore =
    options.quorum.stateStore ??
    (options.objectStoreJournal === undefined
      ? undefined
      : new ObjectStoreQuorumStateStore(
          options.objectStoreJournal.objectStore,
          options.quorum.nodeId,
          `${options.objectStoreJournal.prefix}/quorum`
        ));
  return QuorumNode.open({
    journal,
    nodeId: options.quorum.nodeId,
    peers: Object.keys(options.quorum.peers),
    ...(stateStore === undefined ? {} : { stateStore }),
    transport: createHttpQuorumTransport(
      options.quorum.peers,
      options.authToken,
      options.quorum.fetchFn
    ),
  });
};

export class LionRuntimeSession {
  readonly authToken: string | undefined;
  readonly branches = new Map<string, Branch>();
  readonly compactEvery: number;
  readonly environment: Record<string, unknown>;
  readonly groupCommitMs: number;
  readonly journal: JournaledDatabase | undefined;
  readonly limits: ExecutionLimits | undefined;
  readonly mode: "replica" | "writer";
  readonly objectStoreJournal: ObjectStoreJournalStore | undefined;
  readonly permissions: DatabasePermissions | undefined;
  readonly quorumNode: QuorumNode | undefined;
  readonly replica: ReadReplica | undefined;
  readonly spillThreshold: number;
  private lastCompactRevision: number;
  private readonly pendingGroup: QueuedCommit[] = [];
  private groupTimer: ReturnType<typeof setTimeout> | undefined;

  private constructor(params: {
    readonly authToken?: string;
    readonly compactEvery?: number;
    readonly environment: Record<string, unknown>;
    readonly groupCommitMs?: number;
    readonly journal?: JournaledDatabase;
    readonly limits?: ExecutionLimits;
    readonly objectStoreJournal?: ObjectStoreJournalStore;
    readonly permissions?: DatabasePermissions;
    readonly quorum?: QuorumPeerConfig;
    readonly quorumNode?: QuorumNode;
    readonly replica?: ReadReplica;
    readonly spillThreshold?: number;
  }) {
    this.authToken = params.authToken;
    this.compactEvery = Math.max(0, params.compactEvery ?? 0);
    this.environment = params.environment;
    this.groupCommitMs = Math.max(0, params.groupCommitMs ?? 0);
    this.journal = params.journal;
    this.replica = params.replica;
    this.mode = params.replica === undefined ? "writer" : "replica";
    this.limits = params.limits;
    this.permissions = params.permissions;
    this.objectStoreJournal = params.objectStoreJournal;
    this.spillThreshold = Math.max(0, params.spillThreshold ?? 0);
    this.lastCompactRevision = params.journal?.revision ?? 0;
    this.quorumNode =
      params.quorumNode ??
      (params.quorum !== undefined && params.journal !== undefined
        ? new QuorumNode({
            journal: params.journal,
            nodeId: params.quorum.nodeId,
            peers: Object.keys(params.quorum.peers),
            ...(params.quorum.stateStore === undefined
              ? {}
              : { stateStore: params.quorum.stateStore }),
            transport: createHttpQuorumTransport(
              params.quorum.peers,
              params.authToken,
              params.quorum.fetchFn
            ),
          })
        : undefined);
  }

  get revision(): number {
    return this.replica?.revision ?? this.journal?.revision ?? 0;
  }

  get database(): LogicDatabase {
    const db = this.replica?.database ?? this.journal?.database;
    if (db === undefined) {
      throw new Error("Session has no backing database.");
    }
    return db;
  }

  static create(
    options: LionMcpOptions = {}
  ): Effect.Effect<LionRuntimeSession, unknown> {
    const environment = options.environment ?? { ...safeStdlib };
    const store =
      options.store ?? options.objectStoreJournal ?? new MemoryJournalStore();
    if (options.replica) {
      return Effect.map(
        openReadReplica(store, environment),
        (replica) =>
          new LionRuntimeSession({
            environment,
            ...(options.limits === undefined ? {} : { limits: options.limits }),
            ...(options.objectStoreJournal === undefined
              ? {}
              : { objectStoreJournal: options.objectStoreJournal }),
            permissions: { readOnly: true },
            replica,
          })
      );
    }
    return Effect.gen(function* () {
      const journal = yield* openJournal(store, environment);
      const quorumNode = yield* openSessionQuorumNode(journal, options);
      return new LionRuntimeSession({
        ...(options.authToken === undefined
          ? {}
          : { authToken: options.authToken }),
        ...(options.compactEvery === undefined
          ? {}
          : { compactEvery: options.compactEvery }),
        environment,
        ...(options.groupCommitMs === undefined
          ? {}
          : { groupCommitMs: options.groupCommitMs }),
        journal,
        ...(options.limits === undefined ? {} : { limits: options.limits }),
        ...(options.objectStoreJournal === undefined
          ? {}
          : { objectStoreJournal: options.objectStoreJournal }),
        ...(options.permissions === undefined
          ? {}
          : { permissions: options.permissions }),
        ...(options.quorum === undefined ? {} : { quorum: options.quorum }),
        ...(quorumNode === undefined ? {} : { quorumNode }),
        ...(options.spillThreshold === undefined
          ? {}
          : { spillThreshold: options.spillThreshold }),
      });
    });
  }

  resolveJournal(branchName?: string): JournaledDatabase | undefined {
    if (branchName === undefined) {
      return this.journal;
    }
    return this.branches.get(branchName)?.journal;
  }

  resolveReadable(
    branchName?: string
  ): JournaledDatabase | ReadReplica | undefined {
    if (branchName === undefined) {
      return this.replica ?? this.journal;
    }
    return this.branches.get(branchName)?.journal;
  }

  check(
    program: unknown,
    applyFixes = false
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const decoded = yield* decodeWire(program);
      const db = self.database;
      const env: Record<string, unknown> = {
        ...self.environment,
        ...Object.fromEntries([...db.relations.keys()].map((k) => [k, null])),
        ...Object.fromEntries([...db.schemas.keys()].map((k) => [k, null])),
      };
      const tree = analyze(decoded as LionExpressionType, env);
      const diagnostics = flattenAnalysis(tree)
        .filter((n) => n.diagnostic !== undefined || n.warning !== undefined)
        .map((n) => ({
          at: n.pointer,
          ...(n.diagnostic === undefined ? {} : { error: n.diagnostic }),
          ...(n.warning === undefined ? {} : { warning: n.warning }),
        }));
      const declared = [...db.relations.keys()];
      const lints = yield* lint(decoded, declared, db);
      const fixes = yield* suggestFixes(decoded, {
        declared,
        environment: env,
      });
      const ok = diagnostics.every((d) => d.error === undefined);
      const patched = applyFixes
        ? applyJsonPatches(
            decoded,
            fixes.flatMap((f) => f.patch)
          )
        : undefined;
      return {
        diagnostics,
        fixes,
        lints,
        ok,
        ...(patched === undefined ? {} : { patched }),
      };
    });
  }

  private evalOnReplica(
    replica: ReadReplica,
    decoded: unknown,
    options: {
      readonly allowFallback?: boolean;
      readonly consistency?: ReadConsistency;
      readonly maxStalenessMs?: number;
      readonly minRevision?: number;
    }
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      let capturedMetrics: unknown;
      const result = yield* replica.readWithConsistency(decoded, {
        ...(options.allowFallback === undefined
          ? {}
          : { allowFallback: options.allowFallback }),
        ...(options.consistency === undefined
          ? {}
          : { consistency: options.consistency }),
        ...(self.limits === undefined ? {} : { limits: self.limits }),
        ...(options.maxStalenessMs === undefined
          ? {}
          : { maxStalenessMs: options.maxStalenessMs }),
        ...(options.minRevision === undefined
          ? {}
          : { minRevision: options.minRevision }),
        onMetrics: (m) => {
          capturedMetrics = m;
        },
      });
      const diagnostics =
        Array.isArray(result.value) && result.value.length === 0
          ? probeEmptyQuery(replica.database, decoded)
          : [];
      return {
        consistency: result.consistency,
        consistencyFallback: result.consistencyFallback,
        ...(diagnostics.length === 0 ? {} : { diagnostics }),
        ...(result.fallbackReason === undefined
          ? {}
          : { fallbackReason: result.fallbackReason }),
        ...(capturedMetrics === undefined ? {} : { metrics: capturedMetrics }),
        revision: result.revision,
        stalenessMs: result.stalenessMs,
        value: result.value,
      };
    });
  }

  evalReadOnly(
    program: unknown,
    branchName?: string,
    options?: {
      readonly allowFallback?: boolean;
      readonly consistency?: ReadConsistency;
      readonly maxStalenessMs?: number;
      readonly minRevision?: number;
    }
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const target = self.resolveReadable(branchName);
      if (target === undefined) {
        return yield* Effect.fail(new Error(`Unknown branch "${branchName}".`));
      }
      const decoded = yield* decodeWire(program);
      const hasConsistency = hasConsistencyOptions(options);
      if (
        self.replica !== undefined &&
        branchName === undefined &&
        hasConsistency &&
        options !== undefined
      ) {
        return yield* self.evalOnReplica(self.replica, decoded, options);
      }
      if (
        options?.minRevision !== undefined &&
        target.revision < options.minRevision &&
        options.allowFallback !== true
      ) {
        return yield* Effect.fail(
          new LogicError({
            message: `Replica revision ${target.revision} is behind requested minRevision ${options.minRevision}.`,
          })
        );
      }
      const { metrics, value } = yield* runWithMetrics(
        decoded,
        self.environment,
        {
          database: target.database,
          ...(self.limits === undefined ? {} : { limits: self.limits }),
          permissions: { readOnly: true },
        }
      );
      const diagnostics =
        Array.isArray(value) && value.length === 0
          ? probeEmptyQuery(target.database, decoded)
          : [];
      return {
        ...(hasConsistency
          ? buildWriterConsistencyMeta(target.revision, options)
          : {}),
        ...(diagnostics.length === 0 ? {} : { diagnostics }),
        metrics,
        revision: target.revision,
        value,
      };
    });
  }

  private maybeAutoCompact(): Effect.Effect<void, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.journal === undefined) {
        return;
      }
      if (self.spillThreshold > 0) {
        const db = self.journal.database;
        const backing =
          self.objectStoreJournal?.blockStore ?? new MemoryBlockStore();
        for (const [name, rows] of db.facts) {
          if (!db.spines.has(name) && rows.size >= self.spillThreshold) {
            yield* spillRelation(db, name, backing);
          }
        }
      }
      if (
        self.compactEvery > 0 &&
        self.journal.revision - self.lastCompactRevision >= self.compactEvery
      ) {
        const cp = yield* self.journal.compact();
        self.lastCompactRevision = cp.revision;
      }
    });
  }

  private flushGroupCommits(): void {
    this.groupTimer = undefined;
    const batch = this.pendingGroup.splice(0, this.pendingGroup.length);
    const journal = this.journal;
    if (batch.length === 0 || journal === undefined) {
      return;
    }
    const items = batch.map((entry) => ({
      options: {
        ...(entry.options.expectedRevision === undefined
          ? {}
          : { expectedRevision: entry.options.expectedRevision }),
        ...(entry.options.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: entry.options.idempotencyKey }),
        ...(this.limits === undefined ? {} : { limits: this.limits }),
        ...(entry.options.meta === undefined
          ? {}
          : { meta: entry.options.meta }),
        ...(this.permissions === undefined
          ? {}
          : { permissions: this.permissions }),
      },
      program: entry.program,
    }));
    Effect.runPromise(
      journal.commitBatch(items).pipe(Effect.tap(() => this.maybeAutoCompact()))
    ).then(
      (exits) => {
        for (let i = 0; i < batch.length; i += 1) {
          const item = batch[i];
          const exit = exits[i];
          if (item === undefined || exit === undefined) {
            continue;
          }
          if (Exit.isSuccess(exit)) {
            item.resolve({
              changed: exit.value.changed,
              ...(exit.value.deduplicated === true
                ? { deduplicated: true }
                : {}),
              metrics: exit.value.metrics,
              revision: exit.value.revision,
              value: exit.value.value,
            });
          } else {
            item.reject(Cause.squash(exit.cause));
          }
        }
      },
      (err) => {
        for (const item of batch) {
          item.reject(err);
        }
      }
    );
  }

  private buildCommitOptions(options: {
    readonly expectedRevision?: number;
    readonly idempotencyKey?: string;
    readonly meta?: Readonly<Record<string, unknown>>;
  }) {
    return {
      ...(options.expectedRevision === undefined
        ? {}
        : { expectedRevision: options.expectedRevision }),
      ...(options.idempotencyKey === undefined
        ? {}
        : { idempotencyKey: options.idempotencyKey }),
      ...(this.limits === undefined ? {} : { limits: this.limits }),
      ...(options.meta === undefined ? {} : { meta: options.meta }),
      ...(this.permissions === undefined
        ? {}
        : { permissions: this.permissions }),
    };
  }

  private commitViaQuorum(
    quorumNode: QuorumNode,
    decoded: unknown,
    options: {
      readonly expectedRevision?: number;
      readonly idempotencyKey?: string;
      readonly meta?: Readonly<Record<string, unknown>>;
    }
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const result = yield* quorumNode.commit(
        decoded,
        self.buildCommitOptions(options)
      );
      if (result.changed) {
        yield* self.maybeAutoCompact();
      }
      return {
        changed: result.changed,
        commitIndex: result.commitIndex,
        index: result.index,
        metrics: result.metrics,
        revision: result.revision,
        term: result.term,
        value: result.value,
      };
    });
  }

  private enqueueGroupCommit(
    decoded: unknown,
    options: {
      readonly expectedRevision?: number;
      readonly idempotencyKey?: string;
      readonly meta?: Readonly<Record<string, unknown>>;
    }
  ): Effect.Effect<Record<string, unknown>, unknown> {
    return Effect.tryPromise({
      catch: (err) => err,
      try: () =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          this.pendingGroup.push({
            options: {
              ...(options.expectedRevision === undefined
                ? {}
                : { expectedRevision: options.expectedRevision }),
              ...(options.idempotencyKey === undefined
                ? {}
                : { idempotencyKey: options.idempotencyKey }),
              ...(options.meta === undefined ? {} : { meta: options.meta }),
            },
            program: decoded,
            reject,
            resolve,
          });
          if (this.groupTimer === undefined) {
            this.groupTimer = setTimeout(
              () => this.flushGroupCommits(),
              this.groupCommitMs
            );
          }
        }),
    });
  }

  commit(
    program: unknown,
    options: {
      readonly branch?: string;
      readonly expectedRevision?: number;
      readonly idempotencyKey?: string;
      readonly meta?: Readonly<Record<string, unknown>>;
    } = {}
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.mode === "replica") {
        return yield* Effect.fail(replicaWriteError("commit"));
      }
      const target = self.resolveJournal(options.branch);
      if (target === undefined) {
        return yield* Effect.fail(
          new Error(`Unknown branch "${options.branch}".`)
        );
      }
      const decoded = yield* decodeWire(program);
      if (options.branch === undefined && self.quorumNode !== undefined) {
        return yield* self.commitViaQuorum(self.quorumNode, decoded, options);
      }
      if (options.branch === undefined && self.groupCommitMs > 0) {
        return yield* self.enqueueGroupCommit(decoded, options);
      }
      const result = yield* target.commit(
        decoded,
        self.buildCommitOptions(options)
      );
      if (options.branch === undefined && result.changed) {
        yield* self.maybeAutoCompact();
      }
      return {
        changed: result.changed,
        ...(result.deduplicated === true ? { deduplicated: true } : {}),
        metrics: result.metrics,
        revision: result.revision,
        value: result.value,
      };
    });
  }

  getCommitReceipt(
    idempotencyKey: string,
    branchName?: string
  ): Effect.Effect<Record<string, unknown> | undefined, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const target = self.resolveReadable(branchName);
      if (target === undefined) {
        return yield* Effect.fail(new Error(`Unknown branch "${branchName}".`));
      }
      const receipt = yield* target.getReceipt(idempotencyKey);
      if (receipt === undefined) {
        return undefined;
      }
      return {
        found: true,
        idempotencyKey: receipt.idempotencyKey,
        revision: receipt.revision,
        value: receipt.value,
      };
    });
  }

  previewActs(
    program: unknown,
    options: {
      readonly branch?: string;
      readonly wantRelation?: string;
    } = {}
  ): Effect.Effect<ActPreview & { readonly revision: number }, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const target = self.resolveJournal(options.branch);
      if (target === undefined) {
        return yield* Effect.fail(
          new Error(
            options.branch === undefined
              ? "previewActs requires a writer journal."
              : `Unknown branch "${options.branch}".`
          )
        );
      }
      const decoded = yield* decodeWire(program);
      const preview = yield* previewActsInJournal(
        target,
        decoded,
        options.wantRelation === undefined
          ? undefined
          : { wantRelation: options.wantRelation }
      );
      return {
        ...preview,
        revision: target.revision,
      };
    });
  }

  programSchema(
    options: {
      readonly branch?: string;
      readonly mode?: ProgramSchemaMode;
      readonly strictCalls?: boolean;
    } = {}
  ) {
    const target = this.resolveReadable(options.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
    }
    return Effect.succeed(
      lionProgramJsonSchema({
        database: target.database,
        functions: Object.keys(this.environment),
        ...(options.mode === undefined ? {} : { mode: options.mode }),
        ...(options.strictCalls === undefined
          ? {}
          : { strictCalls: options.strictCalls }),
      })
    );
  }

  inspect(branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    const db = target.database;
    return Effect.succeed({
      branches: [...this.branches.keys()].sort(),
      foreignKeys: discoverForeignKeys(db),
      invariants: db.invariants.length,
      jsonSchemas: databaseToJsonSchema(db),
      mode: this.mode,
      relations: [...db.relations.values()].map((r) => ({
        ...(r.certified === undefined ? {} : { certified: r.certified }),
        columns: r.columns,
        ...(r.description === undefined ? {} : { description: r.description }),
        facts: db.facts.get(r.name)?.size ?? 0,
        ...(r.fulltext === undefined ? {} : { fulltext: r.fulltext }),
        name: r.name,
        ...(r.references === undefined ? {} : { references: r.references }),
        ...(r.synonyms === undefined ? {} : { synonyms: r.synonyms }),
      })),
      revision: target.revision,
      rules: db.rules.length,
      schemas: [...db.schemas.keys()].sort(),
      totalFacts: countBaseFacts(db),
    });
  }

  searchOntology(
    query: string,
    options: {
      readonly branch?: string;
      readonly limit?: number;
      readonly seenRelations?: readonly string[];
    } = {}
  ) {
    const target = this.resolveReadable(options.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
    }
    const hits = searchOntology(target.database, query, {
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      ...(options.seenRelations === undefined
        ? {}
        : { seenRelations: options.seenRelations }),
    });
    return Effect.succeed({
      hits,
      query,
      revision: target.revision,
    });
  }

  searchContent(
    query: string,
    options: {
      readonly allowSpilled?: boolean;
      readonly branch?: string;
      readonly limit?: number;
      readonly relation?: string;
    } = {}
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const target = this.resolveReadable(options.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
    }
    const searchOpts: SearchRelationOptions = {
      ...(options.allowSpilled === undefined
        ? {}
        : { allowSpilled: options.allowSpilled }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    };
    const db = target.database;
    const maxHits = options.limit ?? 20;
    return Effect.gen(function* () {
      if (options.relation !== undefined) {
        const hits = yield* searchRelation(
          db,
          options.relation,
          query,
          searchOpts
        );
        return {
          contentHits: hits.map((h) => ({
            ...h,
            relation: options.relation,
          })),
          query,
          revision: target.revision,
        };
      }
      const combined: Array<
        Record<string, unknown> & {
          readonly relation: string;
          readonly score: number;
        }
      > = [];
      for (const rel of db.relations.values()) {
        if (rel.fulltext === undefined || rel.fulltext.length === 0) {
          continue;
        }
        const hits = yield* searchRelation(db, rel.name, query, searchOpts);
        for (const h of hits) {
          combined.push({ ...h, relation: rel.name });
        }
      }
      combined.sort((a, b) =>
        b.score === a.score
          ? a.relation.localeCompare(b.relation)
          : b.score - a.score
      );
      return {
        contentHits: combined.slice(0, maxHits),
        query,
        revision: target.revision,
      };
    });
  }

  describeRelation(
    options: {
      readonly branch?: string;
      readonly cursor?: number;
      readonly includeSamples?: boolean;
      readonly limit?: number;
      readonly relation?: string;
    } = {}
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const target = this.resolveReadable(options.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
    }
    const describeOpts: DescribeRelationOptions = {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.includeSamples === undefined
        ? {}
        : { includeSamples: options.includeSamples }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    };
    return Effect.map(
      describeRelation(target.database, options.relation, describeOpts),
      (result) =>
        Array.isArray(result)
          ? { relations: result, revision: target.revision }
          : { ...result, revision: target.revision }
    );
  }

  checkAnswerable(input: string | readonly string[], branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    return Effect.succeed({
      ...checkAnswerable(target.database, input),
      revision: target.revision,
    });
  }

  discoverForeignKeys(
    options: {
      readonly branch?: string;
      readonly includeInferred?: boolean;
      readonly minContainment?: number;
    } = {}
  ) {
    const target = this.resolveReadable(options.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
    }
    return Effect.succeed({
      foreignKeys: discoverForeignKeys(target.database, {
        ...(options.includeInferred === undefined
          ? {}
          : { includeInferred: options.includeInferred }),
        ...(options.minContainment === undefined
          ? {}
          : { minContainment: options.minContainment }),
      }),
      revision: target.revision,
    });
  }

  findJoinPath(from: string, to: string, branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    const path = findJoinPath(target.database, from, to);
    return Effect.succeed({
      found: path !== undefined,
      from,
      path: path ?? [],
      revision: target.revision,
      to,
    });
  }

  exportOssie(
    options: {
      readonly branch?: string;
      readonly includeInferredFks?: boolean;
      readonly modelName?: string;
    } = {}
  ) {
    const target = this.resolveReadable(options.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
    }
    const files = exportOssieBundle(target.database, {
      ...(options.includeInferredFks === undefined
        ? {}
        : { includeInferredFks: options.includeInferredFks }),
      ...(options.modelName === undefined
        ? {}
        : { modelName: options.modelName }),
    });
    return Effect.succeed({
      files,
      format: "ossie",
      revision: target.revision,
    });
  }

  importOssie(
    bundle:
      | Partial<OssieBundle>
      | {
          readonly mappingYaml?: string;
          readonly ontologyYaml?: string;
          readonly semanticModelYaml: string;
        },
    branchName?: string
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const imported = yield* Effect.try({
        catch: (err) => err,
        try: () => importOssieBundle(bundle),
      });
      if (imported.relations.length === 0) {
        return {
          changed: false,
          importedRelations: [],
          revision: self.revision,
        };
      }
      const committed = yield* self.commit(imported.program, {
        ...(branchName === undefined ? {} : { branch: branchName }),
        meta: { format: "ossie", kind: "ossie-import" },
      });
      return {
        ...committed,
        importedRelations: imported.relations,
      };
    });
  }

  calm(branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    return Effect.succeed({
      ...analyzeCalm(target.database),
      revision: target.revision,
    });
  }

  factsSinceWritten(
    args: ParsedFactsSinceWrittenArgs
  ): Effect.Effect<FactsSinceWrittenResult, Error> {
    const target = this.resolveReadable(args.branch);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${args.branch}".`));
    }
    return Effect.succeed(
      computeFactsSinceWritten(
        target.database,
        args.sinceRevision,
        args.citedFactIds,
        args
      )
    );
  }

  merkle(branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    return Effect.map(target.merkleRoot(), (root) => ({
      ...root,
      revision: target.revision,
    }));
  }

  getProllyBlocks(hashes: readonly string[], branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    return Effect.map(target.getProllyBlocks(hashes), (blocks) => ({
      blocks,
      revision: target.revision,
    }));
  }

  quorumStatus() {
    if (this.quorumNode === undefined) {
      return Effect.succeed({ enabled: false });
    }
    return Effect.succeed({
      enabled: true,
      ...this.quorumNode.status(),
    });
  }

  quorumElect(): Effect.Effect<Record<string, unknown>, unknown> {
    if (this.quorumNode === undefined) {
      return Effect.fail(
        new LogicError({ message: "Quorum consensus is not configured." })
      );
    }
    const node = this.quorumNode;
    return Effect.map(node.startElection(), (elected) => ({
      elected,
      status: node.status(),
    }));
  }

  quorumReplicate(): Effect.Effect<Record<string, unknown>, unknown> {
    if (this.quorumNode === undefined) {
      return Effect.fail(
        new LogicError({ message: "Quorum consensus is not configured." })
      );
    }
    const node = this.quorumNode;
    return Effect.map(node.replicateAll(), (acks) => ({
      acks,
      status: node.status(),
    }));
  }

  quorumHandleVote(request: VoteRequest) {
    if (this.quorumNode === undefined) {
      return Effect.fail(
        new LogicError({ message: "Quorum consensus is not configured." })
      );
    }
    return this.quorumNode.handleRequestVoteDurable(request);
  }

  quorumHandleAppend(
    request: AppendEntriesRequest
  ): Effect.Effect<AppendEntriesResponse, unknown> {
    if (this.quorumNode === undefined) {
      return Effect.fail(
        new LogicError({ message: "Quorum consensus is not configured." })
      );
    }
    return this.quorumNode.handleAppendEntries(request);
  }

  quorumHandleSnapshot(
    request: InstallSnapshotRequest
  ): Effect.Effect<InstallSnapshotResponse, unknown> {
    if (this.quorumNode === undefined) {
      return Effect.fail(
        new LogicError({ message: "Quorum consensus is not configured." })
      );
    }
    return this.quorumNode.handleInstallSnapshot(request);
  }

  quorumCompact(
    upToIndex?: number
  ): Effect.Effect<QuorumCompactResult, unknown> {
    if (this.quorumNode === undefined) {
      return Effect.fail(
        new LogicError({ message: "Quorum consensus is not configured." })
      );
    }
    return this.quorumNode.compactLog(upToIndex);
  }

  private remoteProllySource(options: {
    readonly fetchFn: typeof fetch;
    readonly peerBranch?: string;
    readonly peerUrl?: string;
    readonly targetBranch?: string;
  }): Effect.Effect<
    {
      readonly fetcher: ProllyBlockFetcher;
      readonly remoteRoot: ProllyRoot;
    },
    unknown
  > {
    if (options.targetBranch !== undefined) {
      const remoteName =
        options.targetBranch === "main" ? undefined : options.targetBranch;
      const remote = this.resolveReadable(remoteName);
      if (remote === undefined) {
        return Effect.fail(
          new Error(`Unknown branch "${options.targetBranch}".`)
        );
      }
      return Effect.map(remote.merkleRoot(), (remoteRoot) => ({
        fetcher: (hashes) => remote.getProllyBlocks(hashes),
        remoteRoot,
      }));
    }
    if (options.peerUrl === undefined) {
      return Effect.fail(
        new LogicError({
          message: "Prolly diff requires either targetBranch or peerUrl.",
        })
      );
    }
    const base = options.peerUrl.replace(TRAILING_SLASHES, "");
    const authHeader: Record<string, string> =
      this.authToken === undefined
        ? {}
        : { authorization: `Bearer ${this.authToken}` };
    const branchQuery =
      options.peerBranch === undefined || options.peerBranch === "main"
        ? ""
        : `?branch=${encodeURIComponent(options.peerBranch)}`;
    const peerBranchBody =
      options.peerBranch === undefined || options.peerBranch === "main"
        ? {}
        : { branch: options.peerBranch };
    const fetchFn = options.fetchFn;
    return Effect.map(
      Effect.tryPromise({
        catch: (err) =>
          new LogicError({
            message: `Prolly diff root fetch failed: ${err instanceof Error ? err.message : String(err)}.`,
          }),
        try: async () => {
          const res = await fetchFn(`${base}/v1/merkle${branchQuery}`, {
            headers: authHeader,
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
          }
          return (await res.json()) as ProllyRoot;
        },
      }),
      (remoteRoot) => ({
        fetcher: (hashes: readonly string[]) =>
          Effect.tryPromise({
            catch: (err) =>
              new LogicError({
                message: `Prolly diff block fetch failed: ${err instanceof Error ? err.message : String(err)}.`,
              }),
            try: async () => {
              const res = await fetchFn(`${base}/v1/prolly/blocks`, {
                body: JSON.stringify({ ...peerBranchBody, hashes }),
                headers: {
                  ...authHeader,
                  "content-type": "application/json",
                },
                method: "POST",
              });
              if (!res.ok) {
                throw new Error(`HTTP ${res.status} ${res.statusText}`);
              }
              const payload = (await res.json()) as {
                readonly blocks: Readonly<Record<string, ProllyNode>>;
              };
              return payload.blocks;
            },
          }),
        remoteRoot,
      })
    );
  }

  diffProlly(options: {
    readonly branch?: string;
    readonly fetchFn?: typeof fetch;
    readonly peerBranch?: string;
    readonly peerUrl?: string;
    readonly targetBranch?: string;
  }): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    return Effect.gen(function* () {
      const localName = options.branch === "main" ? undefined : options.branch;
      const target = self.resolveReadable(localName);
      if (target === undefined) {
        return yield* Effect.fail(
          new Error(`Unknown branch "${options.branch}".`)
        );
      }
      const localRoot = yield* target.merkleRoot();
      const { fetcher, remoteRoot } = yield* self.remoteProllySource({
        fetchFn,
        ...(options.peerBranch === undefined
          ? {}
          : { peerBranch: options.peerBranch }),
        ...(options.peerUrl === undefined ? {} : { peerUrl: options.peerUrl }),
        ...(options.targetBranch === undefined
          ? {}
          : { targetBranch: options.targetBranch }),
      });
      const blockStore =
        "prollyBlockStore" in target
          ? target.prollyBlockStore
          : new MemoryBlockStore();
      const synced = yield* syncProllyTrees(
        localRoot,
        remoteRoot,
        blockStore,
        fetcher
      );
      const analysis = analyzeCalm(target.database);
      const summary = yield* summarizeProllyDiff(
        synced.diff,
        new Set(analysis.confluentRelations)
      );
      return {
        ...summary,
        fetchedBlocks: synced.fetchedBlocks,
        identical: localRoot.hash === remoteRoot.hash,
        localRoot,
        remoteRoot,
        revision: target.revision,
        roundTrips: synced.roundTrips,
      };
    });
  }

  syncProllyFromPeer(options: {
    readonly blocks?: Readonly<Record<string, ProllyNode>>;
    readonly branch?: string;
    readonly fetchFn?: typeof fetch;
    readonly peerUrl?: string;
    readonly remoteRoot?: ProllyRoot;
  }): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    return Effect.gen(function* () {
      if (self.mode === "replica") {
        return yield* Effect.fail(replicaWriteError("syncProlly"));
      }
      const target = self.resolveJournal(options.branch);
      if (target === undefined) {
        return yield* Effect.fail(
          new Error(`Unknown branch "${options.branch}".`)
        );
      }
      const localRoot = yield* target.merkleRoot();
      let remoteRoot = options.remoteRoot;
      let fetcher: ProllyBlockFetcher;

      if (options.peerUrl !== undefined) {
        const base = options.peerUrl.replace(TRAILING_SLASHES, "");
        const authHeader: Record<string, string> =
          self.authToken === undefined
            ? {}
            : { authorization: `Bearer ${self.authToken}` };
        if (remoteRoot === undefined) {
          remoteRoot = yield* Effect.tryPromise({
            catch: (err) =>
              new LogicError({
                message: `Prolly sync root fetch failed: ${err instanceof Error ? err.message : String(err)}.`,
              }),
            try: async () => {
              const res = await fetchFn(`${base}/v1/merkle`, {
                headers: authHeader,
              });
              if (!res.ok) {
                throw new Error(`HTTP ${res.status} ${res.statusText}`);
              }
              return (await res.json()) as ProllyRoot;
            },
          });
        }
        fetcher = (hashes) =>
          Effect.tryPromise({
            catch: (err) =>
              new LogicError({
                message: `Prolly sync block fetch failed: ${err instanceof Error ? err.message : String(err)}.`,
              }),
            try: async () => {
              const res = await fetchFn(`${base}/v1/prolly/blocks`, {
                body: JSON.stringify({ hashes }),
                headers: {
                  ...authHeader,
                  "content-type": "application/json",
                },
                method: "POST",
              });
              if (!res.ok) {
                throw new Error(`HTTP ${res.status} ${res.statusText}`);
              }
              const payload = (await res.json()) as {
                readonly blocks: Readonly<Record<string, ProllyNode>>;
              };
              return payload.blocks;
            },
          });
      } else if (remoteRoot !== undefined && options.blocks !== undefined) {
        const inlineBlocks = options.blocks;
        fetcher = (hashes) =>
          Effect.sync(() => {
            const out: Record<string, ProllyNode> = {};
            for (const hash of hashes) {
              const node = inlineBlocks[hash];
              if (node !== undefined) {
                out[hash] = node;
              }
            }
            return out;
          });
      } else {
        return yield* Effect.fail(
          new LogicError({
            message:
              "Prolly sync requires either peerUrl or both remoteRoot and blocks.",
          })
        );
      }

      const synced = yield* syncProllyTrees(
        localRoot,
        remoteRoot,
        target.prollyBlockStore,
        fetcher
      );
      const analysis = analyzeCalm(target.database);
      const confluentSet = new Set(analysis.confluentRelations);
      const extracted = yield* extractProllyDeltaFacts(
        synced.diff,
        confluentSet
      );
      const merged = yield* self.mergeDelta(
        {
          facts: extracted.facts,
          kind: "lion-monotonic-delta",
          version: 1,
        },
        options.branch
      );
      return {
        ...merged,
        fetchedBlocks: synced.fetchedBlocks,
        remoteRoot,
        roundTrips: synced.roundTrips,
        skippedRelations: extracted.skippedRelations,
      };
    });
  }

  extractDelta(relations?: readonly string[], branchName?: string) {
    const target = this.resolveReadable(branchName);
    if (target === undefined) {
      return Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    return Effect.map(
      extractMonotonicDelta(target.database, relations),
      (delta) => ({
        delta,
        revision: target.revision,
      })
    );
  }

  mergeDelta(
    delta: MonotonicDelta,
    branchName?: string
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.mode === "replica") {
        return yield* Effect.fail(replicaWriteError("mergeDelta"));
      }
      const target = self.resolveJournal(branchName);
      if (target === undefined) {
        return yield* Effect.fail(new Error(`Unknown branch "${branchName}".`));
      }
      if (delta.facts.length === 0) {
        return {
          changed: false,
          mergedFacts: 0,
          revision: target.revision,
        };
      }
      const analysis = analyzeCalm(target.database);
      const confluentSet = new Set(analysis.confluentRelations);
      const factForms: unknown[] = [];
      for (const raw of delta.facts) {
        const decoded = (yield* decodeWire(raw)) as readonly unknown[];
        const relName = decoded[0];
        if (typeof relName !== "string" || !confluentSet.has(relName)) {
          return yield* Effect.fail(
            new LogicError({
              message: `Cannot merge delta fact for non-confluent relation "${String(relName)}".`,
            })
          );
        }
        factForms.push([
          relName,
          ...decoded.slice(1).map((arg) => ["quote", arg]),
        ]);
      }
      const committed = yield* target.commit(["fact", ...factForms], {
        ...(self.limits === undefined ? {} : { limits: self.limits }),
        meta: { source: "calm-delta" },
        ...(self.permissions === undefined
          ? {}
          : { permissions: self.permissions }),
      });
      return {
        changed: committed.changed,
        mergedFacts: committed.changed ? factForms.length : 0,
        revision: committed.revision,
      };
    });
  }

  syncReplica(): Effect.Effect<Record<string, unknown>, unknown> {
    if (this.replica === undefined) {
      return Effect.succeed({
        appliedEntries: 0,
        fromRevision: this.revision,
        mode: this.mode,
        toRevision: this.revision,
      });
    }
    return Effect.map(this.replica.sync(), (res) => ({
      ...res,
      mode: this.mode,
    }));
  }

  compact(
    gc: boolean | GcOptions = false
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.journal === undefined) {
        return yield* Effect.fail(replicaWriteError("compact"));
      }
      const checkpoint = yield* self.journal.compact();
      const shouldGc = gc !== false;
      const gcOpts = typeof gc === "object" ? gc : undefined;
      const gcResult =
        shouldGc && self.objectStoreJournal !== undefined
          ? yield* self.objectStoreJournal.gc(gcOpts)
          : undefined;
      return {
        checkpointRevision: checkpoint.revision,
        ...(gcResult === undefined ? {} : { gc: gcResult }),
      };
    });
  }

  cloneStore(prefix: string): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.journal === undefined) {
        return yield* Effect.fail(replicaWriteError("clone"));
      }
      if (self.objectStoreJournal === undefined) {
        return yield* Effect.fail(
          new LogicError({
            message:
              "Zero-copy cloning requires an ObjectStoreJournalStore (--store).",
          })
        );
      }
      const cp = yield* self.journal.compact();
      const cloned = yield* self.objectStoreJournal.cloneToPrefix(prefix);
      return {
        baseRevision: cp.revision,
        prefix: cloned.prefix,
      };
    });
  }

  private forkBranch(
    name?: string
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.journal === undefined) {
        return yield* Effect.fail(replicaWriteError("fork"));
      }
      const branchName = name ?? `branch-${self.branches.size + 1}`;
      if (self.branches.has(branchName)) {
        return yield* Effect.fail(
          new Error(`Branch "${branchName}" already exists.`)
        );
      }
      const branch = yield* self.journal.fork(branchName);
      self.branches.set(branchName, branch);
      return {
        baseRevision: branch.baseRevision,
        name: branch.name,
        revision: branch.journal.revision,
      };
    });
  }

  private mergeBranch(
    name: string | undefined,
    requireBaseRevision?: boolean
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      if (self.journal === undefined) {
        return yield* Effect.fail(replicaWriteError("merge"));
      }
      if (name === undefined) {
        return yield* Effect.fail(
          new Error("Branch name is required for merge.")
        );
      }
      const branch = self.branches.get(name);
      if (branch === undefined) {
        return yield* Effect.fail(new Error(`Unknown branch "${name}".`));
      }
      const merged = yield* self.journal.merge(branch, {
        ...(self.limits === undefined ? {} : { limits: self.limits }),
        ...(self.permissions === undefined
          ? {}
          : { permissions: self.permissions }),
        ...(requireBaseRevision === undefined ? {} : { requireBaseRevision }),
      });
      self.branches.delete(name);
      return {
        changed: merged.changed,
        merged: name,
        revision: merged.revision,
      };
    });
  }

  manageBranch(args: {
    readonly action: "fork" | "list" | "merge" | "delete";
    readonly name?: string;
    readonly requireBaseRevision?: boolean;
  }): Effect.Effect<Record<string, unknown>, unknown> {
    if (this.mode === "replica" && args.action !== "list") {
      return Effect.fail(replicaWriteError(`branch:${args.action}`));
    }
    switch (args.action) {
      case "list":
        return Effect.succeed({
          branches: [...this.branches.values()].map((b) => ({
            baseRevision: b.baseRevision,
            name: b.name,
            revision: b.journal.revision,
          })),
        });
      case "fork":
        return this.forkBranch(args.name);
      case "delete":
        if (args.name === undefined || !this.branches.has(args.name)) {
          return Effect.fail(new Error(`Unknown branch "${args.name ?? ""}".`));
        }
        this.branches.delete(args.name);
        return Effect.succeed({ deleted: args.name });
      case "merge":
        return this.mergeBranch(args.name, args.requireBaseRevision);
      default:
        return Effect.fail(
          new Error(`Unknown branch action "${String(args.action)}".`)
        );
    }
  }
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const dispatchSyncTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  switch (args.action) {
    case "extract": {
      const relations = Array.isArray(args.relations)
        ? args.relations.filter((r): r is string => typeof r === "string")
        : undefined;
      return session.extractDelta(relations, branch);
    }
    case "merge":
      return session.mergeDelta(args.delta as MonotonicDelta, branch);
    case "prolly": {
      const peerUrl = optionalString(args.peerUrl);
      return session.syncProllyFromPeer({
        ...(branch === undefined ? {} : { branch }),
        ...(peerUrl === undefined ? {} : { peerUrl }),
      });
    }
    case "pull":
      return session.syncReplica();
    default:
      return Effect.fail(
        new Error(`Unknown sync action "${String(args.action)}".`)
      );
  }
};

const dispatchSchemaTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
) => {
  const branch = optionalString(args.branch);
  const rawMode = optionalString(args.mode);
  const mode: ProgramSchemaMode | undefined =
    rawMode === "full" || rawMode === "query" || rawMode === "mutation"
      ? rawMode
      : undefined;
  const strictCalls =
    typeof args.strictCalls === "boolean" ? args.strictCalls : undefined;
  return session.programSchema({
    ...(branch === undefined ? {} : { branch }),
    ...(mode === undefined ? {} : { mode }),
    ...(strictCalls === undefined ? {} : { strictCalls }),
  });
};

const dispatchSearchTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const query = String(args.query ?? "");
  const scope = optionalString(args.scope) ?? "ontology";
  const relation = optionalString(args.relation);
  const allowSpilled =
    typeof args.allowSpilled === "boolean" ? args.allowSpilled : undefined;
  const seenRelations = Array.isArray(args.seenRelations)
    ? args.seenRelations.filter((s): s is string => typeof s === "string")
    : undefined;
  const ontologyOpts = {
    ...(branch === undefined ? {} : { branch }),
    ...(limit === undefined ? {} : { limit }),
    ...(seenRelations === undefined ? {} : { seenRelations }),
  };
  const contentOpts = {
    ...(allowSpilled === undefined ? {} : { allowSpilled }),
    ...(branch === undefined ? {} : { branch }),
    ...(limit === undefined ? {} : { limit }),
    ...(relation === undefined ? {} : { relation }),
  };
  if (scope === "content") {
    return session.searchContent(query, contentOpts);
  }
  if (scope === "all") {
    return Effect.gen(function* () {
      const ontology = yield* session.searchOntology(query, ontologyOpts);
      const content = yield* session.searchContent(query, contentOpts);
      return {
        contentHits: content.contentHits,
        hits: ontology.hits,
        query,
        revision: ontology.revision,
        scope: "all",
      };
    });
  }
  return session.searchOntology(query, ontologyOpts);
};

const dispatchDescribeTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  const relation = optionalString(args.relation);
  const cursor = typeof args.cursor === "number" ? args.cursor : undefined;
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const includeSamples =
    typeof args.includeSamples === "boolean" ? args.includeSamples : undefined;
  return session.describeRelation({
    ...(branch === undefined ? {} : { branch }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(includeSamples === undefined ? {} : { includeSamples }),
    ...(limit === undefined ? {} : { limit }),
    ...(relation === undefined ? {} : { relation }),
  });
};

const dispatchAnswerableTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
) => {
  const branch = optionalString(args.branch);
  const input = Array.isArray(args.concepts)
    ? args.concepts.filter((s): s is string => typeof s === "string")
    : String(args.question ?? "");
  return session.checkAnswerable(input, branch);
};

const dispatchEvalTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const consistency =
    args.consistency === "strong" || args.consistency === "eventual"
      ? args.consistency
      : undefined;
  return session.evalReadOnly(args.program, optionalString(args.branch), {
    ...(typeof args.allowFallback === "boolean"
      ? { allowFallback: args.allowFallback }
      : {}),
    ...(consistency === undefined ? {} : { consistency }),
    ...(typeof args.maxStalenessMs === "number"
      ? { maxStalenessMs: args.maxStalenessMs }
      : {}),
    ...(typeof args.minRevision === "number"
      ? { minRevision: args.minRevision }
      : {}),
  });
};

const dispatchCompactTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  if (args.gc !== true) {
    return session.compact(false);
  }
  const gcOpts: GcOptions = {
    ...(typeof args.dryRun === "boolean" ? { dryRun: args.dryRun } : {}),
    ...(typeof args.graceMs === "number" ? { graceMs: args.graceMs } : {}),
    ...(typeof args.orphanGraceMs === "number"
      ? { orphanGraceMs: args.orphanGraceMs }
      : {}),
  };
  return session.compact(gcOpts);
};

const dispatchCommitTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  const expectedRevision =
    typeof args.expectedRevision === "number"
      ? args.expectedRevision
      : undefined;
  const idempotencyKey = optionalString(args.idempotencyKey);
  const meta =
    typeof args.meta === "object" && args.meta !== null
      ? (args.meta as Record<string, unknown>)
      : undefined;
  return session.commit(args.program, {
    ...(branch === undefined ? {} : { branch }),
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    ...(meta === undefined ? {} : { meta }),
  });
};

const dispatchTool = (
  session: LionRuntimeSession,
  name: unknown,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> | undefined => {
  switch (name) {
    case "lion_check":
      return session.check(args.program, args.applyFixes === true);
    case "lion_eval":
      return dispatchEvalTool(session, args);
    case "lion_commit":
      return dispatchCommitTool(session, args);
    case "lion_schema":
      return dispatchSchemaTool(session, args);
    case "lion_inspect":
      return session.inspect(optionalString(args.branch));
    case "lion_search":
      return dispatchSearchTool(session, args);
    case "lion_describe":
      return dispatchDescribeTool(session, args);
    case "lion_answerable":
      return dispatchAnswerableTool(session, args);
    case "lion_branch": {
      const branchName = optionalString(args.name);
      const reqBase =
        typeof args.requireBaseRevision === "boolean"
          ? args.requireBaseRevision
          : undefined;
      return session.manageBranch({
        action: args.action as "fork" | "list" | "merge" | "delete",
        ...(branchName === undefined ? {} : { name: branchName }),
        ...(reqBase === undefined ? {} : { requireBaseRevision: reqBase }),
      });
    }
    case "lion_calm":
      return session.calm(optionalString(args.branch));
    case "lion_sync":
      return dispatchSyncTool(session, args);
    case "lion_compact":
      return dispatchCompactTool(session, args);
    case "lion_facts_since_written":
      return session.factsSinceWritten(parseFactsSinceWrittenArgs(args));
    default:
      return undefined;
  }
};

const handleToolCall = (
  session: LionRuntimeSession,
  id: number | string | null,
  params: Readonly<Record<string, unknown>>
): Effect.Effect<JsonRpcResponse> =>
  Effect.gen(function* () {
    const effect = dispatchTool(
      session,
      params.name,
      (params.arguments ?? {}) as Record<string, unknown>
    );
    if (effect === undefined) {
      return {
        error: {
          code: -32_601,
          message: `Unknown tool "${String(params.name)}".`,
        },
        id,
        jsonrpc: "2.0" as const,
      };
    }
    const exit = yield* Effect.exit(effect);
    if (Exit.isSuccess(exit)) {
      const encoded = encodeWire(exit.value);
      return {
        id,
        jsonrpc: "2.0" as const,
        result: {
          content: [{ text: JSON.stringify(encoded, null, 2), type: "text" }],
          isError: false,
          structuredContent: encoded,
        },
      };
    }
    const { message, tag } = extractErrorInfo(exit.cause);
    return {
      id,
      jsonrpc: "2.0" as const,
      result: {
        content: [{ text: `${tag}: ${message}`, type: "text" }],
        isError: true,
      },
    };
  });

/** Handles one MCP JSON-RPC 2.0 request against `session`. */
export const handleMcpRequest = (
  session: LionRuntimeSession,
  request: JsonRpcRequest
): Effect.Effect<JsonRpcResponse | undefined> => {
  const id = request.id ?? null;
  switch (request.method) {
    case "notifications/initialized":
      return Effect.succeed(undefined);
    case "initialize":
      return Effect.succeed({
        id,
        jsonrpc: "2.0",
        result: {
          capabilities: { tools: {} },
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: { name: "lion-mcp", version: "0.25.0" },
        },
      });
    case "ping":
      return Effect.succeed({ id, jsonrpc: "2.0", result: {} });
    case "tools/list":
      return Effect.succeed({
        id,
        jsonrpc: "2.0",
        result: { tools: TOOL_DEFINITIONS },
      });
    case "tools/call":
      return handleToolCall(session, id, request.params ?? {});
    default:
      return Effect.succeed({
        error: {
          code: -32_601,
          message: `Method not found: ${request.method}`,
        },
        id,
        jsonrpc: "2.0",
      });
  }
};

/** Runs the Lion MCP server over stdin/stdout newline-delimited JSON-RPC. */
export const serveMcpStdio = (
  options: LionMcpOptions = {}
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    const session = yield* LionRuntimeSession.create(options);
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          const rl = createInterface({
            input: process.stdin,
            terminal: false,
          });
          rl.on("line", (line) => {
            const trimmed = line.trim();
            if (trimmed.length === 0) {
              return;
            }
            let parsed: JsonRpcRequest;
            try {
              parsed = JSON.parse(trimmed) as JsonRpcRequest;
            } catch (error) {
              const errResp: JsonRpcResponse = {
                error: {
                  code: -32_700,
                  message: `Parse error: ${error instanceof Error ? error.message : String(error)}`,
                },
                id: null,
                jsonrpc: "2.0",
              };
              process.stdout.write(`${JSON.stringify(errResp)}\n`);
              return;
            }
            Effect.runPromise(handleMcpRequest(session, parsed)).then(
              (response) => {
                if (response !== undefined) {
                  process.stdout.write(`${JSON.stringify(response)}\n`);
                }
              },
              () => undefined
            );
          });
          rl.on("close", () => resolve());
        })
    );
  });
