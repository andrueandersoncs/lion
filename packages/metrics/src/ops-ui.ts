/**
 * Thin DOM-free Lion runtime host executing Lion Mission Control directly from packages/metrics/ops/app.lion.json, formal-spec.lion.json, and tla-model.lion.json inside Lion's in-memory LogicDatabase + @lionlang/ui bindings.
 */

import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import {
  classifyLoopbackHttpAdmission,
  isAllowedCorsOrigin,
  isCrossSiteFetchMetadata,
  isExactLoopbackHostHeader,
  isSameLoopbackOrigin,
  type LionRuntimeSession,
  parseCookieValue,
} from "@lionlang/cli/runtime";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { makeUiBindings } from "@lionlang/ui/bindings";
import type { UiNode } from "@lionlang/ui/types";
import { Effect } from "effect";
import { DEFAULT_WORKER_MODEL } from "./agent-runner.ts";
import { cleanGitEnv } from "./git-env.ts";
import { resolveGitSha } from "./merge-queue-cli.ts";
import { loadOpsAppProgram } from "./ops-app-loader.ts";
import type { OpsBoardEvalResult } from "./ops-board.ts";
import {
  formatOpsProofsBadge,
  isOpsProofsWarming,
  type OpsToastItem,
  shouldBroadcastTabUpdate,
} from "./ops-kernel.ts";
import { deriveOpsOptimizationLoops } from "./ops-optimization-loops.ts";
import {
  computeCoreVerifierFingerprint,
  readCachedOpsProofProgram,
  runCachedOpsProofProgram,
} from "./ops-proof-cache.ts";
import {
  type OpsInboxItem,
  type OpsSnapshot,
  readResearchExplorerHtml,
} from "./ops-snapshot.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { writeRuntimeResearchInboxRecords } from "./research-execute-helpers.ts";
import { REPOSITORY } from "./sources.ts";
import {
  approveWorkBrief,
  decideWorkChildApproval,
  dismissMergeItem,
  postBoardMessage,
  requeueMergeItem,
} from "./work-queue.ts";

export interface OpsAutonomyState {
  readonly asyncVerifyIntervalMin?: number | undefined;
  readonly autoDrainCircuitTripped?: boolean | undefined;
  readonly autoDrainFastFailures?: number | undefined;
  readonly autoDrainLastCrash?: string | undefined;
  readonly autoDrainWorkers: boolean;
  readonly autoLandBranches: boolean;
  readonly autoPushMain: boolean;
  readonly autoUpgradeOnCodeChange: boolean;
  readonly lastAutoDrainAtMs: number;
  readonly lastAutoLandAtMs: number;
  readonly lastMergeCrashAtMs?: number | undefined;
  readonly lastMergeSweepAtMs: number;
  readonly lastResearchCrashAtMs?: number | undefined;
  readonly lastSelfEvalAtMs?: number | undefined;
  readonly lastSelfEvalHeadSha?: string | undefined;
  readonly lastTriggeredAtMs: number;
  readonly mergeCircuitTripped?: boolean | undefined;
  readonly mergeFastFailures?: number | undefined;
  readonly mergeLastCrash?: string | undefined;
  readonly mergeSweepIntervalMin: number;
  readonly researchCircuitTripped?: boolean | undefined;
  readonly researchFastFailures?: number | undefined;
  readonly researchIntervalMin: number;
  readonly researchLastCrash?: string | undefined;
  readonly selfEvalIntervalMin?: number | undefined;
}

export interface OpsDraftState {
  readonly boardAuthor: string;
  readonly boardBody: string;
  readonly boardChannel: string;
  readonly boardChannelFilter: string;
  readonly boardClaimTopic: string;
  readonly boardDraftBody?: string | undefined;
  readonly boardDraftTaskId?: string | undefined;
  readonly boardEvalIncomplete?: boolean | undefined;
  readonly boardEvalQuery: string;
  readonly boardKind: string;
  readonly boardMentions: string;
  readonly boardPath: string;
  readonly boardProofProgram: string;
  readonly boardReplyTo: string;
  readonly boardRequireProof: boolean;
  readonly boardTaskId: string;
  readonly goalDirection?: string | undefined;
  readonly goalFeedbackAction?: string | undefined;
  readonly goalFeedbackGoalId?: string | undefined;
  readonly goalFeedbackNote?: string | undefined;
  readonly goalFeedbackTarget?: string | undefined;
  readonly goalId?: string | undefined;
  readonly goalMetricName?: string | undefined;
  readonly goalTargetValue?: string | undefined;
  readonly goalTitle?: string | undefined;
  readonly inboxDomain: string;
  readonly inboxLevel: string;
  readonly inboxNotes: string;
  readonly inboxRelatedUrls: string;
  readonly inboxTitle: string;
  readonly inboxUrl: string;
  readonly mergeSweepScheduleMin: string;
  readonly principleStatement?: string | undefined;
  readonly principleTitle?: string | undefined;
  readonly qaMismatchKind?: string | undefined;
  readonly qaNote?: string | undefined;
  readonly queueFilter?: string | undefined;
  readonly queueGoalFilter?: string | undefined;
  readonly queueOriginFilter?: string | undefined;
  readonly researchModel: string;
  readonly researchRunner: "agy" | "lion";
  readonly researchScheduleMin: string;
  readonly roadmapRunFilter: string;
  readonly selectedQaTaskId?: string | undefined;
  readonly signalNote?: string | undefined;
  readonly taskBlockedBy: string;
  readonly taskGoalId?: string | undefined;
  readonly taskId: string;
  readonly taskMagnitude: "XS" | "S" | "M" | "L" | "P-N";
  readonly taskOriginKind?: string | undefined;
  readonly taskOriginRef?: string | undefined;
  readonly taskRationale?: string | undefined;
  readonly taskTitle: string;
  readonly workerConcurrency: string;
  readonly workerDrainMerge: boolean;
  readonly workerEffort: string;
  readonly workerModel: string;
  readonly workerOnce: boolean;
  readonly workerRunner: "agy" | "lion";
  readonly workerStrictProcedure: boolean;
  readonly workerTimeoutSec: string;
  readonly workerVerifyGate: boolean;
  readonly workerWatch: boolean;
}

export interface OpsProofCheckResult {
  readonly detail: string;
  readonly holds: boolean;
  readonly kind: string;
  readonly name: string;
  readonly valid: boolean;
}

export interface OpsUiState {
  readonly activeTab:
    | "board"
    | "merge"
    | "overview"
    | "proofs"
    | "queue"
    | "researchers"
    | "workers";
  readonly autonomy: OpsAutonomyState;
  readonly boardEvalResult?: OpsBoardEvalResult | undefined;
  readonly drafts: OpsDraftState;
  readonly pageSizes?: Readonly<Record<string, number>> | undefined;
  readonly pages?: Readonly<Record<string, number>> | undefined;
  readonly roadmapLoading: boolean;
  readonly selectedLiveWorkerId: string | undefined;
  readonly selectedProcessId: string | undefined;
  readonly selectedResearchRunId: string | undefined;
  readonly selectedRunId: string | undefined;
  readonly toast:
    | { readonly message: string; readonly tone: "error" | "ok" | "warn" }
    | undefined;
  readonly toasts?: readonly OpsToastItem[] | undefined;
}

const UI_BINDINGS: Record<string, unknown> = makeUiBindings();

const INFLIGHT_PROOF_RUNS: Map<
  string,
  Promise<readonly OpsProofCheckResult[]>
> = new Map<string, Promise<readonly OpsProofCheckResult[]>>();

export const OPS_INDEX_HTML: string =
  '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>Lion Mission Control</title>\n  <link rel="stylesheet" href="/ui-styles.css" />\n</head>\n<body>\n  <main id="lion-live-root" data-api-base="/api/ops" data-lion-tab-hash="1" data-theme="light"></main>\n  <script src="/ops-shell.js" defer></script>\n</body>\n</html>\n';

export const OPS_EXTRA_CSS: string =
  '\nbody { margin: 0; background: var(--lion-bg, #faf8f4); color: var(--lion-fg, #1c1917); font-family: system-ui, -apple-system, sans-serif; }\n.ops-shell { max-width: 1320px; margin: 0 auto; padding: 20px 20px 64px; }\n.ops-shell .lion-ui-card-subtitle { max-width: none; }\n.ops-topbar { flex-wrap: wrap; justify-content: space-between; }\n.ops-nav-tabs { flex-wrap: wrap; }\n.ops-toast-stack { position: sticky; top: 8px; z-index: 60; display: flex; flex-direction: column; gap: 8px; }\n.ops-toast-bar { position: relative; z-index: 1; display: flex; align-items: center; gap: 10px; background: var(--lion-ui-surface, #fdfcf9); border: 1px solid var(--lion-ui-border-strong, rgba(28, 25, 23, 0.16)); border-radius: 10px; box-shadow: 0 4px 16px rgba(28, 25, 23, 0.14); padding: 6px 10px 6px 6px; }\n.ops-toast-bar > :first-child { flex: 1 1 auto; border: 0; box-shadow: none; background: transparent; padding: 6px 8px; }\n.ops-toast-wrap { position: sticky; top: 8px; z-index: 60; }\n.lion-ui-select-root.is-open { z-index: 140; }\n.lion-ui-select-menu { z-index: 150; }\n.lion-ui-card:has(.lion-ui-select-root.is-open), .lion-ui-grid:has(.lion-ui-select-root.is-open), .lion-ui-field:has(.lion-ui-select-root.is-open) { position: relative; z-index: 130; overflow: visible; }\n[data-ui-key="ops-task-dag"] { max-height: 320px; overflow: auto; }\n.lion-ui-badge { white-space: nowrap; overflow-x: hidden; text-overflow: ellipsis; }\n.ops-proofs-table td:first-child, [data-ui-key="ops-proofs-table"] td:first-child, [data-ui-key="ops-ov-live-workers-table"] td:first-child, [data-ui-key="ops-active-workers-table"] td:first-child, [data-ui-key="ops-active-workers-table"] td:nth-child(4), [data-ui-key="ops-friction-table"] td:first-child, [data-ui-key="ops-friction-table"] td:nth-child(2), [data-ui-key="ops-inbox-table"] td:nth-child(2), [data-ui-key="ops-inbox-table"] td:nth-child(3) { white-space: nowrap; overflow-x: hidden; text-overflow: ellipsis; }\n[data-ui-key="ops-proc-log-code"], [data-ui-key="ops-live-worker-log-code"], [data-ui-key="ops-qa-diff-code"], [data-ui-key="ops-qa-files-code"] { max-height: 420px; overflow-y: auto; }\n.ops-btn-link, [data-ui-key="ops-rr-src-link"] { display: inline-flex; align-items: center; padding: 0.42rem 0.85rem; border: 1px solid var(--lion-ui-border-strong, rgba(28, 25, 23, 0.2)); border-radius: 999px; text-decoration: none; font-size: 0.82rem; font-weight: 550; color: var(--lion-ui-fg, #1c1917); background: var(--lion-ui-surface, #fdfcf9); }\n.ops-btn-link:hover, [data-ui-key="ops-rr-src-link"]:hover { border-color: var(--lion-ui-accent, #b45309); color: var(--lion-ui-accent, #b45309); }\n.ops-report-body { max-height: 72vh; overflow-y: auto; padding: 16px 20px; border: 1px solid var(--lion-ui-border, rgba(28, 25, 23, 0.1)); border-radius: 8px; background: var(--lion-ui-surface-inset, #f3efe8); }\n.ops-report-body > * { flex-shrink: 0; }\n.ops-report-bullet { padding-left: 14px; }\n@media (min-width: 600px) and (max-width: 860px) { .ops-kpi-grid { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); } }\n';

const resolveLionProgramPath = (repoRoot: string, relPath: string): string => {
  const localPath = join(repoRoot, relPath);
  return existsSync(localPath) ? localPath : join(REPOSITORY, relPath);
};

/** Returns the initial interactive form and tab state for Lion Mission Control. */
export const createDefaultOpsUiState = (): OpsUiState => ({
  activeTab: "overview",
  autonomy: {
    asyncVerifyIntervalMin: 15,
    autoDrainCircuitTripped: false,
    autoDrainFastFailures: 0,
    autoDrainLastCrash: "",
    autoDrainWorkers: true,
    autoLandBranches: true,
    autoPushMain: true,
    autoUpgradeOnCodeChange: true,
    lastAutoDrainAtMs: 0,
    lastAutoLandAtMs: 0,
    lastMergeCrashAtMs: 0,
    lastMergeSweepAtMs: 0,
    lastResearchCrashAtMs: 0,
    lastSelfEvalAtMs: 0,
    lastSelfEvalHeadSha: "",
    lastTriggeredAtMs: 0,
    mergeCircuitTripped: false,
    mergeFastFailures: 0,
    mergeLastCrash: "",
    mergeSweepIntervalMin: 0,
    researchCircuitTripped: false,
    researchFastFailures: 0,
    researchIntervalMin: 60,
    researchLastCrash: "",
    selfEvalIntervalMin: 60,
  },
  drafts: {
    boardDraftBody: "",
    boardDraftTaskId: "",
    inboxDomain: "ai_agents_neurosymbolic",
    inboxLevel: "system",
    inboxNotes: "",
    inboxRelatedUrls: "",
    inboxTitle: "",
    inboxUrl: "",
    mergeSweepScheduleMin: "0",
    principleStatement: "",
    principleTitle: "",
    qaMismatchKind: "wrong_intent",
    qaNote: "",
    queueFilter: "all",
    researchModel: DEFAULT_WORKER_MODEL,
    researchRunner: "lion",
    researchScheduleMin: "60",
    roadmapRunFilter: "all",
    selectedQaTaskId: "",
    signalNote: "",
    taskBlockedBy: "",
    taskGoalId: "aligned-autonomy-100",
    taskId: "",
    taskMagnitude: "M",
    taskOriginKind: "human",
    taskOriginRef: "",
    taskRationale: "",
    taskTitle: "",
    workerConcurrency: "16",
    workerDrainMerge: true,
    workerEffort: "high",
    workerModel: DEFAULT_WORKER_MODEL,
    workerOnce: true,
    workerRunner: "lion",
    workerStrictProcedure: false,
    workerTimeoutSec: "0",
    workerVerifyGate: true,
    workerWatch: false,
    boardAuthor: "operator",
    boardBody: "",
    boardChannel: "general",
    boardChannelFilter: "all",
    boardClaimTopic: "",
    boardEvalQuery:
      '["query", ["board/open_item", "?msg_id", "?channel", "?author", "?kind", "?body", "?task_id"]]',
    boardKind: "note",
    boardMentions: "",
    boardPath: "",
    boardProofProgram: "",
    boardReplyTo: "",
    boardRequireProof: false,
    boardTaskId: "",
  },
  roadmapLoading: false,
  selectedLiveWorkerId: undefined,
  selectedProcessId: undefined,
  selectedResearchRunId: undefined,
  selectedRunId: undefined,
  toast: undefined,
  toasts: [],
  boardEvalResult: undefined,
  pageSizes: {},
  pages: {},
});

/** Discovers Mission Control's root formal-spec.lion.json, tla-model.lion.json, and all modular proof shards under packages/metrics/ops/proofs/*.lion.json in deterministic sorted order so new proofs avoid append-only monolith contention. */
export const discoverOpsProofPaths = (
  repoRoot: string = REPOSITORY
): readonly string[] => {
  const paths = [
    resolveLionProgramPath(
      repoRoot,
      "packages/metrics/ops/formal-spec.lion.json"
    ),
    resolveLionProgramPath(
      repoRoot,
      "packages/metrics/ops/tla-model.lion.json"
    ),
  ];
  const proofsDir = resolveLionProgramPath(
    repoRoot,
    "packages/metrics/ops/proofs"
  );
  if (existsSync(proofsDir)) {
    const shards = readdirSync(proofsDir)
      .filter((entry: string) => entry.endsWith(".lion.json"))
      .sort();
    for (const shard of shards) {
      paths.push(join(proofsDir, shard));
    }
  }
  for (const coreProofRel of [
    "packages/core/typed-hole/formal-spec.lion.json",
    "packages/core/typed-hole/tla-model.lion.json",
  ]) {
    const coreProofAbs = join(repoRoot, coreProofRel);
    if (existsSync(coreProofAbs)) {
      paths.push(coreProofAbs);
    }
  }
  return paths;
};

/** Evaluates Mission Control's comprehensive Lion formal specs (proof/prove, proof/smt) and TLA+ models (proof/invariant, proof/bmc, proof/liveness, proof/refines) across root files and auto-discovered packages/metrics/ops/proofs/*.lion.json shards directly in Lion, deduplicated across Vitest workers via SHA-256 content-hash + @lionlang/core source-hash single-flight cache unless force=true. */
export const runOpsFormalVerification = (
  repoRoot: string = REPOSITORY,
  force = false
): readonly OpsProofCheckResult[] => {
  const proofPaths = discoverOpsProofPaths(repoRoot);
  const coreHash = computeCoreVerifierFingerprint(repoRoot);
  const combined = [] as OpsProofCheckResult[];
  for (const proofPath of proofPaths) {
    const bytes = readFileSync(proofPath, "utf8");
    const res = runCachedOpsProofProgram(
      bytes,
      () =>
        Effect.runSync(
          run(JSON.parse(bytes), stdlib)
        ) as readonly OpsProofCheckResult[],
      repoRoot,
      { coreHash, force }
    );
    for (const item of res) {
      combined.push(item);
    }
  }
  return combined;
};

/** Non-blocking async variant of runOpsFormalVerification checking the cross-worker SHA-256 content-hash cache first across root specs and auto-discovered packages/metrics/ops/proofs/*.lion.json shards (0ms hit with no subprocess) and otherwise running in a background bun worker process deduplicated per content-hash cacheKey. */
export const runOpsFormalVerificationAsync = async (
  repoRoot: string = REPOSITORY,
  force = false
): Promise<readonly OpsProofCheckResult[]> => {
  const proofPaths = discoverOpsProofPaths(repoRoot);
  const coreHash = computeCoreVerifierFingerprint(repoRoot);
  const cacheKeys = [] as string[];
  const cachedCombined = [] as OpsProofCheckResult[];
  let allHit = !force;
  for (const proofPath of proofPaths) {
    const bytes = readFileSync(proofPath, "utf8");
    const lookup = readCachedOpsProofProgram(bytes, repoRoot, {
      coreHash,
      force,
    });
    cacheKeys.push(lookup.cacheKey);
    if (allHit && lookup.hit && lookup.results !== undefined) {
      for (const item of lookup.results) {
        cachedCombined.push(item);
      }
    } else {
      allHit = false;
    }
  }
  if (allHit) {
    return cachedCombined;
  }
  const cacheKey = cacheKeys.join("|");
  const inFlight = INFLIGHT_PROOF_RUNS.get(cacheKey);
  if (!force && inFlight !== undefined) {
    return await inFlight;
  }
  const evalScript =
    "import { runOpsFormalVerification } from './packages/metrics/src/ops-ui.ts'; const res = runOpsFormalVerification(process.argv[1], process.argv[2] === '1'); process.stdout.write(JSON.stringify(res));";
  const work = new Promise<readonly OpsProofCheckResult[]>((resolve) => {
    const child = spawn(
      "bun",
      ["-e", evalScript, repoRoot, force ? "1" : "0"],
      { cwd: REPOSITORY, env: cleanGitEnv(), stdio: ["ignore", "pipe", "pipe"] }
    );
    const chunks = [] as string[];
    if (child.stdout !== null) {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (c: unknown) => chunks.push(String(c)));
    }
    let settled = false;
    const done = (res: readonly OpsProofCheckResult[]) => {
      if (settled) {
        return;
      }
      settled = true;
      INFLIGHT_PROOF_RUNS.delete(cacheKey);
      return resolve(res);
    };
    child.on("error", () => done(runOpsFormalVerification(repoRoot, force)));
    return child.on("close", (code: number | null) => {
      try {
        if (code !== 0) {
          done(runOpsFormalVerification(repoRoot, force));
          return;
        }
        const parsed = JSON.parse(
          chunks.join("")
        ) as readonly OpsProofCheckResult[];
        if (Array.isArray(parsed)) {
          done(parsed);
        } else {
          done(runOpsFormalVerification(repoRoot, force));
        }
      } catch (parseErr) {
        done(runOpsFormalVerification(repoRoot, force));
      }
    });
  });
  INFLIGHT_PROOF_RUNS.set(cacheKey, work);
  return await work;
};

/** Evaluates Lion Mission Control (packages/metrics/ops/app.lion.json) directly inside Lion's in-memory LogicDatabase + @lionlang/ui bindings over the live snapshot and formal proof verdicts. */
export const buildOpsDashboardUi = (
  snap: OpsSnapshot,
  state: OpsUiState,
  proofChecks: readonly OpsProofCheckResult[] = [],
  repoRoot: string = REPOSITORY
): UiNode => {
  const appProg = loadOpsAppProgram(
    existsSync(join(repoRoot, "packages/metrics/ops/app.lion.json"))
      ? repoRoot
      : REPOSITORY
  );
  const factStmts = [] as unknown[];
  for (const t of snap.tasks) {
    factStmts.push([
      "fact",
      [
        "ops/task",
        ["quote", t.id],
        ["quote", t.status],
        t.isBlocked,
        t.hasExpiredLease,
        t.leaseAgent !== undefined,
      ],
    ]);
  }
  for (const p of snap.processes) {
    factStmts.push([
      "fact",
      ["ops/process", ["quote", p.id], ["quote", p.status], p.exitCode ?? 0],
    ]);
  }
  for (const w of snap.liveWorkers ?? []) {
    factStmts.push([
      "fact",
      [
        "ops/live_worker",
        ["quote", w.agentId],
        ["quote", w.taskId],
        w.epoch,
        w.pid ?? 0,
        ["quote", w.branch],
        ["quote", w.phase],
        w.alive,
        ["quote", w.source],
      ],
    ]);
  }
  for (const pr of proofChecks) {
    factStmts.push([
      "fact",
      [
        "ops/proof_check",
        ["quote", pr.name],
        ["quote", pr.kind],
        pr.holds,
        pr.valid,
        ["quote", pr.detail],
      ],
    ]);
  }
  for (const bm of snap.board?.messages ?? []) {
    factStmts.push([
      "fact",
      [
        "ops/board_message",
        ["quote", bm.id],
        ["quote", bm.channel],
        ["quote", bm.kind],
        bm.resolved,
        bm.proof !== undefined && bm.proof.holds && bm.proof.valid,
      ],
    ]);
  }
  for (const bc of snap.board?.contradictions ?? []) {
    factStmts.push([
      "fact",
      [
        "ops/board_contradiction",
        ["quote", bc.idA],
        ["quote", bc.idB],
        bc.unresolved,
      ],
    ]);
  }
  const head = appProg.slice(0, -1);
  const tail = appProg[appProg.length - 1];
  const fullProg = head.concat(factStmts).concat([tail]);
  const database = new LogicDatabase();
  const env = {
    ...stdlib,
    ...{
      ...UI_BINDINGS,
      "ops/proof_checks": proofChecks,
      "ops/snapshot": JSON.parse(JSON.stringify(snap)),
      "ops/ui_state": JSON.parse(JSON.stringify(state)),
      "ops/optimization_loops": deriveOpsOptimizationLoops(snap),
    },
  };
  return Effect.runSync(run(fullProg, env, { database })) as UiNode;
};

/** Persists mutable research inbox items (additions, removals via tombstones, and status overrides) into shared untracked runtime storage under <git-common-dir>/lion-research-inbox.json without modifying git-tracked research/inbox.json. */
export const writeInboxItems = (
  repoRoot: string,
  items: readonly OpsInboxItem[]
): void => {
  writeRuntimeResearchInboxRecords(
    repoRoot,
    items as unknown as readonly Record<string, unknown>[]
  );
  return;
};

/** Parses and validates the ?tab= query parameter from a Mission Control request URL. */
export const parseOpsQueryTab = (
  rawUrl: string
): OpsUiState["activeTab"] | undefined => {
  try {
    const qIdx = rawUrl.indexOf("?");
    if (qIdx < 0) {
      return undefined;
    }
    const rawTab = new URLSearchParams(rawUrl.slice(qIdx + 1)).get("tab");
    if (rawTab === null) {
      return undefined;
    }
    const s = rawTab.trim().toLowerCase();
    if (
      s === "overview" ||
      s === "queue" ||
      s === "workers" ||
      s === "researchers" ||
      s === "merge" ||
      s === "proofs" ||
      s === "board"
    ) {
      return s as OpsUiState["activeTab"];
    }
    return undefined;
  } catch (qErr) {
    return undefined;
  }
};

/** Reads a bounded (<= 256 KB) UTF-8 request body from an IncomingMessage. */
export const readOpsRequestBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks = [] as Buffer[];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 262_144) {
        reject(new Error("Request body exceeds 256 KB limit"));
      }
      return chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    return req.on("error", reject);
  });

/** Extracts an optional ?token= bootstrap secret from a Mission Control document request URL (used only on GET / to establish an HttpOnly SameSite=Strict session cookie). */
export const parseOpsQueryToken = (rawUrl: string): string => {
  try {
    const qIdx = rawUrl.indexOf("?");
    if (qIdx < 0) {
      return "";
    }
    const rawTok = new URLSearchParams(rawUrl.slice(qIdx + 1)).get("token");
    if (rawTok === null) {
      return "";
    }
    return rawTok.trim();
  } catch (tErr) {
    return "";
  }
};

/** Renders Mission Control's shell HTML with the per-instance bearer token attached to #lion-live-root for same-origin fetch() authentication. */
export const renderOpsIndexHtml = (authToken: string): string => {
  const safeTok = authToken
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return OPS_INDEX_HTML.replace(
    'data-api-base="/api/ops"',
    `data-api-base="/api/ops" data-auth-token="${safeTok}"`
  );
};

/** Serves static GET routes (/, /index.html, /ops-shell.js, /ui-styles.css, /api/ops/research-explorer/:runId) with security headers and optional authenticated root cookie bootstrap, returning true if handled. */
export const tryServeOpsStaticGet = (
  res: ServerResponse,
  pathOnly: string,
  repoRoot: string,
  shellJsPath: string,
  uiCssPath: string,
  allowedCorsOrigin: string | undefined,
  authToken?: string
): boolean => {
  if (pathOnly === "/" || pathOnly === "/index.html") {
    if (authToken !== undefined && authToken.length > 0) {
      sendOpsRootHtml(res, authToken);
      return true;
    }
    sendOpsStaticAsset(res, "text/html; charset=utf-8", OPS_INDEX_HTML);
    return true;
  }
  if (pathOnly === "/ops-shell.js") {
    if (!existsSync(shellJsPath)) {
      sendOpsJson(
        res,
        503,
        {
          error:
            "Missing packages/ui/dist/live-shell.js — run bun run build first.",
        },
        allowedCorsOrigin
      );
      return true;
    }
    sendOpsStaticAsset(
      res,
      "application/javascript; charset=utf-8",
      readFileSync(shellJsPath, "utf8")
    );
    return true;
  }
  if (pathOnly === "/ui-styles.css") {
    const baseCss = existsSync(uiCssPath)
      ? readFileSync(uiCssPath, "utf8")
      : "";
    sendOpsStaticAsset(
      res,
      "text/css; charset=utf-8",
      `${baseCss}${OPS_EXTRA_CSS}`
    );
    return true;
  }
  if (pathOnly.startsWith("/api/ops/research-explorer/")) {
    serveOpsResearchExplorer(
      res,
      repoRoot,
      pathOnly.slice(27),
      allowedCorsOrigin
    );
    return true;
  }
  if (pathOnly.startsWith("/docs/")) {
    return serveOpsDocsAsset(
      res,
      repoRoot,
      pathOnly.slice(6),
      allowedCorsOrigin
    );
  }
  return false;
};

/** Serves a persisted interactive research explorer HTML file with fail-closed runId validation and security headers. */
export const serveOpsResearchExplorer = (
  res: ServerResponse,
  repoRoot: string,
  runIdParam: string,
  allowedCorsOrigin: string | undefined
): void => {
  const exp = readResearchExplorerHtml(repoRoot, runIdParam);
  if (exp.status !== 200) {
    sendOpsJson(
      res,
      exp.status,
      { error: exp.error ?? "Unavailable" },
      allowedCorsOrigin
    );
    return;
  }
  sendOpsStaticAsset(res, "text/html; charset=utf-8", exp.html ?? "");
};

/** Writes a JSON response with strict security headers and explicit opt-in non-wildcard CORS headers for Lion Mission Control. */
export const sendOpsJson = (
  res: ServerResponse,
  status: number,
  payload: unknown,
  allowedCorsOrigin: string | undefined = undefined
): void => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (
    allowedCorsOrigin !== undefined &&
    allowedCorsOrigin.length > 0 &&
    allowedCorsOrigin !== "*"
  ) {
    res.setHeader("Access-Control-Allow-Origin", allowedCorsOrigin);
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-Lion-Ops"
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Vary", "Origin");
  }
  res.end(JSON.stringify(payload));
  return;
};

/** Handles Mission Control operator approve-brief, approve-child, deny-child, and post-board mutations against the shared SQLite Project DB session. */
export const handleOpsTeamworkAction = async (
  session: LionRuntimeSession,
  type: string,
  action: Record<string, unknown>,
  drafts: OpsDraftState
): Promise<string> => {
  if (type === "approve-child" || type === "deny-child") {
    const reqId = String(action["requestId"] ?? "").trim();
    if (reqId.length === 0) {
      throw new Error(`Missing requestId for ${type}.`);
    }
    const dec = type === "deny-child" ? "deny" : "approve";
    const note = String(action["note"] ?? "").trim();
    await decideWorkChildApproval(session, reqId, dec, "human-ops", note);
    return `Child approval ${reqId} -> ${dec}`;
  }
  if (type === "approve-brief") {
    const briefId = String(action["briefId"] ?? "").trim();
    if (briefId.length === 0) {
      throw new Error("Missing briefId for approve-brief.");
    }
    const dec = action["decision"] === "rejected" ? "rejected" : "approved";
    await approveWorkBrief(session, briefId, "human-ops", dec);
    return `Brief ${briefId} ${dec}`;
  }
  const taskId = String(
    action["taskId"] ?? drafts.boardDraftTaskId ?? "general"
  ).trim();
  const body = String(action["body"] ?? drafts.boardDraftBody ?? "").trim();
  if (body.length === 0) {
    throw new Error("Board post body cannot be empty.");
  }
  const pid = `human-${Date.now()}`;
  await postBoardMessage(session, {
    author: "human-ops",
    body,
    kind: "human",
    postId: pid,
    taskId: taskId.length > 0 ? taskId : "general",
  });
  return `Posted to board (${pid})`;
};

/** Applies defense-in-depth browser security headers to Mission Control HTML/JS/CSS/SSE responses. */
export const applyOpsSecurityHeaders = (res: ServerResponse): void => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  return;
};

/** Sends a 401 HTML page directing operators to the authenticated Mission Control launch URL or mode-0600 token file. */
export const sendOpsUnauthorizedHtml = (
  res: ServerResponse,
  tokenFilePath: string
): void => {
  res.statusCode = 401;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  applyOpsSecurityHeaders(res);
  res.end(
    `<!doctype html><html><head><meta charset="utf-8"><title>401 Unauthorized — Lion Mission Control</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;max-width:42rem;margin:0 auto"><h1>401 Unauthorized</h1><p>Open the authenticated launch URL printed by <code>bun run ops</code>, or read the mode-0600 bearer token from <code>${tokenFilePath}</code>.</p></body></html>\n`
  );
  return;
};

/** Sends Mission Control's authenticated root HTML with an HttpOnly SameSite=Strict session cookie and embedded data-auth-token. */
export const sendOpsRootHtml = (
  res: ServerResponse,
  authToken: string
): void => {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Set-Cookie",
    `lion_ops_session=${authToken}; HttpOnly; SameSite=Strict; Path=/`
  );
  applyOpsSecurityHeaders(res);
  res.end(renderOpsIndexHtml(authToken));
  return;
};

/** Sends a Mission Control static JS or CSS asset with strict security headers and Cache-Control: no-store. */
export const sendOpsStaticAsset = (
  res: ServerResponse,
  contentType: string,
  body: string
): void => {
  res.statusCode = 200;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");
  applyOpsSecurityHeaders(res);
  res.end(body);
  return;
};

/** Persists a per-instance Mission Control bearer token with restrictive owner-only permissions (dir 0700, file 0600). */
export const persistOpsTokenFile = (
  tokenPath: string,
  authToken: string
): void => {
  mkdirSync(dirname(tokenPath), { mode: 448, recursive: true });
  writeFileSync(tokenPath, `${authToken}\n`, { encoding: "utf8", mode: 384 });
  chmodSync(tokenPath, 384);
  return;
};

/** Normalizes an untrusted tab string into one of Mission Control's 6 valid tab IDs, returning undefined otherwise. */
export const normalizeOpsTabValue = (
  raw: unknown
): OpsUiState["activeTab"] | undefined => {
  if (typeof raw !== "string") {
    return undefined;
  }
  const s = raw.trim().toLowerCase();
  if (s === "merge") {
    return "queue";
  }
  if (
    s === "overview" ||
    s === "queue" ||
    s === "workers" ||
    s === "researchers" ||
    s === "proofs" ||
    s === "board"
  ) {
    return s as OpsUiState["activeTab"];
  }
  return undefined;
};

/** Non-destructively archives a persisted worker run report (.json and optional .log) from shared <git-common-dir>/lion-worker-runs/ and legacy .cache/worker-runs/ into each directory's archived/ subdirectory. */
export const archiveWorkerRunReportFiles = (
  repoRoot: string,
  taskId: string,
  epoch: number,
  storePath: string | undefined = undefined
): boolean => {
  const safeId = taskId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = safeId.length > 0 ? safeId : "task";
  const sharedDir = join(
    dirname(resolveSharedProjectDbPath(repoRoot, storePath)),
    "lion-worker-runs"
  );
  const legacyDir = join(repoRoot, ".cache/worker-runs");
  const dirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  const base = `${slug}-e${epoch}`;
  let moved = false;
  for (const runsDir of dirs) {
    const archDir = join(runsDir, "archived");
    const jsonSrc = join(runsDir, `${base}.json`);
    const logSrc = join(runsDir, `${base}.log`);
    if (existsSync(jsonSrc)) {
      mkdirSync(archDir, { recursive: true });
      renameSync(jsonSrc, join(archDir, `${base}.json`));
      moved = true;
    }
    if (existsSync(logSrc)) {
      mkdirSync(archDir, { recursive: true });
      renameSync(logSrc, join(archDir, `${base}.log`));
      moved = true;
    }
  }
  return moved;
};

/** Writes the canonical 421, 403, or 401 fail-closed response for a rejected loopback HTTP admission verdict. */
export const sendOpsAdmissionRejection = (
  res: ServerResponse,
  verdict: string,
  isDocRoot: boolean,
  tokenFilePath: string
): void => {
  if (verdict === "reject_host_421") {
    sendOpsJson(
      res,
      421,
      {
        error:
          "Rejected untrusted Host header on loopback Mission Control server.",
      },
      undefined
    );
    return;
  }
  if (verdict === "reject_cross_site_403" || verdict === "reject_origin_403") {
    sendOpsJson(
      res,
      403,
      {
        error:
          "Rejected cross-site or cross-origin browser request on loopback Mission Control server.",
      },
      undefined
    );
    return;
  }
  res.setHeader("WWW-Authenticate", 'Bearer realm="lion-ops"');
  if (isDocRoot) {
    sendOpsUnauthorizedHtml(res, tokenFilePath);
    return;
  }
  sendOpsJson(
    res,
    401,
    { error: "Missing or invalid Mission Control bearer token." },
    undefined
  );
  return;
};

/** Initializes a Mission Control SSE response with security headers and writes the initial rendered UI frame. */
export const writeOpsSseHandshake = (
  res: ServerResponse,
  clientTab: OpsUiState["activeTab"],
  rev: number,
  tree: UiNode
): void => {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  applyOpsSecurityHeaders(res);
  res.write(
    `event: ui\ndata: ${JSON.stringify({ activeTab: clientTab, rev, tree })}\n\n`
  );
  return;
};

/** Computes the post-action target tab and toast visibility for a Mission Control action type. */
export const resolveOpsActionMeta = (
  actType: string,
  queryTab: OpsUiState["activeTab"] | undefined,
  currentTab: OpsUiState["activeTab"]
): {
  readonly responseTab: OpsUiState["activeTab"];
  readonly showToast: boolean;
} => {
  const showToast =
    actType !== "update-draft" &&
    actType !== "set-tab" &&
    actType !== "select-run" &&
    actType !== "select-research-run" &&
    actType !== "select-process" &&
    actType !== "select-live-worker" &&
    actType !== "select-qa-item" &&
    actType !== "clear-toast" &&
    actType !== "set-page" &&
    actType !== "set-page-size";
  const jumpsToWorkers =
    actType === "select-run" ||
    actType === "select-process" ||
    actType === "select-live-worker" ||
    actType === "start-worker" ||
    actType === "retry-run" ||
    actType === "run-research-cycle" ||
    actType === "run-inbox-research" ||
    actType === "auto-resolve-branch";
  const jumpsToBoard = actType.startsWith("board-");
  const responseTab =
    actType === "set-tab"
      ? currentTab
      : jumpsToWorkers
        ? "workers"
        : jumpsToBoard
          ? "board"
          : actType === "select-research-run"
            ? "researchers"
            : (queryTab ?? currentTab);
  return { responseTab, showToast };
};

/** Builds CLI arguments for spawning a generic oldest-first FIFO Mission Control worker pool subprocess. */
export const buildOpsWorkerCmdArgs = (
  d: OpsDraftState,
  conc: string,
  storePath: string | undefined
): string[] => {
  const cmdArgs = [
    "run",
    "packages/metrics/worker.ts",
    "--concurrency",
    conc,
    "--runner",
    "lion",
    "--model",
    d.workerModel ?? DEFAULT_WORKER_MODEL,
    "--effort",
    (d.workerModel ?? "").endsWith("-xhigh")
      ? "xhigh"
      : (d.workerModel ?? "").endsWith("-medium")
        ? "medium"
        : (d.workerModel ?? "").endsWith("-low")
          ? "low"
          : (d.workerModel ?? "").endsWith("-high")
            ? "high"
            : (d.workerEffort ?? "high"),
    "--print-timeout",
    "0s",
  ];
  if (storePath !== undefined) {
    cmdArgs.push("--store", storePath);
  }
  if (d.workerStrictProcedure) {
    cmdArgs.push("--strict-procedure");
  }
  if (d.workerVerifyGate === false) {
    cmdArgs.push("--no-default-validate");
  }
  if (d.workerWatch) {
    cmdArgs.push("--watch");
  } else if (d.workerOnce) {
    cmdArgs.push("--once");
  }
  if (d.workerDrainMerge === false) {
    cmdArgs.push("--no-drain-merge-queue");
  }
  return cmdArgs;
};

/** Builds and validates CLI arguments for running or auto-resolving the speculative merge queue from Mission Control. */
export const buildOpsMergeQueueArgs = (
  type: string,
  action: Record<string, unknown>,
  storePath: string | undefined,
  autoPushMain = false
): readonly string[] => {
  const mqArgs = ["run", "packages/metrics/merge-queue.ts", "--drain-all"];
  if (storePath !== undefined) {
    mqArgs.push("--store", storePath);
  }
  if (type === "auto-resolve-branch") {
    const br = String(action["branch"] ?? "").trim();
    if (!(br.startsWith("worker/") || br.startsWith("research/auto/"))) {
      throw new Error(
        "Only worker/* or research/auto/* branches may be auto-resolved from Mission Control."
      );
    }
    mqArgs.push("--branches", br, "--auto-resolve-conflicts");
    if (autoPushMain) {
      mqArgs.push("--auto-push");
    }
  } else {
    const isDry = action["dryRun"] === true;
    if (isDry) {
      mqArgs.push("--dry-run");
    }
    if (action["autoResolve"] === true) {
      mqArgs.push("--auto-resolve-conflicts");
    }
    if (autoPushMain && !isDry) {
      mqArgs.push("--auto-push");
    }
  }
  return mqArgs;
};

/** Constant-time comparison for Mission Control bearer/session tokens using node:crypto timingSafeEqual. */
export const matchesOpsToken = (
  candidate: string,
  expected: string
): boolean => {
  if (candidate.length === 0 || expected.length === 0) {
    return false;
  }
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
};

/** Evaluates the 4-predicate loopback HTTP admission policy (Host, Fetch Metadata, Origin/CORS, Bearer/Cookie/Query token) for a Mission Control request. */
export const evaluateOpsRequestAdmission = (
  req: IncomingMessage,
  boundPort: number,
  authToken: string,
  corsOrigins: readonly string[],
  rawUrl: string,
  pathOnly: string,
  reqMethod: string
): {
  readonly corsHeaderOrigin: string | undefined;
  readonly isDocRoot: boolean;
  readonly verdict: string;
} => {
  const hostHeader =
    typeof req.headers["host"] === "string"
      ? (req.headers["host"] as string)
      : "";
  const origin =
    typeof req.headers["origin"] === "string"
      ? (req.headers["origin"] as string)
      : undefined;
  const fetchSite =
    typeof req.headers["sec-fetch-site"] === "string"
      ? (req.headers["sec-fetch-site"] as string)
      : "";
  const corsAllowed =
    origin !== undefined && isAllowedCorsOrigin(origin, corsOrigins);
  const corsHeaderOrigin = corsAllowed ? origin : undefined;
  const authHeader =
    typeof req.headers["authorization"] === "string"
      ? (req.headers["authorization"] as string).trim()
      : "";
  const bearerCandidate = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const bearerOk = matchesOpsToken(bearerCandidate, authToken);
  const cookieHeader =
    typeof req.headers["cookie"] === "string"
      ? (req.headers["cookie"] as string)
      : "";
  const cookieOk = matchesOpsToken(
    parseCookieValue(cookieHeader, "lion_ops_session"),
    authToken
  );
  const isDocRoot =
    reqMethod === "GET" && (pathOnly === "/" || pathOnly === "/index.html");
  const isSessionAssetOrSse =
    reqMethod === "GET" &&
    (pathOnly === "/ops-shell.js" ||
      pathOnly === "/ui-styles.css" ||
      pathOnly === "/api/ops/events" ||
      pathOnly.startsWith("/api/ops/research-explorer/") ||
      pathOnly.startsWith("/api/ops/qa-media/") ||
      pathOnly === "/api/ops/qa-diff" ||
      pathOnly.startsWith("/api/ops/doc/") ||
      pathOnly.startsWith("/docs/"));
  const queryOk =
    isDocRoot && matchesOpsToken(parseOpsQueryToken(rawUrl), authToken);
  const requireAuth = reqMethod !== "OPTIONS";
  const tokenOk = isDocRoot
    ? bearerOk || cookieOk || queryOk
    : isSessionAssetOrSse
      ? bearerOk || cookieOk
      : bearerOk;
  const verdict = classifyLoopbackHttpAdmission(
    isExactLoopbackHostHeader(hostHeader, boundPort),
    isCrossSiteFetchMetadata(fetchSite),
    origin !== undefined,
    origin !== undefined && isSameLoopbackOrigin(origin, boundPort),
    corsAllowed,
    requireAuth,
    tokenOk
  );
  return { corsHeaderOrigin, isDocRoot, verdict };
};

/** Builds bounded single-wave CLI arguments for Mission Control's generic oldest-first FIFO background worker drain loop. */
export const buildOpsAutoDrainCmdArgs = (
  d: OpsDraftState,
  slots: number,
  storePath: string | undefined,
  suppressMergeDrain = false,
  wavePrefix: string | undefined = undefined
): string[] => {
  const cmdArgs = [
    "run",
    "packages/metrics/worker.ts",
    "--concurrency",
    String(slots),
    "--once",
    "--runner",
    "lion",
    "--model",
    d.workerModel ?? DEFAULT_WORKER_MODEL,
    "--effort",
    (d.workerModel ?? "").endsWith("-xhigh")
      ? "xhigh"
      : (d.workerModel ?? "").endsWith("-medium")
        ? "medium"
        : (d.workerModel ?? "").endsWith("-low")
          ? "low"
          : (d.workerModel ?? "").endsWith("-high")
            ? "high"
            : (d.workerEffort ?? "high"),
    "--print-timeout",
    "0s",
  ];
  if (storePath !== undefined) {
    cmdArgs.push("--store", storePath);
  }
  if (d.workerStrictProcedure) {
    cmdArgs.push("--strict-procedure");
  }
  if (d.workerVerifyGate === false) {
    cmdArgs.push("--no-default-validate");
  }
  if (suppressMergeDrain || d.workerDrainMerge === false) {
    cmdArgs.push("--no-drain-merge-queue");
  }
  if (wavePrefix !== undefined && wavePrefix.length > 0) {
    cmdArgs.push("--prefix", wavePrefix);
  }
  return cmdArgs;
};

/** Handles Mission Control requeue-merge-item and dismiss-merge-item mutations against the shared SQLite Project DB session. */
export const handleOpsMergeItemAction = async (
  session: LionRuntimeSession,
  repoRoot: string,
  type: string,
  action: Record<string, unknown>
): Promise<string> => {
  if (type === "requeue-merge-item") {
    const br = String(action["branch"] ?? "").trim();
    if (br.length === 0) {
      throw new Error("Missing branch for requeue-merge-item.");
    }
    const baseSha = resolveGitSha(repoRoot, "HEAD");
    const headSha = resolveGitSha(repoRoot, br);
    const idOpt = String(action["id"] ?? "").trim();
    const rq = await requeueMergeItem(session, {
      baseSha,
      branch: br,
      headSha,
      id: idOpt.length > 0 ? idOpt : undefined,
    });
    return `Requeued ${br} at epoch ${rq.epoch}`;
  }
  const target = String(action["branch"] ?? action["id"] ?? "").trim();
  if (target.length === 0) {
    throw new Error("Missing branch or id for dismiss-merge-item.");
  }
  const dm = await dismissMergeItem(session, target);
  return `Dismissed merge item ${target} (${dm.dismissed} row(s) retracted)`;
};

/** Serves an allowlisted static file from docs/ under /docs/<file> with security headers so operators can open Mission Control documentation offline. */
export const serveOpsDocsAsset = (
  res: ServerResponse,
  repoRoot: string,
  fileName: string,
  allowedCorsOrigin: string | undefined
): boolean => {
  const contentType =
    fileName === "docs.html" || fileName === "index.html"
      ? "text/html; charset=utf-8"
      : fileName === "styles.css"
        ? "text/css; charset=utf-8"
        : fileName === "docs.js" ||
            fileName === "script.js" ||
            fileName === "playground.js" ||
            fileName === "highlight.js" ||
            fileName === "pure.js" ||
            fileName === "lion-worker.js" ||
            fileName === "lion-artifact-runtime.js"
          ? "application/javascript; charset=utf-8"
          : "";
  if (contentType.length === 0) {
    return false;
  }
  const fullPath = resolveLionProgramPath(repoRoot, `docs/${fileName}`);
  if (!existsSync(fullPath)) {
    sendOpsJson(
      res,
      404,
      { error: `Docs asset not found: docs/${fileName}` },
      allowedCorsOrigin
    );
    return true;
  }
  sendOpsStaticAsset(res, contentType, readFileSync(fullPath, "utf8"));
  return true;
};

/** Computes a deterministic tab-scoped fingerprint covering only the header counters and snapshot slices rendered by the given tab so unrelated worker log churn never re-evaluates app.lion.json on unchanged tabs. */
export const computeOpsTabFingerprint = (
  snap: OpsSnapshot,
  state: OpsUiState,
  proofChecks: readonly OpsProofCheckResult[],
  tab: OpsUiState["activeTab"]
): string => {
  const normTab = tab === "merge" ? "queue" : tab;
  const cond = snap.conductor;
  const dbH = snap.dbHealth;
  const proofPassCount = proofChecks.filter((p) => p.holds && p.valid).length;
  const header = {
    activeTab: tab,
    autonomyIdx:
      snap.autonomyData === undefined
        ? -1
        : snap.autonomyData.alignedAutonomyIndexPct,
    autonomyEvents:
      snap.autonomyData === undefined
        ? 0
        : snap.autonomyData.agentEvents.length,
    autonomyGoals:
      snap.autonomyData === undefined ? 0 : snap.autonomyData.goals.length,
    autonomyQaMedia:
      snap.autonomyData === undefined
        ? 0
        : snap.autonomyData.qaArtifacts.length,
    pages: state.pages,
    pageSizes: state.pageSizes,
    autonomy: {
      autoDrainCircuitTripped: state.autonomy.autoDrainCircuitTripped === true,
      autoDrainFastFailures: state.autonomy.autoDrainFastFailures ?? 0,
      autoDrainWorkers: state.autonomy.autoDrainWorkers,
      autoLandBranches: state.autonomy.autoLandBranches,
      autoPushMain: state.autonomy.autoPushMain,
      autoUpgradeOnCodeChange: state.autonomy.autoUpgradeOnCodeChange,
      researchCircuitTripped: state.autonomy.researchCircuitTripped === true,
      researchFastFailures: state.autonomy.researchFastFailures ?? 0,
      researchIntervalMin: state.autonomy.researchIntervalMin,
      yieldBreakerTripped: snap.budget.yieldBreakerTripped === true,
    },
    claimable: snap.claimableCount,
    conductor:
      cond === undefined
        ? undefined
        : {
            isConductor: cond.isConductor,
            ownerAlive: cond.ownerAlive,
            ownerPid: cond.ownerPid,
            ownerPort: cond.ownerPort,
          },
    inboxQueued: snap.inboxItems.filter(
      (i) =>
        i.status === "pending" ||
        i.status === "queued" ||
        i.status === "retrying"
    ).length,
    runsToday: snap.budget.runsToday ?? 0,
    liveAlive: (snap.liveWorkers ?? []).filter((w) => w.alive).length,
    mergeOpen: snap.mergeItems.filter(
      (m) => m.status !== "merged" && m.status !== "dismissed"
    ).length,
    proofPass: proofPassCount,
    proofTotal: proofChecks.length,
    proofsBadge: formatOpsProofsBadge(proofPassCount, proofChecks.length),
    proofsWarming: isOpsProofsWarming(proofChecks.length),
    runningProcs: snap.processes.filter((p) => p.status === "running").length,
    spentToday: snap.budget.spentTodayCents,
    toast: state.toast,
    toasts: state.toasts,
    totalTasks: snap.tasks.length,
  };
  if (normTab === "proofs") {
    return JSON.stringify({
      consolidation: snap.autonomyData?.consolidation,
      dbHealth:
        dbH === undefined
          ? undefined
          : {
              dbBytes: dbH.dbBytes,
              lastCompactedAt: dbH.lastCompactedAt,
              lastSavedBytes: dbH.lastSavedBytes,
              needsCompact: dbH.needsCompact,
              uncompactedRevisions: dbH.uncompactedRevisions,
              walBytes: dbH.walBytes,
            },
      header,
      proofSig: proofChecks
        .map((p) => `${p.name}:${p.holds}:${p.valid}`)
        .join("|"),
      selfEval: snap.selfEval,
    });
  }
  if (normTab === "overview") {
    return JSON.stringify({
      alignment: snap.alignment,
      consolidationScore: snap.autonomyData?.consolidation?.powerDensityScore,
      drafts: state.drafts,
      frontier: {
        covered: snap.frontier.coveredNiches,
        total: snap.frontier.totalNiches,
      },
      header,
      liveSummary: (snap.liveWorkers ?? []).map(
        (w) => `${w.taskId}:${w.phase}:${w.alive}`
      ),
      pendingApprovals: (snap.pendingChildApprovals ?? []).length,
      procsSummary: snap.processes.map(
        (p) => `${p.id}:${p.status}:${p.exitCode ?? 0}`
      ),
      tasksSummary: snap.tasks.map(
        (t) => `${t.id}:${t.status}:${t.hasExpiredLease}`
      ),
    });
  }
  if (normTab === "queue") {
    return JSON.stringify({
      alignment: snap.alignment,
      boardPosts: snap.boardPosts,
      branches: snap.branches,
      childApprovalDecisions: snap.childApprovalDecisions,
      drafts: state.drafts,
      expediteMaxStreak: snap.expediteMaxStreak ?? 3,
      expediteStreak: snap.expediteStreak ?? 0,
      expediteYielding: snap.expediteYielding === true,
      header,
      mergeItems: snap.mergeItems,
      pendingChildApprovals: snap.pendingChildApprovals,
      scopeLocks: snap.scopeLocks,
      stalledTasks: snap.stalledTasks,
      tasks: snap.tasks,
      verificationGates: snap.verificationGates,
      workBriefs: snap.workBriefs,
      externalMergeLock: snap.externalMergeLock,
    });
  }
  if (normTab === "researchers") {
    return JSON.stringify({
      budget: snap.budget,
      drafts: state.drafts,
      frontier: snap.frontier,
      header,
      inboxItems: snap.inboxItems,
      researchRuns: snap.researchRuns,
      roadmap: snap.roadmap,
      roadmapLoaded: snap.roadmapLoaded,
      roadmapLoading: state.roadmapLoading,
      scoutLeads: snap.scoutLeads,
      selectedResearchRunId: state.selectedResearchRunId,
    });
  }
  if (normTab === "board") {
    return JSON.stringify({
      board: snap.board,
      boardEvalResult: state.boardEvalResult,
      drafts: state.drafts,
      header,
    });
  }
  return JSON.stringify({
    drafts: state.drafts,
    frictionEvents: snap.frictionEvents,
    header,
    liveWorkers: snap.liveWorkers,
    processes: snap.processes,
    selectedLiveWorkerId: state.selectedLiveWorkerId,
    selectedProcessId: state.selectedProcessId,
    selectedRunId: state.selectedRunId,
    telemetry: snap.telemetry,
    traceMemory: snap.traceMemory,
    workerRuns: snap.workerRuns,
  });
};

/** Renders deduplicated per-tab UI frames for connected SSE clients, writes each frame while pruning disconnected sockets, and returns the rendered UiNode for targetTab. */
export const broadcastOpsSseClients = (
  sseClients: Map<ServerResponse, OpsUiState["activeTab"]>,
  rev: number,
  targetTab: OpsUiState["activeTab"],
  renderForTab: (tab: OpsUiState["activeTab"]) => UiNode,
  tabFilter: ReadonlySet<OpsUiState["activeTab"]> | undefined = undefined
): UiNode => {
  const treesByTab = new Map() as Map<OpsUiState["activeTab"], UiNode>;
  const framesByTab = new Map() as Map<OpsUiState["activeTab"], string>;
  const getTreeForTab = (tab: OpsUiState["activeTab"]) => {
    const existing = treesByTab.get(tab);
    if (existing !== undefined) {
      return existing;
    }
    const built = renderForTab(tab);
    treesByTab.set(tab, built);
    framesByTab.set(
      tab,
      `event: ui\ndata: ${JSON.stringify({ activeTab: tab, rev, tree: built })}\n\n`
    );
    return built;
  };
  for (const entry of sseClients.entries()) {
    const client = entry[0];
    const clientTab = entry[1];
    if (tabFilter !== undefined && !tabFilter.has(clientTab)) {
      continue;
    }
    getTreeForTab(clientTab);
    const frame = framesByTab.get(clientTab) ?? "";
    try {
      client.write(frame);
    } catch (writeErr) {
      sseClients.delete(client);
    }
  }
  return getTreeForTab(targetTab);
};

/** Computes the subset of connected SSE client tabs whose tab-scoped fingerprint changed (or all connected tabs when forceAll is true), updating lastTabKeys in place. */
export const computeDirtyOpsSseTabs = (
  sseClients: Map<ServerResponse, OpsUiState["activeTab"]>,
  lastTabKeys: Map<OpsUiState["activeTab"], string>,
  snap: OpsSnapshot,
  state: OpsUiState,
  proofChecks: readonly OpsProofCheckResult[],
  forceAll: boolean
): Set<OpsUiState["activeTab"]> => {
  const dirtyTabs = new Set() as Set<OpsUiState["activeTab"]>;
  const countsByTab = new Map() as Map<OpsUiState["activeTab"], number>;
  for (const t of sseClients.values()) {
    countsByTab.set(t, (countsByTab.get(t) ?? 0) + 1);
  }
  for (const pair of countsByTab.entries()) {
    const ctab = pair[0];
    const cnt = pair[1];
    const nextK = computeOpsTabFingerprint(snap, state, proofChecks, ctab);
    const changed = nextK !== lastTabKeys.get(ctab);
    if (shouldBroadcastTabUpdate(changed, forceAll, cnt)) {
      lastTabKeys.set(ctab, nextK);
      dirtyTabs.add(ctab);
    }
  }
  return dirtyTabs;
};

/** Builds managed subprocess spawn arguments and operator message for Mission Control research/scout/digest actions. */
export const buildOpsResearchSpawnSpec = (
  type: string,
  drafts: OpsUiState["drafts"],
  action: Record<string, unknown>,
  storePath: string | undefined
):
  | {
      readonly args: readonly string[];
      readonly kind: "digest" | "research" | "scout";
      readonly label: string;
      readonly openWorkersTab: boolean;
    }
  | undefined => {
  if (type === "run-research-cycle") {
    const rcArgs = [
      "run",
      "packages/metrics/research-runner.ts",
      "execute",
      "--runner",
      "lion",
      "--model",
      drafts.researchModel,
      "--print-timeout",
      "0s",
    ];
    if (storePath !== undefined) {
      rcArgs.push("--store", storePath);
    }
    return {
      args: rcArgs,
      kind: "research",
      label: `autonomous deep research with lion / ${drafts.researchModel}`,
      openWorkersTab: true,
    };
  }
  if (type === "run-inbox-research") {
    const lid = String(action["leadId"] ?? "");
    const execArgs = [
      "run",
      "packages/metrics/research-runner.ts",
      "execute",
      "--runner",
      "lion",
      "--model",
      drafts.researchModel,
      "--print-timeout",
      "0s",
    ];
    if (lid.length > 0) {
      execArgs.push("--lead-id", lid);
    }
    if (storePath !== undefined) {
      execArgs.push("--store", storePath);
    }
    return {
      args: execArgs,
      kind: "research",
      label: `autonomous deep research for ${lid}`,
      openWorkersTab: true,
    };
  }
  if (type === "run-scout-harvest") {
    return {
      args: [
        "run",
        "packages/metrics/research-scout.ts",
        "harvest",
        "--limit",
        "5",
      ],
      kind: "scout",
      label: "research scout harvest",
      openWorkersTab: false,
    };
  }
  if (type === "run-research-digest") {
    return {
      args: [
        "run",
        "packages/metrics/research-runner.ts",
        "digest",
        "--cadence",
        "daily",
      ],
      kind: "digest",
      label: "daily research digest",
      openWorkersTab: false,
    };
  }
  return undefined;
};
