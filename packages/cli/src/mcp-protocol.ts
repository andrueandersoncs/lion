/**
 * Pure MCP protocol schemas, tool definitions, JSON-RPC types, consistency metadata helpers, and Prolly diff entry classification for @lionlang/cli.
 */

import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation/sandbox";
import type {
  JournalStore,
  ReadConsistency,
} from "@lionlang/core/logic/journal";
import type { ObjectStoreJournalStore } from "@lionlang/core/logic/object-store";
import type { QuorumStateStore } from "@lionlang/core/logic/quorum";
import { REX_MCP_TOOLS } from "@lionlang/rex";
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
  /** Opt-in epoch-gated MCP tools/list_changed capability and polynomial state narrowing. */
  readonly enableEpochListChanged?: boolean;
  readonly environment?: Record<string, unknown>;
  /** Coalesce concurrent main-branch commits within this window (ms) into one batched WAL write. */
  readonly groupCommitMs?: number;
  /** Optional initial polynomial tool-interface state key in toolInterfaceStates. */
  readonly initialToolState?: string;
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
  /** Optional finite-state polynomial map of stateId -> allowed MCP tool names. */
  readonly toolInterfaceStates?: Readonly<Record<string, readonly string[]>>;
}

export interface ProllyDiffItem {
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

export interface McpToolDefinition {
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly name: string;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
}

export interface McpToolInterfaceEpochState {
  readonly activeSchemaEpoch: number;
  readonly activeState: string | undefined;
  readonly approved: boolean;
  readonly approvedEpoch: number;
  readonly epoch: number;
  readonly inFlight: boolean;
  readonly pendingNextState: string | undefined;
  readonly pendingReshape: boolean;
  readonly turnStartEpoch: number;
}

export interface McpToolListReshapeResult {
  readonly activeState?: string;
  readonly committed: boolean;
  readonly epoch: number;
  readonly notification?: {
    readonly jsonrpc: "2.0";
    readonly method: "notifications/tools/list_changed";
    readonly params: { readonly epoch: number; readonly state: string };
  };
  readonly reason?: string;
}

export interface McpPolynomialToolController {
  readonly approveToolListReshape: () => {
    readonly error?: string;
    readonly ok: boolean;
  };
  readonly beginToolCallEpoch: () => void;
  readonly commitToolListReshape: () => McpToolListReshapeResult;
  readonly enableEpochListChanged: boolean;
  readonly finishToolCallEpoch: () => void;
  readonly getActiveTools: () => readonly McpToolDefinition[];
  readonly getEpochState: () => McpToolInterfaceEpochState;
  readonly stageToolListReshape: (targetState: string) => {
    readonly error?: string;
    readonly ok: boolean;
  };
  readonly toolInterfaceStates:
    | Readonly<Record<string, readonly string[]>>
    | undefined;
}

export const PROTOCOL_VERSION: string = "2024-11-05";

export const TRAILING_SLASHES: RegExp = /\/+$/;

export const TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    description:
      "Statically check and lint a Lion JSON program without running it; returns diagnostics and RFC 6902 auto-fix patches.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        diagnostics: { type: "array" },
        patches: { type: "array" },
        patched: {},
      },
      required: ["ok", "diagnostics"],
    },
  },
  {
    description:
      "Zero-echo structural JSON/Lion AST outline and patcher: pass outline=true for compact symbol/UI-node RFC 6902 pointers, or pass request (removeUiIds, replaceUi, setUiProps, specSetFunctions, specRemoveFunctions, specSetConstants, specRemoveConstants, specAddTheorems, specAddImports, ops) to patch Lion specs, UI apps, or JSON in memory.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        document: {
          description: "Parsed JSON/Lion AST document to outline or patch.",
        },
        maxItems: {
          description: "Maximum outline entries when outline=true (1..500).",
          type: "integer",
        },
        outline: {
          description:
            "When true, return compact symbol/UI-node outline with RFC 6902 pointers.",
          type: "boolean",
        },
        request: {
          description:
            "StructuralPatchRequest object (removeUiIds, replaceUi, setUiProps, specSetFunctions, specRemoveFunctions, specSetConstants, specRemoveConstants, specAddTheorems, specAddImports, ops).",
          type: "object",
        },
      },
      required: ["document"],
      type: "object",
    },
    name: "lion_patch",
    outputSchema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        appliedOps: { type: "integer" },
        outline: { type: "array" },
        document: {},
      },
      required: ["ok"],
    },
  },
  {
    description:
      "Evaluate a read-only Lion expression (query, find, why, proof/*, or assuming counterfactual) against the database or a named branch.",
    inputSchema: {
      additionalProperties: false,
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
        incomplete: {
          description:
            "Evaluate incomplete programs with core typed-hole live membranes (func/hole, ?).",
          type: "boolean",
        },
        program: { description: "Lion JSON expression to evaluate read-only." },
        scopeDomain: {
          description:
            "Optional domain slug isolating read evaluation via Lion db/filter.",
          type: "string",
        },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_eval",
    outputSchema: {
      type: "object",
      properties: { value: {}, revision: { type: "integer" } },
      required: ["value"],
    },
  },
  {
    description:
      "Atomically commit a Lion program (relation, schema, rule, fact, retract, invariant) to the journaled database with optional optimistic concurrency.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: {
        revision: { type: "integer" },
        value: {},
        deduplicated: { type: "boolean" },
      },
      required: ["revision"],
    },
  },
  {
    description:
      "Generate a Draft 2020-12 JSON Schema for valid Lion programs tailored to this database's declared relations, schemas, and library functions—ready for LLM grammar-constrained decoding.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: { mode: { type: "string" }, schema: { type: "object" } },
      required: ["schema"],
    },
  },
  {
    description:
      "Inspect the current database revision, relations, schemas, counts, active branches, and Draft 2020-12 JSON Schemas for constrained decoding.",
    inputSchema: {
      additionalProperties: false,
      properties: { branch: { type: "string" } },
      type: "object",
    },
    name: "lion_inspect",
    outputSchema: {
      type: "object",
      properties: {
        revision: { type: "integer" },
        relations: { type: "array" },
        branches: { type: "array" },
      },
      required: ["revision"],
    },
  },
  {
    description:
      "Manage persistent copy-on-write branches: fork a branch from main, list branches, merge a branch into main, or delete a branch.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: {
        action: { type: "string" },
        branches: { type: "array" },
        revision: { type: "integer" },
      },
      required: ["action"],
    },
  },
  {
    description:
      "Run static CALM monotonicity analysis on the database to partition coordination-free confluent relations from non-monotonic points of order.",
    inputSchema: {
      additionalProperties: false,
      properties: { branch: { type: "string" } },
      type: "object",
    },
    name: "lion_calm",
    outputSchema: {
      type: "object",
      properties: {
        confluent: { type: "array" },
        coordinated: { type: "array" },
      },
      required: ["confluent", "coordinated"],
    },
  },
  {
    description:
      "Synchronize state: extract or merge coordination-free CALM monotonic deltas, run O(diff) Prolly Merkle range-sync against a peer URL, or pull new WAL entries on a read replica.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: { action: { type: "string" }, revision: { type: "integer" } },
      required: ["action"],
    },
  },
  {
    description:
      "Search the database ontology (concepts, synonyms, columns, join paths) and/or full-text fact content over relations declaring `fulltext` columns.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: { query: { type: "string" }, hits: { type: "array" } },
      required: ["query"],
    },
  },
  {
    description:
      "Introspect observed column types, nested JSON payload fields, numeric bounds, row counts, and optional cursor-paginated samples for one relation or all relations.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: { relations: { type: "array" } },
    },
  },
  {
    description:
      "Pre-flight answerability check: grades how well the database ontology covers a natural-language question or list of required concepts, listing missing concepts and join paths.",
    inputSchema: {
      additionalProperties: false,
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
    outputSchema: {
      type: "object",
      properties: {
        answerable: { type: "boolean" },
        coverage: { type: "number" },
        missing: { type: "array" },
      },
    },
  },
  {
    description:
      "Compact the journal into a snapshot checkpoint and optionally garbage-collect unpinned obsolete WAL/manifest objects.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        dryRun: {
          description:
            "If true with gc, compute GC candidates without deleting objects.",
          type: "boolean",
        },
        gc: {
          description: "If true, also run object-store garbage collection.",
          type: "boolean",
        },
        graceMs: {
          description:
            "Minimum age in ms before obsolete snapshot or WAL objects are eligible for GC.",
          type: "number",
        },
        orphanGraceMs: {
          description:
            "Minimum age in ms before orphan unreferenced objects are eligible for GC.",
          type: "number",
        },
      },
      type: "object",
    },
    name: "lion_compact",
    outputSchema: {
      type: "object",
      properties: {
        compacted: { type: "boolean" },
        revision: { type: "integer" },
      },
    },
  },
  {
    description:
      "Ingest and normalize a multi-format agent execution trace (ATIF-v1.6, OpenTelemetry GenAI, Lion snapshot, or JSONL) with secret redaction, SHA-256 content hashes, optional spill handles, deterministic contaminated_pass screening, and optional (org, repo, agent) tenant partitioning.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: { type: "string" },
        format: {
          description:
            "Trace format: auto, atif, otel, lion, or jsonl (default auto).",
          enum: ["auto", "atif", "otel", "lion", "jsonl"],
          type: "string",
        },
        keepText: {
          description:
            "Store step text inline (false stores hash-verified spill handles).",
          type: "boolean",
        },
        redact: {
          description:
            "Scrub secrets, API keys, bearer tokens, and private keys before persistence (default true).",
          type: "boolean",
        },
        runId: { type: "string" },
        sourceUri: { type: "string" },
        tenant: {
          additionalProperties: false,
          properties: {
            agent: { type: "string" },
            org: { type: "string" },
            repo: { type: "string" },
          },
          type: "object",
        },
        trace: {
          description:
            "Trace payload as a JSON/JSONL string or parsed object/array.",
        },
        trustTier: {
          description:
            "Provenance trust tier: untrusted, verified_user, or host_attested (default untrusted).",
          enum: ["untrusted", "verified_user", "host_attested"],
          type: "string",
        },
      },
      required: ["trace"],
      type: "object",
    },
    name: "lion_trace_ingest",
    outputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        steps: { type: "integer" },
        contaminated: { type: "boolean" },
      },
    },
  },
  {
    description:
      "Distill candidate trace memories through contaminated_pass exclusion, trace_step index verification, conjunctive non-averaging DecisionFloors, host-only relation guards, and proposal-only staging (allowAutoApply=false) for untrusted procedural/guardrail candidates.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: { type: "string" },
        candidates: {
          description:
            "Extracted candidate memory items citing trace_step indices and 6-axis DecisionFloors scores.",
          items: { type: "object" },
          type: "array",
        },
        floors: {
          additionalProperties: false,
          properties: {
            atomic: { type: "number" },
            attribution: { type: "number" },
            distinct: { type: "number" },
            grounded: { type: "number" },
            selfContained: { type: "number" },
            useful: { type: "number" },
          },
          type: "object",
        },
        runId: { type: "string" },
        tenant: {
          additionalProperties: false,
          properties: {
            agent: { type: "string" },
            org: { type: "string" },
            repo: { type: "string" },
          },
          type: "object",
        },
      },
      required: ["runId", "candidates"],
      type: "object",
    },
    name: "lion_memory_distill",
    outputSchema: {
      type: "object",
      properties: {
        accepted: { type: "array" },
        staged: { type: "array" },
        rejected: { type: "array" },
      },
    },
  },
  {
    description:
      "Read-only bi-temporal, tenant-partitioned query over distilled agent memories, traces, pending curation proposals, and compiled workflows (supports validAtMs event-time, asOfTx transaction-time, and optional hybrid BM25 + RaBitQ ANN semanticQuery ranking).",
    inputSchema: {
      additionalProperties: false,
      properties: {
        asOfTx: { type: "integer" },
        branch: { type: "string" },
        limit: {
          description: "Optional maximum number of rows/hits to return.",
          type: "integer",
        },
        relation: {
          enum: [
            "semantic_memory",
            "procedural_memory",
            "failure_guardrail",
            "compiled_workflow",
            "trace_run",
            "curation_proposal",
          ],
          type: "string",
        },
        semanticQuery: {
          description:
            "Optional natural-language semantic query ranked via hybrid BM25 + SPANN/IVF+RaBitQ ANN (ObjectStoreVectorIndex) honoring live excise() tombstones.",
          type: "string",
        },
        tenant: {
          additionalProperties: false,
          properties: {
            agent: { type: "string" },
            org: { type: "string" },
            repo: { type: "string" },
          },
          type: "object",
        },
        topic: { type: "string" },
        validAtMs: { type: "number" },
      },
      required: ["relation"],
      type: "object",
    },
    name: "lion_memory_query",
    outputSchema: {
      type: "object",
      properties: { relation: { type: "string" }, rows: { type: "array" } },
      required: ["relation"],
    },
  },
  {
    description:
      "Operator-gated human review tool for staged untrusted trace-memory proposals (`curation_proposal`): validates a server-configured operatorToken in constant time (`timingSafeEqual`) before atomically committing host-only `memory_approval` or `proposal_rejection`.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: { type: "string" },
        decision: {
          description:
            "Review decision: 'approved' commits host-only memory_approval; 'rejected' records proposal_rejection.",
          enum: ["approved", "rejected"],
          type: "string",
        },
        note: { type: "string" },
        operatorToken: {
          description:
            "Host operator secret matching LionMcpOptions.operatorToken (checked with timingSafeEqual).",
          type: "string",
        },
        proposalId: { type: "string" },
        reviewer: { type: "string" },
        tenant: {
          additionalProperties: false,
          properties: {
            agent: { type: "string" },
            org: { type: "string" },
            repo: { type: "string" },
          },
          type: "object",
        },
      },
      required: ["proposalId", "reviewer", "decision", "operatorToken"],
      type: "object",
    },
    name: "lion_memory_approve",
    outputSchema: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        proposalId: { type: "string" },
        decision: { type: "string" },
      },
      required: ["ok"],
    },
  },
  {
    description:
      "Read-only audit of trace-to-memory health, provenance, contaminated traces, pending human-approval proposals, PoEM execution attestations, compiled workflows, and tenant isolation.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: { type: "string" },
        tenant: {
          additionalProperties: false,
          properties: {
            agent: { type: "string" },
            org: { type: "string" },
            repo: { type: "string" },
          },
          type: "object",
        },
      },
      type: "object",
    },
    name: "lion_memory_audit",
    outputSchema: {
      type: "object",
      properties: { revision: { type: "integer" } },
    },
  },
  {
    description:
      "Compile k >= 3 diverse verified clean-pass traces into a deterministic typed Lion JSON workflow (EXECUTE, DECIDE, non-routing schema-checked GENERATE) gated by recurrence break-even R >= C / (a - r) and binding checks.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        agentRunCostMicroUsd: { type: "number" },
        availableBindings: { items: { type: "string" }, type: "array" },
        branch: { type: "string" },
        compileCostMicroUsd: { type: "number" },
        expectedRuns: { type: "integer" },
        graphOverride: { type: "object" },
        minTraces: { type: "integer" },
        taskFamily: { type: "string" },
        tenant: {
          additionalProperties: false,
          properties: {
            agent: { type: "string" },
            org: { type: "string" },
            repo: { type: "string" },
          },
          type: "object",
        },
        traceRunIds: { items: { type: "string" }, type: "array" },
        workflowId: { type: "string" },
        workflowRunCostMicroUsd: { type: "number" },
      },
      required: [
        "taskFamily",
        "expectedRuns",
        "compileCostMicroUsd",
        "agentRunCostMicroUsd",
        "workflowRunCostMicroUsd",
      ],
      type: "object",
    },
    name: "lion_workflow_compile",
    outputSchema: {
      type: "object",
      properties: {
        compiled: { type: "boolean" },
        workflowId: { type: "string" },
      },
    },
  },
  FACTS_SINCE_WRITTEN_TOOL,
  ...REX_MCP_TOOLS,
];

/** Returns true iff any replica read consistency option is specified. */
export const hasConsistencyOptions = (
  options?: ConsistencyOptionBag
): boolean => {
  if (options === undefined) {
    return false;
  }
  return (
    options.consistency !== undefined ||
    options.maxStalenessMs !== undefined ||
    options.minRevision !== undefined ||
    options.allowFallback !== undefined
  );
};

/** Builds read consistency diagnostic metadata for a primary writer session. */
export const buildWriterConsistencyMeta = (
  revision: number,
  options?: WriterConsistencyOptionBag
): Record<string, unknown> => {
  if (options === undefined) {
    return {};
  }
  return {
    consistency: options.consistency ?? "strong",
    consistencyFallback:
      options.minRevision !== undefined && revision < options.minRevision,
    stalenessMs: 0,
  };
};

/** Classifies a canonical Prolly Merkle tree key prefix into its database artifact kind. */
export const prollyEntryKind = (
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

/** Returns the value when it is a string, otherwise undefined. */
export const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** Creates an epoch-gated finite-state polynomial MCP tool controller enforcing idle-boundary approved tools/list_changed transitions. */
export const createMcpPolynomialToolController = (
  enableEpochListChangedOpt: boolean | undefined,
  initialToolState: string | undefined,
  toolInterfaceStates: Readonly<Record<string, readonly string[]>> | undefined
): McpPolynomialToolController => {
  let toolEpoch = 1;
  let activeSchemaEpoch = 1;
  let turnStartEpoch = 1;
  let approvedEpoch = 1;
  let toolCallsInFlight = 0;
  let pendingToolReshape = false;
  let toolReshapeApproved = false;
  let activeToolState =
    initialToolState ??
    (toolInterfaceStates === undefined
      ? undefined
      : Object.keys(toolInterfaceStates)[0]);
  let pendingNextToolState = undefined as string | undefined;
  const enableEpochListChanged =
    enableEpochListChangedOpt === true || toolInterfaceStates !== undefined;
  return {
    approveToolListReshape: () => {
      if (!pendingToolReshape || pendingNextToolState === undefined) {
        return {
          error: "No pending MCP tool list reshape is staged.",
          ok: false,
        };
      }
      toolReshapeApproved = true;
      approvedEpoch = toolEpoch + 1;
      return { ok: true };
    },
    beginToolCallEpoch: () => {
      if (toolCallsInFlight === 0) {
        turnStartEpoch = toolEpoch;
      }
      toolCallsInFlight += 1;
    },
    commitToolListReshape: () => {
      if (toolCallsInFlight > 0) {
        return {
          committed: false,
          epoch: toolEpoch,
          reason:
            "Epoch barrier: cannot apply MCP tools/list_changed while a tool call is in flight.",
        };
      }
      if (!pendingToolReshape || pendingNextToolState === undefined) {
        return {
          committed: false,
          epoch: toolEpoch,
          reason: "No pending MCP tool list reshape is staged.",
        };
      }
      if (!toolReshapeApproved || approvedEpoch !== toolEpoch + 1) {
        return {
          committed: false,
          epoch: toolEpoch,
          reason:
            "Pending MCP tool list reshape is not approved for epoch + 1.",
        };
      }
      const nextState = pendingNextToolState;
      toolEpoch += 1;
      activeSchemaEpoch = toolEpoch;
      activeToolState = nextState;
      pendingToolReshape = false;
      toolReshapeApproved = false;
      pendingNextToolState = undefined;
      return {
        activeState: nextState,
        committed: true,
        epoch: toolEpoch,
        notification: {
          jsonrpc: "2.0" as const,
          method: "notifications/tools/list_changed" as const,
          params: { epoch: toolEpoch, state: nextState },
        },
      };
    },
    enableEpochListChanged,
    finishToolCallEpoch: () => {
      toolCallsInFlight = Math.max(0, toolCallsInFlight - 1);
    },
    getActiveTools: () => {
      if (toolInterfaceStates === undefined || activeToolState === undefined) {
        return TOOL_DEFINITIONS;
      }
      const allowed = toolInterfaceStates[activeToolState];
      if (allowed === undefined) {
        return TOOL_DEFINITIONS;
      }
      const allowedSet = new Set(allowed);
      return TOOL_DEFINITIONS.filter((t) => allowedSet.has(t.name));
    },
    getEpochState: () => {
      return {
        activeSchemaEpoch,
        activeState: activeToolState,
        approved: toolReshapeApproved,
        approvedEpoch,
        epoch: toolEpoch,
        inFlight: toolCallsInFlight > 0,
        pendingNextState: pendingNextToolState,
        pendingReshape: pendingToolReshape,
        turnStartEpoch,
      };
    },
    stageToolListReshape: (targetState: string) => {
      if (
        toolInterfaceStates === undefined ||
        toolInterfaceStates[targetState] === undefined
      ) {
        return {
          error: `${'Unknown MCP polynomial tool state "'}${targetState}${'".'}`,
          ok: false,
        };
      }
      pendingToolReshape = true;
      toolReshapeApproved = false;
      pendingNextToolState = targetState;
      return { ok: true };
    },
    toolInterfaceStates,
  };
};
