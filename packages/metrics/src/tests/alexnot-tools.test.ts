import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { condenseLionCorpus } from "../ast-condense.ts";
import {
  approximateBayesianPosterior,
  decideWithAbstention,
} from "../bayesian-posterior.ts";
import {
  type EntityRow,
  findRuleDivergence,
  induceBongardRules,
} from "../bongard-induce.ts";
import {
  type CodeletRunSample,
  evaluateCodeletCredit,
} from "../codelet-credit.ts";
import {
  type AstMutator,
  levinScore,
  runIslandEvolution,
} from "../evolution-search.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
);
const mediumInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 12 }))
);
const scoreNum = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))
);
const tempNum = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);

describe("codelet on/off counterfactual credit assignment", () => {
  it.prop(
    "matches exact split pass-rate lift, token reduction, and flags train-only overfitting",
    {
      offTokens: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 200 }))
      ),
      onTokens: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 200 }))
      ),
      trainCount: smallInt,
    },
    ({ offTokens, onTokens, trainCount }) => {
      const samples: CodeletRunSample[] = [];
      for (let i = 0; i < trainCount; i += 1) {
        samples.push({
          codelet: "overfit-codelet",
          offPassed: false,
          offTokens,
          onPassed: true,
          onTokens,
          split: "train",
          task: `train-${i}`,
        });
      }
      // Held-out task flips from pass -> fail -> must warn & recommend disable
      samples.push({
        codelet: "overfit-codelet",
        offPassed: true,
        offTokens,
        onPassed: false,
        onTokens,
        split: "held-out",
        task: "heldout-0",
      });
      const reports = evaluateCodeletCredit(samples);
      expect(reports.length).toBe(1);
      const r = reports[0];
      expect(r).toBeDefined();
      if (r === undefined) {
        return;
      }
      expect(r.train.accuracyLift).toBeCloseTo(1, 10);
      expect(r.heldOutLift).toBeCloseTo(-1, 10);
      expect(r.overfitWarning).toBe(true);
      expect(r.recommendation).toBe("disable");
      expect(r.overall.tokenReductionRate).toBeCloseTo(
        (offTokens - onTokens) / offTokens,
        10
      );
    },
    { arbitrary: { runs: 40 } }
  );
});

describe("Bongard / Popper relational rule induction & OOD witness synthesis", () => {
  it.effect.prop(
    "induces an exact Lion rule AST for numeric threshold separators that executes in Lion to match exactly the positives",
    {
      offset: smallInt,
      threshold: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 20 }))
      ),
    },
    ({ offset, threshold }) =>
      Effect.gen(function* () {
        const rows: EntityRow[] = [
          {
            attributes: { area: threshold, color: "c1" },
            id: "p1",
            positive: true,
          },
          {
            attributes: { area: threshold + offset, color: "c2" },
            id: "p2",
            positive: true,
          },
          {
            attributes: { area: threshold - 1, color: "c1" },
            id: "n1",
            positive: false,
          },
          {
            attributes: { area: threshold - 2, color: "c2" },
            id: "n2",
            positive: false,
          },
        ];

        const res = induceBongardRules(rows, ["color", "area"], {
          relationName: "shape",
          targetRelation: "target_pos",
        });
        expect(res.candidates.length).toBeGreaterThan(0);
        const best = res.candidates[0];
        expect(best?.exact).toBe(true);
        if (best === undefined) {
          return;
        }

        // Execute the synthesized Lion rule AST directly inside Lion!
        const program = [
          "begin",
          ["relation", "shape", ["id", "color", "area"]],
          ["relation", "target_pos", ["id"]],
          [
            "fact",
            ...rows.map((r) => [
              "shape",
              ["quote", r.id],
              ["quote", r.attributes.color],
              r.attributes.area,
            ]),
          ],
          best.ruleAst,
          ["find", "?id", ["target_pos", "?id"]],
        ];
        const derived = (yield* run(program, stdlib)) as readonly string[];
        expect([...derived].sort()).toEqual(["p1", "p2"]);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "proves CoinRun training agreement universally and actively synthesizes an OOD distinguishing witness",
    { minWidth: mediumInt },
    ({ minWidth }) =>
      Effect.gen(function* () {
        const goRight = ["lambda", ["width", "coin_x"], "width"];
        const goToCoin = ["lambda", ["width", "coin_x"], "coin_x"];

        const onTrain = yield* findRuleDivergence({
          domainConstraints: [
            ["schema/fits?", "?w", "value/integer?"],
            ["schema/fits?", "?c", "value/integer?"],
            ["number/greaterThanOrEqualTo", "?w", minWidth],
            ["=", "?c", "?w"],
          ],
          hypothesisA: goRight,
          hypothesisB: goToCoin,
          variables: ["?w", "?c"],
        });
        expect(onTrain.equivalent).toBe(true);
        expect(onTrain.proofValid).toBe(true);

        const onDeploy = yield* findRuleDivergence({
          domainConstraints: [
            ["schema/fits?", "?w", "value/integer?"],
            ["schema/fits?", "?c", "value/integer?"],
            ["number/greaterThanOrEqualTo", "?w", minWidth],
            ["number/greaterThanOrEqualTo", "?c", 1],
            ["number/lessThanOrEqualTo", "?c", "?w"],
          ],
          hypothesisA: goRight,
          hypothesisB: goToCoin,
          variables: ["?w", "?c"],
        });
        expect(onDeploy.equivalent).toBe(false);
        expect(onDeploy.distinguishingInput).toBeDefined();
        const w = Number(onDeploy.distinguishingInput?.["?w"]);
        const c = Number(onDeploy.distinguishingInput?.["?c"]);
        expect(w).toBeGreaterThanOrEqual(minWidth);
        expect(c).toBeGreaterThanOrEqual(1);
        expect(c).toBeLessThan(w);
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("approximate Bayesian posterior with Dirichlet out-of-model abstention", () => {
  it.prop(
    "normalizes to 1, is shift-invariant, pools identical outputs, and abstains on OOD divergence or high unknown mass",
    {
      dummyScore: scoreNum,
      s1: scoreNum,
      s2: scoreNum,
      shift: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
      ),
      temperature: tempNum,
    },
    ({ dummyScore, s1, s2, shift, temperature }) => {
      const base = approximateBayesianPosterior(
        [
          { id: "h1", output: "A", score: s1 },
          { id: "h2", output: "A", score: s2 },
          { id: "h3", output: "B", score: s1 },
        ],
        { dummyScore, temperature }
      );
      const shifted = approximateBayesianPosterior(
        [
          { id: "h1", output: "A", score: s1 + shift },
          { id: "h2", output: "A", score: s2 + shift },
          { id: "h3", output: "B", score: s1 + shift },
        ],
        { dummyScore: dummyScore + shift, temperature }
      );

      const sumHyp = base.hypotheses.reduce((acc, h) => acc + h.probability, 0);
      const sumBuckets = base.buckets.reduce(
        (acc, b) => acc + b.probability,
        0
      );
      expect(sumHyp).toBeCloseTo(1, 10);
      expect(sumBuckets).toBeCloseTo(1, 10);
      expect(base.outOfModelMass).toBeCloseTo(shifted.outOfModelMass, 10);

      // Equal-scoring diverging outputs ("left" vs "right") must trigger abstention.
      const diverging = approximateBayesianPosterior(
        [
          { id: "go-right", output: "right", score: s1 },
          { id: "go-coin", output: "coin", score: s1 },
        ],
        { dummyScore: s1 + 100, temperature }
      );
      const decision = decideWithAbstention(diverging, { minMargin: 0.1 });
      expect(decision.action).toBe("abstain");
      expect(decision.divergenceDetected).toBe(true);
    },
    { arbitrary: { runs: 50 } }
  );
});

describe("host-metered execution-guided island evolution", () => {
  it.prop(
    "levinScore increases monotonically with error, AST size, unique ops, and execution steps",
    {
      astNodes: smallInt,
      delta: smallInt,
      totalError: scoreNum,
      totalSteps: smallInt,
      uniqueOps: smallInt,
    },
    ({ astNodes, delta, totalError, totalSteps, uniqueOps }) => {
      const base = levinScore({ astNodes, totalError, totalSteps, uniqueOps });
      expect(
        levinScore({
          astNodes,
          totalError: totalError + delta,
          totalSteps,
          uniqueOps,
        })
      ).toBeGreaterThan(base);
      expect(
        levinScore({
          astNodes: astNodes + delta,
          totalError,
          totalSteps,
          uniqueOps,
        })
      ).toBeGreaterThan(base);
      expect(
        levinScore({
          astNodes,
          totalError,
          totalSteps,
          uniqueOps: uniqueOps + delta,
        })
      ).toBeGreaterThan(base);
      expect(
        levinScore({
          astNodes,
          totalError,
          totalSteps: totalSteps + delta,
          uniqueOps,
        })
      ).toBeGreaterThan(base);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "synthesizes affine expressions a*x + b via island evolution, drops failing/over-budget candidates, and stays deterministic for a fixed seed",
    {
      a: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
      ),
      b: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
      ),
    },
    ({ a, b }) =>
      Effect.gen(function* () {
        const examples = [1, 2, 3, 4].map((x) => ({
          bindings: { x },
          expected: a * x + b,
        }));
        const addScaleMutator: AstMutator = (parent) => [
          ["number/add", parent.ast, 1],
          ["number/multiply", "x", a],
          ["number/add", ["number/multiply", "x", a], b],
          // Deliberately broken expression to verify sandbox/error filtering
          ["number/divide", 1, 0],
        ];
        const run1 = yield* runIslandEvolution({
          examples,
          limits: { maxDurationMs: 50, maxSteps: 200 },
          maxRounds: 4,
          mutators: [addScaleMutator],
          seed: 123,
          seeds: ["x"],
        });
        const run2 = yield* runIslandEvolution({
          examples,
          limits: { maxDurationMs: 50, maxSteps: 200 },
          maxRounds: 4,
          mutators: [addScaleMutator],
          seed: 123,
          seeds: ["x"],
        });

        expect(run1.best?.solvedAll).toBe(true);
        if (a === 1 && b === 0) {
          expect(run1.best?.totalSteps).toBe(0);
        } else {
          expect(run1.best?.totalSteps).toBeGreaterThan(0);
        }
        expect(run1.timedOutOrFailedCount).toBeGreaterThanOrEqual(1);
        expect(run1.best?.astKey).toBe(run2.best?.astKey);
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("offline Stitch-style pure-unquoted AST library condensation", () => {
  it.effect.prop(
    "condenses recurring pure arithmetic calls, verifies behavioral equivalence, and never rewrites quoted data",
    {
      k: smallInt,
      offset: smallInt,
    },
    ({ k, offset }) =>
      Effect.gen(function* () {
        // Repeated pure call pattern `["number/add", ["number/multiply", <arg>, k], offset]`
        // alongside an identical-looking array inside `["quote", ...]` that MUST NOT be rewritten.
        const corpus: unknown[] = [
          ["number/add", ["number/multiply", 1, k], offset],
          ["number/add", ["number/multiply", 2, k], offset],
          ["number/add", ["number/multiply", 3, k], offset],
          ["number/add", ["number/multiply", 4, k], offset],
          ["quote", ["number/add", ["number/multiply", 5, k], offset]],
        ];

        const res = yield* condenseLionCorpus(corpus, {
          maxAbstractions: 1,
          minOccurrences: 2,
          verifyEquivalence: true,
        });

        expect(res.abstractions.length).toBe(1);
        expect(res.abstractions[0]?.verificationPassed).toBe(true);
        expect(res.nodesAfter).toBeLessThan(res.nodesBefore);
        // The quoted data entry at index 4 must remain byte-for-byte untouched!
        expect(res.condensedCorpus[4]).toEqual(corpus[4]);
      }),
    { arbitrary: { runs: 25 } }
  );
});
