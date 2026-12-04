import {
  type JournaledDatabase,
  MemoryJournalStore,
  openJournal,
} from "@lionlang/core/logic/journal";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import conductorProgram from "./conductor.json" with { type: "json" };
import type { RexEventRecord } from "./events.ts";
import { isSafeRexWriteTarget } from "./protocol-kernel.ts";

export const REX_CONDUCTOR_PROGRAM: unknown = conductorProgram;

export interface RexSessionFact {
  readonly host: string;
  readonly id: string;
  readonly label: string;
}

export interface RexWindowFact {
  readonly active: boolean;
  readonly id: string;
  readonly label: string;
  readonly session_id: string;
}

export interface RexBlockFact {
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

export interface RexCanvasTileFact {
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

export interface RexCanvasEdgeFact {
  readonly from_tile: string;
  readonly id: string;
  readonly label: string;
  readonly to_tile: string;
}

export interface RexAttentionItem {
  readonly block_id: string;
  readonly msg: string;
  readonly priority: number;
  readonly reason: string;
  readonly session_id: string;
}

export interface RexWriteDecision {
  readonly allowed: boolean;
  readonly blockId: string;
  readonly proofValid: boolean;
  readonly proposalId: string;
  readonly reasons: readonly string[];
  readonly why: unknown;
}

export interface RexWorkspaceSnapshot {
  readonly attentionQueue: readonly RexAttentionItem[];
  readonly blocks: readonly RexBlockFact[];
  readonly edges: readonly RexCanvasEdgeFact[];
  readonly revision: number;
  readonly sessions: readonly RexSessionFact[];
  readonly tiles: readonly RexCanvasTileFact[];
  readonly windows: readonly RexWindowFact[];
}

export class RexWorkspaceConductor {
  readonly journal: JournaledDatabase;
  #callbackSeq = 1;

  private constructor(journal: JournaledDatabase) {
    this.journal = journal;
  }

  static async create(
    journal?: JournaledDatabase
  ): Promise<RexWorkspaceConductor> {
    const resolved =
      journal ??
      (await Effect.runPromise(
        openJournal(new MemoryJournalStore(), { ...stdlib })
      ));
    const conductor = new RexWorkspaceConductor(resolved);
    await conductor.evalForm(REX_CONDUCTOR_PROGRAM);
    return conductor;
  }

  async evalForm(program: unknown): Promise<unknown> {
    const res = await Effect.runPromise(this.journal.commit(program));
    return res.value;
  }

  queryReadOnly(program: unknown): Promise<unknown> {
    return Effect.runPromise(this.journal.read(program));
  }

  async upsertSession(s: RexSessionFact): Promise<void> {
    await this.evalForm([
      "fact",
      ["rex_session", ["quote", s.id], ["quote", s.label], ["quote", s.host]],
    ]);
  }

  async upsertWindow(w: RexWindowFact): Promise<void> {
    await this.evalForm([
      "fact",
      [
        "rex_window",
        ["quote", w.id],
        ["quote", w.session_id],
        ["quote", w.label],
        w.active,
      ],
    ]);
  }

  async upsertBlock(b: RexBlockFact): Promise<void> {
    await this.evalForm([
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
    ]);
  }

  async upsertCanvasTile(t: RexCanvasTileFact): Promise<void> {
    await this.evalForm([
      "fact",
      [
        "rex_canvas_tile",
        ["quote", t.id],
        ["quote", t.tile_kind],
        ["quote", t.session_id],
        ["quote", t.block_id],
        Math.round(t.x),
        Math.round(t.y),
        Math.max(180, Math.round(t.w)),
        Math.max(120, Math.round(t.h)),
        ["quote", t.group_id],
        ["quote", t.title],
      ],
    ]);
  }

  async upsertCanvasEdge(e: RexCanvasEdgeFact): Promise<void> {
    await this.evalForm([
      "fact",
      [
        "rex_canvas_edge",
        ["quote", e.id],
        ["quote", e.from_tile],
        ["quote", e.to_tile],
        ["quote", e.label],
      ],
    ]);
  }

  async recordCallback(input: {
    readonly blockId: string;
    readonly payload: unknown;
    readonly sessionId: string;
    readonly source: string;
  }): Promise<number> {
    const seq = this.#callbackSeq++;
    await this.evalForm([
      "fact",
      [
        "rex_callback_event",
        seq,
        ["quote", input.blockId],
        ["quote", input.sessionId],
        ["quote", input.source],
        ["quote", JSON.stringify(input.payload)],
      ],
    ]);
    return seq;
  }

  async ingestRexEvent(event: RexEventRecord): Promise<void> {
    if (!event.block_id) {
      return;
    }
    const existing = await this.getBlock(event.block_id);
    if (!existing) {
      return;
    }
    if (event.type === "terminal.program_status_changed") {
      await this.upsertBlock({
        ...existing,
        kind: String(event.payload.kind ?? "none"),
        msg: String(event.payload.msg ?? ""),
        status: String(event.payload.state ?? existing.status),
      });
      return;
    }
    if (event.type === "terminal.pwd_changed") {
      await this.upsertBlock({
        ...existing,
        pwd: String(event.payload.pwd ?? existing.pwd),
      });
      return;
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
        proc = fg.name;
      }
      await this.upsertBlock({ ...existing, process: proc });
    }
  }

  async getBlock(blockId: string): Promise<RexBlockFact | null> {
    const rows = (await this.queryReadOnly([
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
    ])) as readonly Omit<RexBlockFact, "id">[];
    const first = rows[0];
    return first ? { ...first, id: blockId } : null;
  }

  async proposeWrite(
    proposalId: string,
    blockId: string,
    text: string,
    approved = false
  ): Promise<RexWriteDecision> {
    await this.evalForm([
      "fact",
      [
        "proposed_rex_write",
        ["quote", proposalId],
        ["quote", blockId],
        ["quote", text],
        approved,
      ],
    ]);

    const res = (await this.queryReadOnly([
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
            [
              "why",
              ["safe_rex_write", ["quote", proposalId], ["quote", blockId]],
            ],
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
    ])) as {
      readonly allowed: boolean;
      readonly proofValid: boolean;
      readonly reasons: readonly string[];
      readonly why: unknown;
    };

    // Double-check against verified pure kernel guard for defense in depth.
    const block = await this.getBlock(blockId);
    const kernelSafe =
      block !== null &&
      isSafeRexWriteTarget(block.owner, block.process, approved);
    return {
      allowed: res.allowed && kernelSafe,
      blockId,
      proofValid: res.proofValid,
      proposalId,
      reasons: res.reasons,
      why: res.why,
    };
  }

  async getAttentionQueue(): Promise<readonly RexAttentionItem[]> {
    return (await this.queryReadOnly([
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
    ])) as readonly RexAttentionItem[];
  }

  async simulateApproval(
    blockId: string
  ): Promise<readonly RexAttentionItem[]> {
    const existing = await this.getBlock(blockId);
    if (!existing) {
      return this.getAttentionQueue();
    }
    return (await this.queryReadOnly([
      "assuming",
      [
        "fact",
        [
          "rex_block",
          ["quote", existing.id],
          ["quote", existing.session_id],
          ["quote", existing.window_id],
          ["quote", existing.label],
          ["quote", existing.owner],
          ["quote", existing.process],
          ["quote", existing.pwd],
          ["quote", "done"],
          ["quote", "none"],
          ["quote", "approved"],
        ],
      ],
      [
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
    ])) as readonly RexAttentionItem[];
  }

  async getCanvasState(): Promise<RexWorkspaceSnapshot> {
    const result = (await this.queryReadOnly({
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
    })) as Omit<RexWorkspaceSnapshot, "revision">;

    return { ...result, revision: this.journal.revision };
  }
}
