/**
 * Model Context Protocol (MCP) JSON-RPC 2.0 request handler and stdio server
 * loop built on `LionRuntimeSession` and `mcp-core.ts`.
 */

import serverPackageJson from "../package.json" with { type: "json" };
import {
  formatToolCallResult,
  runMcpStdioLoop,
  validateToolArguments,
} from "./mcp-core.ts";
import {
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  normalizeQueryForm,
  normalizeWhyForm,
  optionalString,
  PROTOCOL_VERSION,
  TOOL_DEFINITIONS,
  validateDeclaredBooleanArgs,
} from "./mcp-protocol.ts";
import { LionRuntimeSession } from "./session.ts";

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

const dispatchTool = async (
  session: LionRuntimeSession,
  name: unknown,
  args: Record<string, unknown>
): Promise<
  { readonly found: true; readonly value: unknown } | { readonly found: false }
> => {
  switch (name) {
    case "lion_eval":
      return {
        found: true,
        value: session.evalReadOnly(args.program, optionalString(args.branch), {
          ...(args.incomplete === true ? { incomplete: true } : {}),
        }),
      };
    case "lion_check":
      return {
        found: true,
        value: session.check(args.program),
      };
    case "lion_query":
      return {
        found: true,
        value: session.evalReadOnly(
          normalizeQueryForm(args.query),
          optionalString(args.branch)
        ),
      };
    case "lion_why":
      return {
        found: true,
        value: session.evalReadOnly(
          normalizeWhyForm(args.fact),
          optionalString(args.branch)
        ),
      };
    case "lion_inspect":
      return {
        found: true,
        value: await session.inspect(
          optionalString(args.branch),
          optionalString(args.relation),
          args.dis === true
        ),
      };
    default:
      return { found: false };
  }
};

const handleToolCall = async (
  session: LionRuntimeSession,
  id: number | string | null,
  params: Readonly<Record<string, unknown>>
): Promise<JsonRpcResponse> => {
  const rawArgs = (params.arguments ?? {}) as Record<string, unknown>;
  const activeTools = session.getActiveTools();
  if (
    session.toolInterfaceStates !== undefined &&
    !activeTools.some((t) => t.name === params.name)
  ) {
    return {
      id,
      jsonrpc: "2.0" as const,
      result: {
        content: [
          {
            text: `PolynomialInterfaceError: Tool "${String(params.name)}" is not exposed in active MCP state "${session.getToolInterfaceEpochState().activeState ?? "default"}".`,
            type: "text",
          },
        ],
        isError: true,
      },
    };
  }
  const argError =
    validateToolArguments(ALLOWED_TOOL_ARGS, params.name, rawArgs) ??
    validateDeclaredBooleanArgs(params.name, rawArgs);
  if (argError !== undefined) {
    return {
      id,
      jsonrpc: "2.0" as const,
      result: {
        content: [{ text: `InvalidArgumentsError: ${argError}`, type: "text" }],
        isError: true,
      },
    };
  }

  session.beginToolCallEpoch();
  try {
    const dispatched = await dispatchTool(session, params.name, rawArgs);
    if (!dispatched.found) {
      return {
        error: {
          code: -32_601,
          message: `Unknown tool "${String(params.name)}".`,
        },
        id,
        jsonrpc: "2.0" as const,
      };
    }
    return formatToolCallResult(id, params.name, {
      ok: true,
      value: dispatched.value,
    });
  } catch (error) {
    return formatToolCallResult(id, params.name, { error, ok: false });
  } finally {
    session.finishToolCallEpoch();
  }
};

/** Handles one MCP JSON-RPC 2.0 request against `session`. */
export const handleMcpRequest = (
  session: LionRuntimeSession,
  request: JsonRpcRequest
): Promise<JsonRpcResponse | undefined> => {
  const id = request.id ?? null;
  switch (request.method) {
    case "notifications/initialized":
      return Promise.resolve(undefined);
    case "initialize":
      return Promise.resolve({
        id,
        jsonrpc: "2.0",
        result: {
          capabilities: {
            tools: session.enableEpochListChanged ? { listChanged: true } : {},
          },
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: {
            name: "lion-mcp",
            version: serverPackageJson.version,
          },
        },
      });
    case "ping":
      return Promise.resolve({ id, jsonrpc: "2.0", result: {} });
    case "tools/list":
      return Promise.resolve({
        id,
        jsonrpc: "2.0",
        result: { tools: session.getActiveTools() },
      });
    case "tools/call":
      return handleToolCall(session, id, request.params ?? {});
    default:
      return Promise.resolve({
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
export const serveMcpStdio = async (
  options: LionMcpOptions = {}
): Promise<void> => {
  const session = await LionRuntimeSession.create(options);
  await runMcpStdioLoop((req) => handleMcpRequest(session, req));
};
