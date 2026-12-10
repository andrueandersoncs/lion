/**
 * Verified pure MCP tool descriptors and /rex/callback Lion transaction builder for Superlogical Rex integration.
 */

export const REX_MCP_TOOLS = [
  {
    description:
      "Inspect Superlogical Rex attachment status ($REX_BLOCK, $REX_SERVER), Rex version/API revision, and sessions via help.all-validated bindings.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        server: {
          description:
            "Optional Rex server target (-S <server>) to query instead of local default.",
          type: "string",
        },
      },
      type: "object",
    },
    name: "lion_rex_status",
    outputSchema: {
      additionalProperties: false,
      properties: {
        attached: { type: "boolean" },
        blockId: { type: "string" },
        server: { type: "string" },
        sessions: { type: "array" },
        version: { type: "string" },
      },
      required: ["attached"],
      type: "object",
    },
  },
  {
    description:
      "Query Lion's declarative Datalog RexWorkspaceConductor attention queue (blocked_permission, error, blocked_question, done) ranked by priority.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        server: {
          description:
            "Optional Rex server target (-S <server>) to query instead of local default.",
          type: "string",
        },
      },
      type: "object",
    },
    name: "lion_rex_attention",
    outputSchema: {
      additionalProperties: false,
      properties: { count: { type: "integer" }, items: { type: "array" } },
      required: ["items"],
      type: "object",
    },
  },
  {
    description:
      "Evaluate a proposed Rex terminal.write against Lion's unsafe_rex_write Datalog policy with kernel-checked why provenance before optionally sending.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        blockId: {
          description: "Target Rex block id (defaults to $REX_BLOCK).",
          type: "string",
        },
        data: {
          description: "Text payload to evaluate/write.",
          type: "string",
        },
        execute: {
          description:
            "If true and Lion's unsafe_rex_write check allows the write, send via terminal.write.",
          type: "boolean",
        },
        owner: {
          description: 'Block owner ("lion" or "user"). Defaults to "user".',
          enum: ["lion", "user"],
          type: "string",
        },
        process: {
          description:
            'Foreground process name in the block (e.g. "zsh", "ssh", "sudo").',
          type: "string",
        },
        sessionId: { description: "Target Rex session id.", type: "string" },
        userApproved: {
          description: "Whether the human explicitly approved this write.",
          type: "boolean",
        },
      },
      required: ["data"],
      type: "object",
    },
    name: "lion_rex_propose_write",
    outputSchema: {
      additionalProperties: false,
      properties: {
        allowed: { type: "boolean" },
        executed: { type: "boolean" },
        reasons: { type: "array" },
      },
      required: ["allowed", "executed"],
      type: "object",
    },
  },
] as const;

/** Returns true iff name is one of the 3 focused Lion Rex MCP tools. */
export const isRexMcpToolName = (name: string): boolean =>
  name === "lion_rex_status" ||
  name === "lion_rex_attention" ||
  name === "lion_rex_propose_write";

/** Builds a canonical 6-column rex_callback_event Lion fact form: (id, session_id, block_id, source, payload, ts). */
export const buildRexCallbackFact = (
  id: string,
  sessionId: string,
  blockId: string,
  source: string,
  payloadJson: string,
  timestampMs: number
): readonly unknown[] => [
  "fact",
  [
    "rex_callback_event",
    ["quote", id],
    ["quote", sessionId],
    ["quote", blockId],
    ["quote", source],
    ["quote", payloadJson],
    timestampMs,
  ],
];

/** Builds a self-contained Lion transaction asserting a canonical 6-column provenance-tracked rex_callback_event fact. */
export const buildRexCallbackProgram = (
  id: string,
  sessionId: string,
  blockId: string,
  source: string,
  payloadJson: string,
  timestampMs: number
): readonly unknown[] => [
  "begin",
  [
    "relation",
    "rex_callback_event",
    ["id", "session_id", "block_id", "source", "payload", "ts"],
    { key: ["id"] },
  ],
  buildRexCallbackFact(
    id,
    sessionId,
    blockId,
    source,
    payloadJson,
    timestampMs
  ),
];
