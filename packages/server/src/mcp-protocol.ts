/**
 * Pure MCP protocol schemas, lean 5-tool definitions, JSON-RPC types, consistency metadata helpers, and Prolly entry classification for `@lionlang/cli`.
 */

import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation";
import type {
  DistributedStore,
  JournalStore,
  ObjectStoreJournalStore,
  ReadConsistency,
} from "@lionlang/core/logic";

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

export interface LionMcpOptions {
  /** Optional bearer token forwarded when syncing with authenticated peers. */
  readonly authToken?: string;
  /** Auto-compact the journal after every N committed revisions (0 disables). */
  readonly compactEvery?: number;
  /** Optional DistributedStore enabling DIS metadata introspection in `lion_inspect`. */
  readonly distributedStore?: DistributedStore;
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
  readonly permissions?: DatabasePermissions;
  /** When true, opens an SWMR read-only `ReadReplica` instead of a writer. */
  readonly replica?: boolean;
  /** Optional domain scope confining reads via native filter hints. */
  readonly scopeDomain?: string;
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

/** Lean 5-tool MCP surface synced 1:1 with dispatch cases in `mcp.ts`. */
export const TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    description:
      "Evaluate a read-only Lion JSON expression, proof/* goal, or assuming counterfactual against the session database.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        incomplete: {
          description: "If true, evaluate partial programs with holes.",
          type: "boolean",
        },
        program: { description: "Lion JSON expression to evaluate." },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_eval",
    outputSchema: {
      type: "object",
      properties: {
        diagnostics: { type: "array" },
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
    },
  },
  {
    description:
      "Statically check and lint a Lion JSON program without running it; returns diagnostics, lints, holes, and optional RFC 6902 auto-fix patches.",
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
        diagnostics: { type: "array" },
        fixes: { type: "array" },
        holes: { type: "array" },
        lints: { type: "array" },
        ok: { type: "boolean" },
        patched: {},
      },
      required: ["ok", "diagnostics"],
    },
  },
  {
    description:
      "Execute a Lion Datalog `query` or `find` form with automatic ontology diagnostics when results are empty.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        explain: {
          description:
            "If true, returns the static cost-based EXPLAIN query plan without executing.",
          type: "boolean",
        },
        query: {
          description: "Lion `query`, `find`, or predicate atom form to run.",
        },
      },
      required: ["query"],
      type: "object",
    },
    name: "lion_query",
    outputSchema: {
      type: "object",
      properties: {
        diagnostics: { type: "array" },
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
    },
  },
  {
    description:
      "Explain why a Lion fact or derived goal holds (or fails) via provenance derivations and rule dependencies.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        fact: {
          description:
            "Target fact atom `[rel, ...args]` or `[why, atom]` form.",
        },
      },
      required: ["fact"],
      type: "object",
    },
    name: "lion_why",
    outputSchema: {
      type: "object",
      properties: {
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
    },
  },
  {
    description:
      "Inspect relations, rules, invariants, schemas, foreign keys, and CALM monotonicity across the session database.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        dis: {
          description:
            "If true and a DistributedStore is attached, includes DIS branch heads and commit metadata.",
          type: "boolean",
        },
        relation: {
          description: "Optional single relation name filter.",
          type: "string",
        },
      },
      type: "object",
    },
    name: "lion_inspect",
    outputSchema: {
      type: "object",
      properties: {
        revision: { type: "integer" },
        totalFacts: { type: "integer" },
      },
      required: ["revision"],
    },
  },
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
  if (key.startsWith("0:rel:") || key.startsWith("2z:rel:")) {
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

/** Creates an epoch-gated finite-state polynomial MCP tool controller. */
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
  let pendingNextToolState: string | undefined;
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
      if (toolCallsInFlight > 0) {
        return {
          error:
            "Cannot approve tool list reshape mid-call; wait for idle boundary.",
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
    getEpochState: () => ({
      activeSchemaEpoch,
      activeState: activeToolState,
      approved: toolReshapeApproved,
      approvedEpoch,
      epoch: toolEpoch,
      inFlight: toolCallsInFlight > 0,
      pendingNextState: pendingNextToolState,
      pendingReshape: pendingToolReshape,
      turnStartEpoch,
    }),
    stageToolListReshape: (targetState: string) => {
      if (
        toolInterfaceStates === undefined ||
        toolInterfaceStates[targetState] === undefined
      ) {
        return {
          error: `Unknown MCP polynomial tool state "${targetState}".`,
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

/** Normalizes a raw MCP query argument into a Lion `query`/`find` form, optionally injecting `{ explain: true }`. */
export const normalizeQueryFormWithExplain = (
  raw: unknown,
  explain = false
): unknown => {
  if (!Array.isArray(raw)) {
    return explain ? ["query", raw, { explain: true }] : raw;
  }
  const head = raw[0];
  if (!explain) {
    if (typeof head === "string" && head !== "query" && head !== "find") {
      return ["query", raw];
    }
    return raw;
  }
  if (head === "query") {
    if (raw.length === 2) {
      return ["query", raw[1], { explain: true }];
    }
    if (
      raw.length === 3 &&
      typeof raw[2] === "object" &&
      raw[2] !== null &&
      !Array.isArray(raw[2])
    ) {
      return [
        "query",
        raw[1],
        { ...(raw[2] as Record<string, unknown>), explain: true },
      ];
    }
    return raw;
  }
  if (head === "find") {
    return raw.length === 3 ? ["query", raw[2], { explain: true }] : raw;
  }
  return ["query", raw, { explain: true }];
};

/** Validates declared boolean property types for an MCP tool call; returns an error message on type mismatch. */
export const validateDeclaredBooleanArgs = (
  toolName: unknown,
  args: Readonly<Record<string, unknown>>
): string | undefined => {
  const def = TOOL_DEFINITIONS.find((t) => t.name === toolName);
  if (def === undefined) {
    return undefined;
  }
  const props = (def.inputSchema.properties ?? {}) as Readonly<
    Record<string, { readonly type?: string }>
  >;
  for (const [key, spec] of Object.entries(props)) {
    if (
      spec?.type === "boolean" &&
      args[key] !== undefined &&
      typeof args[key] !== "boolean"
    ) {
      return `Argument "${key}" for ${String(toolName)} must be a boolean.`;
    }
  }
  return undefined;
};

/** Normalizes a raw MCP fact argument into a Lion `["why", atom]` form. */
export const normalizeWhyForm = (raw: unknown): unknown =>
  Array.isArray(raw) && raw[0] === "why" ? raw : ["why", raw];
