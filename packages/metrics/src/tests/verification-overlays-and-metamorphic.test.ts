import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  DEFAULT_METAMORPHIC_CASES,
  goalToExpr,
  type MetamorphicFactRow,
  runMetamorphicSuite,
  runNorecOracle,
  runTlpAggregateOracle,
  runTlpOracle,
  runTlpTrichotomyOracle,
} from "../metamorphic-oracles.ts";
import { verifyAllPlanPasses } from "../plan-verifier.ts";
import { REPOSITORY } from "../sources.ts";
import {
  cleanupOverlaySkips,
  DEFAULT_OVERLAY_CASES,
  executeOverlayOnCase,
  loadOverlayConfigs,
  type OverlayCase,
  type OverlayConfig,
  resolveEffectiveSkips,
  runOverlayMatrix,
  validateOverlayConfig,
} from "../verification-overlays.ts";
import {
  classifySkipStatus,
  hasValidSkipReason,
  isNorecConsistent,
  isPlanPassSound,
  isTlpPartitionConsistent,
  isTrichotomyPartitionConsistent,
  isValidOverlayTier,
  shouldPruneSkipEntry,
  shouldRunOverlayInProfile,
} from "../verification-overlays-kernel.ts";

const CONFIG_DIR = join(REPOSITORY, "test", "configs");
const CYCLE_DETECTED = /Cycle detected/;
const TLA_MODEL_PATH = join(
  REPOSITORY,
  "packages",
  "metrics",
  "src",
  "verification-overlays-tla.lion.json"
);

const smallIntSchema = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ maximum: 40, minimum: -40 }))
);

const smallInt = Arbitrary.schema(smallIntSchema);

const smallNonNeg = Arbitrary.schema(
  Schema.Int.pipe(Schema.check(Schema.isBetween({ maximum: 40, minimum: 0 })))
);

const groupSchema = Schema.Literals(["a", "b", "c"]);
const groupLit = Arbitrary.schema(groupSchema);

const factRowsArb = Arbitrary.array(
  Arbitrary.schema(
    Schema.Struct({
      group: groupSchema,
      value: smallIntSchema,
    })
  ),
  { maxLength: 10, minLength: 0 }
);

describe("verification-overlays verified kernel properties", () => {
  it.prop(
    "gates PR CI strictly to pr-tier overlays while nightly and all run both pr and nightly",
    {
      profile: Arbitrary.schema(
        Schema.Literals(["pr", "nightly", "all", "bad"])
      ),
      tier: Arbitrary.schema(Schema.Literals(["pr", "nightly", "bad"])),
    },
    ({ profile, tier }) => {
      expect(isValidOverlayTier(tier)).toBe(
        tier === "pr" || tier === "nightly"
      );
      const expected =
        (tier === "pr" || tier === "nightly") &&
        (profile === "nightly" ||
          profile === "all" ||
          (profile === "pr" && tier === "pr"));
      expect(shouldRunOverlayInProfile(tier, profile)).toBe(expected);
    }
  );

  it.prop(
    "prunes a skip entry iff it is direct (non-inherited), executed, and passed",
    {
      executed: Arbitrary.schema(Schema.Boolean),
      inherited: Arbitrary.schema(Schema.Boolean),
      passed: Arbitrary.schema(Schema.Boolean),
    },
    ({ executed, inherited, passed }) => {
      expect(shouldPruneSkipEntry(inherited, executed, passed)).toBe(
        !inherited && executed && passed
      );
      expect(classifySkipStatus(!inherited, inherited)).toBe(
        inherited ? "skip-inherited" : "skip-direct"
      );
    }
  );

  it.prop(
    "requires a non-empty trimmed justification reason on every skip entry",
    {
      pad: Arbitrary.schema(Schema.Literals(["", " ", "  \t\n "])),
      text: Arbitrary.schema(Schema.Literals(["", "known-gap", "io-excluded"])),
    },
    ({ pad, text }) => {
      expect(hasValidSkipReason(`${pad}${text}${pad}`)).toBe(text.length > 0);
    }
  );

  it.prop(
    "enforces exact TLP 2-way, 3-way trichotomy, NoREC, and per-pass plan soundness invariants",
    {
      a: smallInt,
      b: smallInt,
      c: smallInt,
      d: smallNonNeg,
      overlap: smallNonNeg,
    },
    ({ a, b, c, d, overlap }) => {
      const total2 = a + b;
      expect(isTlpPartitionConsistent(total2, a, b, overlap)).toBe(
        overlap === 0 && a >= 0 && b >= 0 && total2 >= 0
      );
      const total3 = a + b + c;
      expect(isTrichotomyPartitionConsistent(total3, a, b, c, overlap)).toBe(
        overlap === 0 && a >= 0 && b >= 0 && c >= 0 && total3 >= 0
      );
      expect(isNorecConsistent(a, b)).toBe(a >= 0 && a === b);
      expect(isPlanPassSound(d, overlap, 0, 0)).toBe(d === 0 && overlap === 0);
    }
  );
});

describe("verification-overlays TLA+ behavioral model & formal proofs", () => {
  it.effect(
    "proves all safety, SMT, bounds, refinement, WF liveness, and injected-bug BMC checks",
    () =>
      Effect.gen(function* () {
        const program = JSON.parse(
          readFileSync(TLA_MODEL_PATH, "utf8")
        ) as unknown;
        const result = (yield* run(
          program,
          { ...stdlib },
          { database: new LogicDatabase() }
        )) as Record<string, unknown>;
        expect(result.tlp_partition_proved).toBe(true);
        expect(result.tlp_partition_valid).toBe(true);
        expect(result.trichotomy_smt_proved).toBe(true);
        expect(result.trichotomy_smt_valid).toBe(true);
        expect(result.ci_bounds_valid).toBe(true);
        expect(result.safety_invariant_proved).toBe(true);
        expect(result.safety_invariant_valid).toBe(true);
        expect(result.injected_bug_bmc_caught).toBe(true);
        expect(
          Number(result.injected_bug_bmc_trace_len)
        ).toBeGreaterThanOrEqual(2);
        expect(result.refines_proved).toBe(true);
        expect(result.refines_valid).toBe(true);
        expect(result.liveness_wf_proved).toBe(true);
        expect(result.liveness_wf_valid).toBe(true);
        expect(result.liveness_no_wf_proved).toBe(false);
      })
  );
});

describe("declarative test/configs/*.json overlays & skip hygiene", () => {
  it.effect(
    "loads test/configs/*.json, gates PR vs nightly overlays, and passes all default cases",
    () =>
      Effect.gen(function* () {
        const configs = loadOverlayConfigs(CONFIG_DIR);
        expect(configs.length).toBeGreaterThanOrEqual(7);

        const prReport = yield* runOverlayMatrix(
          configs,
          "pr",
          DEFAULT_OVERLAY_CASES
        );
        expect(prReport.ok).toBe(true);
        expect(prReport.failed).toBe(0);
        expect(prReport.overlaysRun).not.toContain("force-lsm-spill");
        expect(prReport.overlaysRun).not.toContain("full-verification-matrix");
        expect(prReport.overlaysRun).toContain("compiled-vs-interpreter");
        expect(prReport.overlaysRun).toContain("magic-sets-off");
        expect(prReport.overlaysRun).toContain("wire-roundtrip");
        expect(prReport.overlaysRun).toContain("warnings-as-errors");

        const allReport = yield* runOverlayMatrix(
          configs,
          "all",
          DEFAULT_OVERLAY_CASES
        );
        expect(allReport.ok).toBe(true);
        expect(allReport.failed).toBe(0);
        expect(allReport.overlaysRun).toContain("force-lsm-spill");
        expect(allReport.overlaysRun).toContain("full-verification-matrix");
      })
  );

  it("rejects missing skip reasons, unknown inherited files, and inherit_skip_tests cycles", () => {
    const badSkip: OverlayConfig = {
      description: "missing reason",
      fileName: "bad.json",
      mode: "baseline",
      name: "bad",
      skip_tests: [{ pattern: "foo", reason: "   " }],
      tier: "pr",
    };
    const errs = validateOverlayConfig(badSkip, new Set(["bad.json"]));
    expect(errs.some((e) => e.includes("non-empty reason"))).toBe(true);

    const cycA: OverlayConfig = {
      description: "cycle a",
      fileName: "a.json",
      inherit_skip_tests: ["b.json"],
      mode: "baseline",
      name: "a",
      tier: "pr",
    };
    const cycB: OverlayConfig = {
      description: "cycle b",
      fileName: "b.json",
      inherit_skip_tests: ["a.json"],
      mode: "baseline",
      name: "b",
      tier: "pr",
    };
    const byFile = new Map<string, OverlayConfig>([
      ["a.json", cycA],
      ["b.json", cycB],
    ]);
    expect(() => resolveEffectiveSkips(cycA, byFile)).toThrow(CYCLE_DETECTED);
  });

  it.effect(
    "auto-prunes stale passing direct skips while preserving inherited skips",
    () =>
      Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "lion-overlay-prune-"));
        try {
          writeFileSync(
            join(dir, "base.json"),
            JSON.stringify(
              {
                description: "base",
                inherit_skip_tests: [],
                mode: "baseline",
                name: "base",
                skip_tests: [
                  {
                    pattern: "unmatched-inherited-skip",
                    reason: "Kept because no executed case matched it.",
                  },
                ],
                tier: "pr",
              },
              null,
              2
            )
          );
          writeFileSync(
            join(dir, "child.json"),
            JSON.stringify(
              {
                description: "child",
                inherit_skip_tests: ["base.json"],
                mode: "wire-roundtrip",
                name: "child",
                skip_tests: [
                  {
                    pattern: "pure-arith-closure",
                    reason:
                      "Historical skip that now passes and should be auto-pruned.",
                  },
                ],
                tier: "pr",
                verify_wire_roundtrip: true,
              },
              null,
              2
            )
          );

          const pruned = yield* cleanupOverlaySkips(
            dir,
            DEFAULT_OVERLAY_CASES,
            true
          );
          expect(pruned).toHaveLength(1);
          expect(pruned[0]?.overlay).toBe("child");
          expect(pruned[0]?.pattern).toBe("pure-arith-closure");

          const updatedChild = JSON.parse(
            readFileSync(join(dir, "child.json"), "utf8")
          ) as { skip_tests: unknown[]; inherit_skip_tests: string[] };
          expect(updatedChild.skip_tests).toEqual([]);
          expect(updatedChild.inherit_skip_tests).toEqual(["base.json"]);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "warnings-as-errors overlay flags duplicate parameter warnings",
    () =>
      Effect.gen(function* () {
        const configs = loadOverlayConfigs(CONFIG_DIR);
        const warnOverlay = configs.find(
          (c) => c.name === "warnings-as-errors"
        );
        expect(warnOverlay).toBeDefined();
        const warningCase: OverlayCase = {
          kind: "pure",
          name: "dup-param-warning-case",
          program: [
            "begin",
            ["define", "f", ["lambda", ["x", "x"], "x"]],
            ["f", 1, 2],
          ],
        };
        const err = yield* executeOverlayOnCase(
          warnOverlay as OverlayConfig,
          warningCase
        );
        expect(err).toBeDefined();
        expect(err).toContain("warnings-as-errors");
      })
  );
});

describe("per-pass plan & wire/statement round-trip verifier", () => {
  it.effect.prop(
    "verifies compile-rules, strata-scc, magic-sets, and wire/DAG round-trip passes over generated graphs",
    {
      edges: Arbitrary.array(
        Arbitrary.schema(
          Schema.Struct({
            from: Schema.Literals(["a", "b", "c", "d"]),
            to: Schema.Literals(["a", "b", "c", "d"]),
          })
        ),
        { maxLength: 8, minLength: 1 }
      ),
    },
    ({ edges }) =>
      Effect.gen(function* () {
        const factAtoms = edges.map((e) => ["edge", e.from, e.to]);
        const program = [
          "begin",
          ["relation", "edge", ["from", "to"]],
          ["relation", "reach", ["from", "to"]],
          ["fact", ...factAtoms],
          ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
          [
            "rule",
            ["reach", "?x", "?z"],
            ["reach", "?x", "?y"],
            ["edge", "?y", "?z"],
          ],
          ["find", "?t", ["reach", "a", "?t"]],
        ];
        const report = yield* verifyAllPlanPasses(program);
        expect(report.ok).toBe(true);
        expect(report.totalDefects).toBe(0);
        expect(report.passes.map((p) => p.pass)).toEqual([
          "compile-rules",
          "strata-scc",
          "magic-sets",
          "wire-roundtrip",
        ]);
      }),
    { arbitrary: { runs: 25 } }
  );
});

describe("SQLancer-style NoREC and TLP metamorphic Datalog oracles", () => {
  it.effect(
    "passes the default metamorphic oracle suite (TLP 2-way, trichotomy, aggregate, NoREC)",
    () =>
      Effect.gen(function* () {
        const suite = yield* runMetamorphicSuite(DEFAULT_METAMORPHIC_CASES);
        expect(suite.ok).toBe(true);
        expect(suite.failed).toBe(0);
        expect(suite.total).toBeGreaterThanOrEqual(13);
      })
  );

  it("rewrites Datalog boolean goals into expression-level boolean ops for NoREC", () => {
    expect(
      goalToExpr([
        "and",
        ["not", ["=", "?grp", "a"]],
        ["or", ["number/lessThan", "?val", 0], ["=", "?val", 5]],
      ])
    ).toEqual([
      "boolean/and",
      ["boolean/not", ["=", "?grp", "a"]],
      ["boolean/or", ["number/lessThan", "?val", 0], ["=", "?val", 5]],
    ]);
  });

  it.effect.prop(
    "satisfies TLP 2-way partition, 3-way trichotomy, aggregate conservation, and NoREC on arbitrary datasets and thresholds",
    {
      grp: groupLit,
      pivot: smallInt,
      rows: factRowsArb,
      threshold: smallInt,
    },
    ({ grp, pivot, rows: rawRows, threshold }) =>
      Effect.gen(function* () {
        const rows: readonly MetamorphicFactRow[] = rawRows.map(
          (item, idx) => ({
            group: item.group,
            id: `r${idx}`,
            value: item.value,
          })
        );
        const pred = [
          "and",
          [
            "number/greaterThanOrEqualTo",
            ["number/multiply", 2, "?val"],
            threshold,
          ],
          ["or", ["=", "?grp", grp], ["number/lessThan", "?val", pivot]],
        ];
        const tlp = yield* runTlpOracle({
          name: "prop-tlp",
          predicate: pred,
          rows,
        });
        expect(tlp.ok).toBe(true);

        const tri = yield* runTlpTrichotomyOracle({
          name: "prop-tri",
          pivot,
          rows,
        });
        expect(tri.ok).toBe(true);

        const agg = yield* runTlpAggregateOracle({
          name: "prop-agg",
          predicate: pred,
          rows,
        });
        expect(agg.ok).toBe(true);

        const norec = yield* runNorecOracle({
          name: "prop-norec",
          predicate: pred,
          rows,
        });
        expect(norec.ok).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );
});
