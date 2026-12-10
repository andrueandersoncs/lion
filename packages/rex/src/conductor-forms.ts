/**
 * Spec-extracted pure Lion Datalog fact/query form builders and event-to-block reducers for RexWorkspaceConductor.
 */

import type { RexEventRecord } from "./events.ts";
import { buildRexCallbackFact } from "./mcp-kernel.ts";

export interface RexHostFactInput {
  readonly active: boolean;
  readonly api_revision: number;
  readonly connected: boolean;
  readonly id: string;
  readonly label: string;
  readonly server_arg: string;
  readonly tier: "tier1-documented" | "tier2-live";
}

export interface RexSessionFactInput {
  readonly host: string;
  readonly id: string;
  readonly label: string;
}

export interface RexWindowFactInput {
  readonly active: boolean;
  readonly id: string;
  readonly label: string;
  readonly session_id: string;
}

export interface RexBlockFactInput {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly msg: string;
  readonly owner: "lion" | "user";
  readonly process: string;
  readonly pwd: string;
  readonly session_id: string;
  readonly status: string;
  readonly window_id: string;
}

export interface RexCanvasTileFactInput {
  readonly block_id: string;
  readonly group_id: string;
  readonly h: number;
  readonly id: string;
  readonly session_id: string;
  readonly tile_kind: "lion-node" | "rex-terminal";
  readonly title: string;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface RexCanvasEdgeFactInput {
  readonly from_tile: string;
  readonly id: string;
  readonly label: string;
  readonly to_tile: string;
}

/** Clamps canvas tile width/height to safe visible minimum dimensions (>= 180w x 120h). */
export const clampTileMinSize = (val: number, minVal: number): number =>
  val > minVal ? val : minVal;

export const buildUpsertHostForm = (h: RexHostFactInput): unknown => [
  "fact",
  [
    "rex_host",
    ["quote", h.id],
    ["quote", h.label],
    ["quote", h.server_arg],
    h.active,
    h.connected,
    ["quote", h.tier],
    h.api_revision,
  ],
];

export const buildUpsertSessionForm = (s: RexSessionFactInput): unknown => [
  "fact",
  ["rex_session", ["quote", s.id], ["quote", s.label], ["quote", s.host]],
];

export const buildUpsertWindowForm = (w: RexWindowFactInput): unknown => [
  "fact",
  [
    "rex_window",
    ["quote", w.id],
    ["quote", w.session_id],
    ["quote", w.label],
    w.active,
  ],
];

export const buildUpsertBlockForm = (b: RexBlockFactInput): unknown => [
  "fact",
  [
    "rex_block",
    ["quote", b.id],
    ["quote", b.session_id],
    ["quote", b.window_id],
    ["quote", b.label],
    ["quote", b.owner],
    ["quote", b.process],
    ["quote", b.pwd],
    ["quote", b.status],
    ["quote", b.kind],
    ["quote", b.msg],
  ],
];

export const buildUpsertCanvasTileForm = (
  t: RexCanvasTileFactInput
): unknown => [
  "fact",
  [
    "rex_canvas_tile",
    ["quote", t.id],
    ["quote", t.tile_kind],
    ["quote", t.session_id],
    ["quote", t.block_id],
    Math.round(t.x),
    Math.round(t.y),
    clampTileMinSize(Math.round(t.w), 180),
    clampTileMinSize(Math.round(t.h), 120),
    ["quote", t.group_id],
    ["quote", t.title],
  ],
];

export const buildUpsertCanvasEdgeForm = (
  e: RexCanvasEdgeFactInput
): unknown => [
  "fact",
  [
    "rex_canvas_edge",
    ["quote", e.id],
    ["quote", e.from_tile],
    ["quote", e.to_tile],
    ["quote", e.label],
  ],
];

export const buildRecordCallbackForm = (
  id: string,
  sessionId: string,
  blockId: string,
  source: string,
  payloadJson: string,
  timestampMs: number
): unknown =>
  buildRexCallbackFact(
    id,
    sessionId,
    blockId,
    source,
    payloadJson,
    timestampMs
  );

export const buildProposedWriteFactForm = (
  proposalId: string,
  blockId: string,
  text: string,
  approved: boolean
): unknown => [
  "fact",
  [
    "proposed_rex_write",
    ["quote", proposalId],
    ["quote", blockId],
    ["quote", text],
    approved,
  ],
];

export const buildGetHostsQueryForm = (): unknown => [
  "query",
  [
    "rex_host",
    "?id",
    "?label",
    "?server_arg",
    "?active",
    "?connected",
    "?tier",
    "?api_revision",
  ],
  { order: "id" },
];

export const buildGetBlockQueryForm = (blockId: string): unknown => [
  "query",
  [
    "rex_block",
    ["quote", blockId],
    "?session_id",
    "?window_id",
    "?label",
    "?owner",
    "?process",
    "?pwd",
    "?status",
    "?kind",
    "?msg",
  ],
];

export const buildGetAttentionQueryForm = (federated: boolean): unknown =>
  federated
    ? [
        "query",
        [
          "attention_needed",
          "?host_id",
          "?block_id",
          "?session_id",
          "?priority",
          "?reason",
          "?msg",
        ],
        { order: ["priority", "host_id", "block_id"] },
      ]
    : [
        "query",
        [
          "attention_queue",
          "?block_id",
          "?session_id",
          "?priority",
          "?reason",
          "?msg",
        ],
        { order: ["priority", "block_id"] },
      ];

export const buildProposeWriteQueryForm = (
  proposalId: string,
  blockId: string
): unknown => [
  "begin",
  [
    "define",
    "reasons",
    [
      "find",
      "?r",
      ["unsafe_rex_write", ["quote", proposalId], ["quote", blockId], "?r"],
    ],
  ],
  [
    "define",
    "safe",
    ["find", "?bid", ["safe_rex_write", ["quote", proposalId], "?bid"]],
  ],
  [
    "define",
    "proofTree",
    [
      "cond",
      [
        ["number/greaterThan", ["array/length", "reasons"], 0],
        [
          "why",
          [
            "unsafe_rex_write",
            ["quote", proposalId],
            ["quote", blockId],
            ["array/head", "reasons"],
          ],
        ],
      ],
      [
        ["number/greaterThan", ["array/length", "safe"], 0],
        ["why", ["safe_rex_write", ["quote", proposalId], ["quote", blockId]]],
      ],
      ["else", null],
    ],
  ],
  {
    allowed: ["number/greaterThan", ["array/length", "safe"], 0],
    proofValid: [
      "cond",
      [["value/null?", "proofTree"], false],
      ["else", ["proof/valid?", "proofTree"]],
    ],
    reasons: "reasons",
    why: "proofTree",
  },
];

export const buildSimulateApprovalForm = (
  existing: RexBlockFactInput,
  federated: boolean
): unknown => [
  "assuming",
  buildUpsertBlockForm({
    ...existing,
    kind: "none",
    msg: "approved",
    status: "done",
  }),
  federated
    ? [
        "query",
        [
          "attention_needed",
          "?host_id",
          "?block_id",
          "?session_id",
          "?priority",
          "?reason",
          "?msg",
        ],
        { order: ["priority", "host_id", "block_id"] },
      ]
    : [
        "query",
        [
          "attention_queue",
          "?block_id",
          "?session_id",
          "?priority",
          "?reason",
          "?msg",
        ],
        { order: ["priority", "block_id"] },
      ],
];

export const buildCanvasStateQueryForm = (): unknown => ({
  attentionNeeded: [
    "query",
    [
      "attention_needed",
      "?host_id",
      "?block_id",
      "?session_id",
      "?priority",
      "?reason",
      "?msg",
    ],
    { order: ["priority", "host_id", "block_id"] },
  ],
  attentionQueue: [
    "query",
    [
      "attention_queue",
      "?block_id",
      "?session_id",
      "?priority",
      "?reason",
      "?msg",
    ],
    { order: ["priority", "block_id"] },
  ],
  blocks: [
    "query",
    [
      "rex_block",
      "?id",
      "?session_id",
      "?window_id",
      "?label",
      "?owner",
      "?process",
      "?pwd",
      "?status",
      "?kind",
      "?msg",
    ],
    { order: ["session_id", "id"] },
  ],
  edges: [
    "query",
    ["rex_canvas_edge", "?id", "?from_tile", "?to_tile", "?label"],
    { order: "id" },
  ],
  hosts: [
    "query",
    [
      "rex_host",
      "?id",
      "?label",
      "?server_arg",
      "?active",
      "?connected",
      "?tier",
      "?api_revision",
    ],
    { order: "id" },
  ],
  sessions: [
    "query",
    ["rex_session", "?id", "?label", "?host"],
    { order: "id" },
  ],
  tiles: [
    "query",
    [
      "rex_canvas_tile",
      "?id",
      "?tile_kind",
      "?session_id",
      "?block_id",
      "?x",
      "?y",
      "?w",
      "?h",
      "?group_id",
      "?title",
    ],
    { order: "id" },
  ],
  windows: [
    "query",
    ["rex_window", "?id", "?session_id", "?label", "?active"],
    { order: ["session_id", "id"] },
  ],
});

export const applyRexEventToBlock = (
  existing: RexBlockFactInput,
  event: RexEventRecord
): RexBlockFactInput | null => {
  if (event.type === "terminal.program_status_changed") {
    return {
      ...existing,
      kind: String(event.payload.kind ?? "none"),
      msg: String(event.payload.msg ?? ""),
      status: String(event.payload.state ?? existing.status),
    };
  }
  if (event.type === "terminal.pwd_changed") {
    return { ...existing, pwd: String(event.payload.pwd ?? existing.pwd) };
  }
  if (event.type === "terminal.process_changed") {
    const fg = event.payload.foreground as
      | { readonly name?: string }
      | string
      | undefined;
    let proc = existing.process;
    if (typeof fg === "string") {
      proc = fg;
    } else if (typeof fg?.name === "string") {
      proc = fg.name as string;
    }
    return { ...existing, process: proc };
  }
  return null;
};
