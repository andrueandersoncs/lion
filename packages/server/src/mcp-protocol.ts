/**
 * Pure MCP protocol schemas, canonical 5-tool definitions, JSON-RPC types, and
 * epoch-gated polynomial tool-state controller for `@lionlang/server`.
 */

import type { CapInterface, RuntimeVal } from "@lionlang/core";
import type { DistributedStore, ObjectStore } from "@lionlang/store/browser";
import { validateDeclaredBooleanArgs as validateDeclaredBooleanArgsCore } from "./mcp-core.ts";

export {
  normalizeQueryForm,
  normalizeWhyForm,
  optionalString,
} from "./mcp-core.ts";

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
  /** Optional custom host bindings passed to `@lionlang/core` (`makeHostFn`). */
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  /** Optional write capability interface override (default `HOST_INTERFACE`, attenuated when read-only). */
  readonly capabilities?: CapInterface;
  /** Optional `DistributedStore` backing durable commits, branches, diff, merge, audit, and GC. */
  readonly distributedStore?: DistributedStore;
  /** Opt-in epoch-gated MCP `tools/list_changed` capability and polynomial state narrowing. */
  readonly enableEpochListChanged?: boolean;
  /** Cooperative fuel budget per evaluation/commit (default 100_000). */
  readonly fuelBudget?: number;
  /** Optional initial polynomial tool-interface state key in `toolInterfaceStates`. */
  readonly initialToolState?: string;
  /** Optional cooperative wall-clock duration budget in ms per evaluation. */
  readonly maxDurationMs?: number;
  /** Optional maximum base facts allowed in the session database. */
  readonly maxFacts?: number;
  /** Optional backing `ObjectStore` when `distributedStore` is not supplied directly. */
  readonly objectStore?: ObjectStore;
  /** Optional object key prefix when constructing a `DistributedStore` from `objectStore`. */
  readonly prefix?: string;
  /** When true, attenuates all session operations to read-only (blocks writes with 403). */
  readonly readOnly?: boolean;
  /** When true, opens a read-only SWMR replica tracking `distributedStore`. */
  readonly replica?: boolean;
  /** Optional domain scope identifier bound to this session. */
  readonly scopeDomain?: string;
  /** Optional finite-state polynomial map of `stateId -> allowed MCP tool names`. */
  readonly toolInterfaceStates?: Readonly<Record<string, readonly string[]>>;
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

/** Canonical 5-tool MCP surface synced 1:1 with dispatch cases in `session-mcp.ts`. */
export const TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    description:
      "Evaluate a read-only Lion JSON S-expression, `prove`/`verify`/`check-system`/`disambiguate` goal, or `assuming` counterfactual against the session database.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        incomplete: {
          description:
            "If true, evaluate partial programs containing typed holes.",
          type: "boolean",
        },
        program: { description: "Lion JSON S-expression to evaluate." },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_eval",
    outputSchema: {
      type: "object",
      properties: {
        holes: { type: "array" },
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
    },
  },
  {
    description:
      "Statically analyze and lint a Lion JSON S-expression without running it; returns diagnostics, bindings, effect tier, and typed holes.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        program: { description: "Lion JSON S-expression to validate." },
      },
      required: ["program"],
      type: "object",
    },
    name: "lion_check",
    outputSchema: {
      type: "object",
      properties: {
        bindings: { type: "array" },
        diagnostics: { type: "array" },
        effectTier: { type: "string" },
        holes: { type: "array" },
        ok: { type: "boolean" },
      },
      required: ["ok", "diagnostics"],
    },
  },
  {
    description:
      'Execute a canonical Lion Datalog `query` form (`["query", goal, ...moreGoals]`) or relation goal atom against the session database.',
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        query: {
          description:
            "Lion `query` form or relation goal `[rel, ...args]` to run.",
        },
      },
      required: ["query"],
      type: "object",
    },
    name: "lion_query",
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
      "Explain why a Lion fact or derived goal holds (or fails/is undecided) via Well-Founded Semantics provenance derivations.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        fact: {
          description:
            'Target fact atom `[rel, ...args]` or `["why", atom]` form.',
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
      "Inspect relations, rules, fact counts, Prolly Merkle root, CALM monotonicity, and optional DIS branch metadata across the session database.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        branch: {
          description: "Optional branch name (defaults to main).",
          type: "string",
        },
        dis: {
          description:
            "If true, includes DistributedStore branch heads and commit metadata.",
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

/** Validates declared boolean property types for an MCP tool call; returns an error message on type mismatch. */
export const validateDeclaredBooleanArgs = (
  toolName: unknown,
  args: Readonly<Record<string, unknown>>
): string | undefined =>
  validateDeclaredBooleanArgsCore(TOOL_DEFINITIONS, toolName, args);
