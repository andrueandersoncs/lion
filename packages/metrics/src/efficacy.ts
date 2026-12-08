/**
 * Research-KB, Ontology & Knowledge-Graph Efficacy Benchmark.
 *
 * Measures how effectively an AI agent can build, query, audit, and revise a
 * deep research artifact / knowledge base / ontology / graph in Lion across
 * four concrete dimensions:
 *   1. Task pass rate (correctness against independent Lion check lambdas)
 *   2. Native expressibility (native built-in vs workaround vs inexpressible)
 *   3. Authoring economy (JSON AST node count & snapshot bytes)
 *   4. Interactive speed (wall-clock execution latency in ms)
 */
import { performance } from "node:perf_hooks";
import { Effect } from "effect";
import { KB_TASKS_PART_A } from "./efficacy-tasks-a.ts";
import { KB_TASKS_PART_B } from "./efficacy-tasks-b.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";

export type EfficacyMode = "native" | "workaround" | "inexpressible";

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

/** Counts every JSON AST node (primitives, arrays, objects) an agent must emit. */
export const countAstNodes = (value: unknown): number => {
  if (Array.isArray(value)) {
    return 1 + value.reduce((sum, item) => sum + countAstNodes(item), 0);
  }
  if (typeof value === "object" && value !== null) {
    return (
      1 +
      Object.values(value).reduce((sum, item) => sum + countAstNodes(item), 0)
    );
  }
  return 1;
};

export const KB_TASKS: readonly KbTask[] =
  KB_TASKS_PART_A.concat(KB_TASKS_PART_B);

/** Runs one candidate program and checks it against `task.check`. */
const tryProgram = (lion: Lion, program: unknown, check: unknown) =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    const start = performance.now();
    const ran = yield* evaluate(lion, program, { database: db });
    const ms = performance.now() - start;
    if (!ran.ok) {
      return {
        passed: false as const,
        ms,
        error: ran.error,
        snapshotBytes: 0,
      };
    }
    const checker = yield* evaluate(lion, check);
    if (!checker.ok) {
      return {
        passed: false as const,
        ms,
        error: `check failed: ${checker.error}`,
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
    return {
      passed,
      ms,
      ...(passed
        ? {}
        : {
            error: verified.ok
              ? `check returned ${JSON.stringify(verified.value)}`
              : verified.error,
          }),
      snapshotBytes,
    };
  });

/** Measures snapshot size of a database after running `program`. */
const measureSnapshotBytes = (
  sourceDir: string,
  lion: Lion,
  program: unknown
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const snapMod = yield* Effect.promise(
      () =>
        import(`${sourceDir}/logic/snapshot.ts`) as Promise<{
          readonly saveDatabase: (
            db: unknown
          ) => Effect.Effect<unknown, unknown>;
        }>
    );
    const db = newDatabase(lion);
    const ran = yield* evaluate(lion, program, { database: db });
    if (!ran.ok) {
      return 0;
    }
    const saved = yield* snapMod.saveDatabase(db).pipe(
      Effect.map((s) => JSON.stringify(s).length),
      Effect.catch(() => Effect.succeed(0))
    );
    return saved;
  });

/**
 * Generates a realistic medium-scale synthetic research knowledge base
 * (40 sources, 120 claims, 40-node ontology DAG, 60-edge attribution graph)
 * and times end-to-end ingestion + queries.
 */
const scaledResearchKbProgram = (hasNewFeatures: boolean) => {
  const sources = Array.from({ length: 40 }, (_, i) => [
    "source",
    `s${i}`,
    `Publisher_${i % 10}`,
    `2026-01-${String((i % 28) + 1).padStart(2, "0")}T12:00:00Z`,
  ]);
  const claims = Array.from({ length: 120 }, (_, i) => [
    "claim",
    `c${i}`,
    `s${i % 40}`,
    `topic_${i % 20}`,
    100 + (i % 3),
    ["quote", `Filing reports “figure ${100 + (i % 3)}” [ref-${i % 10}]`],
  ]);
  const isa = Array.from({ length: 39 }, (_, i) => [
    "isa",
    `concept_${i + 1}`,
    `concept_${Math.floor(i / 2)}`,
  ]);
  const attr = Array.from({ length: 50 }, (_, i) => [
    "relies",
    `s${(i % 39) + 1}`,
    `s${i % 10}`,
  ]);
  return [
    "begin",
    ["relation", "source", ["id", "pub", "ts"], { key: "id" }],
    [
      "relation",
      "claim",
      ["id", "src", "topic", "val", "quote"],
      { key: "id" },
    ],
    ["relation", "isa", ["child", "parent"]],
    ["relation", "relies", ["from", "to"]],
    ["fact", ...sources, ...claims, ...isa, ...attr],
    ["relation", "pub_val", ["topic", "val", "pub"]],
    [
      "rule",
      ["pub_val", "?t", "?v", "?p"],
      ["claim", "?_", "?s", "?t", "?v", "?_"],
      ["source", "?s", "?p", "?_"],
    ],
    ["relation", "backing", ["topic", "val", "pubs"]],
    [
      "rule",
      ["backing", "?t", "?v", ["aggregate/unique", "?p"]],
      ["pub_val", "?t", "?v", "?p"],
    ],
    ["relation", "corroborated", ["topic", "val"]],
    [
      "rule",
      ["corroborated", "?t", "?v"],
      ["backing", "?t", "?v", "?ps"],
      ["number/greaterThan", ["array/length", "?ps"], 1],
    ],
    {
      corroborated: ["query", ["corroborated", "?t", "?v"]],
      ...(hasNewFeatures
        ? {
            lca: [
              "query",
              [
                "graph/lca",
                "isa",
                "concept_35",
                "concept_38",
                "?lca",
                "?a",
                "?b",
              ],
            ],
            doms: ["query", ["graph/dominators", "relies", "s15", "?n", "?d"]],
            parsed: ["time/parse", "2026-01-15T12:00:00Z"],
          }
        : {}),
    },
  ];
};

/** Evaluates all KB efficacy tasks and computes the quantitative summary. */
export const evaluateEfficacy = (
  sourceDir: string,
  lion: Lion
): Effect.Effect<EfficacySummary> =>
  Effect.gen(function* () {
    const results: TaskResult[] = [];
    for (const task of KB_TASKS) {
      const nativeTry = yield* tryProgram(lion, task.nativeProgram, task.check);
      if (nativeTry.passed) {
        const snap = yield* measureSnapshotBytes(
          sourceDir,
          lion,
          task.nativeProgram
        );
        results.push({
          id: task.id,
          category: task.category,
          mode: "native",
          passed: true,
          astNodes: countAstNodes(task.nativeProgram),
          programBytes: JSON.stringify(task.nativeProgram).length,
          snapshotBytes: snap,
          ms: nativeTry.ms,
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
            id: task.id,
            category: task.category,
            mode: "workaround",
            passed: true,
            astNodes: countAstNodes(task.workaroundProgram),
            programBytes: JSON.stringify(task.workaroundProgram).length,
            snapshotBytes: snap,
            ms: workTry.ms,
          });
          continue;
        }
      }
      results.push({
        id: task.id,
        category: task.category,
        mode: "inexpressible",
        passed: false,
        astNodes: 0,
        programBytes: 0,
        snapshotBytes: 0,
        ms: nativeTry.ms,
        ...(nativeTry.error === undefined ? {} : { error: nativeTry.error }),
      });
    }

    const hasNew = "time/parse" in lion.stdlib && "graph/lca" in lion.stdlib;
    const scaledProg = scaledResearchKbProgram(hasNew);
    const scaledStart = performance.now();
    yield* evaluate(lion, scaledProg);
    const scaledKbMs = performance.now() - scaledStart;

    const totalCount = results.length;
    const passed = results.filter((r) => r.passed);
    const passedCount = passed.length;
    const nativeCount = results.filter((r) => r.mode === "native").length;
    const workaroundCount = results.filter(
      (r) => r.mode === "workaround"
    ).length;
    const inexpressibleCount = results.filter(
      (r) => r.mode === "inexpressible"
    ).length;
    const fastCount = passed.filter((r) => r.ms < 50).length;

    const totalAstNodes = passed.reduce((s, r) => s + r.astNodes, 0);
    const totalBytes = passed.reduce((s, r) => s + r.programBytes, 0);
    const totalSnapshotBytes = passed.reduce((s, r) => s + r.snapshotBytes, 0);
    const totalMs = passed.reduce((s, r) => s + r.ms, 0);
    const sortedMs = passed.map((r) => r.ms).sort((a, b) => a - b);
    const medianMs =
      sortedMs.length === 0
        ? 0
        : (sortedMs[Math.floor(sortedMs.length / 2)] ?? 0);

    // Transparent 100-point composite score:
    //   40 pts: task pass rate
    //   25 pts: native expressibility (no heavy workarounds / external scripts)
    //   20 pts: authoring economy (each passing task scored min(1, 140 / astNodes))
    //   15 pts: interactive speed (< 50 ms per task)
    const passRate = (40 * passedCount) / totalCount;
    const expressibility = (25 * nativeCount) / totalCount;
    const economy =
      (20 *
        results.reduce(
          (acc, r) => acc + (r.passed ? Math.min(1, 140 / r.astNodes) : 0),
          0
        )) /
      totalCount;
    const speed = (15 * fastCount) / totalCount;
    const compositeScore =
      Math.round((passRate + expressibility + economy + speed) * 10) / 10;

    return {
      results,
      passedCount,
      nativeCount,
      workaroundCount,
      inexpressibleCount,
      fastCount,
      totalCount,
      totalAstNodes,
      totalBytes,
      totalSnapshotBytes,
      totalMs,
      medianMs,
      scaledKbMs,
      scoreBreakdown: {
        passRate: Math.round(passRate * 10) / 10,
        expressibility: Math.round(expressibility * 10) / 10,
        economy: Math.round(economy * 10) / 10,
        speed: Math.round(speed * 10) / 10,
      },
      compositeScore,
    };
  });
