/**
 * Property-based tests verifying Lion's AI-agent development workflow guardrails:
 * - All-violations-per-file complexity discovery (`findComplexFunctions`).
 * - Pre-edit generated-doc guards & instant post-edit feedback (`agent-hook.ts`).
 * - Shrink-only file-size budget, handwritten dead-export ratchet, and `AGENTS.md` command-existence policies.
 * - Tracked input build guard (`local-gates.ts`), module-graph extraction (`ts-module-graph.ts`),
 *   and dist freshness detection (`dist-freshness.ts`).
 * - Task-context loader (`context.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  checkGeneratedFileEdit,
  checkPostEditFeedback,
} from "../agent-hook.ts";
import { findComplexFunctions } from "../code.ts";
import { buildTaskContext, formatTaskContext } from "../context.ts";
import { isDistPackageStale } from "../dist-freshness.ts";
import { gitExec } from "../git-env.ts";
import { guardTrackedInputs } from "../local-gates.ts";
import {
  collectAgentsDocCommandAtoms,
  collectDeadHandwrittenExportAtoms,
  collectFileSizeBudgetAtoms,
  collectForeignPackageScriptAtoms,
} from "../policy/agent-hygiene.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { REPOSITORY } from "../sources.ts";
import {
  collectRuntimeImportEdges,
  resolveLocalTsClosure,
} from "../ts-module-graph.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("AI-agent development guardrails and workflow tools", () => {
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
        "packages/core/src/sample.ts",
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
    "agent-hook blocks direct edits to docs-model generated files and reports complexity/size/decision notices on post-edit",
    { name: identArb },
    ({ name }) => {
      const tempRepo = mkdtempSync(join(tmpdir(), "lion-agent-hook-"));
      try {
        mkdirSync(join(tempRepo, "packages", "core", "src"), {
          recursive: true,
        });
        mkdirSync(join(tempRepo, "policy"), { recursive: true });

        // 1. Generated doc files (AGENTS.md and custom docs-model header) are blocked with docs-model/ hint.
        const preDoc = checkGeneratedFileEdit(tempRepo, "AGENTS.md");
        expect(preDoc.allowed).toBe(false);
        expect(preDoc.sourceHint).toBe("docs-model/");

        const customDoc = `${name}.md`;
        writeFileSync(
          join(tempRepo, customDoc),
          "<!-- Generated from Lion docs-model/ by `bun run docs`. -->\n# Doc\n"
        );
        const preCustom = checkGeneratedFileEdit(tempRepo, customDoc);
        expect(preCustom.allowed).toBe(false);
        expect(preCustom.sourceHint).toBe("docs-model/");

        // 2. Handwritten TS file is allowed on pre-edit; post-edit catches complexity > 14, size > ceiling, and missing decision anchor.
        writeFileSync(
          join(tempRepo, "policy", "file-size-baseline.json"),
          JSON.stringify({ ceiling: 10, files: {}, shrinkStep: 5 })
        );
        const handRel = `packages/core/src/${name}.ts`;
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
      } finally {
        rmSync(tempRepo, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "policy/invariants/agent-hygiene catches file-size overflow, stale baselines, dead exports, and missing AGENTS.md commands with valid WFS proofs",
    { name: identArb },
    ({ name }) => {
      const filePath = `packages/core/src/${name}.ts`;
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
      const report = evaluateRepoPolicy(policyProgram, facts);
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
        mkdirSync(join(tempRepo, "packages", "core", "src"), {
          recursive: true,
        });
        mkdirSync(join(tempRepo, "policy"), { recursive: true });
        writeFileSync(
          join(tempRepo, "policy", "file-size-baseline.json"),
          JSON.stringify({ ceiling: 3, files: {}, shrinkStep: 1 })
        );
        writeFileSync(
          join(tempRepo, "packages", "core", "src", `${name}.ts`),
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
        expect(collectFileSizeBudgetAtoms(tempRepo).length).toBeGreaterThan(0);
        expect(collectDeadHandwrittenExportAtoms(tempRepo).length).toBe(1);
        expect(collectAgentsDocCommandAtoms(tempRepo).length).toBe(2);
      } finally {
        rmSync(tempRepo, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "guardTrackedInputs catches any modification to tracked inputs or HEAD commit during a build",
    { commit: Schema.Boolean },
    ({ commit }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-build-guard-"));
      try {
        const git = (...args: string[]) =>
          expect(gitExec(dir, args).ok).toBe(true);
        const tracked = join(dir, "tracked");
        git("init", "-q");
        git("config", "user.name", "Test");
        git("config", "user.email", "test@example.invalid");
        writeFileSync(tracked, "before");
        git("add", "tracked");
        git("commit", "-qm", "seed");
        writeFileSync(tracked, "local");
        const guard = guardTrackedInputs(dir);
        writeFileSync(join(dir, "untracked"), "build output");
        guard("check");
        if (commit) {
          git("commit", "--allow-empty", "-qm", "other");
        } else {
          writeFileSync(tracked, "rewritten");
        }
        expect(() => guard("build")).toThrow(
          /Tracked inputs changed during build/
        );
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "ts-module-graph resolves runtime import closures and ignores type-only imports; isDistPackageStale respects dist/entry/content-hash/mtime precedence",
    {
      contentFreshCode: Schema.Literals([-1, 0, 1]),
      distMtime: Schema.Int.check(
        Schema.isBetween({ maximum: 1000, minimum: 1 })
      ),
      name: identArb,
      srcMtime: Schema.Int.check(
        Schema.isBetween({ maximum: 1000, minimum: 1 })
      ),
    },
    ({ contentFreshCode, distMtime, name, srcMtime }) => {
      // Missing dist or missing entry is always stale
      expect(isDistPackageStale(false, false, 1, 0, 1000)).toBe(true);
      expect(isDistPackageStale(true, true, 1, 0, 1000)).toBe(true);
      // Content hash overrides mtime; 0 falls back to srcMtime > distMtime
      const expected =
        contentFreshCode === 1
          ? false
          : contentFreshCode === -1
            ? true
            : srcMtime > distMtime;
      expect(
        isDistPackageStale(true, false, contentFreshCode, srcMtime, distMtime)
      ).toBe(expected);

      const dir = mkdtempSync(join(tmpdir(), "lion-graph-"));
      try {
        const src = join(dir, "packages/demo/src");
        mkdirSync(src, { recursive: true });
        writeFileSync(
          join(src, `${name}a.ts`),
          `import { b } from "./${name}b.ts";\nimport type { C } from "./${name}c.ts";\nexport const a = b;\nexport type A = C;\n`
        );
        writeFileSync(join(src, `${name}b.ts`), "export const b = 1;\n");
        writeFileSync(join(src, `${name}c.ts`), "export type C = number;\n");

        const entry = `packages/demo/src/${name}a.ts`;
        const edges = collectRuntimeImportEdges(dir, [
          entry,
          `packages/demo/src/${name}b.ts`,
          `packages/demo/src/${name}c.ts`,
        ]);
        expect(edges).toEqual([[entry, `packages/demo/src/${name}b.ts`]]);
        const closure = resolveLocalTsClosure(dir, entry);
        expect(closure).toContain(entry);
        expect(closure).toContain(`packages/demo/src/${name}b.ts`);
        expect(closure).toContain(`packages/demo/src/${name}c.ts`);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it("buildTaskContext surfaces arch layer, policies, decisions, and targeted commands", () => {
    const coreCtx = buildTaskContext(
      REPOSITORY,
      "packages/core/src/proof-kernel.ts"
    );
    expect(coreCtx.layerInfo.some((l) => l.includes("@lionlang/core"))).toBe(
      true
    );
    expect(coreCtx.decisions.length).toBeGreaterThan(0);
    expect(
      coreCtx.matchingTests.some((t) =>
        t.startsWith("packages/core/src/tests/")
      )
    ).toBe(true);
    expect(formatTaskContext(coreCtx).split("\n").length).toBeLessThan(80);

    const policyCtx = buildTaskContext(
      REPOSITORY,
      "packages/metrics/src/policy.ts"
    );
    expect(
      policyCtx.policyInvariants.includes(
        "policy/invariants/agent-hygiene.json"
      )
    ).toBe(true);
    expect(formatTaskContext(policyCtx).split("\n").length).toBeLessThan(80);
  });

  it.prop(
    "foreign-package-script policy rejects non-TS/JS scripts under packages/ while allowing TS/JS in packages/ and Python in clients/python/",
    {
      ext: Arbitrary.schema(
        Schema.Literals([".py", ".sh", ".rb", ".go", ".rs"])
      ),
      name: identArb,
    },
    ({ ext, name }) => {
      const tempRepo = mkdtempSync(join(tmpdir(), "lion-tech-consistency-"));
      try {
        mkdirSync(join(tempRepo, "packages", "demo", "src"), {
          recursive: true,
        });
        mkdirSync(join(tempRepo, "packages", "demo", "dist"), {
          recursive: true,
        });
        mkdirSync(join(tempRepo, "clients", "python"), { recursive: true });

        writeFileSync(
          join(tempRepo, "packages", "demo", `${name}${ext}`),
          "# foreign script\n"
        );
        writeFileSync(
          join(tempRepo, "packages", "demo", "src", `${name}.ts`),
          "export const ok = 1;\n"
        );
        writeFileSync(
          join(tempRepo, "packages", "demo", `${name}.mjs`),
          "export const ok = 1;\n"
        );
        writeFileSync(
          join(tempRepo, "packages", "demo", "dist", `ignored${ext}`),
          "# dist ignored\n"
        );
        writeFileSync(
          join(tempRepo, "clients", "python", `${name}.py`),
          "# standalone python SDK outside packages/\n"
        );

        const atoms = collectForeignPackageScriptAtoms(tempRepo);
        expect(atoms).toEqual([
          [
            "foreign_package_script",
            ["quote", `packages/demo/${name}${ext}`],
            ["quote", ext],
          ],
        ]);
        const report = evaluateRepoPolicy(
          policyProgram,
          emptyFacts({ extraAtoms: atoms })
        );
        const hit = report.violations.find(
          (v) => v.kind === "foreign-package-script"
        );
        expect(hit?.subject).toBe(`packages/demo/${name}${ext}`);
        expect(hit?.detail).toBe(ext);
        expect(hit?.proofValid).toBe(true);
        expect(collectForeignPackageScriptAtoms(REPOSITORY)).toEqual([]);
      } finally {
        rmSync(tempRepo, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
