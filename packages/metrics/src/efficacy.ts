// Generated from specs/metrics/efficacy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Research-KB, Ontology & Knowledge-Graph Efficacy Benchmark. Measures how effectively an AI agent can build, query, audit, and revise a deep research artifact / knowledge base / ontology / graph in Lion across four concrete dimensions: 1. Task pass rate (correctness against independent Lion check lambdas) 2. Native expressibility (native built-in vs workaround vs inexpressible) 3. Authoring economy (JSON AST node count & snapshot bytes) 4. Interactive speed (wall-clock execution latency in ms)
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Effect } from "effect";
import { classifyEfficacyMode, EFFICACY_ECONOMY_WEIGHT, EFFICACY_EXPRESSIBILITY_WEIGHT, EFFICACY_FAST_MS_THRESHOLD, EFFICACY_PASS_WEIGHT, EFFICACY_SPEED_WEIGHT, EFFICACY_TARGET_AST_NODES, isEfficacyTaskFast, sumEfficacyScoreComponents } from "./efficacy-kernel.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";

export interface KbTask {
  readonly category:
    | "chronology"
    | "text-extraction"
    | "provenance"
    | "ontology"
    | "graph-investigation"
    | "belief-revision"
    | "epistemics"
    | "synthesis"
    | "verification";
  readonly check: unknown;
  readonly description: string;
  readonly id: string;
  readonly nativeProgram: unknown;
  readonly workaroundProgram?: unknown;
}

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

const TASKS_JSON_PATH = join(import.meta.dirname, "efficacy-tasks.json");

export const KB_TASKS: readonly KbTask[] = JSON.parse(readFileSync(TASKS_JSON_PATH, "utf8")) as readonly KbTask[];

export const countAstNodes = (value: unknown): number => {
  if (Array.isArray(value)) {
    {
      let total = 1;
      for (const item of value) {
        {
          total += countAstNodes(item);
        }
      }
      return total;
    }
  }
  if (((typeof value) === "object") && (value !== null)) {
    {
      let total = 1;
      for (const item of Object.values(value)) {
        {
          total += countAstNodes(item);
        }
      }
      return total;
    }
  }
  return 1;
};

export const summarizeEfficacyResults = (results: readonly TaskResult[], scaledKbMs: number): EfficacySummary => {
  const totalCount = results.length;
  const passed = results.filter(((r) => r.passed));
  const passedCount = passed.length;
  const nativeCount = (results.filter(((r) => r.mode === "native"))).length;
  const workaroundCount = (results.filter(((r) => r.mode === "workaround"))).length;
  const inexpressibleCount = (results.filter(((r) => r.mode === "inexpressible"))).length;
  const fastCount = (passed.filter(((r) => isEfficacyTaskFast(r.passed, r.ms, EFFICACY_FAST_MS_THRESHOLD)))).length;
  let totalAstNodes = 0;
  let totalBytes = 0;
  let totalSnapshotBytes = 0;
  let totalMs = 0;
  for (const r of passed) {
    {
      totalAstNodes += r.astNodes;
      totalBytes += r.programBytes;
      totalSnapshotBytes += r.snapshotBytes;
      totalMs += r.ms;
    }
  }
  const sortedMs = (passed.map(((r) => r.ms))).sort(((a, b) => a - b));
  const medianMs = sortedMs.length === 0 ? 0 : (sortedMs[Math.floor((sortedMs.length / 2))] ?? 0);
  let economyCredit = 0;
  for (const r of results) {
    {
      if (r.passed && (r.astNodes > 0)) {
        {
          economyCredit += Math.min(1, (EFFICACY_TARGET_AST_NODES / r.astNodes));
        }
      }
    }
  }
  const passRate = totalCount === 0 ? 0 : ((EFFICACY_PASS_WEIGHT * passedCount) / totalCount);
  const expressibility = totalCount === 0 ? 0 : ((EFFICACY_EXPRESSIBILITY_WEIGHT * nativeCount) / totalCount);
  const economy = totalCount === 0 ? 0 : ((EFFICACY_ECONOMY_WEIGHT * economyCredit) / totalCount);
  const speed = totalCount === 0 ? 0 : ((EFFICACY_SPEED_WEIGHT * fastCount) / totalCount);
  const compositeScore = Math.round((sumEfficacyScoreComponents(passRate, expressibility, economy, speed) * 10)) / 10;
  return { compositeScore, fastCount, inexpressibleCount, medianMs, nativeCount, passedCount, results, scaledKbMs, "scoreBreakdown": { "economy": (Math.round((economy * 10)) / 10), "expressibility": (Math.round((expressibility * 10)) / 10), "passRate": (Math.round((passRate * 10)) / 10), "speed": (Math.round((speed * 10)) / 10) }, totalAstNodes, totalBytes, totalCount, totalMs, totalSnapshotBytes, workaroundCount };
};

const tryProgram = (lion: Lion, program: unknown, check: unknown): Effect.Effect<ProgramTryOutcome> =>
  Effect.gen(function* () {
  const db = newDatabase(lion);
  const start = performance.now();
  const ran = yield* evaluate(lion, program, { "database": db });
  const ms = performance.now() - start;
  if (!(ran.ok)) {
    {
      return { "error": ran.error, ms, "passed": false, "snapshotBytes": 0 };
    }
  }
  const checker = yield* evaluate(lion, check);
  if (!(checker.ok)) {
    {
      return { "error": `check failed: ${checker.error}`, ms, "passed": false, "snapshotBytes": 0 };
    }
  }
  const verified = yield* evaluate(lion, ["__check__", "__out__"], { "database": db, "environment": { "__check__": checker.value, "__out__": ran.value } });
  const passed = verified.ok && (verified.value === true);
  const snapshotBytes = (passed && ((typeof db) === "object")) && (db !== null) ? (JSON.stringify(program)).length : 0;
  if (passed) {
    {
      return { ms, passed, snapshotBytes };
    }
  }
  return { "error": (verified.ok ? `check returned ${JSON.stringify(verified.value)}` : verified.error), ms, passed, snapshotBytes };
});

const measureSnapshotBytes = (sourceDir: string, lion: Lion, program: unknown): Effect.Effect<number> =>
  Effect.gen(function* () {
  const snapMod = yield* Effect.promise((() => import(`${sourceDir}/logic/snapshot.ts`) as Promise<SnapshotModule>));
  const db = newDatabase(lion);
  const ran = yield* evaluate(lion, program, { "database": db });
  if (!(ran.ok)) {
    {
      return 0;
    }
  }
  const saved = yield* Effect.catch(Effect.map(snapMod.saveDatabase(db), ((s) => (JSON.stringify(s)).length)), (() => Effect.succeed(0)));
  return saved;
});

const scaledResearchKbProgram = (hasNewFeatures: boolean): unknown => {
  const sources: unknown[] = [] as unknown[];
  for (let i = 0; i < 40; i += 1) {
    {
      sources.push(["source", `s${i}`, `Publisher_${i % 10}`, `2026-01-${(String(((i % 28) + 1))).padStart(2, "0")}T12:00:00Z`]);
    }
  }
  const claims: unknown[] = [] as unknown[];
  for (let i = 0; i < 120; i += 1) {
    {
      claims.push(["claim", `c${i}`, `s${i % 40}`, `topic_${i % 20}`, (100 + (i % 3)), ["quote", `Filing reports “figure ${100 + (i % 3)}” [ref-${i % 10}]`]]);
    }
  }
  const isa: unknown[] = [] as unknown[];
  for (let i = 0; i < 39; i += 1) {
    {
      isa.push(["isa", `concept_${i + 1}`, `concept_${Math.floor((i / 2))}`]);
    }
  }
  const attr: unknown[] = [] as unknown[];
  for (let i = 0; i < 50; i += 1) {
    {
      attr.push(["relies", `s${(i % 39) + 1}`, `s${i % 10}`]);
    }
  }
  const summaryQuery: Record<string, unknown> = hasNewFeatures ? { "corroborated": ["query", ["corroborated", "?t", "?v"]], "doms": ["query", ["graph/dominators", "relies", "s15", "?n", "?d"]], "lca": ["query", ["graph/lca", "isa", "concept_35", "concept_38", "?lca", "?a", "?b"]], "parsed": ["time/parse", "2026-01-15T12:00:00Z"] } : { "corroborated": ["query", ["corroborated", "?t", "?v"]] };
  return ["begin", ["relation", "source", ["id", "pub", "ts"], { "key": "id" }], ["relation", "claim", ["id", "src", "topic", "val", "quote"], { "key": "id" }], ["relation", "isa", ["child", "parent"]], ["relation", "relies", ["from", "to"]], ["fact", ...(sources), ...(claims), ...(isa), ...(attr)], ["relation", "pub_val", ["topic", "val", "pub"]], ["rule", ["pub_val", "?t", "?v", "?p"], ["claim", "?_", "?s", "?t", "?v", "?_"], ["source", "?s", "?p", "?_"]], ["relation", "backing", ["topic", "val", "pubs"]], ["rule", ["backing", "?t", "?v", ["aggregate/unique", "?p"]], ["pub_val", "?t", "?v", "?p"]], ["relation", "corroborated", ["topic", "val"]], ["rule", ["corroborated", "?t", "?v"], ["backing", "?t", "?v", "?ps"], ["number/greaterThan", ["array/length", "?ps"], 1]], summaryQuery];
};

export const evaluateEfficacy = (sourceDir: string, lion: Lion): Effect.Effect<EfficacySummary> =>
  Effect.gen(function* () {
  const results: TaskResult[] = [] as TaskResult[];
  for (const task of KB_TASKS) {
    {
      const nativeTry = yield* tryProgram(lion, task.nativeProgram, task.check);
      if (nativeTry.passed) {
        {
          const snap = yield* measureSnapshotBytes(sourceDir, lion, task.nativeProgram);
          results.push({ "astNodes": countAstNodes(task.nativeProgram), "category": task.category, "id": task.id, "mode": classifyEfficacyMode(true, false), "ms": nativeTry.ms, "passed": true, "programBytes": (JSON.stringify(task.nativeProgram)).length, "snapshotBytes": snap });
          continue;
        }
      }
      if (task.workaroundProgram !== undefined) {
        {
          const workTry = yield* tryProgram(lion, task.workaroundProgram, task.check);
          if (workTry.passed) {
            {
              const snap = yield* measureSnapshotBytes(sourceDir, lion, task.workaroundProgram);
              results.push({ "astNodes": countAstNodes(task.workaroundProgram), "category": task.category, "id": task.id, "mode": classifyEfficacyMode(false, true), "ms": workTry.ms, "passed": true, "programBytes": (JSON.stringify(task.workaroundProgram)).length, "snapshotBytes": snap });
              continue;
            }
          }
        }
      }
      const mode = classifyEfficacyMode(false, false);
      if (nativeTry.error === undefined) {
        {
          results.push({ "astNodes": 0, "category": task.category, "id": task.id, mode, "ms": nativeTry.ms, "passed": false, "programBytes": 0, "snapshotBytes": 0 });
        }
      } else {
        {
          results.push({ "astNodes": 0, "category": task.category, "error": nativeTry.error, "id": task.id, mode, "ms": nativeTry.ms, "passed": false, "programBytes": 0, "snapshotBytes": 0 });
        }
      }
    }
  }
  const hasNew = ("time/parse" in lion.stdlib) && ("graph/lca" in lion.stdlib);
  const scaledProg = scaledResearchKbProgram(hasNew);
  const scaledStart = performance.now();
  yield* evaluate(lion, scaledProg);
  const scaledKbMs = performance.now() - scaledStart;
  return summarizeEfficacyResults(results, scaledKbMs);
});
