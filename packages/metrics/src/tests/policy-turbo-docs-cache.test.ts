import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditTurboDocsTask,
  collectTurboDocsCacheAtoms,
} from "../policy/turbo-docs-cache.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

const emptyFacts = (): RepoFacts => ({
  arityEntries: [],
  coreExports: [],
  coreModules: [],
  fileImports: [],
  sourceFiles: [],
  stdlibFns: [],
  versionSources: [],
  workspaceDeps: [],
  workspacePkgs: [
    {
      dir: "packages/core",
      isPublic: true,
      name: "@lionlang/core",
      version: "0.25.0",
    },
  ],
});

describe("turbo-docs-cache modular policy invariant", () => {
  it.prop(
    "auditTurboDocsTask flags missing docs-model or history/releases inputs iff task caches docs outputs",
    {
      cache: Schema.Boolean,
      cachesDocs: Schema.Boolean,
      hasDocsModel: Schema.Boolean,
      hasReleases: Schema.Boolean,
    },
    ({ cache, cachesDocs, hasDocsModel, hasReleases }) => {
      const inputs = ["$TURBO_DEFAULT$"];
      if (hasDocsModel) {
        inputs.push("../../docs-model/**");
      }
      if (hasReleases) {
        inputs.push("../../history/releases/**");
      }
      const outputs = cachesDocs
        ? ["../../docs/docs.html", "../../docs/llms-full.txt"]
        : ["dist/**"];
      const rec = auditTurboDocsTask("@lionlang/site-runtime#build", {
        cache,
        inputs,
        outputs,
      });
      expect(rec.cachesDocsOutput).toBe(cachesDocs);
      expect(rec.cacheEnabled).toBe(cache);
      expect(rec.hasDocsModelInput).toBe(hasDocsModel);
      expect(rec.hasHistoryReleasesInput).toBe(hasReleases);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Datalog invariant fires turbo-docs-cache-missing-input iff a cached docs task omits docs-model/** or history/releases/**",
    {
      cache: Schema.Boolean,
      hasDocsModel: Schema.Boolean,
      hasReleases: Schema.Boolean,
    },
    ({ cache, hasDocsModel, hasReleases }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-turbo-docs-cache-"));
        try {
          const inputs = ["$TURBO_DEFAULT$"];
          if (hasDocsModel) {
            inputs.push("../../docs-model/**");
          }
          if (hasReleases) {
            inputs.push("../../history/releases/**");
          }
          writeFileSync(
            join(root, "turbo.json"),
            JSON.stringify(
              {
                tasks: {
                  "@lionlang/site-runtime#build": {
                    cache,
                    inputs,
                    outputs: [
                      "../../docs/docs.html",
                      "../../docs/llms-full.txt",
                    ],
                  },
                },
              },
              null,
              2
            )
          );
          const extraAtoms = collectTurboDocsCacheAtoms(root);
          expect(extraAtoms.length).toBe(1);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms,
          });
          const turboViolations = report.violations.filter(
            (v) => v.kind === "turbo-docs-cache-missing-input"
          );
          const shouldFail = cache && !(hasDocsModel && hasReleases);
          expect(turboViolations.length > 0).toBe(shouldFail);
          for (const v of turboViolations) {
            const hint = formatPolicyHint(v);
            expect(hint).toBeDefined();
            expect((hint ?? "").includes("docs-model")).toBe(true);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "live repository passes turbo-docs-cache policy with zero violations",
    { _tick: Schema.Literal(1) },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const extraAtoms = collectTurboDocsCacheAtoms(REPOSITORY);
        expect(extraAtoms.length).toBeGreaterThan(0);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms,
        });
        const turboViolations = report.violations.filter(
          (v) => v.kind === "turbo-docs-cache-missing-input"
        );
        expect(turboViolations).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );
});
