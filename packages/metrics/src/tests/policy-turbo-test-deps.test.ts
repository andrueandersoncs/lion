import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  auditTurboTestDeps,
  collectWorkspacePackageDeps,
  type WorkspacePkgDepInfo,
} from "../policy/turbo-test-deps.ts";
import { REPOSITORY } from "../sources.ts";
import {
  extractPkgNameFromTestTask,
  isBuildDepCovered,
  isCustomPkgTestTask,
  isDistExportTarget,
  missingBuildDepsForTestTask,
} from "../turbo-test-deps-kernel.ts";

const pkgShortName = Schema.Literals(["cli", "core", "rex", "ui", "agent"]);
const depSetArb = Schema.Literals([
  "@lionlang/core",
  "@lionlang/rex",
  "@lionlang/ui",
]);

describe("turbo-test-deps policy invariant", () => {
  it.prop(
    "isBuildDepCovered and missingBuildDepsForTestTask accept ^build or complete <dep>#build lists and flag any omitted dist dep",
    {
      includeCore: Schema.Boolean,
      includeRex: Schema.Boolean,
      includeUi: Schema.Boolean,
      pkg: pkgShortName,
      useCaretBuild: Schema.Boolean,
    },
    ({ includeCore, includeRex, includeUi, pkg, useCaretBuild }) => {
      const taskName = `@lionlang/${pkg}#test`;
      expect(isCustomPkgTestTask(taskName)).toBe(true);
      expect(extractPkgNameFromTestTask(taskName)).toBe(`@lionlang/${pkg}`);
      expect(isCustomPkgTestTask("test")).toBe(false);
      expect(isDistExportTarget("./dist/index.mjs")).toBe(true);
      expect(isDistExportTarget("./src/styles.css")).toBe(false);

      const required = ["@lionlang/core", "@lionlang/rex", "@lionlang/ui"];
      const declared: string[] = [];
      if (useCaretBuild) {
        declared.push("^build");
      } else {
        if (includeCore) {
          declared.push("@lionlang/core#build");
        }
        if (includeRex) {
          declared.push("@lionlang/rex#build");
        }
        if (includeUi) {
          declared.push("@lionlang/ui#build");
        }
      }

      const missing = missingBuildDepsForTestTask(declared, required);
      const expectedMissing = useCaretBuild
        ? []
        : [
            ...(includeCore ? [] : ["@lionlang/core"]),
            ...(includeRex ? [] : ["@lionlang/rex"]),
            ...(includeUi ? [] : ["@lionlang/ui"]),
          ];
      expect(missing).toEqual(expectedMissing);
      for (const dep of required) {
        expect(isBuildDepCovered(declared, dep)).toBe(
          !expectedMissing.includes(dep)
        );
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "auditTurboTestDeps flags omitted dist-exporting workspace deps while ignoring non-dist bundle deps like @lionlang/repl",
    {
      omittedDep: depSetArb,
      useCaretBuild: Schema.Boolean,
    },
    ({ omittedDep, useCaretBuild }) => {
      const pkgMap = new Map<string, WorkspacePkgDepInfo>([
        [
          "@lionlang/cli",
          {
            hasDistExports: true,
            internalDeps: [
              "@lionlang/core",
              "@lionlang/repl",
              "@lionlang/rex",
              "@lionlang/ui",
            ],
            name: "@lionlang/cli",
          },
        ],
        [
          "@lionlang/core",
          { hasDistExports: true, internalDeps: [], name: "@lionlang/core" },
        ],
        [
          "@lionlang/repl",
          { hasDistExports: false, internalDeps: [], name: "@lionlang/repl" },
        ],
        [
          "@lionlang/rex",
          {
            hasDistExports: true,
            internalDeps: ["@lionlang/core"],
            name: "@lionlang/rex",
          },
        ],
        [
          "@lionlang/ui",
          {
            hasDistExports: true,
            internalDeps: ["@lionlang/core"],
            name: "@lionlang/ui",
          },
        ],
      ]);

      const allDistDeps = ["@lionlang/core", "@lionlang/rex", "@lionlang/ui"];
      const dependsOn = useCaretBuild
        ? ["^build"]
        : allDistDeps.filter((d) => d !== omittedDep).map((d) => `${d}#build`);

      const audits = auditTurboTestDeps(
        {
          "@lionlang/cli#test": { dependsOn },
          test: { dependsOn: ["^build"] },
        },
        pkgMap
      );
      expect(audits.some((a) => a.dep === "@lionlang/repl")).toBe(false);
      expect(audits).toHaveLength(3);
      const flagged = audits.filter((a) => !a.covered).map((a) => a.dep);
      expect(flagged).toEqual(useCaretBuild ? [] : [omittedDep]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "live workspace discovery identifies @lionlang/core, @lionlang/rex, and @lionlang/ui as dist-exporting deps of @lionlang/cli",
    {
      dep: depSetArb,
    },
    ({ dep }) => {
      const liveMap = collectWorkspacePackageDeps(REPOSITORY);
      const cli = liveMap.get("@lionlang/cli");
      expect(cli).toBeDefined();
      expect(cli?.internalDeps).toContain(dep);
      expect(liveMap.get(dep)?.hasDistExports).toBe(true);
      expect(liveMap.get("@lionlang/repl")?.hasDistExports).toBe(false);
    },
    { arbitrary: { runs: 9 } }
  );
});
