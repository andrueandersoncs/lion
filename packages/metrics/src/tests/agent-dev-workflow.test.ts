/**
 * Property-based tests verifying Lion's AI-agent development workflow guardrails:
 * - Per-function constant, argument-projection, and boolean-negation stub falsifiability in `extract-ts.ts`.
 * - AST-guided diff-scoped mutation generation (`diff-mutator.ts`).
 * - All-violations-per-file complexity discovery (`findComplexFunctions`).
 * - Pre-edit generated-file guards & instant post-edit feedback (`agent-hook.ts`).
 * - Shrink-only file-size budget, handwritten dead-export ratchet, and `AGENTS.md` command-existence policies.
 * - Task-context loader (`context.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  checkGeneratedFileEdit,
  checkPostEditFeedback,
} from "../agent-hook.ts";
import { findComplexFunctions } from "../code.ts";
import { buildTaskContext, formatTaskContext } from "../context.ts";
import {
  generateDiffMutationsForSource,
  parseUnifiedDiffChangedLines,
} from "../diff-mutator.ts";
import { verifyAndExtractSpec } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-barrel.ts";
import { load } from "../lion.ts";
import { mutated } from "../mutation.ts";
import {
  collectAgentsDocCommandAtoms,
  collectDeadHandwrittenExportAtoms,
  collectFileSizeBudgetAtoms,
} from "../policy/agent-hygiene.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 1 }))
);
const opArb = Arbitrary.schema(Schema.Literals([">=", "<=", "===", "&&"]));

describe("AI-agent development guardrails and workflow tools", () => {
  it.effect.prop(
    "per-function stub falsifiability catches argument-projection and boolean-negation survival even when a sibling function kills global constant stubs",
    { fnA: identArb, fnB: identArb, k: smallPosArb },
    ({ fnA, fnB, k }) =>
      Effect.gen(function* () {
        const nameA = `${fnA}_strong`;
        const nameB = `${fnB}_weak`;
        const lion = yield* load(join(REPOSITORY, CORE));

        // Sibling fnA kills every global constant stub, while fnB(x, y) = max(x, y)
        // only proves fnB(x, y) >= x — which survives argument projection (x)!
        const projSurvivingSpec: LionModuleSpec = {
          description:
            "Multi-function spec where one function survives projection",
          functions: [
            {
              body: ["number/add", "x", k],
              doc: "Strongly specified function",
              name: nameA,
              params: [["x", "number"]],
              returns: "number",
            },
            {
              body: [
                "cond",
                [["number/greaterThanOrEqualTo", "x", "y"], "x"],
                ["else", "y"],
              ],
              doc: "Under-specified max function",
              name: nameB,
              params: [
                ["x", "number"],
                ["y", "number"],
              ],
              returns: "number",
            },
          ],
          module: `test-proj-${nameA}`,
          target: `packages/core/src/logic/test-proj-${nameA}.ts`,
          theorems: [
            {
              goal: [
                "forall",
                [["?x", "value/integer?"]],
                ["=", [nameA, "?x"], ["number/add", "?x", k]],
              ],
              name: "exact fnA",
            },
            {
              goal: [
                "forall",
                [
                  ["?x", "value/integer?"],
                  ["?y", "value/integer?"],
                ],
                ["number/greaterThanOrEqualTo", [nameB, "?x", "?y"], "?x"],
              ],
              name: "weak fnB survives projection (x)",
            },
          ],
          tier: "verified-kernel",
        };
        const res = yield* verifyAndExtractSpec(
          lion,
          projSurvivingSpec,
          `specs/test-proj-${nameA}.lion.json`
        );
        expect(res.ok).toBe(false);
        expect(
          res.diagnostics?.some((d) =>
            d.includes("per-function stub falsifiability")
          )
        ).toBe(true);
        expect(
          res.diagnostics?.some((d) => d.includes("argument projection (x)"))
        ).toBe(true);

        // Once fnB also proves fnB(x, y) >= y, both functions pass per-function falsifiability.
        const strengthened: LionModuleSpec = {
          ...projSurvivingSpec,
          theorems: [
            ...projSurvivingSpec.theorems,
            {
              goal: [
                "forall",
                [
                  ["?x", "value/integer?"],
                  ["?y", "value/integer?"],
                ],
                ["number/greaterThanOrEqualTo", [nameB, "?x", "?y"], "?y"],
              ],
              name: "fnB also >= y",
            },
          ],
        };
        const okRes = yield* verifyAndExtractSpec(
          lion,
          strengthened,
          `specs/test-proj-${nameA}.lion.json`
        );
        expect(okRes.ok).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "diff-scoped mutator parses unified diff hunks and emits unique applicable mutants only on changed lines",
    { fnName: identArb, k: smallPosArb, op: opArb },
    ({ fnName, k, op }) => {
      const relFile = `packages/core/src/logic/${fnName}.ts`;
      const source = [
        `export const ${fnName}Untouched = (a: number): boolean => a >= ${k + 1};`,
        `export const ${fnName}Changed = (a: number, b: number): boolean =>`,
        op === "&&" ? `  a > ${k} && b > ${k};` : `  a ${op} ${k} && b > 0;`,
      ].join("\n");
      const fakeDiff = [
        `+++ b/${relFile}`,
        "@@ -2,0 +3,1 @@",
        `+  a ${op} ${k};`,
      ].join("\n");

      const changedMap = parseUnifiedDiffChangedLines(fakeDiff);
      const changedLines = changedMap.get(relFile);
      expect(changedLines?.has(3)).toBe(true);
      expect(changedLines?.has(1)).toBe(false);

      const mutants = generateDiffMutationsForSource(
        relFile,
        source,
        changedLines ?? new Set()
      );
      expect(mutants.length).toBeGreaterThan(0);
      for (const m of mutants) {
        expect(m.name).toContain("[diff L3]");
        expect(mutated(source, m)).toBeDefined();
      }

      // Test files and spec-generated files must be skipped.
      expect(
        generateDiffMutationsForSource(
          `packages/core/src/logic/tests/${fnName}.test.ts`,
          source,
          new Set([3])
        )
      ).toEqual([]);
      expect(
        generateDiffMutationsForSource(
          relFile,
          `// Generated from specs/${fnName}.lion.json\n${source}`,
          new Set([4])
        )
      ).toEqual([]);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "findComplexFunctions reports EVERY function exceeding ceiling in one pass with exact line numbers",
    {
      fnBase: identArb,
      count: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 2 }))
      ),
    },
    ({ count, fnBase }) => {
      const makeComplexFn = (idx: number) => {
        const branches = Array.from(
          { length: 16 },
          (_, b) => `  if (x === ${b}) return ${b + idx};`
        ).join("\n");
        return `const ${fnBase}_${idx} = (x: number): number => {\n${branches}\n  return -1;\n};`;
      };
      const source = Array.from({ length: count }, (_, i) =>
        makeComplexFn(i)
      ).join("\n\n");
      const found = findComplexFunctions(
        "packages/core/src/logic/sample.ts",
        source,
        14
      );
      expect(found).toHaveLength(count);
      for (let i = 0; i < count; i += 1) {
        const entry = found.find((f) => f.name === `${fnBase}_${i}`);
        expect(entry).toBeDefined();
        expect(entry?.cyclomatic).toBeGreaterThan(14);
        expect(entry?.line).toBeGreaterThan(0);
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "agent-hook blocks direct edits to spec-generated and docs-model files and reports complexity/size/tautology notices on post-edit",
    { name: identArb },
    ({ name }) => {
      const tempRepo = mkdtempSync(join(tmpdir(), "lion-agent-hook-"));
      try {
        mkdirSync(join(tempRepo, "packages", "core", "src", "logic"), {
          recursive: true,
        });
        mkdirSync(join(tempRepo, "specs"), { recursive: true });
        mkdirSync(join(tempRepo, "policy"), { recursive: true });

        // 1. Spec-generated TS file is blocked with exact spec path hint.
        const genRel = `packages/core/src/logic/${name}-kernel.ts`;
        writeFileSync(
          join(tempRepo, genRel),
          `// Generated from specs/${name}-kernel.lion.json by \`bun run extract\`.\nexport const x = 1;\n`
        );
        const preSpec = checkGeneratedFileEdit(tempRepo, genRel);
        expect(preSpec.allowed).toBe(false);
        expect(preSpec.sourceHint).toBe(`specs/${name}-kernel.lion.json`);

        // 2. Generated doc file (AGENTS.md) is blocked with docs-model/ hint.
        const preDoc = checkGeneratedFileEdit(tempRepo, "AGENTS.md");
        expect(preDoc.allowed).toBe(false);
        expect(preDoc.sourceHint).toBe("docs-model/");

        // 3. Handwritten TS file is allowed on pre-edit; post-edit catches complexity > 14 and size > ceiling.
        writeFileSync(
          join(tempRepo, "policy", "file-size-baseline.json"),
          JSON.stringify({ ceiling: 10, files: {}, shrinkStep: 5 })
        );
        const handRel = `packages/core/src/logic/${name}.ts`;
        const branches = Array.from(
          { length: 16 },
          (_, b) => `  if (x === ${b}) return ${b};`
        ).join("\n");
        writeFileSync(
          join(tempRepo, handRel),
          `export const ${name}Fn = (x: number): number => {\n${branches}\n  return 0;\n};\n`
        );
        expect(checkGeneratedFileEdit(tempRepo, handRel).allowed).toBe(true);
        const notices = checkPostEditFeedback(tempRepo, handRel);
        expect(notices.some((n) => n.kind === "complexity")).toBe(true);
        expect(notices.some((n) => n.kind === "file-size")).toBe(true);
        expect(notices.some((n) => n.kind === "decision-reminder")).toBe(true);

        // 4. Spec post-edit flags syntactic reflexive tautologies and reminds to extract.
        const specRel = `specs/${name}-kernel.lion.json`;
        writeFileSync(
          join(tempRepo, specRel),
          JSON.stringify({
            theorems: [{ goal: ["=", ["f", "?x"], ["f", "?x"]], name: "bad" }],
          })
        );
        const specNotices = checkPostEditFeedback(tempRepo, specRel);
        expect(specNotices.some((n) => n.kind === "spec-tautology")).toBe(true);
        expect(specNotices.some((n) => n.kind === "spec-reminder")).toBe(true);
      } finally {
        rmSync(tempRepo, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "policy/invariants/agent-hygiene catches file-size overflow, stale baselines, dead exports, and missing AGENTS.md commands with valid why proofs",
    { name: identArb },
    ({ name }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const filePath = `packages/core/src/logic/${name}.ts`;
        const facts = emptyFacts({
          extraAtoms: [
            ["file_size_violation", ["quote", filePath], 650, 600],
            [
              "stale_file_size_baseline",
              ["quote", `packages/ui/src/${name}.ts`],
              580,
              650,
            ],
            [
              "dead_handwritten_export",
              ["quote", filePath],
              ["quote", `${name}Unused`],
            ],
            [
              "stale_dead_export_baseline",
              ["quote", filePath],
              ["quote", `${name}Cleaned`],
            ],
            [
              "missing_agents_doc_command",
              ["quote", `bun run ${name}`],
              ["quote", `package.json#scripts.${name}`],
            ],
          ],
        });
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        expect(report.ok).toBe(false);
        for (const kind of [
          "file-size-budget-exceeded",
          "stale-file-size-baseline",
          "dead-handwritten-export",
          "stale-dead-export-baseline",
          "missing-agents-doc-command",
        ]) {
          const hit = report.violations.find((v) => v.kind === kind);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
        }

        // Live collectors on an isolated temp repo.
        const tempRepo = mkdtempSync(join(tmpdir(), "lion-hygiene-"));
        try {
          mkdirSync(join(tempRepo, "packages", "core", "src", "logic"), {
            recursive: true,
          });
          mkdirSync(join(tempRepo, "policy"), { recursive: true });
          writeFileSync(
            join(tempRepo, "policy", "file-size-baseline.json"),
            JSON.stringify({ ceiling: 3, files: {}, shrinkStep: 1 })
          );
          writeFileSync(
            join(tempRepo, "packages", "core", "src", "logic", `${name}.ts`),
            `export const ${name}Dead = 1;\nconst a = 1;\nconst b = 2;\nconst c = 3;\n`
          );
          writeFileSync(
            join(tempRepo, "package.json"),
            JSON.stringify({ scripts: { test: "vitest" } })
          );
          writeFileSync(
            join(tempRepo, "AGENTS.md"),
            `Run \`bun run missing_${name}\` and \`bun run packages/metrics/${name}.ts\`.\n`
          );
          expect(collectFileSizeBudgetAtoms(tempRepo).length).toBeGreaterThan(
            0
          );
          expect(collectDeadHandwrittenExportAtoms(tempRepo).length).toBe(1);
          expect(collectAgentsDocCommandAtoms(tempRepo).length).toBe(2);
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it("buildTaskContext surfaces owning specs, arch layer, baselines, policies, decisions, and targeted commands", () => {
    const ctx = buildTaskContext(
      REPOSITORY,
      "packages/core/src/logic/proof.ts"
    );
    expect(ctx.layerInfo.some((l) => l.includes("@lionlang/core"))).toBe(true);
    expect(ctx.baselines.some((b) => b.includes("proof.ts"))).toBe(true);
    expect(
      ctx.policyInvariants.includes("policy/invariants/non-vacuous-proofs.json")
    ).toBe(true);
    expect(ctx.matchingTests.some((t) => t.endsWith("proof.test.ts"))).toBe(
      true
    );
    const formatted = formatTaskContext(ctx);
    expect(formatted.split("\n").length).toBeLessThan(80);
  });
});
