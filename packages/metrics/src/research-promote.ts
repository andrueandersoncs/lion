/**
 * Autonomous bridge querying Lion's live research model (to_build, stage, builds_on, caveat, mitigation, live_lion_has) and promoting examined adoption candidates into Lion's shared SQLite WAL CALM work queue.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gitEnvForCwd } from "./git-env.ts";
import { openSharedQueueSession, queryQueueStatus } from "./queue-cli.ts";
import {
  buildPromotionTaskTitle,
  deriveTaskIdForCandidate,
  inferCandidateMagnitude,
  isCandidatePromotable,
  isSemanticallyDuplicateTask,
  shouldSelectRoadmapCandidate,
} from "./research-promote-kernel.ts";
import {
  countSharedTokens,
  tokenizeTaskTitle,
} from "./research-self-review.ts";
import { REPOSITORY } from "./sources.ts";
import { enqueueWorkTask } from "./work-queue.ts";

export interface RoadmapCandidateItem {
  readonly blockedByCandidates: readonly string[];
  readonly candidateId: string;
  readonly caveats: readonly string[];
  readonly isUnexamined: boolean;
  readonly liveProbeIds: readonly string[];
  readonly magnitude: "S" | "M" | "L";
  readonly mitigations: readonly string[];
  readonly runId: string;
  readonly stage: number;
  readonly taskId: string;
  readonly title: string;
  readonly verdict: string;
}

export interface ResearchRoadmapReport {
  readonly items: readonly RoadmapCandidateItem[];
  readonly modelPath: string;
  readonly runFilter: string | undefined;
  readonly totalOpen: number;
}

export interface PromoteCandidatesOptions {
  readonly allStage1?: boolean;
  readonly candidateIds?: readonly string[];
  readonly dryRun?: boolean;
  readonly repoRoot?: string;
  readonly roadmap?: ResearchRoadmapReport | undefined;
  readonly runId?: string | undefined;
  readonly storePath?: string | undefined;
}

export interface PromotedTaskSummary {
  readonly blockedBy: readonly string[];
  readonly candidateId: string;
  readonly magnitude: "S" | "M" | "L";
  readonly runId: string;
  readonly status:
    | "enqueued"
    | "planned_dry_run"
    | "skipped_already_queued"
    | "skipped_duplicate"
    | "skipped_unexamined";
  readonly taskId: string;
  readonly title: string;
}

export interface PromoteCandidatesReport {
  readonly dryRun: boolean;
  readonly enqueuedCount: number;
  readonly results: readonly PromotedTaskSummary[];
  readonly skippedCount: number;
  readonly storePath: string;
}

export const ROADMAP_QUERY_JSON: string = JSON.stringify({
  caveats: [
    "find",
    { candidate: "?c", concern: "?k" },
    ["caveat", "?c", "?k", "?_"],
  ],
  deps: [
    "find",
    { candidate: "?c", dep: "?d" },
    ["builds_on", "?c", "?d", "?_"],
  ],
  mitigations: [
    "find",
    { concern: "?k", text: "?m" },
    ["mitigation", "?k", "?m"],
  ],
  offers: ["find", { candidate: "?c", feature: "?f" }, ["offers", "?c", "?f"]],
  open: [
    "find",
    { candidate: "?c", run: "?r", title: "?t", verdict: "?v" },
    [
      "and",
      ["to_build", "?c"],
      ["weighed_in", "?c", "?r"],
      ["candidate", "?c", "?t"],
      ["verdict", "?c", "?v"],
    ],
  ],
  probes: [
    "find",
    { feature: "?f", probeId: "?p" },
    ["live_lion_has", "?f", "?_h", "?p"],
  ],
  stages: ["find", { candidate: "?c", stage: "?s" }, ["stage", "?c", "?s"]],
  unexamined: ["find", "?c", ["unexamined_adoption", "?c"]],
});

const spawnCaptureAsync = (
  cmd: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv
): Promise<{
  readonly status: number;
  readonly stderr: string;
  readonly stdout: string;
}> =>
  new Promise((resolve) => {
    const child = spawn(cmd, [...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outChunks = [] as string[];
    const errChunks = [] as string[];
    if (child.stdout !== null) {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (c) => outChunks.push(String(c)));
    }
    if (child.stderr !== null) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (c) => errChunks.push(String(c)));
    }
    child.on("error", (err) =>
      resolve({ status: 1, stderr: String(err), stdout: outChunks.join("") })
    );
    return child.on("close", (code) =>
      resolve({
        status: code ?? 1,
        stderr: errChunks.join(""),
        stdout: outChunks.join(""),
      })
    );
  });

const parseRawRoadmapReport = (
  rawStdout: string,
  modelPath: string,
  runFilter: string | undefined
): ResearchRoadmapReport => {
  const raw = JSON.parse(rawStdout) as {
    readonly caveats: readonly {
      readonly candidate: string;
      readonly concern: string;
    }[];
    readonly deps: readonly {
      readonly candidate: string;
      readonly dep: string;
    }[];
    readonly mitigations: readonly {
      readonly concern: string;
      readonly text: string;
    }[];
    readonly offers: readonly {
      readonly candidate: string;
      readonly feature: string;
    }[];
    readonly open: readonly {
      readonly candidate: string;
      readonly run: string;
      readonly title: string;
      readonly verdict: string;
    }[];
    readonly probes: readonly {
      readonly feature: string;
      readonly probeId: string;
    }[];
    readonly stages: readonly {
      readonly candidate: string;
      readonly stage: number;
    }[];
    readonly unexamined: readonly string[];
  };
  const stageMap = new Map<string, number>();
  for (const s of raw.stages) {
    stageMap.set(s.candidate, s.stage);
  }
  const depMap = new Map<string, string[]>();
  for (const d of raw.deps) {
    const arr = depMap.get(d.candidate) || [];
    if (!arr.includes(d.dep)) {
      arr.push(d.dep);
    }
    depMap.set(d.candidate, arr);
  }
  const mitMap = new Map<string, string>();
  for (const m of raw.mitigations) {
    mitMap.set(m.concern, m.text);
  }
  const cavMap = new Map<string, string[]>();
  for (const cv of raw.caveats) {
    const arr = cavMap.get(cv.candidate) || [];
    if (!arr.includes(cv.concern)) {
      arr.push(cv.concern);
    }
    cavMap.set(cv.candidate, arr);
  }
  const probeByFeat = new Map<string, string[]>();
  for (const pr of raw.probes) {
    const arr = probeByFeat.get(pr.feature) || [];
    if (!arr.includes(pr.probeId)) {
      arr.push(pr.probeId);
    }
    probeByFeat.set(pr.feature, arr);
  }
  const probeByCand = new Map<string, string[]>();
  for (const ofRow of raw.offers) {
    const pids = probeByFeat.get(ofRow.feature) || [];
    const arr = probeByCand.get(ofRow.candidate) || [];
    for (const pid of pids) {
      if (!arr.includes(pid)) {
        arr.push(pid);
      }
    }
    probeByCand.set(ofRow.candidate, arr);
  }
  const unexaminedSet = new Set<string>(raw.unexamined);
  const seenCand = new Set<string>();
  const items = [] as RoadmapCandidateItem[];
  for (const row of raw.open) {
    if (runFilter && row.run !== runFilter) {
      continue;
    }
    if (seenCand.has(row.candidate)) {
      continue;
    }
    seenCand.add(row.candidate);
    const st = stageMap.get(row.candidate) || 1;
    const deps = depMap.get(row.candidate) || [];
    const cavs = cavMap.get(row.candidate) || [];
    const mits = [] as string[];
    for (const k of cavs) {
      const mt = mitMap.get(k);
      if (mt) {
        mits.push(mt);
      }
    }
    const lids = probeByCand.get(row.candidate) || [];
    items.push({
      blockedByCandidates: deps,
      candidateId: row.candidate,
      caveats: cavs,
      isUnexamined: unexaminedSet.has(row.candidate),
      liveProbeIds: lids,
      magnitude: inferCandidateMagnitude(st, deps.length, cavs.length),
      mitigations: mits,
      runId: row.run,
      stage: st,
      taskId: deriveTaskIdForCandidate(row.candidate),
      title: row.title,
      verdict: row.verdict,
    });
  }
  items.sort((a: RoadmapCandidateItem, b: RoadmapCandidateItem) => {
    if (a.stage !== b.stage) {
      return a.stage - b.stage;
    }
    if (a.runId < b.runId) {
      return -1;
    }
    if (a.runId > b.runId) {
      return 1;
    }
    if (a.candidateId < b.candidateId) {
      return -1;
    }
    if (a.candidateId > b.candidateId) {
      return 1;
    }
    return 0;
  });
  return { items, modelPath, runFilter, totalOpen: items.length };
};

/** Replays (using SHA-256 cache) and queries Lion's live research model for all open to_build adoption items with stage, builds_on prerequisites, caveats, mitigations, and live probe IDs. */
export const loadResearchRoadmap = (
  repoRoot: string = REPOSITORY,
  runFilter: string | undefined = undefined
): ResearchRoadmapReport => {
  const researchDir = join(repoRoot, "research");
  const modelPath = join(researchDir, "model.json");
  const replayScript = join(
    repoRoot,
    "skills/lion-research/scripts/replay.mjs"
  );
  const cliBin = join(repoRoot, "packages/cli/dist/bin.mjs");
  if (!existsSync(cliBin)) {
    throw new Error(
      `Missing built Lion CLI at ${cliBin}. Run bun run build first.`
    );
  }
  const replayRes = spawnSync("node", [replayScript], {
    cwd: researchDir,
    encoding: "utf8",
    env: gitEnvForCwd(repoRoot),
  });
  if (replayRes.status !== 0) {
    throw new Error(
      `research replay failed: ${replayRes.stderr || replayRes.stdout || "unknown error"}`
    );
  }
  const queryRes = spawnSync(
    "bun",
    [cliBin, "-e", ROADMAP_QUERY_JSON, "--database", modelPath],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: gitEnvForCwd(repoRoot),
      maxBuffer: 67_108_864,
    }
  );
  if (queryRes.status !== 0) {
    throw new Error(
      `research roadmap query failed: ${queryRes.stderr || queryRes.stdout || "unknown error"}`
    );
  }
  return parseRawRoadmapReport(queryRes.stdout, modelPath, runFilter);
};

/** Non-blocking async variant of loadResearchRoadmap using child_process.spawn so Mission Control HTTP/SSE handlers never block the event loop during cold research model replay. */
export const loadResearchRoadmapAsync = async (
  repoRoot: string = REPOSITORY,
  runFilter: string | undefined = undefined
): Promise<ResearchRoadmapReport> => {
  const researchDir = join(repoRoot, "research");
  const modelPath = join(researchDir, "model.json");
  const replayScript = join(
    repoRoot,
    "skills/lion-research/scripts/replay.mjs"
  );
  const cliBin = join(repoRoot, "packages/cli/dist/bin.mjs");
  if (!existsSync(cliBin)) {
    throw new Error(
      `Missing built Lion CLI at ${cliBin}. Run bun run build first.`
    );
  }
  const env = gitEnvForCwd(repoRoot);
  const replayRes = await spawnCaptureAsync(
    "node",
    [replayScript],
    researchDir,
    env
  );
  if (replayRes.status !== 0) {
    throw new Error(
      `research replay failed: ${replayRes.stderr || replayRes.stdout || "unknown error"}`
    );
  }
  const queryRes = await spawnCaptureAsync(
    "bun",
    [cliBin, "-e", ROADMAP_QUERY_JSON, "--database", modelPath],
    repoRoot,
    env
  );
  if (queryRes.status !== 0) {
    throw new Error(
      `research roadmap query failed: ${queryRes.stderr || queryRes.stdout || "unknown error"}`
    );
  }
  return parseRawRoadmapReport(queryRes.stdout, modelPath, runFilter);
};

/** Promotes examined research roadmap items into Lion's shared SQLite WAL CALM work queue (work/task) with builds_on -> blockedBy wiring and fail-closed unexamined-adoption checks. Defaults to all examined Stage-1 candidates when no explicit filter is passed. */
export const promoteRoadmapCandidatesToQueue = async (
  options: PromoteCandidatesOptions
): Promise<PromoteCandidatesReport> => {
  const repoRoot = options.repoRoot || REPOSITORY;
  const dryRun = options.dryRun === true;
  const wantCandidates = options.candidateIds || [];
  const allStage1 = options.allStage1 === true;
  const hasRunFilter = options.runId !== undefined && options.runId.length > 0;
  const hasCandidateFilter = wantCandidates.length > 0;
  const roadmap =
    options.roadmap ?? loadResearchRoadmap(repoRoot, options.runId);
  const selected = [] as RoadmapCandidateItem[];
  for (const item of roadmap.items) {
    if (hasRunFilter && item.runId !== options.runId) {
      continue;
    }
    const matchesCandidateFilter =
      hasCandidateFilter && wantCandidates.includes(item.candidateId);
    if (
      !shouldSelectRoadmapCandidate(
        item.stage,
        allStage1,
        hasRunFilter,
        hasCandidateFilter,
        matchesCandidateFilter
      )
    ) {
      continue;
    }
    selected.push(item);
  }
  const handle = await openSharedQueueSession(repoRoot, options.storePath, {
    readOnly: dryRun,
  });
  try {
    const status = await queryQueueStatus(handle.session, handle.storePath);
    const existingIds = new Set<string>();
    const existingTokenSets = [] as ReadonlySet<string>[];
    for (const t of status.tasks) {
      const tid = t["id"];
      if (typeof tid === "string") {
        existingIds.add(tid);
      }
      const ttitle = t["title"];
      if (typeof ttitle === "string") {
        existingTokenSets.push(tokenizeTaskTitle(ttitle));
      }
    }
    const selectedCandSet = new Set<string>(
      selected.map((x: RoadmapCandidateItem) => x.candidateId)
    );
    const results = [] as PromotedTaskSummary[];
    let enqueuedCount = 0;
    let skippedCount = 0;
    for (const item of selected) {
      const already = existingIds.has(item.taskId);
      const taskTitle = buildPromotionTaskTitle(
        item.runId,
        item.candidateId,
        item.title,
        item.caveats.length,
        item.liveProbeIds.length
      );
      const blockedBy = [] as string[];
      for (const depCand of item.blockedByCandidates) {
        const depTaskId = deriveTaskIdForCandidate(depCand);
        if (existingIds.has(depTaskId) || selectedCandSet.has(depCand)) {
          blockedBy.push(depTaskId);
        }
      }
      if (item.isUnexamined) {
        skippedCount += 1;
        results.push({
          blockedBy,
          candidateId: item.candidateId,
          magnitude: item.magnitude,
          runId: item.runId,
          status: "skipped_unexamined",
          taskId: item.taskId,
          title: taskTitle,
        });
        continue;
      }
      if (
        !isCandidatePromotable(item.verdict, true, already, item.isUnexamined)
      ) {
        skippedCount += 1;
        results.push({
          blockedBy,
          candidateId: item.candidateId,
          magnitude: item.magnitude,
          runId: item.runId,
          status: "skipped_already_queued",
          taskId: item.taskId,
          title: taskTitle,
        });
        continue;
      }
      const candTokens = tokenizeTaskTitle(item.title);
      let semanticDup = false;
      for (const exToks of existingTokenSets) {
        if (
          isSemanticallyDuplicateTask(
            countSharedTokens(candTokens, exToks),
            candTokens.size,
            exToks.size,
            650
          )
        ) {
          semanticDup = true;
          break;
        }
      }
      if (semanticDup) {
        skippedCount += 1;
        results.push({
          blockedBy,
          candidateId: item.candidateId,
          magnitude: item.magnitude,
          runId: item.runId,
          status: "skipped_duplicate",
          taskId: item.taskId,
          title: taskTitle,
        });
        continue;
      }
      if (dryRun) {
        results.push({
          blockedBy,
          candidateId: item.candidateId,
          magnitude: item.magnitude,
          runId: item.runId,
          status: "planned_dry_run",
          taskId: item.taskId,
          title: taskTitle,
        });
        continue;
      }
      await enqueueWorkTask(handle.session, {
        blockedBy,
        createdAtMs: Date.now(),
        id: item.taskId,
        magnitude: item.magnitude,
        provenance: {
          enqueuedBy: "research-promote",
          goalId: "aligned-autonomy-100",
          originKind: "research",
          originRef: `${item.runId}:${item.candidateId}`,
          rationale: `Promoted research candidate ${item.candidateId} (verdict=${item.verdict}, stage=${item.stage})`,
        },
        title: taskTitle,
      });
      existingIds.add(item.taskId);
      existingTokenSets.push(candTokens);
      enqueuedCount += 1;
      results.push({
        blockedBy,
        candidateId: item.candidateId,
        magnitude: item.magnitude,
        runId: item.runId,
        status: "enqueued",
        taskId: item.taskId,
        title: taskTitle,
      });
    }
    handle.close();
    return {
      dryRun,
      enqueuedCount,
      results,
      skippedCount,
      storePath: handle.storePath,
    };
  } catch (err) {
    handle.close();
    throw err;
  }
};
