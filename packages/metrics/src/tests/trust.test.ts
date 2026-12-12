import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { checkSpecStubFalsifiability } from "../extract-falsifiability.ts";
import {
  hasSyntacticReflexiveTautology,
  specTheoremCallsAnySymbol,
} from "../extract-grounding.ts";
import type { LionModuleSpec } from "../extract-ts-barrel.ts";
import { gitExec } from "../git-env.ts";
import { load } from "../lion.ts";
import { guardTrackedInputs } from "../local-gates.ts";
import { mutationResult } from "../mutation-runner.ts";
import {
  listNonTestPackageTs,
  walkWholeRepoInventory,
} from "../quality-inventory.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const bit = Arbitrary.schema(Schema.Boolean);
describe("independent falsification", () => {
  it.prop(
    "verification catches a build that changes even an already modified input or its commit",
    { commit: bit },
    ({ commit }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-build-guard-"));
      try {
        const git = (...args: string[]) =>
          expect(gitExec(dir, args).ok).toBe(true);
        const atlas = join(dir, "tracked");
        git("init", "-q");
        git("config", "user.name", "Test");
        git("config", "user.email", "test@example.invalid");
        writeFileSync(atlas, "before");
        git("add", "tracked");
        git("commit", "-qm", "seed");
        writeFileSync(atlas, "local");
        const guard = guardTrackedInputs(dir);
        writeFileSync(join(dir, "untracked"), "build output");
        guard("check");
        if (commit) {
          git("commit", "--allow-empty", "-qm", "other");
        } else {
          writeFileSync(atlas, "rewritten");
        }
        expect(() => guard("build")).toThrow(
          /Tracked inputs changed during build/
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );
  it.prop(
    "inventory ignores nested worktrees and empty build leftovers while still detecting orphaned sources",
    { file: bit },
    ({ file }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-inventory-"));
      try {
        for (const d of [
          "packages/real",
          "packages/former/dist",
          "packages/orphan",
          "peer/nested",
        ]) {
          mkdirSync(join(root, d), { recursive: true });
        }
        const marker = join(root, "peer/nested/.git");
        if (file) {
          writeFileSync(marker, "gitdir: peer");
        } else {
          mkdirSync(marker);
        }
        for (const f of [
          "packages/real/package.json",
          "packages/former/dist/artifact.ts",
          "packages/orphan/source.ts",
          "peer/nested/source.ts",
        ]) {
          writeFileSync(join(root, f), "{}");
        }
        const inventory = walkWholeRepoInventory(root);
        expect(inventory.packages).toEqual(["real"]);
        expect(inventory.files.map((f) => f.path)).not.toContain(
          "peer/nested/source.ts"
        );
        expect(listNonTestPackageTs(root)).toContain(
          "packages/orphan/source.ts"
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  );
  it.prop(
    "an infrastructure failure cannot kill a mutant",
    { timeout: bit },
    ({ timeout }) => {
      expect(() =>
        mutationResult(1, {
          numFailedTests: 1,
          numPassedTests: 0,
          numTotalTests: 1,
          success: false,
          testResults: [
            {
              assertionResults: [
                {
                  status: "failed",
                  failureMessages: [
                    timeout
                      ? "Test timed out after 30000ms"
                      : "Worker exited unexpectedly",
                  ],
                },
              ],
            },
          ],
        })
      ).toThrow(/incomplete/);
    }
  );
  it.effect.prop(
    "each exported predicate needs a refutable proof even with a well-specified sibling",
    { left: bit, right: bit },
    ({ left, right }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const fn = (name: string): LionModuleSpec["functions"][number] => ({
          name,
          doc: "Both flags are required",
          params: [
            ["a", "boolean"],
            ["b", "boolean"],
          ],
          returns: "boolean",
          body: ["and", "a", "b"],
        });
        const goal = (name: string, a: boolean, b: boolean) => [
          "value/equals?",
          [name, a, b],
          a && b,
        ];
        const table = (name: string) => [
          "and",
          goal(name, true, true),
          goal(name, true, false),
          goal(name, false, true),
          goal(name, false, false),
        ];
        const check = (goals: unknown[]) =>
          checkSpecStubFalsifiability(
            lion,
            {
              module: "two",
              target: "packages/core/src/two.ts",
              description: "Two independent predicates",
              tier: "verified-kernel",
              functions: [fn("firstPredicate"), fn("secondPredicate")],
              theorems: [table("firstPredicate"), ...goals].map((g, i) => ({
                name: String(i),
                goal: g,
              })),
            },
            "specs/two.lion.json",
            []
          );
        expect((yield* check([])).join()).toContain(
          "no executable proof obligation"
        );
        expect(
          (yield* check([goal("secondPredicate", left, right)])).join()
        ).toContain("constant stub");
        expect(
          (yield* check([
            [
              "=",
              ["secondPredicate", left, right],
              ["secondPredicate", left, right],
            ],
          ])).join()
        ).toContain("constant stub");
        // This goal raises an evaluator error only when a correct positive is replaced with false.
        const broken = [
          "cond",
          [["secondPredicate", true, true], true],
          ["else", ["array/get", null, 0]],
        ];
        expect(
          (yield* check([broken, goal("secondPredicate", false, false)])).join()
        ).toContain("constant stub false");
        expect(yield* check([table("secondPredicate")])).toEqual([]);
      }),
    { arbitrary: { runs: 4 } }
  );
  it.prop(
    "traverses condition positions but never quoted data, and catches an assumed conclusion",
    { a: bit },
    ({ a }) => {
      const p = ["f", a];
      const reads = (tree: unknown) =>
        specTheoremCallsAnySymbol(tree, new Set(["f"]), new Set());
      expect(reads(["cond", [p, true], ["else", false]])).toBe(true);
      expect(reads(["quote", p])).toBe(false);
      expect(hasSyntacticReflexiveTautology(["implies", p, p])).toBe(true);
      expect(hasSyntacticReflexiveTautology(["implies", p, ["f", !a]])).toBe(
        false
      );
    }
  );
  it.prop(
    "unknown and skipped assertions invalidate even a superficially consistent summary",
    { pass: bit },
    ({ pass }) => {
      const sample = {
        numFailedTests: Number(!pass),
        numPassedTests: Number(pass),
        numTotalTests: 1,
        success: pass,
        testResults: [
          {
            assertionResults: [
              { status: pass ? "passed" : "failed" },
              { status: "skipped" },
            ],
          },
        ],
      };
      expect(() => mutationResult(pass ? 0 : 1, sample)).toThrow(/incomplete/);
    }
  );
});
