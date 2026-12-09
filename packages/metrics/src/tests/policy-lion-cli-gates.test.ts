import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { load } from "../lion.ts";
import {
  collectLionCliGatesAtoms,
  lionCliGatesExtension,
  POLICY_CANONICAL_FMT_FILES,
  RETIRED_UTC_MACRO_FILES,
} from "../policy/lion-cli-gates.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { between, word } from "./generators.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

describe("lion-cli-gates modular policy invariant", () => {
  it("reports zero gaps on the live repository", () => {
    expect(POLICY_CANONICAL_FMT_FILES.length).toBeGreaterThanOrEqual(2);
    expect(RETIRED_UTC_MACRO_FILES.length).toBe(2);
    expect(lionCliGatesExtension.name).toBe("lion-cli-gates");
    expect(collectLionCliGatesAtoms(REPOSITORY)).toEqual([]);
  });

  it.prop(
    "collectLionCliGatesAtoms catches fmt drift, missing scripts, and legacy @utc-* macros",
    {
      spaces: between(1, 5),
      sym: word,
    },
    ({ spaces, sym }) => {
      const dir = mkdtempSync(join(tmpdir(), "policy-lion-cli-gates-"));
      try {
        mkdirSync(join(dir, ".lion"), { recursive: true });
        mkdirSync(join(dir, "skills/lion-research/assets"), {
          recursive: true,
        });
        const pad = " ".repeat(spaces);
        writeFileSync(
          join(dir, ".lion/model.json"),
          `["begin",${pad}["relation","${sym}",["id"]]]\n`
        );
        writeFileSync(
          join(dir, "package.json"),
          JSON.stringify({ scripts: { check: "ultracite check" } })
        );
        writeFileSync(
          join(dir, "skills/lion-research/assets/utc-minutes.json"),
          "[]"
        );

        const atoms = collectLionCliGatesAtoms(dir) as readonly unknown[][];
        const kinds = new Set(atoms.map((atom) => atom[1]));
        expect(kinds.has("fmt")).toBe(true);
        expect(kinds.has("script")).toBe(true);
        expect(kinds.has("utc-macro")).toBe(true);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "policy/invariants/lion-cli-gates.json derives all four violation kinds with kernel-valid proofs and hints",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "lion_cli_gate_gap",
                "fmt",
                ["quote", ".lion/model.json"],
                ["quote", "not canonically formatted"],
              ],
              [
                "lion_cli_gate_gap",
                "check",
                ["quote", ".lion/model.json"],
                ["quote", "$: unbound"],
              ],
              [
                "lion_cli_gate_gap",
                "script",
                ["quote", "lion fmt"],
                ["quote", "missing from root package.json scripts"],
              ],
              [
                "lion_cli_gate_gap",
                "utc-macro",
                ["quote", "skills/lion-research/assets/utc-minutes.json"],
                ["quote", "legacy @utc-* JSON macro file must stay retired"],
              ],
            ],
          })
        );
        const byKind = new Map(report.violations.map((v) => [v.kind, v]));
        for (const kind of [
          "lion-cli-fmt-drift",
          "lion-cli-check-warning",
          "lion-cli-script-missing",
          "legacy-utc-macro-present",
        ]) {
          const hit = byKind.get(kind);
          expect(hit, `expected violation kind ${kind}`).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toBeTruthy();
          }
        }
      })
  );
});
