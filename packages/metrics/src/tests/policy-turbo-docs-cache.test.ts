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
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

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
          (v) =>
            v.kind === "turbo-docs-cache-missing-input" ||
            v.kind === "turbo-artifact-cache-missing-input" ||
            v.kind === "turbo-artifact-cache-missing-output"
        );
        expect(turboViolations).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "Datalog invariant fires turbo-artifact-cache-missing-input iff a cached docs/artifacts task omits examples, invariants, spec-targets, research, or specs inputs",
    {
      cache: Schema.Boolean,
      hasExamples: Schema.Boolean,
      hasInvariants: Schema.Boolean,
      hasResearch: Schema.Boolean,
      hasSpecTargets: Schema.Boolean,
      hasSpecs: Schema.Boolean,
    },
    ({
      cache,
      hasExamples,
      hasInvariants,
      hasResearch,
      hasSpecTargets,
      hasSpecs,
    }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-turbo-art-cache-"));
        try {
          const inputs = [
            "$TURBO_DEFAULT$",
            "../../docs-model/**",
            "../../history/releases/**",
          ];
          if (hasExamples) {
            inputs.push("../../packages/examples/**");
          }
          if (hasInvariants) {
            inputs.push("../../policy/invariants/**");
          }
          if (hasSpecTargets) {
            inputs.push("../../policy/spec-targets.json");
          }
          if (hasResearch) {
            inputs.push("../../research/**");
          }
          if (hasSpecs) {
            inputs.push("../../specs/**");
          }
          writeFileSync(
            join(root, "turbo.json"),
            JSON.stringify({
              tasks: {
                "@lionlang/site-runtime#build": {
                  cache,
                  inputs,
                  outputs: [
                    "../../docs/docs.html",
                    "../../docs/playground.html",
                    "../../docs/research.html",
                    "../../docs/view.html",
                    "../../docs/artifacts/**",
                    "../../packages/examples/capability-atlas.json",
                  ],
                },
              },
            })
          );
          const extraAtoms = collectTurboDocsCacheAtoms(root);
          expect(extraAtoms.length).toBe(3);
          const taskAtom = extraAtoms.find(
            (a) => Array.isArray(a) && a[0] === "turbo_artifact_cache_task"
          ) as readonly unknown[] | undefined;
          const ioAtom = extraAtoms.find(
            (a) => Array.isArray(a) && a[0] === "turbo_artifact_cache_io"
          ) as readonly unknown[] | undefined;
          expect(taskAtom?.length).toBe(8);
          expect(ioAtom?.length).toBe(9);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms,
          });
          const artViolations = report.violations.filter(
            (v) => v.kind === "turbo-artifact-cache-missing-input"
          );
          const shouldFail =
            cache &&
            !(
              hasExamples &&
              hasInvariants &&
              hasResearch &&
              hasSpecs &&
              hasSpecTargets
            );
          expect(artViolations.length > 0).toBe(shouldFail);
          for (const v of artViolations) {
            expect(formatPolicyHint(v) ?? "").toContain(
              "policy/spec-targets.json"
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "Datalog invariant fires turbo-artifact-cache-missing-output iff a cached docs/artifacts task omits playground.html, research.html, view.html, or capability-atlas.json outputs",
    {
      cache: Schema.Boolean,
      hasCapabilityAtlasJson: Schema.Boolean,
      hasPlayground: Schema.Boolean,
      hasResearch: Schema.Boolean,
      hasView: Schema.Boolean,
    },
    ({ cache, hasCapabilityAtlasJson, hasPlayground, hasResearch, hasView }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-turbo-art-out-"));
        try {
          const outputs = ["../../docs/docs.html", "../../docs/artifacts/**"];
          if (hasPlayground) {
            outputs.push("../../docs/playground.html");
          }
          if (hasResearch) {
            outputs.push("../../docs/research.html");
          }
          if (hasView) {
            outputs.push("../../docs/view.html");
          }
          if (hasCapabilityAtlasJson) {
            outputs.push("../../packages/examples/capability-atlas.json");
          }
          writeFileSync(
            join(root, "turbo.json"),
            JSON.stringify({
              tasks: {
                "@lionlang/site-runtime#build": {
                  cache,
                  inputs: [
                    "$TURBO_DEFAULT$",
                    "../../docs-model/**",
                    "../../history/releases/**",
                    "../../packages/examples/**",
                    "../../policy/invariants/**",
                    "../../policy/spec-targets.json",
                    "../../research/**",
                    "../../specs/**",
                  ],
                  outputs,
                },
              },
            })
          );
          const extraAtoms = collectTurboDocsCacheAtoms(root);
          expect(extraAtoms.length).toBe(3);
          const taskAtom = extraAtoms.find(
            (a) => Array.isArray(a) && a[0] === "turbo_artifact_cache_task"
          ) as readonly unknown[] | undefined;
          const ioAtom = extraAtoms.find(
            (a) => Array.isArray(a) && a[0] === "turbo_artifact_cache_io"
          ) as readonly unknown[] | undefined;
          expect(taskAtom?.length).toBe(8);
          expect(ioAtom?.length).toBe(9);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms,
          });
          const outViolations = report.violations.filter(
            (v) => v.kind === "turbo-artifact-cache-missing-output"
          );
          const shouldFail =
            cache &&
            !(
              hasPlayground &&
              hasResearch &&
              hasView &&
              hasCapabilityAtlasJson
            );
          expect(outViolations.length > 0).toBe(shouldFail);
          for (const v of outViolations) {
            expect(formatPolicyHint(v) ?? "").toContain(
              "packages/examples/capability-atlas.json"
            );
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
