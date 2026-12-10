import { randomUUID } from "node:crypto";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import { copyOf, type LogicDatabase } from "@lionlang/core/logic/database";
import {
  type JournaledDatabase,
  MemoryJournalStore,
  openJournal,
} from "@lionlang/core/logic/journal";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib, stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import boardFormalSpecProgram from "./board-formal-spec.lion.json";
import {
  type BoardMessageKind,
  type BoardPresenceStatus,
  canCommitBoardRelation,
  canPostWithProofPolicy,
  clampBoardLimit,
  detectBoardProofEngine,
  isAllowedBoardKind,
  isAllowedBoardPresenceStatus,
  isBoardProofVerified,
  normalizeBoardChannel,
} from "./board-kernel.ts";
import boardOntologyProgram from "./board-ontology.json";
import boardTlaModelProgram from "./board-tla-model.lion.json";

export interface BoardProofItem {
  readonly engine: string;
  readonly holds: boolean;
  readonly id: string;
  readonly msgId: string;
  readonly programJson: string;
  readonly summary: string;
  readonly valid: boolean;
  readonly verifiedAtMs: number;
}

export interface BoardMessageItem {
  readonly ackedBy: readonly string[];
  readonly author: string;
  readonly body: string;
  readonly channel: string;
  readonly createdAtMs: number;
  readonly id: string;
  readonly kind: string;
  readonly mentions: readonly string[];
  readonly path: string;
  readonly proof?: BoardProofItem | undefined;
  readonly replyTo: string;
  readonly resolved: boolean;
  readonly resolvedBy?: string | undefined;
  readonly taskId: string;
  readonly threadRoot: string;
}

export interface BoardClaimItem {
  readonly active: boolean;
  readonly author: string;
  readonly createdAtMs: number;
  readonly id: string;
  readonly msgId: string;
  readonly proofEngine?: string | undefined;
  readonly statement: string;
  readonly status: string;
  readonly topic: string;
  readonly verified: boolean;
}

export interface BoardContradictionItem {
  readonly idA: string;
  readonly idB: string;
  readonly reason: string;
  readonly reportedBy: string;
  readonly unresolved: boolean;
}

export interface BoardChannelItem {
  readonly createdAtMs: number;
  readonly createdBy: string;
  readonly description: string;
  readonly id: string;
  readonly messageCount: number;
  readonly title: string;
}

export interface BoardPresenceItem {
  readonly agentId: string;
  readonly channel: string;
  readonly role: string;
  readonly status: string;
  readonly taskId: string;
  readonly updatedAtMs: number;
}

export interface BoardOpenItem {
  readonly author: string;
  readonly body: string;
  readonly channel: string;
  readonly kind: string;
  readonly msgId: string;
  readonly taskId: string;
}

export interface BoardInboxItem {
  readonly agentId: string;
  readonly author: string;
  readonly body: string;
  readonly channel: string;
  readonly createdAtMs: number;
  readonly kind: string;
  readonly msgId: string;
}

export interface BoardStats {
  readonly activeAgents: number;
  readonly activeClaims: number;
  readonly channelCount: number;
  readonly openBlockers: number;
  readonly openItems: number;
  readonly totalMessages: number;
  readonly unresolvedContradictions: number;
  readonly verifiedProofs: number;
}

export interface BoardSnapshot {
  readonly channels: readonly BoardChannelItem[];
  readonly claims: readonly BoardClaimItem[];
  readonly contradictions: readonly BoardContradictionItem[];
  readonly inbox: readonly BoardInboxItem[];
  readonly messages: readonly BoardMessageItem[];
  readonly openItems: readonly BoardOpenItem[];
  readonly presence: readonly BoardPresenceItem[];
  readonly proofs: readonly BoardProofItem[];
  readonly revision: number;
  readonly stats: BoardStats;
  readonly storePath?: string | undefined;
}

export interface BoardPostRequest {
  readonly ackMessageId?: string | undefined;
  readonly author: string;
  readonly body: string;
  readonly channel?: string | undefined;
  readonly claimStatement?: string | undefined;
  readonly claimTopic?: string | undefined;
  readonly contradictsId?: string | undefined;
  readonly id?: string | undefined;
  readonly kind?: BoardMessageKind | string | undefined;
  readonly mentions?: readonly string[] | undefined;
  readonly nowMs?: number | undefined;
  readonly path?: string | undefined;
  readonly proofProgramJson?: unknown;
  readonly replyTo?: string | undefined;
  readonly requireValidProof?: boolean | undefined;
  readonly resolveMessageId?: string | undefined;
  readonly supersedesId?: string | undefined;
  readonly taskId?: string | undefined;
}

export interface BoardPostResult {
  readonly claimId?: string | undefined;
  readonly error?: string | undefined;
  readonly messageId?: string | undefined;
  readonly ok: boolean;
  readonly proof?: BoardProofItem | undefined;
  readonly revision: number;
}

export interface BoardEvalResult {
  readonly engine: string;
  readonly error?: string | undefined;
  readonly holds?: boolean | undefined;
  readonly ok: boolean;
  readonly revision: number;
  readonly summary?: string | undefined;
  readonly valid?: boolean | undefined;
  readonly value?: unknown;
}

export interface BoardCommitResult {
  readonly error?: string | undefined;
  readonly ok: boolean;
  readonly revision: number;
}

export interface BoardFormalCheckResult {
  readonly detail: string;
  readonly holds: boolean;
  readonly kind: string;
  readonly name: string;
  readonly valid: boolean;
}

export interface BoardSnapshotOptions {
  readonly agentId?: string | undefined;
  readonly channel?: string | undefined;
  readonly limit?: number | undefined;
  readonly storePath?: string | undefined;
}

export interface BoardProofCertification {
  readonly engine: string;
  readonly error?: string | undefined;
  readonly holds: boolean;
  readonly ok: boolean;
  readonly programJson: string;
  readonly summary: string;
  readonly valid: boolean;
  readonly value?: unknown;
}

export interface BoardAckRequest {
  readonly agentId: string;
  readonly msgId: string;
  readonly note?: string | undefined;
  readonly nowMs?: number | undefined;
}

export interface BoardResolveRequest {
  readonly msgId: string;
  readonly nowMs?: number | undefined;
  readonly resolutionMsgId?: string | undefined;
  readonly resolvedBy: string;
}

export interface BoardPresenceRequest {
  readonly agentId: string;
  readonly channel?: string | undefined;
  readonly nowMs?: number | undefined;
  readonly role: string;
  readonly status?: BoardPresenceStatus | string | undefined;
  readonly taskId?: string | undefined;
}

export interface AgentBoardAdapter {
  readonly ack: (req: BoardAckRequest) => Promise<BoardCommitResult>;
  readonly close?: (() => void) | undefined;
  readonly commit: (
    programOrJson: unknown,
    options?: {
      readonly expectedRevision?: number | undefined;
      readonly idempotencyKey?: string | undefined;
    }
  ) => Promise<BoardCommitResult>;
  readonly eval: (programOrJson: unknown) => Promise<BoardEvalResult>;
  readonly post: (req: BoardPostRequest) => Promise<BoardPostResult>;
  readonly resolve: (req: BoardResolveRequest) => Promise<BoardCommitResult>;
  readonly setPresence: (
    req: BoardPresenceRequest
  ) => Promise<BoardCommitResult>;
  readonly snapshot: (options?: BoardSnapshotOptions) => Promise<BoardSnapshot>;
  readonly storePath?: string | undefined;
}

export interface SharedBoardSlot {
  readonly getBoard: () => Promise<AgentBoardAdapter>;
  readonly getSync: () => AgentBoardAdapter | undefined;
}

export const DEFAULT_BOARD_LIMITS: ExecutionLimits = {
  maxDurationMs: 8000,
  maxFacts: 50_000,
  maxSteps: 100_000,
};

export const BOARD_ONTOLOGY_PROGRAM: unknown = boardOntologyProgram;

const parseProgramInput = (programOrJson: unknown): unknown => {
  if (typeof programOrJson === "string") {
    return JSON.parse(programOrJson) as unknown;
  }
  return programOrJson;
};

const extractHeadForEngine = (form: unknown): string => {
  if (!Array.isArray(form) || form.length === 0) {
    return "query";
  }
  const head = form[0];
  if (head === "begin" && form.length > 1) {
    return extractHeadForEngine(form[form.length - 1]);
  }
  return typeof head === "string" ? head : "query";
};

const inspectBoardCommitAstNode = (node: unknown): void => {
  if (!Array.isArray(node) || node.length === 0) {
    return;
  }
  const head = node[0];
  if (head === "begin") {
    for (let i = 1; i < node.length; i += 1) {
      inspectBoardCommitAstNode(node[i]);
    }
    return;
  }
  if (head === "fact" || head === "retract") {
    for (let i = 1; i < node.length; i += 1) {
      const atom = node[i];
      if (
        Array.isArray(atom) &&
        typeof atom[0] === "string" &&
        !canCommitBoardRelation(atom[0], false)
      ) {
        throw new Error(
          `Forbidden board-commit target "${atom[0]}": board/proof is host-attested only. Attach proofProgramJson via board-post instead.`
        );
      }
    }
    return;
  }
  if (head === "relation" && typeof node[1] === "string") {
    if (!canCommitBoardRelation(node[1], false)) {
      throw new Error(
        `Forbidden board-commit relation redeclaration "${node[1]}": board/proof is host-attested only.`
      );
    }
    return;
  }
  if (
    head === "rule" &&
    Array.isArray(node[1]) &&
    typeof node[1][0] === "string" &&
    !canCommitBoardRelation(node[1][0], false)
  ) {
    throw new Error(
      `Forbidden board-commit rule head "${node[1][0]}": board/proof is host-attested only.`
    );
  }
};

export const assertSafeBoardCommitAst = (program: unknown): void => {
  inspectBoardCommitAstNode(program);
};

export const stripDeclaredBoardRelations = (
  existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>,
  form: unknown
): unknown | undefined => {
  if (!Array.isArray(form) || form.length === 0) {
    return form;
  }
  if (
    form[0] === "relation" &&
    typeof form[1] === "string" &&
    existingRelations.has(form[1])
  ) {
    return undefined;
  }
  if (form[0] === "begin") {
    const kept: unknown[] = [] as unknown[];
    for (let i = 1; i < form.length; i += 1) {
      const sub = stripDeclaredBoardRelations(existingRelations, form[i]);
      if (sub !== undefined) {
        kept.push(sub);
      }
    }
    return kept.length === 0 ? undefined : ["begin", ...kept];
  }
  return form;
};

export const ensureBoardSchemaOnJournal = (
  journal: JournaledDatabase
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    if (
      journal.database.relations.has("board/message") &&
      journal.database.relations.has("board/proof") &&
      journal.database.relations.has("board/inbox") &&
      journal.database.relations.has("board/unresolved_contradiction")
    ) {
      return;
    }
    const filtered = stripDeclaredBoardRelations(
      journal.database.relations,
      boardOntologyProgram
    );
    if (filtered !== undefined) {
      yield* journal.commit(filtered);
    }
  });

/** Validates a Lion proof certificate with proof/valid? inside the safe stdlib, failing closed on any evaluation error. */
export const checkProofCertificateValid = (candidate: unknown): boolean => {
  try {
    return (
      Effect.runSync(
        run(["proof/valid?", "__cert"], { ...safeStdlib, __cert: candidate })
      ) === true
    );
  } catch (_err) {
    return false;
  }
};

export const evaluateAndCertifyBoardProof = (
  database: LogicDatabase,
  programOrJson: unknown,
  limits: ExecutionLimits = DEFAULT_BOARD_LIMITS
): BoardProofCertification => {
  const rawJson =
    typeof programOrJson === "string"
      ? programOrJson
      : JSON.stringify(programOrJson);
  try {
    const parsed = parseProgramInput(programOrJson);
    const engine = detectBoardProofEngine(extractHeadForEngine(parsed));
    const readOnlyDb = copyOf(database, [], true);
    const value = Effect.runSync(
      run(parsed, safeStdlib, { database: readOnlyDb, limits })
    );
    const rec =
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
    if (
      engine === "proof/smt" ||
      (rec !== undefined && typeof rec.satisfiable === "boolean")
    ) {
      const sat = rec?.satisfiable === true;
      const valid =
        !sat &&
        (checkProofCertificateValid(value) ||
          checkProofCertificateValid(rec?.proof));
      const holds = !sat && valid;
      const summary = sat
        ? `SMT SAT (counterexample model: ${(JSON.stringify(rec?.model ?? {})).slice(0, 140)})`
        : valid
          ? "SMT UNSAT proved and certificate verified by proof/valid?"
          : "SMT UNSAT without valid kernel proof certificate";
      return {
        engine: "proof/smt",
        holds,
        ok: true,
        programJson: rawJson,
        summary,
        valid,
        value,
      };
    }
    if (
      engine === "proof/prove" ||
      engine === "proof/invariant" ||
      (rec !== undefined &&
        typeof rec.proved === "boolean" &&
        engine !== "proof/bmc")
    ) {
      const proved = rec?.proved === true;
      const valid = checkProofCertificateValid(value);
      const holds = proved && valid;
      const summary = holds
        ? `${engine} proved and kernel-verified (proof/valid? = true)`
        : `${engine} did not hold (proved=${String(proved)}, valid=${String(valid)})`;
      return {
        engine,
        holds,
        ok: true,
        programJson: rawJson,
        summary,
        valid,
        value,
      };
    }
    if (
      engine === "proof/bounds" ||
      (rec !== undefined && rec.min !== undefined && rec.max !== undefined)
    ) {
      const valid = checkProofCertificateValid(value);
      const holds = valid && rec?.min !== undefined && rec?.max !== undefined;
      const summary = `proof/bounds [${String(rec?.min ?? "?")}, ${String(rec?.max ?? "?")}] (valid=${String(valid)})`;
      return {
        engine: "proof/bounds",
        holds,
        ok: true,
        programJson: rawJson,
        summary,
        valid,
        value,
      };
    }
    if (
      engine === "proof/liveness" ||
      (rec !== undefined && typeof rec.holds === "boolean")
    ) {
      const livenessHolds = rec?.holds === true;
      const valid = checkProofCertificateValid(value);
      const holds = livenessHolds && valid;
      const summary = `proof/liveness holds=${String(livenessHolds)}, valid=${String(valid)}`;
      return {
        engine: "proof/liveness",
        holds,
        ok: true,
        programJson: rawJson,
        summary,
        valid,
        value,
      };
    }
    if (
      engine === "proof/refines" ||
      (rec !== undefined && typeof rec.refines === "boolean")
    ) {
      const refines = rec?.refines === true;
      const valid = checkProofCertificateValid(value);
      const holds = refines && valid;
      const summary = `proof/refines refines=${String(refines)}, valid=${String(valid)}`;
      return {
        engine: "proof/refines",
        holds,
        ok: true,
        programJson: rawJson,
        summary,
        valid,
        value,
      };
    }
    if (engine === "proof/bmc") {
      const proved = rec?.proved === true;
      const traceLen = Array.isArray(rec?.trace) ? rec.trace.length : 0;
      const valid = proved ? true : traceLen > 0;
      const summary = proved
        ? "proof/bmc verified within bound"
        : `proof/bmc counterexample trace (length ${traceLen})`;
      return {
        engine: "proof/bmc",
        holds: proved,
        ok: true,
        programJson: rawJson,
        summary,
        valid,
        value,
      };
    }
    const holds = Array.isArray(value)
      ? value.length > 0
      : typeof value === "boolean"
        ? value
        : value !== null && value !== undefined;
    const summary = Array.isArray(value)
      ? `${engine} returned ${value.length} row(s)`
      : `${engine} evaluated (${(String(value)).slice(0, 100)})`;
    return {
      engine,
      holds,
      ok: true,
      programJson: rawJson,
      summary,
      valid: true,
      value,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      engine: "error",
      error: errMsg,
      holds: false,
      ok: false,
      programJson: rawJson,
      summary: `Verification error: ${errMsg}`,
      valid: false,
    };
  }
};

const queryDbRows = (
  database: LogicDatabase,
  program: unknown
): readonly Record<string, unknown>[] => {
  try {
    const res = Effect.runSync(
      run(program, safeStdlib, { database, limits: DEFAULT_BOARD_LIMITS })
    );
    return Array.isArray(res)
      ? (res as readonly Record<string, unknown>[])
      : [];
  } catch (_err) {
    return [];
  }
};

export const collectBoardSnapshotFromDatabase = (
  database: LogicDatabase,
  revision: number,
  options: BoardSnapshotOptions = {}
): BoardSnapshot => {
  const limit = clampBoardLimit(options.limit ?? 80);
  const channelFilter =
    options.channel !== undefined && options.channel.trim().length > 0
      ? normalizeBoardChannel(options.channel)
      : undefined;
  const agentFilter =
    options.agentId !== undefined && options.agentId.trim().length > 0
      ? options.agentId.trim()
      : undefined;
  if (!database.relations.has("board/message")) {
    return {
      channels: [],
      claims: [],
      contradictions: [],
      inbox: [],
      messages: [],
      openItems: [],
      presence: [],
      proofs: [],
      revision,
      stats: {
        activeAgents: 0,
        activeClaims: 0,
        channelCount: 0,
        openBlockers: 0,
        openItems: 0,
        totalMessages: 0,
        unresolvedContradictions: 0,
        verifiedProofs: 0,
      },
      ...(options.storePath === undefined
        ? {}
        : { storePath: options.storePath }),
    };
  }
  const countByChannel = new Map<string, number>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/channel_message_count", "?ch", "?cnt"],
  ])) {
    countByChannel.set(String(r.ch ?? ""), Number(r.cnt ?? 0));
  }
  const channels: BoardChannelItem[] = [] as BoardChannelItem[];
  for (const r of queryDbRows(database, [
    "query",
    ["board/channel", "?id", "?title", "?desc", "?created_by", "?ts"],
  ])) {
    const id = String(r.id ?? "");
    channels.push({
      createdAtMs: Number(r.ts ?? 0),
      createdBy: String(r.created_by ?? "system"),
      description: String(r.desc ?? ""),
      id,
      messageCount: countByChannel.get(id) ?? 0,
      title: String(r.title ?? id),
    });
  }
  channels.sort((a, b) => a.id.localeCompare(b.id));
  const presence: BoardPresenceItem[] = [] as BoardPresenceItem[];
  for (const r of queryDbRows(database, [
    "query",
    ["board/presence", "?agent", "?role", "?status", "?ch", "?tid", "?ts"],
  ])) {
    presence.push({
      agentId: String(r.agent ?? ""),
      channel: String(r.ch ?? "general"),
      role: String(r.role ?? "agent"),
      status: String(r.status ?? "active"),
      taskId: String(r.tid ?? ""),
      updatedAtMs: Number(r.ts ?? 0),
    });
  }
  presence.sort((a, b) => a.agentId.localeCompare(b.agentId));
  const mentionsByMsg = new Map<string, string[]>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/mention", "?mid", "?target"],
  ])) {
    const mid = String(r.mid ?? "");
    const target = String(r.target ?? "");
    const arr = mentionsByMsg.get(mid) ?? [];
    if (target.length > 0 && !arr.includes(target)) {
      arr.push(target);
    }
    mentionsByMsg.set(mid, arr);
  }
  const acksByMsg = new Map<string, string[]>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/ack", "?mid", "?agent", "?_ats", "?_note"],
  ])) {
    const mid = String(r.mid ?? "");
    const agent = String(r.agent ?? "");
    const arr = acksByMsg.get(mid) ?? [];
    if (agent.length > 0 && !arr.includes(agent)) {
      arr.push(agent);
    }
    acksByMsg.set(mid, arr);
  }
  const resolvedByMsg = new Map<string, string>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/resolved", "?mid", "?by", "?_rm", "?_rts"],
  ])) {
    resolvedByMsg.set(String(r.mid ?? ""), String(r.by ?? ""));
  }
  const rootByMsg = new Map<string, string>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/thread_root", "?mid", "?root"],
  ])) {
    rootByMsg.set(String(r.mid ?? ""), String(r.root ?? ""));
  }
  const proofs: BoardProofItem[] = [] as BoardProofItem[];
  const proofByMsg = new Map<string, BoardProofItem>();
  for (const r of queryDbRows(database, [
    "query",
    [
      "board/proof",
      "?id",
      "?mid",
      "?eng",
      "?holds",
      "?valid",
      "?sum",
      "?prog",
      "?ts",
    ],
  ])) {
    const item: BoardProofItem = {
      engine: String(r.eng ?? "proof/prove"),
      holds: r.holds === true,
      id: String(r.id ?? ""),
      msgId: String(r.mid ?? ""),
      programJson: String(r.prog ?? ""),
      summary: String(r.sum ?? ""),
      valid: r.valid === true,
      verifiedAtMs: Number(r.ts ?? 0),
    };
    proofs.push(item);
    proofByMsg.set(item.msgId, item);
  }
  proofs.sort(
    (a, b) => b.verifiedAtMs - a.verifiedAtMs || a.id.localeCompare(b.id)
  );
  const allMessages: BoardMessageItem[] = [] as BoardMessageItem[];
  for (const r of queryDbRows(database, [
    "query",
    [
      "board/message",
      "?id",
      "?ch",
      "?author",
      "?kind",
      "?body",
      "?reply",
      "?tid",
      "?path",
      "?ts",
    ],
  ])) {
    const id = String(r.id ?? "");
    const ch = String(r.ch ?? "general");
    if (channelFilter !== undefined && ch !== channelFilter) {
      continue;
    }
    const proof = proofByMsg.get(id);
    const resolvedBy = resolvedByMsg.get(id);
    allMessages.push({
      ackedBy: (acksByMsg.get(id) ?? []).sort(),
      author: String(r.author ?? ""),
      body: String(r.body ?? ""),
      channel: ch,
      createdAtMs: Number(r.ts ?? 0),
      id,
      kind: String(r.kind ?? "note"),
      mentions: (mentionsByMsg.get(id) ?? []).sort(),
      path: String(r.path ?? ""),
      ...(proof === undefined ? {} : { proof }),
      replyTo: String(r.reply ?? ""),
      resolved: resolvedBy !== undefined,
      ...(resolvedBy === undefined ? {} : { resolvedBy }),
      taskId: String(r.tid ?? ""),
      threadRoot: rootByMsg.get(id) ?? id,
    });
  }
  allMessages.sort(
    (a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id)
  );
  const messages = allMessages.slice(0, limit);
  const openItems: BoardOpenItem[] = [] as BoardOpenItem[];
  for (const r of queryDbRows(database, [
    "query",
    ["board/open_item", "?mid", "?ch", "?author", "?kind", "?body", "?tid"],
  ])) {
    const ch = String(r.ch ?? "general");
    if (channelFilter !== undefined && ch !== channelFilter) {
      continue;
    }
    openItems.push({
      author: String(r.author ?? ""),
      body: String(r.body ?? ""),
      channel: ch,
      kind: String(r.kind ?? "question"),
      msgId: String(r.mid ?? ""),
      taskId: String(r.tid ?? ""),
    });
  }
  openItems.sort((a, b) => a.msgId.localeCompare(b.msgId));
  const activeClaimIds = new Set<string>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/active_claim", "?id", "?_mid", "?_t", "?_s", "?_a"],
  ])) {
    activeClaimIds.add(String(r.id ?? ""));
  }
  const verifiedClaimEngine = new Map<string, string>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/verified_claim", "?cid", "?_mid", "?_t", "?_s", "?eng"],
  ])) {
    verifiedClaimEngine.set(
      String(r.cid ?? ""),
      String(r.eng ?? "proof/prove")
    );
  }
  const claims: BoardClaimItem[] = [] as BoardClaimItem[];
  for (const r of queryDbRows(database, [
    "query",
    [
      "board/claim",
      "?id",
      "?mid",
      "?topic",
      "?stmt",
      "?author",
      "?status",
      "?ts",
    ],
  ])) {
    const id = String(r.id ?? "");
    const proofEngine = verifiedClaimEngine.get(id);
    claims.push({
      active: activeClaimIds.has(id),
      author: String(r.author ?? ""),
      createdAtMs: Number(r.ts ?? 0),
      id,
      msgId: String(r.mid ?? ""),
      ...(proofEngine === undefined ? {} : { proofEngine }),
      statement: String(r.stmt ?? ""),
      status: String(r.status ?? "open"),
      topic: String(r.topic ?? ""),
      verified: proofEngine !== undefined,
    });
  }
  claims.sort(
    (a, b) => b.createdAtMs - a.createdAtMs || a.id.localeCompare(b.id)
  );
  const unresolvedSet = new Set<string>();
  for (const r of queryDbRows(database, [
    "query",
    ["board/unresolved_contradiction", "?a", "?b", "?_r"],
  ])) {
    unresolvedSet.add(`${String(r.a ?? "")}\u0000${String(r.b ?? "")}`);
  }
  const contradictions: BoardContradictionItem[] =
    [] as BoardContradictionItem[];
  for (const r of queryDbRows(database, [
    "query",
    ["board/contradicts", "?a", "?b", "?reason", "?who"],
  ])) {
    const idA = String(r.a ?? "");
    const idB = String(r.b ?? "");
    contradictions.push({
      idA,
      idB,
      reason: String(r.reason ?? ""),
      reportedBy: String(r.who ?? ""),
      unresolved: unresolvedSet.has(`${idA}\u0000${idB}`),
    });
  }
  const inbox: BoardInboxItem[] = [] as BoardInboxItem[];
  const inboxQuery =
    agentFilter === undefined
      ? [
          "query",
          [
            "board/inbox",
            "?agent",
            "?mid",
            "?ch",
            "?author",
            "?kind",
            "?body",
            "?ts",
          ],
        ]
      : [
          "query",
          [
            "board/inbox",
            quoteData(agentFilter),
            "?mid",
            "?ch",
            "?author",
            "?kind",
            "?body",
            "?ts",
          ],
        ];
  for (const r of queryDbRows(database, inboxQuery)) {
    inbox.push({
      agentId: agentFilter ?? String(r.agent ?? ""),
      author: String(r.author ?? ""),
      body: String(r.body ?? ""),
      channel: String(r.ch ?? "general"),
      createdAtMs: Number(r.ts ?? 0),
      kind: String(r.kind ?? "note"),
      msgId: String(r.mid ?? ""),
    });
  }
  inbox.sort(
    (a, b) => b.createdAtMs - a.createdAtMs || a.msgId.localeCompare(b.msgId)
  );
  const verifiedProofs = proofs.filter((p) =>
    isBoardProofVerified(p.holds, p.valid)
  ).length;
  const openBlockers = openItems.filter(
    (item) => item.kind === "blocker"
  ).length;
  const activeAgents = presence.filter((p) => p.status !== "offline").length;
  return {
    channels,
    claims,
    contradictions,
    inbox,
    messages,
    openItems,
    presence,
    proofs,
    revision,
    stats: {
      activeAgents,
      activeClaims: claims.filter((c) => c.active).length,
      channelCount: channels.length,
      openBlockers,
      openItems: openItems.length,
      totalMessages: allMessages.length,
      unresolvedContradictions: contradictions.filter((c) => c.unresolved)
        .length,
      verifiedProofs,
    },
    ...(options.storePath === undefined
      ? {}
      : { storePath: options.storePath }),
  };
};

export const buildBoardPostForms = (
  req: BoardPostRequest,
  proofCert?: BoardProofCertification | undefined
): {
  readonly claimId?: string | undefined;
  readonly forms: readonly unknown[];
  readonly messageId: string;
  readonly proofItem?: BoardProofItem | undefined;
} => {
  const nowMs = req.nowMs ?? Date.now();
  const channel = normalizeBoardChannel(req.channel ?? "general");
  const rawKind = (req.kind ?? "note").trim().toLowerCase();
  if (!isAllowedBoardKind(rawKind)) {
    throw new Error(`Unsupported board message kind "${rawKind}".`);
  }
  const author = req.author.trim();
  if (author.length === 0) {
    throw new Error("Board message author must be non-empty.");
  }
  const body = req.body.trim();
  if (body.length === 0) {
    throw new Error("Board message body must be non-empty.");
  }
  const messageId =
    req.id !== undefined && req.id.trim().length > 0
      ? req.id.trim()
      : `msg-${nowMs}-${(randomUUID()).slice(0, 8)}`;
  const replyTo = (req.replyTo ?? "").trim();
  const taskId = (req.taskId ?? "").trim();
  const path = (req.path ?? "").trim();
  const atoms: unknown[] = [
    [
      "board/channel",
      quoteData(channel),
      quoteData(channel),
      quoteData(`Channel #${channel}`),
      quoteData(author),
      nowMs,
    ],
    [
      "board/message",
      quoteData(messageId),
      quoteData(channel),
      quoteData(author),
      quoteData(rawKind),
      quoteData(body),
      quoteData(replyTo),
      quoteData(taskId),
      quoteData(path),
      nowMs,
    ],
  ];
  const seenMentions = new Set<string>();
  for (const rawTarget of req.mentions ?? []) {
    const target = rawTarget.trim().replace(/^@+/, "");
    if (target.length > 0 && !seenMentions.has(target)) {
      seenMentions.add(target);
      atoms.push(["board/mention", quoteData(messageId), quoteData(target)]);
    }
  }
  let claimId: string | undefined;
  const topic = (req.claimTopic ?? "").trim();
  if (topic.length > 0 || rawKind === "claim" || rawKind === "decision") {
    claimId = `claim-${messageId}`;
    const statement = (req.claimStatement ?? body).trim();
    atoms.push([
      "board/claim",
      quoteData(claimId),
      quoteData(messageId),
      quoteData(topic.length > 0 ? topic : channel),
      quoteData(statement),
      quoteData(author),
      quoteData("open"),
      nowMs,
    ]);
    const supersedesId = (req.supersedesId ?? "").trim();
    if (supersedesId.length > 0) {
      atoms.push([
        "board/supersedes",
        quoteData(claimId),
        quoteData(supersedesId),
        quoteData(body.slice(0, 200)),
      ]);
    }
    const contradictsId = (req.contradictsId ?? "").trim();
    if (contradictsId.length > 0) {
      atoms.push([
        "board/contradicts",
        quoteData(claimId),
        quoteData(contradictsId),
        quoteData(body.slice(0, 200)),
        quoteData(author),
      ]);
    }
  }
  let proofItem: BoardProofItem | undefined;
  if (proofCert !== undefined) {
    const proofId = `proof-${messageId}`;
    proofItem = {
      engine: proofCert.engine,
      holds: proofCert.holds,
      id: proofId,
      msgId: messageId,
      programJson: proofCert.programJson,
      summary: proofCert.summary,
      valid: proofCert.valid,
      verifiedAtMs: nowMs,
    };
    atoms.push([
      "board/proof",
      quoteData(proofId),
      quoteData(messageId),
      quoteData(proofCert.engine),
      proofCert.holds,
      proofCert.valid,
      quoteData(proofCert.summary),
      quoteData(proofCert.programJson),
      nowMs,
    ]);
  }
  const ackId = (req.ackMessageId ?? "").trim();
  if (ackId.length > 0) {
    atoms.push([
      "board/ack",
      quoteData(ackId),
      quoteData(author),
      nowMs,
      quoteData(body.slice(0, 200)),
    ]);
  }
  const resolveId = (req.resolveMessageId ?? "").trim();
  if (resolveId.length > 0) {
    atoms.push([
      "board/resolved",
      quoteData(resolveId),
      quoteData(author),
      quoteData(messageId),
      nowMs,
    ]);
  }
  return {
    ...(claimId === undefined ? {} : { claimId }),
    forms: [["fact", ...atoms]],
    messageId,
    ...(proofItem === undefined ? {} : { proofItem }),
  };
};

export const postToBoardJournal = async (
  journal: JournaledDatabase,
  req: BoardPostRequest,
  limits: ExecutionLimits = DEFAULT_BOARD_LIMITS
): Promise<BoardPostResult> => {
  await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
  let proofCert: BoardProofCertification | undefined;
  const hasProofInput =
    req.proofProgramJson !== undefined &&
    req.proofProgramJson !== null &&
    (typeof req.proofProgramJson !== "string" ||
      req.proofProgramJson.trim().length > 0);
  if (hasProofInput) {
    proofCert = evaluateAndCertifyBoardProof(
      journal.database,
      req.proofProgramJson,
      limits
    );
  }
  const requireValidProof = req.requireValidProof === true;
  if (
    !canPostWithProofPolicy(
      requireValidProof,
      proofCert !== undefined,
      proofCert?.holds === true,
      proofCert?.valid === true
    )
  ) {
    return {
      error:
        proofCert?.error ??
        `requireValidProof rejected post: ${proofCert?.summary ?? "no proofProgramJson attached"}`,
      ok: false,
      ...(proofCert === undefined
        ? {}
        : {
            proof: {
              engine: proofCert.engine,
              holds: proofCert.holds,
              id: "uncommitted",
              msgId: "uncommitted",
              programJson: proofCert.programJson,
              summary: proofCert.summary,
              valid: proofCert.valid,
              verifiedAtMs: req.nowMs ?? Date.now(),
            },
          }),
      revision: journal.revision,
    };
  }
  const built = buildBoardPostForms(req, proofCert);
  await Effect.runPromise(journal.commit(["begin", ...built.forms]));
  return {
    ...(built.claimId === undefined ? {} : { claimId: built.claimId }),
    messageId: built.messageId,
    ok: true,
    ...(built.proofItem === undefined ? {} : { proof: built.proofItem }),
    revision: journal.revision,
  };
};

export const createJournalBoard = (
  journal: JournaledDatabase,
  options: {
    readonly limits?: ExecutionLimits | undefined;
    readonly storePath?: string | undefined;
  } = {}
): AgentBoardAdapter => {
  const limits = options.limits ?? DEFAULT_BOARD_LIMITS;
  return {
    ack: async (req) => {
      try {
        await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
        await Effect.runPromise(
          journal.commit([
            "fact",
            [
              "board/ack",
              quoteData(req.msgId.trim()),
              quoteData(req.agentId.trim()),
              req.nowMs ?? Date.now(),
              quoteData((req.note ?? "").trim()),
            ],
          ])
        );
        return { ok: true, revision: journal.revision };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    },
    commit: async (programOrJson, commitOpts) => {
      try {
        await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
        const parsed = parseProgramInput(programOrJson);
        assertSafeBoardCommitAst(parsed);
        await Effect.runPromise(
          journal.commit(parsed, {
            ...(commitOpts?.expectedRevision === undefined
              ? {}
              : { expectedRevision: commitOpts.expectedRevision }),
            ...(commitOpts?.idempotencyKey === undefined
              ? {}
              : { idempotencyKey: commitOpts.idempotencyKey }),
          })
        );
        return { ok: true, revision: journal.revision };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    },
    eval: async (programOrJson) => {
      await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
      const cert = evaluateAndCertifyBoardProof(
        journal.database,
        programOrJson,
        limits
      );
      return {
        engine: cert.engine,
        ...(cert.error === undefined ? {} : { error: cert.error }),
        holds: cert.holds,
        ok: cert.ok,
        revision: journal.revision,
        summary: cert.summary,
        valid: cert.valid,
        ...(cert.value === undefined ? {} : { value: cert.value }),
      };
    },
    post: async (req) => {
      try {
        return await postToBoardJournal(journal, req, limits);
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    },
    resolve: async (req) => {
      try {
        await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
        await Effect.runPromise(
          journal.commit([
            "fact",
            [
              "board/resolved",
              quoteData(req.msgId.trim()),
              quoteData(req.resolvedBy.trim()),
              quoteData((req.resolutionMsgId ?? "").trim()),
              req.nowMs ?? Date.now(),
            ],
          ])
        );
        return { ok: true, revision: journal.revision };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    },
    setPresence: async (req) => {
      try {
        await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
        const status = (req.status ?? "active").trim().toLowerCase();
        if (!isAllowedBoardPresenceStatus(status)) {
          throw new Error(`Invalid board presence status "${status}".`);
        }
        await Effect.runPromise(
          journal.commit([
            "fact",
            [
              "board/presence",
              quoteData(req.agentId.trim()),
              quoteData(req.role.trim() || "agent"),
              quoteData(status),
              quoteData(normalizeBoardChannel(req.channel ?? "general")),
              quoteData((req.taskId ?? "").trim()),
              req.nowMs ?? Date.now(),
            ],
          ])
        );
        return { ok: true, revision: journal.revision };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    },
    snapshot: async (snapOpts) => {
      await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
      return collectBoardSnapshotFromDatabase(
        journal.database,
        journal.revision,
        {
          ...(snapOpts ?? {}),
          ...(options.storePath === undefined
            ? {}
            : { storePath: options.storePath }),
        }
      );
    },
    ...(options.storePath === undefined
      ? {}
      : { storePath: options.storePath }),
  };
};

export const createInMemoryBoard = async (
  options: { readonly limits?: ExecutionLimits | undefined } = {}
): Promise<AgentBoardAdapter> => {
  const journal = await Effect.runPromise(
    openJournal(new MemoryJournalStore(), safeStdlib)
  );
  await Effect.runPromise(ensureBoardSchemaOnJournal(journal));
  return createJournalBoard(journal, options);
};

export const verifyBoardFormalModels =
  (): readonly BoardFormalCheckResult[] => {
    const formalRes = Effect.runSync(
      run(boardFormalSpecProgram, stdlib)
    ) as readonly BoardFormalCheckResult[];
    const tlaRes = Effect.runSync(
      run(boardTlaModelProgram, stdlib)
    ) as readonly BoardFormalCheckResult[];
    return formalRes.concat(tlaRes);
  };

export const createSharedBoardSlot = (
  initialBoard?: AgentBoardAdapter | undefined
): SharedBoardSlot => {
  let current: AgentBoardAdapter | undefined = initialBoard;
  let pending: Promise<AgentBoardAdapter> | undefined;
  return {
    getBoard: async () => {
      if (current !== undefined) {
        return current;
      }
      if (pending === undefined) {
        pending = createInMemoryBoard().then((b) => {
          current = b;
          return b;
        });
      }
      return await pending;
    },
    getSync: () => current,
  };
};

const optStr = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;

export const runBoardPostTool = (
  slot: SharedBoardSlot,
  defaultAuthor: string,
  args: Readonly<Record<string, unknown>>,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): Effect.Effect<unknown, Error> =>
  Effect.tryPromise({
    catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    try: async () => {
      const board = await slot.getBoard();
      const rawMentions = Array.isArray(args.mentions)
        ? (args.mentions as readonly unknown[]).map((m) => String(m))
        : typeof args.mentionsJson === "string" &&
            args.mentionsJson.trim().length > 0
          ? (JSON.parse(args.mentionsJson) as readonly unknown[]).map((m) =>
              String(m)
            )
          : undefined;
      const ackId = optStr(args.ackMessageId);
      const resolveId = optStr(args.resolveMessageId);
      const body = String(args.body ?? "").trim();
      if (body.length === 0 && ackId !== undefined) {
        const res = await board.ack({
          agentId: optStr(args.author) ?? defaultAuthor,
          msgId: ackId,
          note: "ack",
        });
        return capAndSpillOutput("board-post", res);
      }
      if (body.length === 0 && resolveId !== undefined) {
        const res = await board.resolve({
          msgId: resolveId,
          resolvedBy: optStr(args.author) ?? defaultAuthor,
        });
        return capAndSpillOutput("board-post", res);
      }
      const res = await board.post({
        ...(ackId === undefined ? {} : { ackMessageId: ackId }),
        author: optStr(args.author) ?? defaultAuthor,
        body,
        ...(optStr(args.channel) === undefined
          ? {}
          : { channel: optStr(args.channel) }),
        ...(optStr(args.claimStatement) === undefined
          ? {}
          : { claimStatement: optStr(args.claimStatement) }),
        ...(optStr(args.claimTopic) === undefined
          ? {}
          : { claimTopic: optStr(args.claimTopic) }),
        ...(optStr(args.contradictsId) === undefined
          ? {}
          : { contradictsId: optStr(args.contradictsId) }),
        ...(optStr(args.id) === undefined ? {} : { id: optStr(args.id) }),
        ...(optStr(args.kind) === undefined ? {} : { kind: optStr(args.kind) }),
        ...(rawMentions === undefined ? {} : { mentions: rawMentions }),
        ...(optStr(args.path) === undefined ? {} : { path: optStr(args.path) }),
        ...(args.proofProgramJson !== undefined &&
        args.proofProgramJson !== null
          ? { proofProgramJson: args.proofProgramJson }
          : {}),
        ...(optStr(args.replyTo) === undefined
          ? {}
          : { replyTo: optStr(args.replyTo) }),
        ...(args.requireValidProof === true ? { requireValidProof: true } : {}),
        ...(resolveId === undefined ? {} : { resolveMessageId: resolveId }),
        ...(optStr(args.supersedesId) === undefined
          ? {}
          : { supersedesId: optStr(args.supersedesId) }),
        ...(optStr(args.taskId) === undefined
          ? {}
          : { taskId: optStr(args.taskId) }),
      });
      return capAndSpillOutput("board-post", res);
    },
  });

export const runBoardEvalTool = (
  slot: SharedBoardSlot,
  args: Readonly<Record<string, unknown>>,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): Effect.Effect<unknown, Error> =>
  Effect.tryPromise({
    catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    try: async () => {
      const board = await slot.getBoard();
      const res = await board.eval(args.programJson ?? args.program);
      return capAndSpillOutput("board-eval", res);
    },
  });

export const runBoardCommitTool = (
  slot: SharedBoardSlot,
  args: Readonly<Record<string, unknown>>,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): Effect.Effect<unknown, Error> =>
  Effect.tryPromise({
    catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    try: async () => {
      const board = await slot.getBoard();
      const res = await board.commit(args.programJson ?? args.program, {
        ...(typeof args.expectedRevision === "number"
          ? { expectedRevision: args.expectedRevision }
          : {}),
        ...(typeof args.idempotencyKey === "string" &&
        args.idempotencyKey.length > 0
          ? { idempotencyKey: args.idempotencyKey }
          : {}),
      });
      return capAndSpillOutput("board-commit", res);
    },
  });
