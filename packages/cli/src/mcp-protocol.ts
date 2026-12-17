/**
 * Pure MCP protocol schemas, lean 5-tool definitions, and JSON-RPC types for
 * `@lionlang/cli`, sharing core normalization and validation with `@lionlang/server/mcp-core`.
 */

import { validateDeclaredBooleanArgs as validateDeclaredBooleanArgsCore } from "@lionlang/server/mcp-core";

export type { LionMcpOptions } from "@lionlang/server";
export {
  normalizeQueryForm,
  normalizeWhyForm,
  optionalString,
} from "@lionlang/server/mcp-core";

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
      properties: {
        holes: { type: "array" },
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
      type: "object",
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
      properties: {
        bindings: { type: "array" },
        diagnostics: { type: "array" },
        effectTier: { type: "string" },
        holes: { type: "array" },
        ok: { type: "boolean" },
      },
      required: ["ok", "diagnostics"],
      type: "object",
    },
  },
  {
    description:
      'Execute a canonical Lion Datalog `query` form (`["query", goal, ...moreGoals]`) or relation goal atom against the session database, or return a static EXPLAIN plan with `explain: true`.',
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
          description:
            "Lion `query` form or relation goal `[rel, ...args]` to run.",
        },
      },
      required: ["query"],
      type: "object",
    },
    name: "lion_query",
    outputSchema: {
      properties: {
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
      type: "object",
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
      properties: {
        revision: { type: "integer" },
        value: {},
      },
      required: ["revision", "value"],
      type: "object",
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
      properties: {
        revision: { type: "integer" },
        totalFacts: { type: "integer" },
      },
      required: ["revision"],
      type: "object",
    },
  },
];

/** Validates declared boolean property types for an MCP tool call; returns an error message on type mismatch. */
export const validateDeclaredBooleanArgs = (
  toolName: unknown,
  args: Readonly<Record<string, unknown>>
): string | undefined =>
  validateDeclaredBooleanArgsCore(TOOL_DEFINITIONS, toolName, args);
