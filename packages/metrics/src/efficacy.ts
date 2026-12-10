/**
 * Research-KB, Ontology & Knowledge-Graph Efficacy Benchmark. Measures how effectively an AI agent can build, query, audit, and revise a deep research artifact / knowledge base / ontology / graph in Lion across four concrete dimensions: 1. Task pass rate (correctness against independent Lion check lambdas) 2. Native expressibility (native built-in vs workaround vs inexpressible) 3. Authoring economy (JSON AST node count & snapshot bytes) 4. Interactive speed (wall-clock execution latency in ms)
 */

import { performance } from "node:perf_hooks";
import { Effect } from "effect";
import {
  classifyEfficacyMode,
  EFFICACY_ECONOMY_WEIGHT,
  EFFICACY_EXPRESSIBILITY_WEIGHT,
  EFFICACY_FAST_MS_THRESHOLD,
  EFFICACY_PASS_WEIGHT,
  EFFICACY_SPEED_WEIGHT,
  EFFICACY_TARGET_AST_NODES,
  efficacyWeightTotal,
  hasFullAstEconomy,
  isEfficacyTaskFast,
  isValidEfficacyPartition,
  sumEfficacyScoreComponents,
} from "./efficacy-kernel.ts";
import {
  countAstNodes,
  KB_TASKS,
  type KbTask,
  scaledResearchKbProgram,
} from "./efficacy-tasks.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";

export type { KbTask } from "./efficacy-tasks.ts";

export interface TaskResult {
  readonly astNodes: number;
  readonly category: KbTask["category"];
  readonly error?: string;
  readonly id: string;
  readonly mode: EfficacyMode;
  readonly ms: number;
  readonly passed: boolean;
  readonly programBytes: number;
  readonly snapshotBytes: number;
}

export interface EfficacySummary {
  readonly compositeScore: number;
  readonly fastCount: number;
  readonly inexpressibleCount: number;
  readonly medianMs: number;
  readonly nativeCount: number;
  readonly passedCount: number;
  readonly results: readonly TaskResult[];
  readonly scaledKbMs: number;
  readonly scoreBreakdown: {
    readonly economy: number;
    readonly expressibility: number;
    readonly passRate: number;
    readonly speed: number;
  };
  readonly totalAstNodes: number;
  readonly totalBytes: number;
  readonly totalCount: number;
  readonly totalMs: number;
  readonly totalSnapshotBytes: number;
  readonly workaroundCount: number;
}

interface ProgramTryOutcome {
  readonly error?: string;
  readonly ms: number;
  readonly passed: boolean;
  readonly snapshotBytes: number;
}

interface SnapshotModule {
  readonly saveDatabase: (db: unknown) => Effect.Effect<unknown, unknown>;
}

export type EfficacyMode = "native" | "workaround" | "inexpressible";

export const summarizeEfficacyResults = (
  results: readonly TaskResult[],
  scaledKbMs: number
): EfficacySummary => {
  const totalCount = results.length;
  const passed = results.filter((r) => r.passed);
  const passedCount = passed.length;
  const nativeCount = results.filter((r) => r.mode === "native").length;
  const workaroundCount = results.filter((r) => r.mode === "workaround").length;
  const inexpressibleCount = results.filter(
    (r) => r.mode === "inexpressible"
  ).length;
  const fastCount = passed.filter((r) =>
    isEfficacyTaskFast(r.passed, r.ms, EFFICACY_FAST_MS_THRESHOLD)
  ).length;
  let totalAstNodes = 0;
  let totalBytes = 0;
  let totalSnapshotBytes = 0;
  let totalMs = 0;
  for (const r of passed) {
    totalAstNodes += r.astNodes;
    totalBytes += r.programBytes;
    totalSnapshotBytes += r.snapshotBytes;
    totalMs += r.ms;
  }
  const sortedMs = passed.map((r) => r.ms).sort((a, b) => a - b);
  const medianMs =
    sortedMs.length === 0
      ? 0
      : (sortedMs[Math.floor(sortedMs.length / 2)] ?? 0);
  let economyCredit = 0;
  for (const r of results) {
    if (hasFullAstEconomy(r.passed, r.astNodes, EFFICACY_TARGET_AST_NODES)) {
      economyCredit += 1;
    } else if (r.passed && r.astNodes > 0) {
      economyCredit += EFFICACY_TARGET_AST_NODES / r.astNodes;
    }
  }
  const passRate =
    totalCount === 0 ? 0 : (EFFICACY_PASS_WEIGHT * passedCount) / totalCount;
  const expressibility =
    totalCount === 0
      ? 0
      : (EFFICACY_EXPRESSIBILITY_WEIGHT * nativeCount) / totalCount;
  const economy =
    totalCount === 0
      ? 0
      : (EFFICACY_ECONOMY_WEIGHT * economyCredit) / totalCount;
  const speed =
    totalCount === 0 ? 0 : (EFFICACY_SPEED_WEIGHT * fastCount) / totalCount;
  const compositeScore = isValidEfficacyPartition(
    passedCount,
    nativeCount,
    workaroundCount,
    inexpressibleCount,
    totalCount
  )
    ? Math.round(
        Math.min(
          efficacyWeightTotal(),
          sumEfficacyScoreComponents(passRate, expressibility, economy, speed)
        ) * 10
      ) / 10
    : 0;
  return {
    compositeScore,
    fastCount,
    inexpressibleCount,
    medianMs,
    nativeCount,
    passedCount,
    results,
    scaledKbMs,
    scoreBreakdown: {
      economy: Math.round(economy * 10) / 10,
      expressibility: Math.round(expressibility * 10) / 10,
      passRate: Math.round(passRate * 10) / 10,
      speed: Math.round(speed * 10) / 10,
    },
    totalAstNodes,
    totalBytes,
    totalCount,
    totalMs,
    totalSnapshotBytes,
    workaroundCount,
  };
};

const tryProgram = (
  lion: Lion,
  program: unknown,
  check: unknown
): Effect.Effect<ProgramTryOutcome> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    const start = performance.now();
    const ran = yield* evaluate(lion, program, { database: db });
    const ms = performance.now() - start;
    if (!ran.ok) {
      return { error: ran.error, ms, passed: false, snapshotBytes: 0 };
    }
    const checker = yield* evaluate(lion, check);
    if (!checker.ok) {
      return {
        error: `check failed: ${checker.error}`,
        ms,
        passed: false,
        snapshotBytes: 0,
      };
    }
    const verified = yield* evaluate(lion, ["__check__", "__out__"], {
      database: db,
      environment: { __check__: checker.value, __out__: ran.value },
    });
    const passed = verified.ok && verified.value === true;
    const snapshotBytes =
      passed && typeof db === "object" && db !== null
        ? JSON.stringify(program).length
        : 0;
    if (passed) {
      return { ms, passed, snapshotBytes };
    }
    return {
      error: verified.ok
        ? `check returned ${JSON.stringify(verified.value)}`
        : verified.error,
      ms,
      passed,
      snapshotBytes,
    };
  });

const measureSnapshotBytes = (
  sourceDir: string,
  lion: Lion,
  program: unknown
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const snapMod = yield* Effect.promise(
      () => import(`${sourceDir}/logic/snapshot.ts`) as Promise<SnapshotModule>
    );
    const db = newDatabase(lion);
    const ran = yield* evaluate(lion, program, { database: db });
    if (!ran.ok) {
      return 0;
    }
    const saved = yield* Effect.catch(
      Effect.map(snapMod.saveDatabase(db), (s) => JSON.stringify(s).length),
      () => Effect.succeed(0)
    );
    return saved;
  });

export const evaluateEfficacy = (
  sourceDir: string,
  lion: Lion
): Effect.Effect<EfficacySummary> =>
  Effect.gen(function* () {
    const results: TaskResult[] = [] as TaskResult[];
    for (const task of KB_TASKS) {
      const nativeTry = yield* tryProgram(lion, task.nativeProgram, task.check);
      if (nativeTry.passed) {
        const snap = yield* measureSnapshotBytes(
          sourceDir,
          lion,
          task.nativeProgram
        );
        results.push({
          astNodes: countAstNodes(task.nativeProgram),
          category: task.category,
          id: task.id,
          mode: classifyEfficacyMode(true, false),
          ms: nativeTry.ms,
          passed: true,
          programBytes: JSON.stringify(task.nativeProgram).length,
          snapshotBytes: snap,
        });
        continue;
      }
      if (task.workaroundProgram !== undefined) {
        const workTry = yield* tryProgram(
          lion,
          task.workaroundProgram,
          task.check
        );
        if (workTry.passed) {
          const snap = yield* measureSnapshotBytes(
            sourceDir,
            lion,
            task.workaroundProgram
          );
          results.push({
            astNodes: countAstNodes(task.workaroundProgram),
            category: task.category,
            id: task.id,
            mode: classifyEfficacyMode(false, true),
            ms: workTry.ms,
            passed: true,
            programBytes: JSON.stringify(task.workaroundProgram).length,
            snapshotBytes: snap,
          });
          continue;
        }
      }
      const mode = classifyEfficacyMode(false, false);
      if (nativeTry.error === undefined) {
        results.push({
          astNodes: 0,
          category: task.category,
          id: task.id,
          mode,
          ms: nativeTry.ms,
          passed: false,
          programBytes: 0,
          snapshotBytes: 0,
        });
      } else {
        results.push({
          astNodes: 0,
          category: task.category,
          error: nativeTry.error,
          id: task.id,
          mode,
          ms: nativeTry.ms,
          passed: false,
          programBytes: 0,
          snapshotBytes: 0,
        });
      }
    }
    const hasNew = "time/parse" in lion.stdlib && "graph/lca" in lion.stdlib;
    const scaledProg = scaledResearchKbProgram(hasNew);
    const scaledStart = performance.now();
    yield* evaluate(lion, scaledProg);
    const scaledKbMs = performance.now() - scaledStart;
    return summarizeEfficacyResults(results, scaledKbMs);
  });
