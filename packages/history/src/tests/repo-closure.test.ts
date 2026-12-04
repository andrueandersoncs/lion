/**
 * Property-based tests for module-closure history probes (`repo/read-closure`),
 * re-export-aware `repo/exports`, cycle safety, cache fingerprinting, and
 * at-risk path propagation.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { probeFingerprint, probeInputPaths } from "../cache.ts";
import { findAtRiskProbes, probePathsOf } from "../plan.ts";
import {
  REPO_FILE_OPS,
  REPO_PATH_OPS,
  repositoryFunctions,
  resolveLocalTsClosure,
} from "../repo.ts";

const identArb = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "omega"])
);

describe("module-closure history probes (repo/read-closure and star re-exports)", () => {
  it.effect.prop(
    "repo/read-closure stays invariant when helpers are extracted into sibling modules, survives import cycles, and invalidates cache + at-risk paths on sibling edits",
    {
      helperName: identArb,
      token: identArb,
    },
    ({ helperName, token }) =>
      Effect.gen(function* () {
        expect(REPO_FILE_OPS).toContain("repo/read-closure");
        expect(REPO_PATH_OPS).toContain("repo/read-closure");

        const root = mkdtempSync(join(tmpdir(), "lion-repo-closure-"));
        try {
          const pkgDir = join(root, "packages/sample/src");
          mkdirSync(pkgDir, { recursive: true });
          const entryRel = "packages/sample/src/entry.ts";
          const helperRel = `packages/sample/src/${helperName}.ts`;
          const cycleRel = "packages/sample/src/cycle.ts";

          // Mutual cycle: entry -> helper -> cycle -> entry
          writeFileSync(
            join(root, entryRel),
            `import { work } from "./${helperName}.ts";\nexport const main = () => work();\n`
          );
          writeFileSync(
            join(root, helperRel),
            `import { ping } from "./cycle.ts";\nexport const work = () => "${token}" + ping();\n`
          );
          writeFileSync(
            join(root, cycleRel),
            `import { main } from "./entry.ts";\nexport const ping = () => String(Boolean(main));\n`
          );

          const closure = resolveLocalTsClosure(root, entryRel);
          expect(closure).toEqual([entryRel, ...[cycleRel, helperRel].sort()]);

          const env = { ...stdlib, ...repositoryFunctions(root) };
          const program = [
            "string/includes",
            ["repo/read-closure", entryRel],
            ["quote", token],
          ];
          const matched = yield* run(program as never, env as never);
          expect(matched).toBe(true);

          const inputs = probeInputPaths(program, root);
          expect(inputs).toContain(entryRel);
          expect(inputs).toContain(helperRel);
          expect(inputs).toContain(cycleRel);

          const paths = probePathsOf(program, {}, root);
          expect(paths).toContain(helperRel);

          const probe = { area: "metrics", case: "c", program };
          const atRisk = findAtRiskProbes(
            [
              {
                file: "history/research/probes/test.json",
                probe,
              },
            ],
            [helperRel],
            {},
            root
          );
          expect(atRisk.length).toBe(1);

          const fpBefore = probeFingerprint(root, probe, new Map());
          writeFileSync(
            join(root, helperRel),
            `import { ping } from "./cycle.ts";\nexport const work = () => "changed-${token}" + ping();\n`
          );
          const fpAfter = probeFingerprint(root, probe, new Map());
          expect(fpAfter).not.toBe(fpBefore);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "repo/exports follows local export * from re-exports transitively and stays cycle-safe",
    {
      exportedFn: identArb,
      sibling: identArb,
    },
    ({ exportedFn, sibling }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-repo-reexports-"));
        try {
          const pkgDir = join(root, "packages/sample/src");
          mkdirSync(pkgDir, { recursive: true });
          const barrelRel = "packages/sample/src/index.ts";
          const siblingRel = `packages/sample/src/${sibling}.ts`;
          writeFileSync(
            join(root, barrelRel),
            `export * from "./${sibling}.ts";\nexport const rootLocal = 1;\n`
          );
          writeFileSync(
            join(root, siblingRel),
            `export * from "./index.ts";\nexport const ${exportedFn} = 42;\n`
          );

          const env = { ...stdlib, ...repositoryFunctions(root) };
          const exported = (yield* run(
            ["repo/exports", barrelRel] as never,
            env as never
          )) as readonly string[];
          expect(exported).toContain("rootLocal");
          expect(exported).toContain(exportedFn);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );
});
