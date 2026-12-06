/**
 * Property-based tests for Step 4:
 * - Natural numeric step ordering (`compareStepNames`) handling steps >= 100
 * - ACI lattice ratchet merge (`mergeLatticeRatchet`) commutativity, associativity, idempotence, and fail-closed relaxation
 * - 3-way semantic `docs-model/pages/` merging (`mergeDocsModelPageJson`)
 * - Full guideline parity in `packages/history/src/record.ts`
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
// @ts-expect-error — plain .mjs script without a .d.mts declaration file
import { compareStepNames as rawCompareStepNames } from "../../../../skills/lion-research/scripts/replay.mjs";
import { DOCS } from "../../../history/src/record.ts";
import {
  mergeDocsModelPageJson,
  mergeLatticeRatchet,
} from "../merge-driver.ts";

const compareStepNames = rawCompareStepNames as (
  a: string,
  b: string
) => number;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("hash-ID sharding, natural step sorting, ACI lattice ratchets, and parity", () => {
  it.prop(
    "compareStepNames orders steps numerically past 100 without ASCII wraparound",
    {
      a: intBetween(1, 300),
      b: intBetween(1, 300),
    },
    ({ a, b }) => {
      const fa = `${String(a).padStart(2, "0")}-step.json`;
      const fb = `${String(b).padStart(2, "0")}-step.json`;
      const cmp = compareStepNames(fa, fb);
      if (a < b) {
        expect(cmp).toBeLessThan(0);
      } else if (a > b) {
        expect(cmp).toBeGreaterThan(0);
      } else {
        expect(cmp).toBe(0);
      }
      // Explicitly verify step 106 sorts after 99f and 11!
      expect(compareStepNames("99f-up.json", "106-next.json")).toBeLessThan(0);
      expect(compareStepNames("11-early.json", "106-next.json")).toBeLessThan(
        0
      );
    }
  );

  it.prop(
    "mergeLatticeRatchet is commutative, associative, idempotent on tightenings and fails closed on relaxations",
    {
      a: intBetween(1, 100),
      b: intBetween(1, 100),
      c: intBetween(1, 100),
    },
    ({ a, b, c }) => {
      // Ceilings: base = 100, a/b/c <= 100 -> ACI min lattice.
      const baseC = ["complexity_ceiling", 100];
      const abC = mergeLatticeRatchet(
        baseC,
        ["complexity_ceiling", a],
        ["complexity_ceiling", b]
      );
      const baC = mergeLatticeRatchet(
        baseC,
        ["complexity_ceiling", b],
        ["complexity_ceiling", a]
      );
      expect(abC).toEqual(["complexity_ceiling", Math.min(a, b)]);
      expect(abC).toEqual(baC);
      // Idempotence
      expect(
        mergeLatticeRatchet(
          baseC,
          ["complexity_ceiling", a],
          ["complexity_ceiling", a]
        )
      ).toEqual(["complexity_ceiling", a]);
      // Associativity
      expect(
        mergeLatticeRatchet(baseC, abC, ["complexity_ceiling", c])
      ).toEqual(
        mergeLatticeRatchet(
          baseC,
          ["complexity_ceiling", a],
          mergeLatticeRatchet(
            baseC,
            ["complexity_ceiling", b],
            ["complexity_ceiling", c]
          )
        )
      );
      // Relaxation fails closed!
      expect(
        mergeLatticeRatchet(
          baseC,
          ["complexity_ceiling", 101],
          ["complexity_ceiling", a]
        )
      ).toBeUndefined();

      // Floors: base = [0, 0, 0], a/b >= 0 -> ACI max lattice.
      const baseF = ["spec_coverage_floor", 0, 0, 0];
      const abF = mergeLatticeRatchet(
        baseF,
        ["spec_coverage_floor", a, b, c],
        ["spec_coverage_floor", b, c, a]
      );
      expect(abF).toEqual([
        "spec_coverage_floor",
        Math.max(a, b),
        Math.max(b, c),
        Math.max(c, a),
      ]);
      // Lowering a floor fails closed!
      expect(
        mergeLatticeRatchet(
          ["spec_coverage_floor", 50, 50, 50],
          ["spec_coverage_floor", 49, 60, 60],
          ["spec_coverage_floor", 60, 60, 60]
        )
      ).toBeUndefined();
    }
  );

  it.prop(
    "mergeDocsModelPageJson merges disjoint doc_block additions cleanly",
    {
      oursIdx: intBetween(10, 40),
      theirsIdx: intBetween(50, 90),
    },
    ({ oursIdx, theirsIdx }) => {
      const baseBlock = [
        "fact",
        [
          "doc_block",
          "cli",
          1,
          "ui",
          ["quote", { program: ["ui/prose", ["quote", { text: ["base"] }]] }],
        ],
      ];
      const base = JSON.stringify([
        "begin",
        ["fact", ["doc_page", "cli", "reference", 8, "CLI", "Summary"]],
        baseBlock,
      ]);
      const ours = JSON.stringify([
        "begin",
        ["fact", ["doc_page", "cli", "reference", 8, "CLI", "Summary"]],
        baseBlock,
        [
          "fact",
          ["doc_block", "cli", oursIdx, "code", ["quote", { code: "ours" }]],
        ],
      ]);
      const theirs = JSON.stringify([
        "begin",
        ["fact", ["doc_page", "cli", "reference", 8, "CLI", "Summary"]],
        baseBlock,
        [
          "fact",
          [
            "doc_block",
            "cli",
            theirsIdx,
            "code",
            ["quote", { code: "theirs" }],
          ],
        ],
      ]);
      const merged = mergeDocsModelPageJson(base, ours, theirs);
      expect(merged.ok).toBe(true);
      expect(merged.merged).toContain("ours");
      expect(merged.merged).toContain("theirs");
    }
  );

  it("history record DOCS covers all guidelines including improving, researching, and specs-and-extraction", () => {
    const paths = DOCS.map((d) => d.path);
    expect(paths).toContain("guidelines/improving.md");
    expect(paths).toContain("guidelines/researching.md");
    expect(paths).toContain("guidelines/specs-and-extraction.md");
  });
});
