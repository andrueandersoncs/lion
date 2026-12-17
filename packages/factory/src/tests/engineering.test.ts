import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  collectEvidence,
  engineeringProgram,
  engineeringPrompt,
  methodRevision,
  recordEngineering,
  trialAnswers,
} from "../engineering.ts";
import type { LiveFactoryTask, LiveStageRun } from "../factory-types.ts";
import { buildInitialFactoryTask } from "../factory-types.ts";
import { createMockHarness } from "../harness.ts";
import {
  copyDb,
  evalLionSync,
  type FactoryDatabase,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
} from "../lion-runtime.ts";
import { openFactoryRuntime } from "../runtime.ts";

const genuineTrace = async (retry: boolean) => {
  const harness = createMockHarness(({ stage, attempt }) => ({
    ok: !retry || stage !== "triage" || attempt > 0,
    ...(stage === "implement" ? { nextHeadSha: "after" } : {}),
    ...(stage === "review" ? { reviewVerdict: "approved" } : {}),
  }));
  const rt = await openFactoryRuntime({ harness });
  await rt.enqueueTask({
    deliveryId: "initial",
    headSha: "before",
    maxRetries: 3,
    sourceKind: "studio",
    stage: "triage",
    taskId: "subject",
    worker: "triage",
  });
  if (retry) {
    await rt.step();
  }
  await rt.step();
  await rt.step();
  await rt.approveGate("subject", rt.gateFor("spec"), "before", "approved");
  for (let n = 0; n < 5; n += 1) {
    await rt.step();
  }
  return (await rt.verifyRunTrace()).report;
};
const [standard, retried] = await Promise.all([
  genuineTrace(false),
  genuineTrace(true),
]);
const stages = [
  ["triage", "purpose assumptions"],
  ["spec", "forecast contracts"],
  ["implement", "composition property"],
  ["review", "integration intent-fit adversarial"],
  ["verify", "outcome provenance"],
] as const;
const policy = JSON.parse(
  readFileSync(join(import.meta.dirname, "../lion/engineering.json"), "utf8")
) as unknown[];
const base = loadFactoryDb(policy);
const report = (id: string, value: number, claim = "replayed") =>
  `EVIDENCE ${JSON.stringify({
    id,
    state: "reported",
    source: "?literal",
    claim,
    ...(["forecast", "outcome"].includes(id)
      ? { metric: "failures", value }
      : {}),
    ...(id === "forecast" ? { baseline: 5 } : {}),
  })}`;
const fixture = (value: number) => {
  const t = buildInitialFactoryTask({
    id: "subject",
    input: { goal: "recover the user flow", title: "restore" },
    branch: null,
    worktreePath: null,
    baseSha: "before",
  });
  t.headSha = "after";
  t.status = "completed";
  t.riskTier = "low";
  t.envelopeHash = "digest";
  t.gate = {
    decision: "approved",
    stage: "spec",
    requiredSha: "before",
    gateName: "proof_architecture_signoff",
  };
  t.traceReport = standard;
  const stageRuns = stages.map(
    ([stage, ids], i): LiveStageRun => ({
      stage,
      worker: stage,
      ok: true,
      headSha: i < 2 ? t.baseSha : t.headSha,
      exitCode: 0,
      startedAt: "start",
      finishedAt: "end",
      executionMode: "inline",
      promptPreview: "",
      output: "",
      workerEvidence: ids
        .split(" ")
        .map((id) => report(id, value))
        .join("\n"),
      methodRevision: methodRevision(t),
      ...(stage === "review" ? { reviewVerdict: "approved" } : {}),
      ...(stage === "verify" ? { acceptedSha: t.headSha } : {}),
    })
  );
  return { ...t, gate: t.gate, stageRuns } satisfies LiveFactoryTask;
};
const run = (task: LiveFactoryTask, i: number) => {
  const item = task.stageRuns[i];
  if (!item) {
    throw new Error("Missing test run");
  }
  return item;
};
const queryAll = (db: FactoryDatabase) => ({
  controller: queryDb(db, ["controller_checked", "?t", "?_"]).map((r) => r.t),
  admitted: queryDb(db, ["matched_report", "?t", "?_"]).map((r) => r.t),
  compared: queryDb(db, ["comparison", "?_", "?_", "?_", "?_", "?v"]).map(
    (r) => r.v
  ),
  ready: queryDb(db, ["follow_up", "?_", "?id", "?_", "?_", "?_"]).map(
    (r) => r.id
  ),
  problems: queryDb(db, ["concern", "?_", "?id", "?reason"]),
  blocked: queryDb(db, ["blocked_by", "?_", "?id", "?before"]),
});
const check = (t: LiveFactoryTask) => {
  const factStmts = engineeringProgram([t], "absent", []).slice(policy.length);
  const db = copyDb(base);
  evalLionSync(["begin", ...factStmts], { database: db });
  return queryAll(db) as {
    controller: string[];
    admitted: string[];
    compared: number[];
    ready: string[];
    problems: unknown[];
    blocked: unknown[];
  };
};
const runs = { arbitrary: { runs: 12 } };
describe("engineering feedback", () => {
  it.prop(
    "keeps one exact forecast and reopens every miss",
    {
      value: Schema.Int.check(
        Schema.isBetween({ minimum: -100, maximum: 100 })
      ),
      miss: Schema.Boolean,
    },
    ({ value, miss }) => {
      const t = fixture(value);
      expect(check(t)).toMatchObject({
        admitted: ["subject"],
        compared: [value],
        ready: [],
        problems: [],
      });
      const newValue = value + Number(miss);
      run(t, 4).workerEvidence =
        `${report("outcome", newValue)}\n${report("provenance", newValue)}`;
      expect(check(t)).toMatchObject({
        admitted: miss ? [] : ["subject"],
        compared: [newValue],
        ready: miss ? ["outcome"] : [],
      });
    },
    runs
  );

  it.prop(
    "every omitted required witness reopens its own obligation",
    { seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })) },
    ({ seed }) => {
      const t = fixture(seed);
      const id = stages.flatMap(([, ids]) => ids.split(" "))[seed];
      if (!id) {
        throw new Error("Unknown practice");
      }
      for (const r of t.stageRuns) {
        r.workerEvidence = (r.workerEvidence ?? "")
          .split("\n")
          .filter((line) => !line.includes(`"id":"${id}"`))
          .join("\n");
      }
      const result = check(t);
      expect(result.admitted).toEqual([]);
      expect(result.ready).toContain(id);
      expect(result.problems).toContainEqual({ id, reason: "missing" });
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "only the latest, ordered and independently checked observations count",
    { value: Schema.Boolean },
    ({ value }) => {
      const t = fixture(Number(value));
      for (const change of [
        { id: "another-task" },
        { gate: { ...t.gate, gateName: "other-approval" } },
        { gitStatus: " M source" },
        { goal: "changed" },
        { headSha: "new" },
        { revertedAt: "later" },
        { envelopeHash: null },
        { traceReport: null },
        { gate: null },
        { gate: { ...t.gate, feedback: "changed" } },
        { gate: { ...t.gate, stage: "verify" } },
        { gate: { ...t.gate, requiredSha: "unrelated" } },
        {
          stageRuns: t.stageRuns.map((r, i) =>
            i === 4 ? { ...r, acceptedSha: "wrong" } : r
          ),
        },
        {
          stageRuns: t.stageRuns.map((r, i) =>
            i === 3 ? { ...r, reviewVerdict: "changes_requested" as const } : r
          ),
        },
        {
          traceReport: {
            completed: true,
            kernelValid: true,
            matchedActions: [],
            proof: null,
            steps: 0,
            proved: true,
          },
        },
        { stageRuns: [...t.stageRuns, run(t, 0)] },
        { gate: { ...t.gate, decision: "revise" as const } },
        { stageRuns: [...t.stageRuns, run(t, 1)] },
        {
          stageRuns: [run(t, 0), run(t, 1), run(t, 3), run(t, 2), run(t, 4)],
        },
      ]) {
        expect(check({ ...t, ...change }).admitted).toEqual([]);
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "a disputed ancestor blocks all dependent work even through a reported intermediate",
    { seed: Schema.Boolean },
    ({ seed }) => {
      const t = fixture(1);
      run(t, 0).workerEvidence +=
        `\n${report("purpose", 1, seed ? "counterexample" : "different")}`;
      run(t, 2).workerEvidence = "";
      const r = check(t);
      expect(r.ready).toEqual(["purpose"]);
      expect(r.blocked).toContainEqual({ id: "property", before: "purpose" });
      expect(r.problems).toContainEqual({ id: "purpose", reason: "conflict" });
      expect(engineeringPrompt("review", t)).not.toContain("triage/purpose");
      expect(engineeringPrompt("implement", t)).toContain("triage/purpose");
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "malformed, mismatched and secret-bearing reports cannot earn credit",
    { state: Schema.Literals(["inferred", "contradicted", "open"]) },
    ({ state }) => {
      const t = fixture(1);
      const a = report("outcome", 1);
      for (const line of [
        a.replace("reported", state),
        a.replace("failures", "users"),
        a.replace("replayed", "ghp_private"),
        a.replace("replayed", "\\u0067hp_private"),
        a.replace("replayed", " "),
        a.replace('"value":1', '"value":3,"value":1'),
        a.replace('"value":1', '"value":1.0000000000000001'),
        a.replace('"value":1', '"value":1.5'),
        `${a}\n${report("outcome", 2)}`,
        `${a}\nEVIDENCE {}`,
        `${a}\n${report("purpose", 1)}`,
      ]) {
        run(t, 4).workerEvidence = `${report("provenance", 1)}\n${line}`;
        expect(check(t).admitted).toEqual([]);
        if (line.includes(report("outcome", 2))) {
          expect(check(t).compared).toEqual([]);
        }
        expect(
          JSON.stringify(engineeringProgram([t], "absent", []))
        ).not.toContain("ghp_private");
      }
    },
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "the scout snapshot replays, counts distinct tasks and resets on a changed revision",
    { high: Schema.Boolean },
    ({ high }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-engineering-"));
        try {
          const t = fixture(2);
          t.riskTier = high ? "high" : "low";
          expect(
            engineeringPrompt("review", t).includes("proof-integrity")
          ).toBe(high);
          expect(engineeringPrompt("verify", t)).toContain(
            '"metric":"failures"'
          );
          const snapshot = () =>
            loadFactoryDb(
              JSON.parse(readFileSync(join(dir, "engineering.json"), "utf8"))
            );
          await recordEngineering(dir, []);
          expect(queryAll(snapshot())).toMatchObject({
            admitted: [],
            ready: [],
          });
          const path = join(
            import.meta.dirname,
            "../../../../factory/project.json"
          );
          await recordEngineering(dir, [t, { ...t, id: "second" }], path);
          const snapDb = snapshot();
          expect({
            old: queryDb(snapDb, [
              "concern",
              ["quote", "second"],
              "?id",
              ["quote", "stale"],
            ]).map((r) => r.id),
            count: queryDb(snapDb, [
              "recurring",
              ["quote", "purpose"],
              "?n",
            ]).map((r) => r.n),
            active: queryDb(snapDb, [
              "governed_by",
              ["quote", "second"],
              "?i",
            ]).map((r) => r.i),
          }).toMatchObject({
            old: expect.arrayContaining(["purpose", "forecast", "outcome"]),
            count: [2],
            active: expect.arrayContaining(["intent_0f17d1912066"]),
          });
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});

const program = (name: string) =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, `../lion/engineering-${name}.json`),
      "utf8"
    )
  ) as unknown[];
const proofs = program("proofs");
const model = program("model");
it.prop(
  "checks the grounded catalog, induction, bounded safety, fair progress and refinement against omission and approval bypass",
  { high: Schema.Boolean },
  ({ high }) => {
    const database = copyDb(base);
    expect(evalLionSync(proofs, { database })).toEqual({
      complete: true,
      valid: true,
      vacuous: false,
      witness: true,
      witnessPath: true,
      denied: true,
      without: [],
      gaps: [],
      ready: ["purpose"],
      blocked: expect.arrayContaining(["prevention", "provenance"]),
      omission: ["learning", "prevention"],
    });
    expect(evalLionSync(model)).toEqual({
      induction: true,
      bounded: true,
      progress: true,
      simulation: true,
      expire: 0,
      replay: null,
      counterexample: {
        depth: 2,
        phase: "property",
        proved: false,
        trace: [
          { phase: 0, current: 0 },
          { phase: 1, current: 0 },
          { phase: 4, current: 0 },
        ],
      },
    });
    const selected = high ? "proof-integrity" : "intent-fit";
    const practiceRows = queryDb(database, [
      "practice",
      ["quote", selected],
      "?a",
      "?b",
      "?c",
      "?d",
      "?e",
      "?f",
      "?g",
      "?h",
      "?i",
    ]);
    const withoutDb = copyDb(database);
    for (const r of practiceRows) {
      evalLionSync(
        [
          "retract",
          "practice",
          ["quote", selected],
          ["quote", r.a],
          ["quote", r.b],
          ["quote", r.c],
          ["quote", r.d],
          ["quote", r.e],
          ["quote", r.f],
          ["quote", r.g],
          ["quote", r.h],
          ["quote", r.i],
        ],
        { database: withoutDb }
      );
    }
    const without = queryDb(withoutDb, ["accounting_gap", "?id"]).map(
      (r) => r.id
    );
    expect(without).toContain(selected);
  },
  { arbitrary: { runs: 2 } }
);
it.prop(
  "a later rejection removes independent credit even if an earlier attempt passed",
  { review: Schema.Boolean },
  ({ review }) => {
    const t = fixture(1);
    expect(check(t).controller).toEqual(["subject"]);
    t.stageRuns.push({ ...run(t, review ? 3 : 4), ok: false });
    t.traceReport = retried;
    expect(check(t).controller).toEqual([]);
  },
  { arbitrary: { runs: 4 } }
);
it.prop(
  "a replacement forecast between implementation and verification cannot predict a known result",
  { late: Schema.Boolean },
  ({ late }) => {
    const t = fixture(0);
    t.stageRuns.splice(late ? 3 : 2, 0, run(t, 1));
    t.traceReport = retried;
    expect(check(t).compared).toEqual(late ? [] : [0]);
    expect(check(t).admitted).toEqual(late ? [] : ["subject"]);
  }
);

const trial = program("experiment");
const trialDb = loadFactoryDb(trial.slice(0, -1));
it.prop(
  "only comparable pairs can show a gain, and extra cost stays visible",
  { gain: Schema.Boolean, extra: Schema.Boolean },
  ({ gain, extra }) => {
    const measure = (...rows: unknown[][]) =>
      evalLionSync(
        [
          "begin",
          quoteFactExpr(["batch", 0]),
          ...rows.map(quoteFactExpr),
          trial.at(-1),
        ],
        {
          database: copyDb(trialDb),
        }
      );
    const a = ["arm", 0, "control", "fixed", 2, 1, 0, 20, 30, 40, true];
    const b: (string | number | boolean | null)[] = [
      "arm",
      0,
      "method",
      "fixed",
      2,
      1 + Number(gain),
      0,
      20 + Number(extra),
      30,
      40,
      true,
    ];
    const assessment = gain
      ? extra
        ? "weigh gain against cost"
        : "replicate gain"
      : extra
        ? "prune overhead"
        : "no demonstrated gain";
    expect(measure(a, b)).toEqual(measure(b, a));
    expect(measure(a, b)).toMatchObject({ assessment });
    for (const invalid of [
      b.with(10, false),
      b.with(9, null),
      b.with(3, "different"),
      b.with(4, 3),
      b.with(5, 4),
    ]) {
      expect(measure(a, invalid)).toMatchObject({ assessment: "unknown" });
    }
    expect(measure(a)).toMatchObject({ assessment: "unknown" });
    expect(measure(a, b.with(5, 0))).toMatchObject({
      assessment: "investigate regression",
    });
  },
  { arbitrary: { runs: 8 } }
);

it.prop(
  "requires one complete label vector even on a clean ACP exit",
  { choice: Schema.Literals(["met", "reopen", "unknown"]) },
  ({ choice }) => {
    const line = `ANSWERS ${JSON.stringify([choice])}`;
    expect(trialAnswers(line, 1)).toEqual([choice]);
    for (const bad of [
      "",
      "ANSWERS []",
      "ANSWERS [false]",
      'ANSWERS ["other"]',
      "ANSWERS {",
      `${line}\n${line}`,
    ]) {
      expect(trialAnswers(bad, 1)).toBeUndefined();
    }
    expect(trialAnswers(line, 2)).toBeUndefined();
  }
);

it.effect.prop(
  "a manual scout preserves the last scheduled detector outcome through unavailable samples",
  { regressed: Schema.Boolean },
  ({ regressed }) =>
    Effect.promise(async () => {
      const dir = mkdtempSync(join(tmpdir(), "lion-repair-"));
      try {
        const task = fixture(1);
        const event = {
          sha: "later",
          status: "observed",
          outcomes: [
            {
              task: task.id,
              key: "capability:case",
              landing: task.headSha,
              status: regressed ? "regressed" : "survived",
            },
          ],
        };
        writeFileSync(
          join(dir, "improvement.jsonl"),
          `${JSON.stringify(event)}\n{"status":"unavailable"}\n`
        );
        const audit = await recordEngineering(dir, [task]);
        expect(audit.matchedReports).toHaveLength(regressed ? 0 : 1);
        expect(audit.reminders.map((row) => row.id)).toEqual(
          regressed ? ["prevention"] : []
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 4 } }
);

it.prop(
  "tool logs and controller output cannot speak for the worker or erase an earlier conflict",
  { long: Schema.Boolean },
  ({ long }) => {
    const t = fixture(1);
    const verification = run(t, 4);
    const rows = verification.workerEvidence ?? "";
    verification.output = `[controller acceptance]\n${rows}`;
    verification.workerEvidence = collectEvidence("");
    expect(check(t).admitted).toEqual([]);
    verification.workerEvidence = collectEvidence(
      [report("outcome", 0), "x".repeat(long ? 33_000 : 1), rows].join("\n")
    );
    expect(check(t).admitted).toEqual([]);
    expect(collectEvidence(report("purpose", 1, "ghp_private"))).not.toContain(
      "ghp_private"
    );
  },
  { arbitrary: { runs: 3 } }
);
