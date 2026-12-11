/**
 * Pure MCP protocol schemas, lean 5-tool definitions, and JSON-RPC types for `@lionlang/cli`.
 */

import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation";
import type { DistributedStore, JournalStore } from "@lionlang/core/logic";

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
  readonly distributedStore?: DistributedStore;
  readonly environment?: Record<string, unknown>;
  readonly limits?: ExecutionLimits;
  readonly permissions?: DatabasePermissions;
  readonly store?: JournalStore;
}

export interface McpToolDefinition {
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly name: string;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
}

export const PROTOCOL_VERSION: string = "2024-11-05";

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

import { validateDeclaredBooleanArgs as validateDeclaredBooleanArgsCore } from "@lionlang/server/mcp-core";

export {
  normalizeQueryFormWithExplain,
  optionalString,
} from "@lionlang/server/mcp-core";

/** Validates declared boolean property types for an MCP tool call; returns an error message on type mismatch. */
export const validateDeclaredBooleanArgs = (
  toolName: unknown,
  args: Readonly<Record<string, unknown>>
): string | undefined =>
  validateDeclaredBooleanArgsCore(TOOL_DEFINITIONS, toolName, args);
