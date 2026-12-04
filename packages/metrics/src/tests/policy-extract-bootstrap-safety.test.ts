/**
 * Property-based tests for Stage-0-clean extractor bootstrap safety
 * (`packages/metrics/extract.ts`) and the modular `extract-bootstrap-safety`
 * policy invariant (`packages/metrics/src/policy/extract-bootstrap-safety.ts`).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  canAttemptStage0Recovery as cliCanAttemptStage0Recovery,
  isBootstrapTargetPath as cliIsBootstrapTargetPath,
  hasExecutableSpecDrift,
  isRecoverableBootstrapImportError,
  listExtractorBootstrapSpecs,
  preSyncDriftedBootstrapSpecs,
  runStage0Emit,
} from "../../extract.ts";
import {
  canAttemptStage0Recovery,
  isBootstrapTargetPath,
} from "../extract-bootstrap-kernel.ts";
import { load } from "../lion.ts";
import {
  auditExtractCliBootstrapClosure,
  collectExtractBootstrapSafetyAtoms,
  extractBootstrapSafetyExtension,
} from "../policy/extract-bootstrap-safety.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: extract-bootstrap-safety & Stage-0 recovery", () => {
  it.prop(
    "isRecoverableBootstrapImportError recognizes ESM missing-export and missing-module errors and rejects unrelated errors",
    {
      exportName: identArb,
      modName: identArb,
    },
    ({ exportName, modName }) => {
      expect(
        isRecoverableBootstrapImportError(
          new SyntaxError(
            `Export named '${exportName}' not found in module './src/${modName}.ts'.`
          )
        )
      ).toBe(true);
      expect(
        isRecoverableBootstrapImportError(
          new SyntaxError(
            `The requested module './src/${modName}.ts' does not provide an export named '${exportName}'`
          )
        )
      ).toBe(true);
      expect(
        isRecoverableBootstrapImportError(
          Object.assign(new Error(`Cannot find module './src/${modName}.ts'`), {
            code: "ERR_MODULE_NOT_FOUND",
          })
        )
      ).toBe(true);
      expect(
        isRecoverableBootstrapImportError(
          new TypeError(`Unexpected undefined property ${exportName}`)
        )
      ).toBe(false);
      expect(isRecoverableBootstrapImportError(null)).toBe(false);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "flags extract-cli-bootstrap-hazard iff extract.ts (or its static transitive closure) imports a spec target or Stage-1 module at runtime",
    {
      importKind: Arbitrary.schema(
        Schema.Literals(["value-spec", "value-stage1", "type-only", "dynamic"])
      ),
      slug: identArb,
      transitive: Schema.Boolean,
    },
    ({ importKind, slug, transitive }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-extract-boot-"));
        try {
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
          mkdirSync(join(root, "specs/metrics"), { recursive: true });
          const genTarget = `packages/metrics/src/${slug}-gen.ts`;
          writeFileSync(
            join(root, `specs/metrics/${slug}-gen.lion.json`),
            JSON.stringify({
              description: "Synthetic spec target",
              functions: [],
              module: `metrics-${slug}-gen`,
              target: genTarget,
              theorems: [],
              tier: "compiled-module",
            })
          );
          writeFileSync(join(root, genTarget), "export const x = 1;\n");
          writeFileSync(
            join(root, "packages/metrics/src/extract-batch.ts"),
            "export const run = () => 1;\n"
          );

          const targetImport =
            importKind === "value-stage1"
              ? "./extract-batch.ts"
              : `./${slug}-gen.ts`;
          const cliTargetImport =
            importKind === "value-stage1"
              ? "./src/extract-batch.ts"
              : `./src/${slug}-gen.ts`;

          const makeStatement = (specifier: string): string => {
            if (importKind === "type-only") {
              return `import type { X } from "${specifier}";\nexport type Y = X;\n`;
            }
            if (importKind === "dynamic") {
              return `export const load = () => import("${specifier}");\n`;
            }
            return `import { x } from "${specifier}";\nexport const y = x;\n`;
          };

          if (transitive) {
            writeFileSync(
              join(root, "packages/metrics/src/helper.ts"),
              makeStatement(targetImport)
            );
            writeFileSync(
              join(root, "packages/metrics/extract.ts"),
              'import { y } from "./src/helper.ts";\nexport const out = y;\n'
            );
          } else {
            writeFileSync(
              join(root, "packages/metrics/extract.ts"),
              makeStatement(cliTargetImport)
            );
          }

          const shouldFlag =
            importKind === "value-spec" || importKind === "value-stage1";
          const hazards = auditExtractCliBootstrapClosure(
            root,
            new Set([genTarget])
          );
          expect(hazards.length > 0).toBe(shouldFlag);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: extractBootstrapSafetyExtension.collectAtoms(
                root,
                []
              ),
            })
          );
          const hit = report.violations.find(
            (v) => v.kind === "extract-cli-bootstrap-hazard"
          );
          expect(hit !== undefined).toBe(shouldFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("Stage-0");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "runStage0Emit regenerates missing or stale generated targets with newly added exports using Stage-0 alone",
    {
      fnName: identArb,
      val: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ fnName, val }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-stage0-emit-"));
      try {
        mkdirSync(join(root, "specs/metrics"), { recursive: true });
        const specAbs = join(root, `specs/metrics/${fnName}.lion.json`);
        const targetRel = `packages/metrics/src/${fnName}.ts`;
        writeFileSync(
          specAbs,
          JSON.stringify({
            description: "Stage-0 bootstrap test spec",
            functions: [
              {
                body: ["number/add", "x", val],
                export: true,
                name: `${fnName}Fn`,
                params: [["x", "number"]],
                returns: "number",
              },
            ],
            module: `metrics-${fnName}`,
            target: targetRel,
            theorems: [],
            tier: "compiled-module",
          })
        );

        const targetAbs = join(root, targetRel);
        expect(existsSync(targetAbs)).toBe(false);

        const first = runStage0Emit(root, [specAbs]);
        expect(first.specCount).toBe(1);
        expect(first.emitted).toEqual([targetRel]);
        expect(existsSync(targetAbs)).toBe(true);
        const emittedSrc = readFileSync(targetAbs, "utf8");
        expect(emittedSrc).toContain(`export const ${fnName}Fn`);

        const second = runStage0Emit(root, [specAbs]);
        expect(second.emitted).toEqual([]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "hasExecutableSpecDrift ignores verified theorem header comments and preSyncDriftedBootstrapSpecs updates only drifted or missing bootstrap targets",
    {
      fnName: identArb,
      nextVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 101, maximum: 200 }))
      ),
      prevVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
      ),
    },
    ({ fnName, nextVal, prevVal }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-presync-"));
      try {
        mkdirSync(join(root, "specs/metrics"), { recursive: true });
        const specAbs = join(root, `specs/metrics/${fnName}.lion.json`);
        const targetRel = `packages/metrics/src/${fnName}.ts`;
        const targetAbs = join(root, targetRel);
        const makeSpec = (val: number) =>
          JSON.stringify({
            description: "Stage-0 pre-sync test spec",
            functions: [
              {
                body: ["number/add", "x", val],
                export: true,
                name: `${fnName}Fn`,
                params: [["x", "number"]],
                returns: "number",
              },
            ],
            module: `metrics-${fnName}`,
            target: targetRel,
            theorems: [],
            tier: "compiled-module",
          });

        writeFileSync(specAbs, makeSpec(prevVal));
        const firstSync = preSyncDriftedBootstrapSpecs(root);
        expect(firstSync.emittedTargets).toEqual([targetRel]);
        expect(firstSync.syncedSpecPaths).toEqual([specAbs]);

        const stage0Text = readFileSync(targetAbs, "utf8");
        const withTheoremComment = stage0Text.replace(
          " * Formally verified in Lion (`proof/valid?` = true):\n",
          " * Formally verified in Lion (`proof/valid?` = true):\n * - [prove] example theorem (proved: true, proof/valid?: true)\n"
        );
        expect(hasExecutableSpecDrift(withTheoremComment, stage0Text)).toBe(
          false
        );

        writeFileSync(targetAbs, withTheoremComment);
        const cleanSync = preSyncDriftedBootstrapSpecs(root);
        expect(cleanSync.emittedTargets).toEqual([]);
        expect(readFileSync(targetAbs, "utf8")).toBe(withTheoremComment);

        writeFileSync(specAbs, makeSpec(nextVal));
        const driftSync = preSyncDriftedBootstrapSpecs(root);
        expect(driftSync.emittedTargets).toEqual([targetRel]);
        expect(readFileSync(targetAbs, "utf8")).toContain(String(nextVal));
        expect(
          hasExecutableSpecDrift(
            withTheoremComment,
            readFileSync(targetAbs, "utf8")
          )
        ).toBe(true);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "isBootstrapTargetPath and canAttemptStage0Recovery match verified kernel and preSyncDriftedBootstrapSpecs heals drifted @lionlang/core specs",
    {
      alreadyRecovered: Schema.Boolean,
      checkOnly: Schema.Boolean,
      fnName: identArb,
      pkg: Arbitrary.schema(
        Schema.Literals(["core", "metrics", "ui", "cli", "history"])
      ),
    },
    ({ alreadyRecovered, checkOnly, fnName, pkg }) => {
      const targetPath = `packages/${pkg}/src/${fnName}.ts`;
      const expectedBootstrap = pkg === "core" || pkg === "metrics";
      expect(isBootstrapTargetPath(targetPath)).toBe(expectedBootstrap);
      expect(cliIsBootstrapTargetPath(targetPath)).toBe(expectedBootstrap);
      expect(canAttemptStage0Recovery(checkOnly, alreadyRecovered)).toBe(
        !(checkOnly || alreadyRecovered)
      );
      expect(cliCanAttemptStage0Recovery(checkOnly, alreadyRecovered)).toBe(
        !(checkOnly || alreadyRecovered)
      );

      const root = mkdtempSync(join(tmpdir(), "lion-core-presync-"));
      try {
        mkdirSync(join(root, "specs/ui"), { recursive: true });
        const coreSpecAbs = join(root, `specs/${fnName}.lion.json`);
        const coreTargetRel = `packages/core/src/logic/${fnName}.ts`;
        const uiSpecAbs = join(root, `specs/ui/${fnName}.lion.json`);
        const uiTargetRel = `packages/ui/src/${fnName}.ts`;
        const makeSpec = (mod: string, target: string) =>
          JSON.stringify({
            description: "Core bootstrap pre-sync test",
            functions: [
              {
                body: ["number/add", "x", 1],
                export: true,
                name: `${fnName}Export`,
                params: [["x", "number"]],
                returns: "number",
              },
            ],
            module: mod,
            target,
            theorems: [],
            tier: "compiled-module",
          });
        writeFileSync(coreSpecAbs, makeSpec(fnName, coreTargetRel));
        writeFileSync(uiSpecAbs, makeSpec(`ui-${fnName}`, uiTargetRel));

        const bootstrapSpecs = listExtractorBootstrapSpecs(root);
        expect(bootstrapSpecs).toContain(coreSpecAbs);
        expect(bootstrapSpecs).not.toContain(uiSpecAbs);

        const synced = preSyncDriftedBootstrapSpecs(root);
        expect(synced.emittedTargets).toEqual([coreTargetRel]);
        expect(readFileSync(join(root, coreTargetRel), "utf8")).toContain(
          `export const ${fnName}Export`
        );
        expect(existsSync(join(root, uiTargetRel))).toBe(false);

        const explicitSync = preSyncDriftedBootstrapSpecs(root, [uiSpecAbs]);
        expect(explicitSync.emittedTargets).toEqual([uiTargetRel]);
        expect(existsSync(join(root, uiTargetRel))).toBe(true);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "flags extract-cli-bootstrap-hazard for static runtime @lionlang/core package imports while allowing type-only and dynamic imports",
    {
      importKind: Arbitrary.schema(
        Schema.Literals([
          "value-core-root",
          "value-core-subpath",
          "type-only",
          "dynamic",
        ])
      ),
      slug: identArb,
      transitive: Schema.Boolean,
    },
    ({ importKind, slug, transitive }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-core-hazard-"));
        try {
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
          const specifier =
            importKind === "value-core-subpath"
              ? `@lionlang/core/logic/${slug}`
              : "@lionlang/core";
          let stmt: string;
          if (importKind === "type-only") {
            stmt = `import type { X } from "${specifier}";\nexport type Y = X;\n`;
          } else if (importKind === "dynamic") {
            stmt = `export const load = () => import("${specifier}");\n`;
          } else {
            stmt = `import { x } from "${specifier}";\nexport const y = x;\n`;
          }
          if (transitive) {
            writeFileSync(join(root, "packages/metrics/src/helper.ts"), stmt);
            writeFileSync(
              join(root, "packages/metrics/extract.ts"),
              'import { y } from "./src/helper.ts";\nexport const out = y;\n'
            );
          } else {
            writeFileSync(join(root, "packages/metrics/extract.ts"), stmt);
          }
          const shouldFlag =
            importKind === "value-core-root" ||
            importKind === "value-core-subpath";
          const hazards = auditExtractCliBootstrapClosure(root, new Set());
          expect(hazards.some((h) => h.kind === "core-package")).toBe(
            shouldFlag
          );
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: extractBootstrapSafetyExtension.collectAtoms(
                root,
                []
              ),
            })
          );
          const hit = report.violations.find(
            (v) => v.kind === "extract-cli-bootstrap-hazard"
          );
          expect(hit !== undefined).toBe(shouldFlag);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "live repository packages/metrics/extract.ts has zero static runtime imports of spec targets or Stage-1 modules",
    {
      dummy: Arbitrary.schema(Schema.Literals([0])),
    },
    () => {
      expect(collectExtractBootstrapSafetyAtoms(REPOSITORY)).toEqual([]);
    },
    { arbitrary: { runs: 1 } }
  );
});
