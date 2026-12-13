import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { evalLionSync, loadDatabase } from "@lionlang/core";
import { Effect, Schema } from "effect";
import {
  engineeringPlan,
  engineeringPrompt,
  methodRevision,
  recordEngineering,
} from "../engineering.ts";
import type { LiveFactoryTask } from "../factory-types.ts";
import { buildInitialFactoryTask } from "../factory-types.ts";
import {
  type Experiment,
  hash,
  type Judgment,
  recordExperiment,
} from "../judgment.ts";

const subject = (goal: string): LiveFactoryTask => ({
  ...buildInitialFactoryTask({
    id: "change",
    input: { goal, title: "edit" },
    branch: null,
    worktreePath: null,
    baseSha: "base",
  }),
  riskTier: "low",
});
const runs = { arbitrary: { runs: 6 } };
describe("adaptive engineering judgment", () => {
  it.prop(
    "distinguishes recursive work from cosmetic changes at the same risk",
    { id: Schema.Int },
    ({ id }) => {
      const edit = subject(`Fix a spelling mistake in item ${id}`);
      const recurse = subject(`Walk a recursive tree of item ${id}`);
      expect(engineeringPrompt("implement", edit)).not.toContain("- structure");
      expect(engineeringPrompt("implement", recurse)).toContain("- structure");
    },
    runs
  );
});

const choose = (plan: Judgment, id: string) => {
  const row = plan.decisions.find((d) => d.id === id);
  if (!row) {
    throw new Error(id);
  }
  return row;
};
const catalog = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../lion", `${name}.json`), "utf8")
  ) as unknown[];

// Independently enumerate every subset, including those pruned before scoring by Lion.
const oracle = (plan: Judgment) => {
  const rows = plan.decisions;
  const valid: Judgment["best"][] = [];
  for (let mask = 0; mask < 2 ** rows.length; mask++) {
    const picks = rows.filter((_, i) => Math.floor(mask / 2 ** i) % 2);
    const ids = picks.map((row) => row.id);
    const has = (id: string) => ids.includes(id);
    const pair = (x: string, y: string) => has(x) && has(y);
    if (
      picks.some((d) => !d.features.length) ||
      pair("existence", "alternatives") ||
      pair("consistency", "completeness")
    ) {
      continue;
    }
    if (
      picks.some(
        (d) =>
          !d.mandatory &&
          (["trade-off", "learning"].includes(d.id) ||
            (["existence", "alternatives"].includes(d.id) &&
              !has("competitor")))
      )
    ) {
      continue;
    }
    const cost = picks.reduce(
      (s, r) => s + r.compute + r.attention + r.opportunity,
      0
    );
    if (cost > plan.budget) {
      continue;
    }
    const synergy = [
      ["purpose", "assumptions"],
      ["competitor", "alternatives"],
      ["structure", "property"],
      ["prevention", "property"],
      ["integration", "consistency"],
      ["outcome", "learning"],
    ].filter(([a, b]) => a && b && pair(a, b)).length;
    valid.push({
      ids,
      cost,
      net: picks.reduce((s, r) => s + r.prior, 0) + 2 * synergy - cost,
    });
  }
  return valid.sort((a, b) => b.net - a.net || a.cost - b.cost);
};

it.prop(
  "finds the exact affordable portfolio and the best opposite decision for every practice",
  {
    stage: Schema.Literals(["triage", "spec", "implement", "review", "verify"]),
    high: Schema.Boolean,
    small: Schema.Boolean,
  },
  ({ stage, high, small }) => {
    const task = subject(
      `Ambiguous architecture, recursive parallel workers, unknown correctness, irreversible integration and technique selection${small ? " minimal" : ""}`
    );
    task.riskTier = high ? "high" : "low";
    const plan = engineeringPlan(stage, task);
    const feasible = oracle(plan);
    expect(plan.valid).toBe(true);
    expect(plan.options).toBe(feasible.length);
    expect(plan.best).toMatchObject({
      cost: feasible[0]?.cost,
      net: feasible[0]?.net,
    });
    for (const d of plan.decisions) {
      expect(d.depth).toBe(Number(d.mandatory) + Number(d.extra));
      expect(d.extra).toBe(plan.best.ids.includes(d.id));
      const other = feasible.find((r) => r.ids.includes(d.id) !== d.extra);
      expect(d.counterfactual?.net).toBe(other?.net);
      expect(d.counterfactual?.cost).toBe(other?.cost);
    }
  },
  { arbitrary: { runs: 32 } }
);

it.prop(
  "respects hard constraints, closes dependencies and stops spending under pressure",
  {
    high: Schema.Boolean,
    source: Schema.String,
  },
  ({ high, source }) => {
    const task = subject("recursive public API");
    task.riskTier = high ? "high" : "low";
    const select = (id: string, polarity: string) =>
      engineeringPlan("spec", task, undefined, {
        pressure: true,
        directives: [{ source, id, polarity }],
      });
    const plan = select("alternatives", "must");
    expect(plan.best.ids).toEqual([]);
    expect(choose(plan, "competitor").requiredBy).toContain(source);
    expect(choose(plan, "competitor").depth).toBe(1);
    expect(
      plan.decisions.map((d) => d.id).indexOf("alternatives")
    ).toBeGreaterThan(plan.decisions.map((d) => d.id).indexOf("competitor"));
    expect(() => select("forecast", "must_not")).toThrow(
      "Unverified practice allocation"
    );
    if (!high) {
      const banned = engineeringPlan("implement", task, undefined, {
        directives: [{ source, id: "structure", polarity: "must_not" }],
      });
      expect(choose(banned, "structure").depth).toBe(0);
    }
  },
  runs
);

it.prop(
  "classifies added code, paths and real escapes without carrying raw input or unrelated incidents",
  { n: Schema.Int },
  ({ n }) => {
    const file = `packages/a/${n}`;
    const t = {
      ...subject("edit"),
      targetPaths: [file, "packages/b/lib"],
      gitDiff:
        "+async function loop(x) { return loop(x) }\n-secret recursive proof",
    };
    const old = {
      ...subject("old"),
      id: "old",
      changedFiles: [file],
      revertedAt: "now",
    };
    const plan = engineeringPlan("implement", t, undefined, {
      previous: [old],
    });
    expect(plan.signals.map((r) => r.feature)).toEqual(
      expect.arrayContaining([
        "interaction",
        "architecture",
        "failure",
        "concurrency",
        "recursion",
      ])
    );
    expect(plan.signals).toContainEqual({
      feature: "recursion",
      source: "self-call",
    });
    expect(plan.history).toEqual([{ task: "old", source: "path" }]);
    expect(JSON.stringify(plan)).not.toContain("secret");
    expect(
      engineeringPlan("implement", t, undefined, {
        previous: [{ ...old, changedFiles: ["other"] }],
      }).history
    ).toEqual([]);
  },
  runs
);

const pairFor = (
  plan: Judgment,
  split: Experiment["split"],
  effect: "gain" | "harm" | "waste"
): Experiment => {
  const arm = {
    candidate: "a".repeat(40),
    prompt: hash("c"),
    passed: effect !== "gain",
    completed: true,
    tokens: 100,
    ms: 100,
    bytes: 100,
  };
  return {
    id: "property",
    predicted: choose(plan, "property").extra,
    base: "c".repeat(40),
    subject: hash(split),
    test: hash([split]),
    epoch: plan.epoch,
    basis: plan.basis,
    features: choose(plan, "property").features,
    mandatory: true,
    split,
    first: split === "train" ? "control" : "method",
    control: arm,
    method: {
      ...arm,
      candidate: "b".repeat(40),
      prompt: hash("m"),
      bytes: 110,
      passed: effect !== "harm",
    },
  };
};
it.prop(
  "conditions learning on disjoint current trials and invalidates contradictory or incomplete results",
  {
    effect: Schema.Literals(["gain", "harm", "waste"]),
    n: Schema.Int,
  },
  ({ effect, n }) => {
    const directory = mkdtempSync(join(tmpdir(), "lion-trials-"));
    try {
      const model = `m${n}`;
      const task = subject(effect === "gain" ? "edit" : "recursive tree");
      const plan = () =>
        engineeringPlan("implement", task, undefined, { directory, model });
      const initial = plan();
      const trial = pairFor(initial, "train", effect);
      const blind = pairFor(initial, "holdout", effect);
      expect(choose(initial, "property").state).toBe("untested");
      expect(() =>
        recordExperiment(directory, {
          ...trial,
          basis: { ...trial.basis, model: "other" },
        })
      ).toThrow("Mismatched experiment context");
      recordExperiment(directory, trial);
      expect(choose(plan(), "property").state).toBe(
        effect === "harm" ? "suspend" : "inconclusive"
      );
      recordExperiment(directory, blind);
      const learned = plan();
      expect(learned.evidence).toHaveLength(2);
      expect(choose(learned, "property").calibration).toEqual({
        pairs: 2,
        totalTokenDelta: 0,
        totalMsDelta: 0,
        netPasses: effect === "gain" ? 2 : effect === "harm" ? -2 : 0,
      });
      expect(choose(learned, "property")).toMatchObject(
        effect === "gain"
          ? { state: "promote", depth: 2 }
          : { state: "discontinue", depth: 1 }
      );
      for (const changed of [
        { model: "other" },
        { model, provider: "codex" as const },
        { model, directory, pressure: true },
      ]) {
        const update = engineeringPlan("implement", task, undefined, {
          directory,
          ...changed,
        });
        if (changed.pressure) {
          expect(update.best.cost).toBe(0);
        } else {
          expect(update.evidence).toEqual([]);
        }
      }
      expect(
        engineeringPlan("implement", { ...task, baseSha: "other" }, undefined, {
          directory,
          model,
        }).evidence
      ).toEqual([]);
      const codex = (reasoningLevel: string) =>
        engineeringPlan("implement", task, undefined, {
          model,
          provider: "codex",
          reasoningLevel,
        });
      expect(codex("high").epoch).not.toBe(codex("low").epoch);
      const reviewed = {
        ...task,
        gate: {
          decision: "approved" as const,
          stage: "spec",
          gateName: "review",
          requiredSha: task.baseSha,
          feedback: "new human requirement",
        },
      };
      expect(
        engineeringPlan("implement", reviewed, undefined, { directory, model })
          .evidence
      ).toEqual([]);
      recordExperiment(directory, {
        ...blind,
        method: { ...blind.method, tokens: null },
      });
      expect(choose(plan(), "property").state).toBe(
        effect === "harm" ? "suspend" : "inconclusive"
      );
      recordExperiment(directory, { ...trial, split: "holdout" });
      expect(choose(plan(), "property").state).toBe("contaminated");
      if (effect === "harm") {
        expect(choose(plan(), "property").extra).toBe(false);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  runs
);

it.effect.prop(
  "replays actual decisions and audits both overuse and missing evidence",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const directory = mkdtempSync(join(tmpdir(), "lion-audit-"));
      try {
        const task = subject("edit");
        const judgment = engineeringPlan("implement", task);
        task.stageRuns.push({
          stage: "implement",
          worker: "a",
          ok: true,
          exitCode: 0,
          headSha: task.baseSha,
          startedAt: "start",
          finishedAt: "end",
          executionMode: "inline",
          output: "",
          promptPreview: "",
          methodRevision: methodRevision(task),
          judgment,
          workerEvidence: `EVIDENCE {"id":"structure","state":"reported","source":"test","claim":"${n}"}`,
        });
        const { audits } = await recordEngineering(directory, [task]);
        expect(audits).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: "structure",
              finding: "unrequested work",
            }),
            expect.objectContaining({
              id: "property",
              finding: "missing witness",
            }),
          ])
        );
        const database = await loadDatabase(
          JSON.parse(readFileSync(join(directory, "engineering.json"), "utf8"))
        );
        expect(
          evalLionSync(
            [
              "find",
              "?d",
              ["allocation", "change", 0, "structure", 0, false, "?d"],
            ],
            { database }
          )
        ).toEqual([choose(judgment, "structure")]);
        expect(
          evalLionSync(
            [
              "proof/valid?",
              [
                "why",
                [
                  "practice_audit",
                  "change",
                  0,
                  "structure",
                  "unrequested work",
                ],
              ],
            ],
            { database }
          )
        ).toBe(true);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.prop(
  "proves bounded spending and invalidation and refutes bypass and stale replication",
  { bypass: Schema.Boolean },
  ({ bypass }) => {
    const result = evalLionSync(catalog("judgment-model"));
    expect(result).toMatchObject({
      safety: true,
      bounded: true,
      progress: true,
      simulation: true,
      valid: true,
      lower: 0,
      upper: 10,
      leak: { depth: 2, proved: false },
      stale: { depth: 4, proved: false },
    });
    const model = catalog("judgment-model");
    const changed = model.map((x) =>
      Array.isArray(x) && x[1] === "nextStep"
        ? [
            "define",
            "nextStep",
            [
              "lambda",
              ["s", "n"],
              [
                "or",
                x[2][2],
                [
                  "and",
                  ["=", ["object/get", "s", "phase"], bypass ? 1 : 3],
                  ["=", ["object/get", "n", "phase"], bypass ? 3 : 4],
                  ["=", ["object/get", "n", "replicated"], bypass ? 0 : 1],
                ],
              ],
            ],
          ]
        : x
    );
    expect(evalLionSync(changed)).toMatchObject({
      safety: false,
      bounded: false,
    });
  },
  { arbitrary: { runs: 2 } }
);

it.prop(
  "distinguishes an excluded technique from positive evidence and conflicting code",
  { id: Schema.Int },
  ({ id }) => {
    const t = subject(`Use a non-recursive iterator for ${id}`);
    expect(choose(engineeringPlan("implement", t), "structure").depth).toBe(0);
    expect(
      choose(
        engineeringPlan("implement", {
          ...t,
          gitDiff: "+function visit(node) { return visit(node.child) }",
        }),
        "structure"
      ).depth
    ).toBe(1);
  },
  runs
);

it.prop(
  "recognizes inflected coordination and interaction cues in the objective",
  { id: Schema.Int },
  ({ id }) => {
    const t = subject(`Recheck item ${id} asynchronously across workflows`);
    const features = engineeringPlan("triage", t).signals.map(
      (row) => row.feature
    );
    expect(features).toEqual(
      expect.arrayContaining(["concurrency", "interaction"])
    );
  },
  runs
);

it.prop(
  "refuses altered schedules, scores, and a search missing a feasible extension",
  { n: Schema.Int },
  ({ n }) => {
    const solver = JSON.stringify(catalog("judgment-plan"));
    const prefix = [
      ...catalog("engineering"),
      ...catalog("judgment").slice(1),
      [
        "fact",
        ["task_snapshot", "t", "base", "head", "rev", "low", true],
        ["scope", "t", "implement", false],
        ["material", "goal", `recursive tree ${n}`],
      ],
    ];
    const faults = [
      [
        '["array/map","choices","explain"]',
        '["array/concat",["array/map","choices","explain"],["array/map","choices","explain"]]',
      ],
      ['"cost":["object/get","item","cost"]', '"cost":0'],
      ['"action":["object/get","item","action"]', '"action":""'],
      ['"check":["object/get","item","check"]', '"check":""'],
      ['"counterfactual":"other"', '"counterfactual":null'],
      ['["array/includes?","chosen","id"]', "false"],
      [
        '["number/add",["cond",["required",1],["else",0]],["cond",["extra",1],["else",0]]]',
        "1",
      ],
      [
        '["number/subtract",["object/get","item","benefit"],["object/get","item","cost"]]',
        "-30",
      ],
      [
        '["array/concat","plans",["array/flat-map","plans",["lambda",["plan"],["extend","plan","item"]]]]',
        '"plans"',
      ],
    ] as const;
    for (const [source, replacement] of faults) {
      expect(solver).toContain(source);
      const forged = JSON.parse(solver.replace(source, replacement));
      expect(evalLionSync([...prefix, ...forged.slice(1)])).toMatchObject({
        valid: false,
      });
    }
    expect(() => engineeringPlan(`typo-${n}`, subject("edit"))).toThrow(
      "Unverified practice allocation"
    );
    expect(engineeringPrompt("handoff", subject("edit"))).toBe("");
  },
  { arbitrary: { runs: 2 } }
);

it.prop(
  "rejects cross-feature leakage, unbalanced comparisons and impossible victories",
  { n: Schema.Int },
  ({ n }) => {
    const task = subject("edit");
    const model = `m${n}`;
    const initial = engineeringPlan("implement", task, undefined, { model });
    const train = pairFor(initial, "train", "gain");
    const blind = pairFor(initial, "holdout", "gain");
    const learn = (...pairs: Experiment[]) => {
      const directory = mkdtempSync(join(tmpdir(), "judgment-confounds-"));
      try {
        for (const pair of pairs) {
          recordExperiment(directory, pair);
        }
        return choose(
          engineeringPlan("implement", task, undefined, { model, directory }),
          "property"
        ).state;
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    };
    expect(learn(train, blind)).toBe("promote");
    for (const split of ["train", "holdout"] as const) {
      expect(learn({ ...train, split }, { ...blind, split })).toBe(
        "inconclusive"
      );
    }
    expect(
      learn(train, blind, {
        ...train,
        test: blind.test,
        features: ["recursion"],
      })
    ).toBe("contaminated");
    expect(learn(train, { ...blind, first: train.first })).toBe("inconclusive");
    for (const candidate of [blind.base, blind.control.candidate]) {
      expect(
        learn(train, { ...blind, method: { ...blind.method, candidate } })
      ).toBe("inconclusive");
    }
  },
  { arbitrary: { runs: 2 } }
);

it.prop(
  "retains exact comparable totals even when the mean cannot be written as JSON",
  { n: Schema.Int },
  ({ n }) => {
    const directory = mkdtempSync(join(tmpdir(), "lion-totals-"));
    try {
      const task = subject("edit");
      const model = `m${n}`;
      const plan = () =>
        engineeringPlan("implement", task, undefined, { model, directory });
      const first = plan();
      for (let i = 1; i <= 7; i++) {
        const row = pairFor(first, i % 2 === 1 ? "train" : "holdout", "gain");
        recordExperiment(directory, {
          ...row,
          subject: hash(i),
          test: hash([i]),
          method: {
            ...row.method,
            passed: i === 1,
            tokens: 100 + Number(i === 1),
            ms: 100 - Number(i === 1),
          },
        });
        if (i === 3 || i === 7) {
          expect(choose(plan(), "property").calibration).toEqual({
            pairs: i,
            netPasses: 1,
            totalTokenDelta: 1,
            totalMsDelta: -1,
          });
        }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
