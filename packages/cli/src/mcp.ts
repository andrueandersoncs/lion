/**
 * Lean Model Context Protocol (MCP) JSON-RPC 2.0 server and runtime session
 * for Lion CLI (`lion_eval`, `lion_check`, `lion_query`, `lion_why`, `lion_inspect`).
 */

import {
  type DatabasePermissions,
  decodeWire,
  type ExecutionLimits,
  encodeWire,
  runIncomplete,
  runWithMetrics,
} from "@lionlang/core/evaluation";
import {
  type DistributedStore,
  type JournaledDatabase,
  type LogicDatabase,
  MemoryJournalStore,
  openJournal,
  probeEmptyQuery,
} from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import {
  buildInspectPayload,
  checkProgramOnDatabase,
  formatToolCallExit,
  normalizeWhyForm,
  runMcpStdioLoop,
  validateToolArguments,
} from "@lionlang/server/mcp-core";
import { Effect } from "effect";
import cliPackageJson from "../package.json" with { type: "json" };
import {
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  normalizeQueryFormWithExplain,
  optionalString,
  PROTOCOL_VERSION,
  TOOL_DEFINITIONS,
  validateDeclaredBooleanArgs,
} from "./mcp-protocol.ts";

export {
  DATA_NOT_INSTRUCTIONS_NOTE,
  extractErrorInfo,
} from "@lionlang/server/mcp-core";
export type {
  JsonRpcRequest,
  JsonRpcResponse,
  LionMcpOptions,
  McpToolDefinition,
} from "./mcp-protocol.ts";

export interface EvalReadOnlyOptions {
  readonly incomplete?: boolean;
}

export interface McpCommitOptions {
  readonly expectedRevision?: number;
  readonly idempotencyKey?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

/** Stateful sandboxed Lion session backing the lean CLI MCP server. */
export class LionRuntimeSession {
  readonly distributedStore: DistributedStore | undefined;
  readonly environment: Record<string, unknown>;
  readonly journal: JournaledDatabase;
  readonly limits: ExecutionLimits | undefined;
  readonly permissions: DatabasePermissions | undefined;

  private constructor(params: {
    readonly distributedStore?: DistributedStore;
    readonly environment: Record<string, unknown>;
    readonly journal: JournaledDatabase;
    readonly limits?: ExecutionLimits;
    readonly permissions?: DatabasePermissions;
  }) {
    this.distributedStore = params.distributedStore;
    this.environment = params.environment;
    this.journal = params.journal;
    this.limits = params.limits;
    this.permissions = params.permissions;
  }

  get revision(): number {
    return this.journal.revision;
  }

  get database(): LogicDatabase {
    return this.journal.database;
  }

  static create(
    options: LionMcpOptions = {}
  ): Effect.Effect<LionRuntimeSession, unknown> {
    const environment = options.environment ?? { ...safeStdlib };
    const store = options.store ?? new MemoryJournalStore();
    return Effect.map(
      openJournal(store, environment),
      (journal) =>
        new LionRuntimeSession({
          ...(options.distributedStore === undefined
            ? {}
            : { distributedStore: options.distributedStore }),
          environment,
          journal,
          ...(options.limits === undefined ? {} : { limits: options.limits }),
          ...(options.permissions === undefined
            ? {}
            : { permissions: options.permissions }),
        })
    );
  }

  private assertMainBranch(branchName?: string): Effect.Effect<void, Error> {
    return branchName === undefined || branchName === "main"
      ? Effect.void
      : Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }

  check(
    program: unknown,
    applyFixes = false
  ): Effect.Effect<Record<string, unknown>, unknown> {
    return checkProgramOnDatabase(
      this.database,
      this.environment,
      program,
      applyFixes
    );
  }

  evalReadOnly(
    program: unknown,
    branchName?: string,
    options?: EvalReadOnlyOptions
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.assertMainBranch(branchName);
      const decoded = yield* decodeWire(program);
      if (options?.incomplete === true) {
        const report = yield* runIncomplete(decoded, self.environment, {
          database: self.journal.database,
          ...(self.limits === undefined ? {} : { limits: self.limits }),
          permissions: { readOnly: true },
        });
        return {
          holeReport: report,
          revision: self.journal.revision,
          value: encodeWire(report.partialResult),
        };
      }
      const evaluated = yield* runWithMetrics(decoded, self.environment, {
        database: self.journal.database,
        ...(self.limits === undefined ? {} : { limits: self.limits }),
        permissions: { readOnly: true },
      });
      const diagnostics =
        Array.isArray(evaluated.value) && evaluated.value.length === 0
          ? probeEmptyQuery(self.journal.database, decoded)
          : [];
      return {
        ...(diagnostics.length === 0 ? {} : { diagnostics }),
        metrics: evaluated.metrics,
        revision: self.journal.revision,
        value: evaluated.value,
      };
    });
  }

  commit(
    program: unknown,
    options: McpCommitOptions = {}
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      const decoded = yield* decodeWire(program);
      const result = yield* self.journal.commit(decoded, {
        ...(options.expectedRevision === undefined
          ? {}
          : { expectedRevision: options.expectedRevision }),
        ...(options.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: options.idempotencyKey }),
        ...(self.limits === undefined ? {} : { limits: self.limits }),
        ...(options.meta === undefined ? {} : { meta: options.meta }),
        ...(self.permissions === undefined
          ? {}
          : { permissions: self.permissions }),
      });
      return {
        changed: result.changed,
        ...(result.deduplicated === true ? { deduplicated: true } : {}),
        metrics: result.metrics,
        revision: result.revision,
        value: result.value,
      };
    });
  }

  explainQuery(
    rawQuery: unknown,
    branchName?: string
  ): Effect.Effect<Record<string, unknown>, unknown> {
    return this.evalReadOnly(
      normalizeQueryFormWithExplain(rawQuery, true),
      branchName
    );
  }

  inspect(
    branchName?: string,
    relationFilter?: string,
    includeDis = false
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.assertMainBranch(branchName);
      return yield* buildInspectPayload({
        db: self.database,
        ...(self.distributedStore === undefined
          ? {}
          : { distributedStore: self.distributedStore }),
        includeDis,
        ...(relationFilter === undefined ? {} : { relationFilter }),
        revision: self.journal.revision,
      });
    });
  }
}

const dispatchTool = (
  session: LionRuntimeSession,
  name: unknown,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> | undefined => {
  switch (name) {
    case "lion_eval":
      return session.evalReadOnly(args.program, optionalString(args.branch), {
        ...(args.incomplete === true ? { incomplete: true } : {}),
      });
    case "lion_check":
      return session.check(args.program, args.applyFixes === true);
    case "lion_query":
      return args.explain === true
        ? session.explainQuery(args.query, optionalString(args.branch))
        : session.evalReadOnly(
            normalizeQueryFormWithExplain(args.query, false),
            optionalString(args.branch)
          );
    case "lion_why":
      return session.evalReadOnly(
        normalizeWhyForm(args.fact),
        optionalString(args.branch)
      );
    case "lion_inspect":
      return session.inspect(
        optionalString(args.branch),
        optionalString(args.relation),
        args.dis === true
      );
    default:
      return undefined;
  }
};

const ALLOWED_TOOL_ARGS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  TOOL_DEFINITIONS.map((tool) => [
    tool.name,
    new Set(
      Object.keys(
        (tool.inputSchema.properties ?? {}) as Readonly<Record<string, unknown>>
      )
    ),
  ])
);

const handleToolCall = (
  session: LionRuntimeSession,
  id: number | string | null,
  params: Readonly<Record<string, unknown>>
): Effect.Effect<JsonRpcResponse> =>
  Effect.gen(function* () {
    const rawArgs = (params.arguments ?? {}) as Record<string, unknown>;
    const argError =
      validateToolArguments(ALLOWED_TOOL_ARGS, params.name, rawArgs) ??
      validateDeclaredBooleanArgs(params.name, rawArgs);
    if (argError !== undefined) {
      return {
        id,
        jsonrpc: "2.0" as const,
        result: {
          content: [
            { text: `InvalidArgumentsError: ${argError}`, type: "text" },
          ],
          isError: true,
        },
      };
    }
    const effect = dispatchTool(session, params.name, rawArgs);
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
    return formatToolCallExit(id, params.name, exit);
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
          serverInfo: { name: "lion-mcp", version: cliPackageJson.version },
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
    yield* runMcpStdioLoop((req) => handleMcpRequest(session, req));
  });
