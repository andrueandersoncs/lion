import {
  ackCoordBoardFeedMessage,
  type LionRuntimeSession,
  mergeCoordSessionsIntoPresence,
  readCoordSnapshot,
  recordCoordBoardFeedMessage,
  resolveCoordBoardFeedMessage,
} from "@lionlang/cli/runtime";
import {
  lowerAstWithTypedHoles,
  runIncomplete,
} from "@lionlang/core/evaluation/incomplete";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  type BoardSnapshot,
  collectBoardSnapshotFromDatabase,
  createJournalBoard,
  evaluateAndCertifyBoardProof,
} from "../../agent/src/board.ts";
import { createSqliteSharedBoard } from "../../agent/src/board-sqlite.ts";
import {
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";

export interface OpsBoardEvalResult {
  readonly engine: string;
  readonly error?: string | undefined;
  readonly holds: boolean;
  readonly ok: boolean;
  readonly outputJson: string;
  readonly queryJson: string;
  readonly revision: number;
  readonly summary: string;
  readonly valid: boolean;
}

export interface OpsBoardActionDrafts {
  readonly boardAuthor: string;
  readonly boardBody: string;
  readonly boardChannel: string;
  readonly boardChannelFilter: string;
  readonly boardClaimTopic: string;
  readonly boardEvalIncomplete?: boolean | undefined;
  readonly boardEvalQuery: string;
  readonly boardKind: string;
  readonly boardMentions: string;
  readonly boardPath: string;
  readonly boardProofProgram: string;
  readonly boardReplyTo: string;
  readonly boardRequireProof: boolean;
  readonly boardTaskId: string;
}

export interface OpsBoardActionOutcome {
  readonly boardEvalResult?: OpsBoardEvalResult | undefined;
  readonly draftPatch?: Partial<OpsBoardActionDrafts> | undefined;
  readonly message: string;
  readonly refreshSnapshot: boolean;
}

export const OPS_BOARD_QUERY_PRESETS: Readonly<Record<string, string>> = {
  "active-claims":
    '["query", ["board/active_claim", "?id", "?msg_id", "?topic", "?statement", "?author"]]',
  contradictions:
    '["query", ["board/unresolved_contradiction", "?id_a", "?id_b", "?reason"]]',
  "open-blockers":
    '["query", ["board/open_item", "?msg_id", "?channel", "?author", "?kind", "?body", "?task_id"]]',
  "smt-unread-check":
    '["proof/smt", {"formula": ["quote", ["and", ["number/greaterThanOrEqualTo", "mentioned", 0], ["number/greaterThanOrEqualTo", "acked", 0], ["number/lessThanOrEqualTo", "acked", "mentioned"], ["=", "unread", ["number/subtract", "mentioned", "acked"]], ["number/lessThan", "unread", 0]]], "sorts": ["quote", {"acked": "int", "mentioned": "int", "unread": "int"}]}]',
  "spine-utf16-bounds-smt":
    '["proof/smt", {"formula": ["quote", ["and", ["number/greaterThanOrEqualTo", "a1", 1], ["number/greaterThanOrEqualTo", "r2", 0], ["number/greaterThanOrEqualTo", "r3", 0], ["number/greaterThan", "a1", ["number/add", "r2", "r3"]], ["number/greaterThanOrEqualTo", "live", ["number/subtract", "a1", ["number/add", "r2", "r3"]]], ["number/lessThanOrEqualTo", "live", 0]]], "sorts": ["quote", {"a1": "int", "live": "int", "r2": "int", "r3": "int"}]}]',
  "task-blockers":
    '["query", ["board/task_blocker", "?task_id", "?msg_id", "?author", "?body"]]',
  "trace-conformance-smt":
    '["proof/smt", {"formula": ["quote", ["and", ["number/greaterThanOrEqualTo", "events", 0], ["=", "traceLen", ["number/add", "events", 1]], ["=", "steps", "events"], ["number/greaterThanOrEqualTo", "stutter", 0], ["number/lessThanOrEqualTo", "stutter", "steps"], ["=", "matched", ["number/subtract", "steps", "stutter"]], ["or", ["number/lessThan", "traceLen", 1], ["number/lessThan", "matched", 0], ["number/greaterThan", "matched", "events"]]]], "sorts": ["quote", {"events": "int", "matched": "int", "steps": "int", "stutter": "int", "traceLen": "int"}]}]',
  "typed-hole-demo":
    '["begin", ["define", "base", 40], ["number/add", "base", ["func/hole", "delta", "value/number?"]]]',
  "verified-proofs":
    '["query", ["board/verified_message", "?msg_id", "?proof_id", "?engine", "?summary"]]',
  "workflow-optics-smt":
    '["proof/smt", {"formula": ["quote", ["and", ["number/greaterThanOrEqualTo", "k", 2], ["number/greaterThanOrEqualTo", "f", 2], ["number/lessThanOrEqualTo", "f", "k"], ["number/greaterThanOrEqualTo", "r", 0], ["number/lessThan", "r", ["number/multiply", 100, ["number/subtract", "f", 1]]], ["=", "coplayCost", ["number/add", ["number/multiply", 100, ["number/add", ["number/subtract", "k", "f"], 1]], "r"]], ["=", "fullCost", ["number/multiply", 100, "k"]], ["number/greaterThanOrEqualTo", "coplayCost", "fullCost"]]], "sorts": ["quote", {"coplayCost": "int", "f": "int", "fullCost": "int", "k": "int", "r": "int"}]}]',
};

export const collectOpsBoardFromSession = (
  session: LionRuntimeSession,
  storePath: string
): BoardSnapshot => {
  const snap = collectBoardSnapshotFromDatabase(
    session.database,
    session.revision,
    { limit: 60, storePath }
  );
  try {
    const coord = readCoordSnapshot(storePath);
    const merged = mergeCoordSessionsIntoPresence(
      snap.presence,
      coord.sessions
    );
    return {
      ...snap,
      presence: merged.presence,
      stats: { ...snap.stats, activeAgents: merged.activeAgents },
    };
  } catch (_coordErr) {
    return snap;
  }
};

export const handleOpsBoardAction = async (params: {
  readonly action: Record<string, unknown>;
  readonly drafts: OpsBoardActionDrafts;
  readonly replicaHandle: SharedQueueSessionHandle;
  readonly repoRoot: string;
  readonly storePath: string | undefined;
}): Promise<OpsBoardActionOutcome> => {
  const actType = String(params.action.type ?? "");
  if (actType === "board-eval" || actType === "board-eval-preset") {
    const presetKey = String(params.action.preset ?? "").trim();
    const presetQuery =
      presetKey.length > 0 ? OPS_BOARD_QUERY_PRESETS[presetKey] : undefined;
    const rawQuery =
      actType === "board-eval-preset"
        ? (presetQuery ?? params.drafts.boardEvalQuery)
        : typeof params.action.programJson === "string" &&
            params.action.programJson.trim().length > 0
          ? params.action.programJson.trim()
          : params.drafts.boardEvalQuery.trim();
    if (rawQuery.length === 0) {
      throw new Error(
        "Enter a Lion JSON Datalog, proof/prove, or proof/smt expression to evaluate."
      );
    }
    await Effect.runPromise(params.replicaHandle.session.syncReplica());
    const wantIncomplete =
      params.action.incomplete === true ||
      params.drafts.boardEvalIncomplete === true ||
      presetKey === "typed-hole-demo";
    let parsedAst = undefined as unknown;
    try {
      parsedAst = JSON.parse(rawQuery);
    } catch (_pErr) {
      parsedAst = undefined;
    }
    if (
      parsedAst !== undefined &&
      (wantIncomplete || lowerAstWithTypedHoles(parsedAst).holes.length > 0)
    ) {
      const incReport = Effect.runSync(
        runIncomplete(parsedAst, safeStdlib, {
          database: params.replicaHandle.session.database,
        })
      );
      const incJson = JSON.stringify(incReport, null, 2);
      const incSummary = `Typed-hole incomplete eval (${incReport.holes.length} hole(s), completion=${incReport.completionPct}%, complete=${incReport.complete})`;
      return {
        boardEvalResult: {
          engine: "typed-hole-incomplete",
          holds: incReport.complete,
          ok: true,
          outputJson:
            incJson.length > 4000 ? `${incJson.slice(0, 3999)}…` : incJson,
          queryJson: rawQuery,
          revision: params.replicaHandle.session.revision,
          summary: incSummary,
          valid: incReport.complete,
        },
        ...(presetQuery === undefined
          ? {}
          : { draftPatch: { boardEvalQuery: presetQuery } }),
        message: `Evaluated: ${incSummary}`,
        refreshSnapshot: false,
      };
    }
    const cert = evaluateAndCertifyBoardProof(
      params.replicaHandle.session.database,
      rawQuery
    );
    const outText =
      cert.error === undefined
        ? JSON.stringify(cert.value ?? null, null, 2)
        : cert.error;
    const evalResult: OpsBoardEvalResult = {
      engine: cert.engine,
      ...(cert.error === undefined ? {} : { error: cert.error }),
      holds: cert.holds,
      ok: cert.ok,
      outputJson:
        outText.length > 4000 ? `${outText.slice(0, 3999)}…` : outText,
      queryJson: rawQuery,
      revision: params.replicaHandle.session.revision,
      summary: cert.summary,
      valid: cert.valid,
    };
    return {
      boardEvalResult: evalResult,
      ...(presetQuery === undefined
        ? {}
        : { draftPatch: { boardEvalQuery: presetQuery } }),
      message: cert.ok
        ? `Evaluated (${cert.engine}): ${cert.summary}`
        : `Board eval error: ${cert.error ?? "failed"}`,
      refreshSnapshot: false,
    };
  }
  if (actType === "board-post") {
    const d = params.drafts;
    const author = (
      typeof params.action.author === "string" &&
      params.action.author.trim().length > 0
        ? params.action.author
        : d.boardAuthor || "operator"
    ).trim();
    const body = (
      typeof params.action.body === "string" &&
      params.action.body.trim().length > 0
        ? params.action.body
        : d.boardBody
    ).trim();
    if (body.length === 0) {
      throw new Error(
        "Message body is required to post to the shared Lion messaging board."
      );
    }
    const channel = (
      typeof params.action.channel === "string" &&
      params.action.channel.trim().length > 0
        ? params.action.channel
        : d.boardChannel || "general"
    ).trim();
    const kind = (
      typeof params.action.kind === "string" &&
      params.action.kind.trim().length > 0
        ? params.action.kind
        : d.boardKind || "note"
    ).trim();
    const rawMentions =
      typeof params.action.mentions === "string"
        ? params.action.mentions
        : d.boardMentions;
    const mentions = rawMentions
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const proofText = (
      typeof params.action.proofProgramJson === "string"
        ? params.action.proofProgramJson
        : d.boardProofProgram
    ).trim();
    const replyTo = (
      typeof params.action.replyTo === "string"
        ? params.action.replyTo
        : d.boardReplyTo
    ).trim();
    const taskId = (
      typeof params.action.taskId === "string"
        ? params.action.taskId
        : d.boardTaskId
    ).trim();
    const path = (
      typeof params.action.path === "string" ? params.action.path : d.boardPath
    ).trim();
    const claimTopic = (
      typeof params.action.claimTopic === "string"
        ? params.action.claimTopic
        : d.boardClaimTopic
    ).trim();
    const requireValidProof =
      params.action.requireValidProof === true || d.boardRequireProof === true;
    const postRes = await withSharedQueueRetry(
      params.repoRoot,
      params.storePath,
      async (h) => {
        const b =
          h.session.journal === undefined
            ? createSqliteSharedBoard({ storePath: h.storePath })
            : createJournalBoard(h.session.journal, { storePath: h.storePath });
        return await b.post({
          author,
          body,
          channel,
          ...(claimTopic.length > 0 ? { claimTopic } : {}),
          kind,
          ...(mentions.length > 0 ? { mentions } : {}),
          ...(path.length > 0 ? { path } : {}),
          ...(proofText.length > 0 ? { proofProgramJson: proofText } : {}),
          ...(replyTo.length > 0 ? { replyTo } : {}),
          requireValidProof,
          ...(taskId.length > 0 ? { taskId } : {}),
        });
      }
    );
    if (!postRes.ok) {
      throw new Error(postRes.error ?? "Failed to post message to board.");
    }
    try {
      recordCoordBoardFeedMessage(
        params.storePath ?? params.replicaHandle.storePath,
        {
          author,
          body,
          channel,
          kind,
          mentions,
          msgId: postRes.messageId ?? `msg-${Date.now()}`,
          path,
          taskId,
        }
      );
    } catch (_feedErr) {}
    const proofSuffix =
      postRes.proof === undefined
        ? ""
        : postRes.proof.holds && postRes.proof.valid
          ? ` (verified ${postRes.proof.engine})`
          : ` (${postRes.proof.engine}: unverified)`;
    return {
      draftPatch: {
        boardBody: "",
        boardClaimTopic: "",
        boardMentions: "",
        boardPath: "",
        boardProofProgram: "",
        boardReplyTo: "",
        boardTaskId: "",
      },
      message: `Posted ${postRes.messageId ?? "message"} to #${channel}${proofSuffix}`,
      refreshSnapshot: true,
    };
  }
  if (actType === "board-ack") {
    const msgId = String(params.action.msgId ?? "").trim();
    if (msgId.length === 0) {
      throw new Error("Missing msgId for board-ack.");
    }
    const agentId = (
      typeof params.action.agentId === "string" &&
      params.action.agentId.trim().length > 0
        ? params.action.agentId
        : params.drafts.boardAuthor || "operator"
    ).trim();
    const res = await withSharedQueueRetry(
      params.repoRoot,
      params.storePath,
      async (h) => {
        const b =
          h.session.journal === undefined
            ? createSqliteSharedBoard({ storePath: h.storePath })
            : createJournalBoard(h.session.journal, { storePath: h.storePath });
        return await b.ack({ agentId, msgId, note: "ack via Mission Control" });
      }
    );
    if (!res.ok) {
      throw new Error(res.error ?? `Failed to acknowledge ${msgId}.`);
    }
    try {
      ackCoordBoardFeedMessage(
        params.storePath ?? params.replicaHandle.storePath,
        msgId,
        agentId
      );
    } catch (_feedAckErr) {}
    return {
      message: `Acknowledged ${msgId} as ${agentId}`,
      refreshSnapshot: true,
    };
  }
  if (actType === "board-resolve") {
    const msgId = String(params.action.msgId ?? "").trim();
    if (msgId.length === 0) {
      throw new Error("Missing msgId for board-resolve.");
    }
    const resolvedBy = (
      typeof params.action.agentId === "string" &&
      params.action.agentId.trim().length > 0
        ? params.action.agentId
        : params.drafts.boardAuthor || "operator"
    ).trim();
    const res = await withSharedQueueRetry(
      params.repoRoot,
      params.storePath,
      async (h) => {
        const b =
          h.session.journal === undefined
            ? createSqliteSharedBoard({ storePath: h.storePath })
            : createJournalBoard(h.session.journal, { storePath: h.storePath });
        return await b.resolve({ msgId, resolvedBy });
      }
    );
    if (!res.ok) {
      throw new Error(res.error ?? `Failed to resolve ${msgId}.`);
    }
    try {
      resolveCoordBoardFeedMessage(
        params.storePath ?? params.replicaHandle.storePath,
        msgId
      );
    } catch (_feedResErr) {}
    return {
      message: `Resolved open board item ${msgId} as ${resolvedBy}`,
      refreshSnapshot: true,
    };
  }
  throw new Error(`Unsupported board action: ${actType}`);
};

/** Executes a Mission Control board-* action, applies draft/eval patches to uiState, and triggers snapshot refresh when mutated. */
export const dispatchOpsBoardAction = async <
  U extends {
    readonly drafts: OpsBoardActionDrafts;
    readonly boardEvalResult?: OpsBoardEvalResult | undefined;
  },
>(params: {
  readonly action: Record<string, unknown>;
  readonly applyState: (next: U) => void;
  readonly refresh: () => Promise<void>;
  readonly replicaHandle: SharedQueueSessionHandle;
  readonly repoRoot: string;
  readonly storePath?: string | undefined;
  readonly uiState: U;
}): Promise<string> => {
  const out = await handleOpsBoardAction({
    action: params.action,
    drafts: params.uiState.drafts,
    replicaHandle: params.replicaHandle,
    repoRoot: params.repoRoot,
    storePath: params.storePath,
  });
  if (out.draftPatch !== undefined || out.boardEvalResult !== undefined) {
    params.applyState({
      ...params.uiState,
      ...(out.draftPatch === undefined
        ? {}
        : { drafts: { ...params.uiState.drafts, ...out.draftPatch } }),
      ...(out.boardEvalResult === undefined
        ? {}
        : { boardEvalResult: out.boardEvalResult }),
    } as U);
  }
  if (out.refreshSnapshot) {
    await params.refresh();
  }
  return out.message;
};
