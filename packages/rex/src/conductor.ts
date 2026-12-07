import {
  type JournaledDatabase,
  MemoryJournalStore,
  openJournal,
} from "@lionlang/core/logic/journal";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import conductorProgram from "./conductor.json" with { type: "json" };
import {
  applyRexEventToBlock,
  buildCanvasStateQueryForm,
  buildGetAttentionQueryForm,
  buildGetBlockQueryForm,
  buildGetHostsQueryForm,
  buildProposedWriteFactForm,
  buildProposeWriteQueryForm,
  buildRecordCallbackForm,
  buildSimulateApprovalForm,
  buildUpsertBlockForm,
  buildUpsertCanvasEdgeForm,
  buildUpsertCanvasTileForm,
  buildUpsertHostForm,
  buildUpsertSessionForm,
  buildUpsertWindowForm,
} from "./conductor-forms.ts";
import type { RexEventRecord } from "./events.ts";
import { makeFederatedId } from "./federation-kernel.ts";
import { isSafeRexWriteTarget } from "./protocol-kernel.ts";

export const REX_CONDUCTOR_PROGRAM: unknown = conductorProgram;

export interface RexHostFact {
  readonly active: boolean;
  readonly api_revision: number;
  readonly connected: boolean;
  readonly id: string;
  readonly label: string;
  readonly server_arg: string;
  readonly tier: "tier1-documented" | "tier2-live";
}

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

export interface RexFederatedAttentionItem extends RexAttentionItem {
  readonly host_id: string;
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
  readonly attentionNeeded: readonly RexFederatedAttentionItem[];
  readonly attentionQueue: readonly RexAttentionItem[];
  readonly blocks: readonly RexBlockFact[];
  readonly edges: readonly RexCanvasEdgeFact[];
  readonly hosts: readonly RexHostFact[];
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

  async upsertHost(h: RexHostFact): Promise<void> {
    await this.evalForm(buildUpsertHostForm(h));
  }

  async getHosts(): Promise<readonly RexHostFact[]> {
    return (await this.queryReadOnly(
      buildGetHostsQueryForm()
    )) as readonly RexHostFact[];
  }

  async setActiveHost(hostId: string): Promise<void> {
    const hosts = await this.getHosts();
    for (const h of hosts) {
      const nextActive = h.id === hostId;
      if (h.active !== nextActive) {
        await this.upsertHost({ ...h, active: nextActive });
      }
    }
  }

  async upsertSession(s: RexSessionFact): Promise<void> {
    await this.evalForm(buildUpsertSessionForm(s));
  }

  async upsertWindow(w: RexWindowFact): Promise<void> {
    await this.evalForm(buildUpsertWindowForm(w));
  }

  async upsertBlock(b: RexBlockFact): Promise<void> {
    await this.evalForm(buildUpsertBlockForm(b));
  }

  async upsertCanvasTile(t: RexCanvasTileFact): Promise<void> {
    await this.evalForm(buildUpsertCanvasTileForm(t));
  }

  async upsertCanvasEdge(e: RexCanvasEdgeFact): Promise<void> {
    await this.evalForm(buildUpsertCanvasEdgeForm(e));
  }

  async recordCallback(input: {
    readonly blockId: string;
    readonly id?: string;
    readonly payload: unknown;
    readonly sessionId: string;
    readonly source: string;
    readonly timestampMs?: number;
  }): Promise<number> {
    const seq = this.#callbackSeq++;
    const id = input.id ?? `cb-${seq}`;
    const timestampMs = input.timestampMs ?? Date.now();
    await this.evalForm(
      buildRecordCallbackForm(
        id,
        input.sessionId,
        input.blockId,
        input.source,
        JSON.stringify(input.payload),
        timestampMs
      )
    );
    return seq;
  }

  async ingestRexEvent(event: RexEventRecord, hostId = "local"): Promise<void> {
    if (!event.block_id) {
      return;
    }
    const existing = await this.getBlock(
      makeFederatedId(hostId, event.block_id)
    );
    if (!existing) {
      return;
    }
    const updated = applyRexEventToBlock(existing, event);
    if (updated) {
      await this.upsertBlock(updated);
    }
  }

  async getBlock(blockId: string): Promise<RexBlockFact | null> {
    const rows = (await this.queryReadOnly(
      buildGetBlockQueryForm(blockId)
    )) as readonly Omit<RexBlockFact, "id">[];
    const first = rows[0];
    return first ? { ...first, id: blockId } : null;
  }

  async proposeWrite(
    proposalId: string,
    blockId: string,
    text: string,
    approved = false
  ): Promise<RexWriteDecision> {
    await this.evalForm(
      buildProposedWriteFactForm(proposalId, blockId, text, approved)
    );
    const res = (await this.queryReadOnly(
      buildProposeWriteQueryForm(proposalId, blockId)
    )) as {
      readonly allowed: boolean;
      readonly proofValid: boolean;
      readonly reasons: readonly string[];
      readonly why: unknown;
    };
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
    return (await this.queryReadOnly(
      buildGetAttentionQueryForm(false)
    )) as readonly RexAttentionItem[];
  }

  async getAttentionNeeded(
    hostId?: string
  ): Promise<readonly RexFederatedAttentionItem[]> {
    const all = (await this.queryReadOnly(
      buildGetAttentionQueryForm(true)
    )) as readonly RexFederatedAttentionItem[];
    return !hostId || hostId === "all"
      ? all
      : all.filter((item) => item.host_id === hostId);
  }

  async simulateApproval(
    blockId: string
  ): Promise<readonly RexAttentionItem[]> {
    const existing = await this.getBlock(blockId);
    if (!existing) {
      return this.getAttentionQueue();
    }
    return (await this.queryReadOnly(
      buildSimulateApprovalForm(existing, false)
    )) as readonly RexAttentionItem[];
  }

  async simulateApprovalFederated(
    blockId: string
  ): Promise<readonly RexFederatedAttentionItem[]> {
    const existing = await this.getBlock(blockId);
    if (!existing) {
      return this.getAttentionNeeded();
    }
    return (await this.queryReadOnly(
      buildSimulateApprovalForm(existing, true)
    )) as readonly RexFederatedAttentionItem[];
  }

  async getCanvasState(): Promise<RexWorkspaceSnapshot> {
    const result = (await this.queryReadOnly(
      buildCanvasStateQueryForm()
    )) as Omit<RexWorkspaceSnapshot, "revision">;
    return { ...result, revision: this.journal.revision };
  }
}
