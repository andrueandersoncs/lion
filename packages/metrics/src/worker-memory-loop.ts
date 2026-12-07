// Generated from specs/metrics/worker-memory-loop.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Closed-loop worker trace auto-distillation and hybrid BM25+RaBitQ ANN preflight/worker guardrail injection linking bun run worker, bun run project:prime, and @lionlang/agent dogfooding.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { LogicDatabase } from "@lionlang/core/logic/database";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import type { LionRuntimeSession } from "../../cli/src/mcp.ts";
import { MEMORY_SURFACE_SCHEMA_FORMS, planMemoryApproveForSurface } from "../../cli/src/mcp-memory-tools.ts";
import { hybridSearchMemoryRows } from "../../cli/src/memory-vector-index.ts";
import { clampPromptMemoryLimit, shouldAutoPromoteWorkerGuardrail, shouldStageMetaOptimizeProposal, shouldStageWorkerProcedureProposal } from "./worker-memory-loop-kernel.ts";
import { classifyGuardrailHealth, computeGuardrailPriorityScore, computeGuardrailUtilityPermille, shouldAutoFlagDemotion, shouldDistillContrastiveBounce } from "../../agent/src/guardrail-utility-kernel.ts";

export interface PromptMemoryGuardrailItem {
  readonly id: string;
  readonly kind: "failure_guardrail" | "procedural_memory";
  readonly score: number;
  readonly text: string;
  readonly topic: string;
  readonly trustTier: string;
}

export interface WorkerAutoDistillInput {
  readonly afi: number;
  readonly agentId: string;
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly error?: string | undefined;
  readonly extractBounces?: number | undefined;
  readonly isHostAttested?: boolean | undefined;
  readonly lintBounces?: number | undefined;
  readonly missingDeliverables: readonly string[];
  readonly ok: boolean;
  readonly policyBounces?: number | undefined;
  readonly runId: string;
  readonly taskId: string;
  readonly taskTitle?: string | undefined;
}

export interface WorkerAutoDistillOutput {
  readonly guardrailId?: string | undefined;
  readonly program: readonly unknown[];
  readonly proposalId?: string | undefined;
  readonly wroteFacts: boolean;
}

export interface MetaOptimizeProposalInput {
  readonly baselinePassRate: number;
  readonly candidateId: string;
  readonly deltaPassRate: number;
  readonly guidance: string;
  readonly helperNames?: readonly string[] | undefined;
  readonly isHostAttested?: boolean | undefined;
  readonly model?: string | undefined;
  readonly promotionAllowed: boolean;
  readonly sourceRunId: string;
  readonly suite: string;
  readonly treatmentPassRate: number;
}

export interface MetaOptimizeProposalOutput {
  readonly memoryId?: string | undefined;
  readonly program: readonly unknown[];
  readonly proposalId?: string | undefined;
  readonly staged: boolean;
}

export interface GuardrailUtilityRow {
  readonly appliedCount: number;
  readonly autoFlagged: boolean;
  readonly bounceAfterInject: number;
  readonly demoted: boolean;
  readonly health: string;
  readonly id: string;
  readonly kind: string;
  readonly passAfterInject: number;
  readonly topic: string;
  readonly utilityPermille: number;
}

/** Additive CALM relations recording injected guardrail outcomes and operator demotions without altering existing WAL relation arities. */
export const GUARDRAIL_UTILITY_SCHEMA_FORMS: readonly unknown[] = [["relation", "proc/guardrail_outcome", ["guardrail_id", "run_id", "outcome", "bounces", "ts_ms"]], ["relation", "proc/guardrail_demoted", ["guardrail_id", "reason", "operator", "ts_ms"]]];

/** Selects top active, uncontaminated, approved/host-attested failure_guardrail and procedural_memory entries from a LogicDatabase using hybrid BM25 + RaBitQ ANN search over queryText, sorted by ascending ID for prompt-cache stability. */
export const selectPromptGuardrailsForTask = async (db: LogicDatabase, queryText: string, limit = 4): Promise<readonly PromptMemoryGuardrailItem[]> => {
  const cap = clampPromptMemoryLimit(Math.floor(limit));
  const contamRuns = new Set<string>();
  const screenRel = db.facts.get("trace_screening");
  if (screenRel !== undefined) {
    for (const srow of screenRel.values()) {
      if (srow[2] === true) {
        contamRuns.add(String(srow[0]));
      }
    }
  }
  const approvedIds = new Set<string>();
  const appRel = db.facts.get("memory_approval");
  if (appRel !== undefined) {
    for (const arow of appRel.values()) {
      if (arow[1] === "approved") {
        approvedIds.add(String(arow[0]));
      }
    }
  }
  const utilityRows = collectGuardrailUtilityRows(db);
  const demotedIds = new Set<string>();
  const utilityById = new Map<string, number>();
  for (const ur of utilityRows) {
    {
      if (ur.demoted) {
        demotedIds.add(ur.id);
      }
      utilityById.set(ur.id, ur.utilityPermille);
    }
  }
  const guardRows = [] as Record<string, unknown>[];
  const guardRel = db.facts.get("failure_guardrail");
  if (guardRel !== undefined) {
    for (const row of guardRel.values()) {
      {
        const id = String(row[0]);
        const tier = String((row[4] ?? "untrusted"));
        const srcRun = String((row[9] ?? ""));
        if (!(contamRuns.has(srcRun)) && !(demotedIds.has(id)) && ((tier === "host_attested") || approvedIds.has(id))) {
          guardRows.push({ "avoidance_rule": String((row[3] ?? "")), id, "kind": "failure_guardrail", "symptom": String((row[2] ?? "")), "topic": String((row[1] ?? "general")), "trust_tier": tier });
        }
      }
    }
  }
  const procRows = [] as Record<string, unknown>[];
  const procRel = db.facts.get("procedural_memory");
  if (procRel !== undefined) {
    for (const row of procRel.values()) {
      {
        const id = String(row[0]);
        const tier = String((row[5] ?? "untrusted"));
        const srcRun = String((row[10] ?? ""));
        if (!(contamRuns.has(srcRun)) && !(demotedIds.has(id)) && ((tier === "host_attested") || approvedIds.has(id))) {
          procRows.push({ "guidance": String((row[4] ?? "")), id, "kind": "procedural_memory", "topic": String((row[1] ?? "general")), "trigger_pattern": String((row[3] ?? "*")), "trust_tier": tier });
        }
      }
    }
  }
  const scored = [] as PromptMemoryGuardrailItem[];
  const qClean = queryText.trim();
  const candidateCap = Math.max(12, (cap * 4));
  if ((guardRows.length > 0) && (qClean.length > 0)) {
    {
      const gh = await Effect.runPromise(hybridSearchMemoryRows(db, guardRows, { "limit": candidateCap, "queryText": qClean, "relation": "failure_guardrail" }));
      for (const h of gh.hits) {
        scored.push({ "id": h.id, "kind": "failure_guardrail", "score": h.score, "text": `Avoid ${String((h.row["symptom"] ?? "failure"))}: ${String((h.row["avoidance_rule"] ?? ""))}`, "topic": String((h.row["topic"] ?? "general")), "trustTier": String((h.row["trust_tier"] ?? "host_attested")) });
      }
    }
  } else {
    for (const r of guardRows.slice(0, candidateCap)) {
      scored.push({ "id": String(r["id"]), "kind": "failure_guardrail", "score": 1, "text": `Avoid ${String(r["symptom"])}: ${String(r["avoidance_rule"])}`, "topic": String(r["topic"]), "trustTier": String(r["trust_tier"]) });
    }
  }
  if ((procRows.length > 0) && (qClean.length > 0)) {
    {
      const ph = await Effect.runPromise(hybridSearchMemoryRows(db, procRows, { "limit": candidateCap, "queryText": qClean, "relation": "procedural_memory" }));
      for (const h of ph.hits) {
        scored.push({ "id": h.id, "kind": "procedural_memory", "score": h.score, "text": String((h.row["guidance"] ?? "")), "topic": String((h.row["topic"] ?? "general")), "trustTier": String((h.row["trust_tier"] ?? "approved")) });
      }
    }
  } else {
    for (const r of procRows.slice(0, candidateCap)) {
      scored.push({ "id": String(r["id"]), "kind": "procedural_memory", "score": 0.9, "text": String(r["guidance"]), "topic": String(r["topic"]), "trustTier": String(r["trust_tier"]) });
    }
  }
  scored.sort(((a: PromptMemoryGuardrailItem, b: PromptMemoryGuardrailItem) => {
  const pa = computeGuardrailPriorityScore((utilityById.get(a.id) ?? 500), Math.round((a.score * 100)), false);
  const pb = computeGuardrailPriorityScore((utilityById.get(b.id) ?? 500), Math.round((b.score * 100)), false);
  return pb !== pa ? (pb - pa) : a.id.localeCompare(b.id);
}));
  const selected = scored.slice(0, cap);
  selected.sort(((a: PromptMemoryGuardrailItem, b: PromptMemoryGuardrailItem) => a.id.localeCompare(b.id)));
  return selected;
};

/** Formats selected trace-memory guardrails and strategies into a concise, cache-stable prompt/preflight section. */
export const formatPromptGuardrailsSection = (items: readonly PromptMemoryGuardrailItem[]): string => {
  if (items.length === 0) {
    return "";
  }
  const lines = ["\nDistilled trace-memory guardrails & strategies (from prior verified Lion runs):"] as string[];
  for (const it of items) {
    lines.push(`- [${it.kind === "failure_guardrail" ? "guardrail" : "strategy"}:${it.id}] (${it.topic}) ${it.text}`);
  }
  return `${lines.join("\n")}\n`;
};

/** Converts selected prompt guardrails into canonical Lion l0_entry fact forms to seed @lionlang/agent's journal before turn 1. */
export const buildSeedMemoryFormsForLionAgent = (items: readonly PromptMemoryGuardrailItem[]): readonly unknown[] => {
  const forms = [] as unknown[];
  for (const it of items) {
    forms.push(["fact", ["l0_entry", quoteData(`loop:${it.id}`), quoteData(it.topic), quoteData(`[${it.kind}] ${it.text}`), quoteData([0]), 1, 0, null]]);
  }
  return forms;
};

/** Deterministically distills a worker run's bounces/failures into host-attested failure_guardrail + l0_entry facts (via shouldAutoPromoteWorkerGuardrail) and clean zero-bounce successes into human-gated curation_proposal rows (via shouldStageWorkerProcedureProposal). */
export const buildAutoDistilledWorkerMemoryProgram = (input: WorkerAutoDistillInput, existingRelations: ReadonlySet<string> | undefined = undefined): WorkerAutoDistillOutput => {
  const isHost = input.isHostAttested !== false;
  const promoteGuard = shouldAutoPromoteWorkerGuardrail(input.ok, input.afi, input.missingDeliverables.length, isHost);
  const stageProc = shouldStageWorkerProcedureProposal(input.ok, input.changedFiles.length, input.afi);
  const totalBounces = ((input.extractBounces ?? 0) + (input.policyBounces ?? 0)) + ((input.lintBounces ?? 0) + (input.afi > 0 ? input.afi : 0));
  const stageContrastive = shouldDistillContrastiveBounce(totalBounces, input.ok, (input.changedFiles.length > 0));
  if (!(promoteGuard) && !(stageProc) && !(stageContrastive)) {
    return { "program": ["begin"], "wroteFacts": false };
  }
  const forms = [] as unknown[];
  for (const decl of MEMORY_SURFACE_SCHEMA_FORMS) {
    if (Array.isArray(decl)) {
      {
        const relName = decl[1];
        if (((typeof relName) === "string") && ((existingRelations === undefined) || !(existingRelations.has(relName)))) {
          forms.push(decl);
        }
      }
    }
  }
  const nowMs = Date.now();
  const topic = input.changedFiles.length > 0 ? String((input.changedFiles[0] ?? input.taskId)) : input.taskId;
  let guardrailId = undefined as string | undefined;
  let proposalId = undefined as string | undefined;
  if (promoteGuard) {
    {
      guardrailId = `fg:worker:${input.runId}`;
      const symptom = (input.error !== undefined) && (input.error.length > 0) ? input.error.slice(0, 140) : (input.missingDeliverables.length > 0 ? `missing deliverables: ${input.missingDeliverables.join(", ")}` : `worker bounces (afi=${input.afi})`);
      const avoidance = `Before committing on ${topic}, run project:prime preflight, bun run extract --changed, bun run policy, and bun run check cleanly (observed on ${input.runId}).`;
      forms.push(["fact", ["failure_guardrail", quoteData(guardrailId), quoteData(topic), quoteData(symptom), quoteData(avoidance), quoteData("host_attested"), nowMs, null, 0, nowMs, quoteData(input.runId), quoteData([0])]]);
      forms.push(["fact", ["l0_entry", quoteData(`tm:${guardrailId}`), quoteData(topic), quoteData(`[guardrail] ${avoidance}`), quoteData([0]), 1, 0, null]]);
    }
  }
  if (stageProc) {
    {
      const procId = `proc:worker:${input.runId}`;
      proposalId = `prop:${procId}`;
      const guidance = `Zero-bounce workflow on ${(input.changedFiles.slice(0, 4)).join(", ")} completed task ${input.taskTitle ?? input.taskId} cleanly.`;
      forms.push(["fact", ["procedural_memory", quoteData(procId), quoteData(topic), quoteData("validated_strategy"), quoteData(topic), quoteData(guidance), quoteData("verified_user"), nowMs, null, 0, nowMs, quoteData(input.runId), quoteData([0])]]);
      forms.push(["fact", ["curation_proposal", quoteData(proposalId), quoteData(`worker-memory:${procId}`), quoteData("procedural_memory"), quoteData({ "changedFiles": input.changedFiles, "memoryId": procId, "sourceRunId": input.runId, "trustTier": "verified_user" }), 0, "pending", false]]);
    }
  }
  if (stageContrastive && !(stageProc)) {
    {
      const cId = `proc:contrastive:${input.runId}`;
      proposalId = `prop:${cId}`;
      const cGuidance = `Contrastive repair after ${totalBounces} gate bounce(s) on ${(input.changedFiles.slice(0, 4)).join(", ")}: verify spec extraction, policy, and tests early on ${input.taskTitle ?? input.taskId}.`;
      forms.push(["fact", ["procedural_memory", quoteData(cId), quoteData(topic), quoteData("contrastive_repair"), quoteData(topic), quoteData(cGuidance), quoteData("verified_user"), nowMs, null, 0, nowMs, quoteData(input.runId), quoteData([0])]]);
      forms.push(["fact", ["curation_proposal", quoteData(proposalId), quoteData(`contrastive-repair:${cId}`), quoteData("procedural_memory"), quoteData({ "changedFiles": input.changedFiles, "kind": "contrastive_repair", "memoryId": cId, "sourceRunId": input.runId, totalBounces, "trustTier": "verified_user" }), 0, "pending", false]]);
    }
  }
  return { ...(guardrailId !== undefined ? { guardrailId } : {}), "program": ["begin", ...(forms)], ...(proposalId !== undefined ? { proposalId } : {}), "wroteFacts": true };
};

/** Stages a held-out-verified metaOptimize/jaz-eval winner into a pending human-gated Mission Control curation_proposal (allowAutoApply = false) gated by the kernel-proved shouldStageMetaOptimizeProposal predicate. */
export const buildMetaOptimizeProposalProgram = (input: MetaOptimizeProposalInput, existingRelations: ReadonlySet<string> | undefined = undefined): MetaOptimizeProposalOutput => {
  const cid = input.candidateId.trim();
  const deltaBps = Math.round((input.deltaPassRate * 10_000));
  const isHost = input.isHostAttested !== false;
  const allowStage = shouldStageMetaOptimizeProposal(input.promotionAllowed, deltaBps, (cid.length > 0), isHost);
  if (!(allowStage)) {
    return { "program": ["begin"], "staged": false };
  }
  const forms = [] as unknown[];
  for (const decl of MEMORY_SURFACE_SCHEMA_FORMS) {
    if (Array.isArray(decl)) {
      const relName = decl[1];
      if (((typeof relName) === "string") && ((existingRelations === undefined) || !(existingRelations.has(relName)))) {
        forms.push(decl);
      }
    }
  }
  const nowMs = Date.now();
  const memoryId = `proc:meta:${cid}`;
  const proposalId = `prop:${memoryId}`;
  const topic = `meta-optimize:${input.suite}`;
  const helpers = input.helperNames ?? [];
  forms.push(["fact", ["procedural_memory", quoteData(memoryId), quoteData(topic), quoteData("meta_optimize_winner"), quoteData(topic), quoteData(input.guidance), quoteData("verified_user"), nowMs, null, 0, nowMs, quoteData(input.sourceRunId), quoteData([0])]]);
  forms.push(["fact", ["curation_proposal", quoteData(proposalId), quoteData(`meta-optimize:${memoryId}`), quoteData("procedural_memory"), quoteData({ "baselinePassRate": input.baselinePassRate, "candidateId": cid, "deltaPassRate": input.deltaPassRate, "helperNames": helpers, memoryId, "model": (input.model ?? "gemini-4-neon-medium"), "sourceRunId": input.sourceRunId, "suite": input.suite, "treatmentPassRate": input.treatmentPassRate, "trustTier": "verified_user" }), 0, "pending", false]]);
  return { memoryId, "program": ["begin", ...(forms)], proposalId, "staged": true };
};

/** Applies a CSRF-authenticated Mission Control approve-proposal or reject-proposal action via planMemoryApproveForSurface and commits the resulting host-only memory_approval or proposal_rejection program. */
export const curateOpsProposalOnSession = async (session: LionRuntimeSession, operatorToken: string, decision: "approved" | "rejected", action: Readonly<Record<string, unknown>>): Promise<string> => {
  const proposalId = (String((action["proposalId"] ?? ""))).trim();
  if (proposalId.length === 0) {
    throw new Error("Missing proposalId for proposal curation.");
  }
  const note = String((action["note"] ?? "curated in Mission Control"));
  const planned = planMemoryApproveForSurface(session.database, operatorToken, { decision, note, operatorToken, proposalId, "reviewer": "mission-control-operator" });
  await Effect.runPromise(session.commit(planned.program));
  return decision === "approved" ? `Approved proposal ${proposalId}` : `Rejected proposal ${proposalId}`;
};

/** Aggregates active failure_guardrail and approved procedural_memory entries with their proc/guardrail_outcome and proc/guardrail_demoted facts, scored via kernel-verified computeGuardrailUtilityPermille and classifyGuardrailHealth. */
export const collectGuardrailUtilityRows = (db: LogicDatabase): readonly GuardrailUtilityRow[] => {
  const demotedIds = new Set<string>();
  const demRel = db.facts.get("proc/guardrail_demoted");
  if (demRel !== undefined) {
    for (const drow of demRel.values()) {
      demotedIds.add(String(drow[0]));
    }
  }
  const stats = new Map<string, { applied: number; bounces: number; passes: number }>();
  const outRel = db.facts.get("proc/guardrail_outcome");
  if (outRel !== undefined) {
    for (const orow of outRel.values()) {
      {
        const gid = String(orow[0]);
        const outcome = String(orow[2]);
        const cur = stats.get(gid) ?? { "applied": 0, "bounces": 0, "passes": 0 };
        stats.set(gid, { "applied": (cur.applied + 1), "bounces": (outcome === "bounce" ? (cur.bounces + 1) : cur.bounces), "passes": (outcome === "pass" ? (cur.passes + 1) : cur.passes) });
      }
    }
  }
  const approvedIds = new Set<string>();
  const appRel = db.facts.get("memory_approval");
  if (appRel !== undefined) {
    for (const arow of appRel.values()) {
      if (arow[1] === "approved") {
        approvedIds.add(String(arow[0]));
      }
    }
  }
  const rows = [] as GuardrailUtilityRow[];
  const seen = new Set<string>();
  const pushRow = (id: string, kind: string, topic: string) => {
  if (seen.has(id)) {
    return;
  }
  seen.add(id);
  const st = stats.get(id) ?? { "applied": 0, "bounces": 0, "passes": 0 };
  const demoted = demotedIds.has(id);
  const util = computeGuardrailUtilityPermille(st.applied, st.passes, st.bounces);
  const autoFlagged = shouldAutoFlagDemotion(st.applied, st.passes, st.bounces);
  const health = demoted ? "demoted" : classifyGuardrailHealth(st.applied, st.passes, st.bounces, 0);
  return rows.push({ "appliedCount": st.applied, autoFlagged, "bounceAfterInject": st.bounces, demoted, health, id, kind, "passAfterInject": st.passes, topic, "utilityPermille": util });
};
  const guardRel = db.facts.get("failure_guardrail");
  if (guardRel !== undefined) {
    for (const row of guardRel.values()) {
      {
        const id = String(row[0]);
        const tier = String((row[4] ?? "untrusted"));
        if ((tier === "host_attested") || approvedIds.has(id)) {
          pushRow(id, "failure_guardrail", String((row[1] ?? "general")));
        }
      }
    }
  }
  const procRel = db.facts.get("procedural_memory");
  if (procRel !== undefined) {
    for (const row of procRel.values()) {
      {
        const id = String(row[0]);
        const tier = String((row[5] ?? "untrusted"));
        if ((tier === "host_attested") || approvedIds.has(id)) {
          pushRow(id, "procedural_memory", String((row[1] ?? "general")));
        }
      }
    }
  }
  rows.sort(((a: GuardrailUtilityRow, b: GuardrailUtilityRow) => {
  if (a.autoFlagged !== b.autoFlagged) {
    return a.autoFlagged ? -1 : 1;
  }
  if (a.demoted !== b.demoted) {
    return a.demoted ? 1 : -1;
  }
  if (a.appliedCount !== b.appliedCount) {
    return b.appliedCount - a.appliedCount;
  }
  return a.id.localeCompare(b.id);
}));
  return rows;
};

/** Builds an additive Lion program recording proc/guardrail_outcome facts for every guardrail injected into a completed worker run. */
export const buildGuardrailOutcomeProgram = (guardrailIds: readonly string[], runId: string, passed: boolean, bounces: number, existingRelations: ReadonlySet<string> | undefined = undefined): readonly unknown[] => {
  if (guardrailIds.length === 0) {
    return ["begin"];
  }
  const forms = [] as unknown[];
  for (const decl of GUARDRAIL_UTILITY_SCHEMA_FORMS) {
    if (Array.isArray(decl)) {
      const relName = decl[1];
      if (((typeof relName) === "string") && ((existingRelations === undefined) || !(existingRelations.has(relName)))) {
        forms.push(decl);
      }
    }
  }
  const nowMs = Date.now();
  const outcomeTag = passed && (bounces === 0) ? "pass" : "bounce";
  for (const gid of guardrailIds) {
    if ((gid.trim()).length > 0) {
      forms.push(["fact", ["proc/guardrail_outcome", quoteData(gid), quoteData(runId), quoteData(outcomeTag), Math.max(0, Math.floor(bounces)), nowMs]]);
    }
  }
  return ["begin", ...(forms)];
};

/** Builds an additive Lion program committing a proc/guardrail_demoted fact so noisy or stale guardrails are excluded from prompt injection. */
export const buildDemoteGuardrailProgram = (guardrailId: string, reason: string, operator: string = "mission-control-operator", existingRelations: ReadonlySet<string> | undefined = undefined): readonly unknown[] => {
  const gid = guardrailId.trim();
  if (gid.length === 0) {
    throw new Error("Missing guardrailId for demote-guardrail.");
  }
  const forms = [] as unknown[];
  for (const decl of GUARDRAIL_UTILITY_SCHEMA_FORMS) {
    if (Array.isArray(decl)) {
      const relName = decl[1];
      if (((typeof relName) === "string") && ((existingRelations === undefined) || !(existingRelations.has(relName)))) {
        forms.push(decl);
      }
    }
  }
  forms.push(["fact", ["proc/guardrail_demoted", quoteData(gid), quoteData(reason), quoteData(operator), Date.now()]]);
  return ["begin", ...(forms)];
};

/** Applies a CSRF-authenticated Mission Control demote-guardrail action onto the shared SQLite WAL session. */
export const demoteOpsGuardrailOnSession = async (session: LionRuntimeSession, action: Readonly<Record<string, unknown>>): Promise<string> => {
  const gid = (String((action["guardrailId"] ?? ""))).trim();
  const reason = String((action["reason"] ?? "demoted in Mission Control"));
  const existing = new Set<string>(session.database.relations.keys());
  const prog = buildDemoteGuardrailProgram(gid, reason, "mission-control-operator", existing);
  await Effect.runPromise(session.commit(prog));
  return `Demoted guardrail ${gid}`;
};
