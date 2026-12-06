import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  matchesRepositoryScope,
  pick,
  READS_SCOPE_MAP,
  type ReachMap,
} from "../affected.ts";
import { load } from "../lion.ts";
import { isCapabilityAtlasTriggerPath } from "../regen.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { element, word } from "./generators.ts";

const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

describe("build-artifacts.ts --check capability-atlas reads_scope coverage", () => {
  it.effect.prop(
    "pick build-artifacts.ts --check for every capability-atlas source path (specs, policy/spec-targets.json, policy/invariants, cli/core/ui/site-runtime/examples/artifacts) and skip unrelated policy or research files",
    {
      pkg: element(["core", "cli", "metrics", "site-runtime", "ui"]),
      slug: word,
    },
    ({ pkg, slug }) =>
      Effect.gen(function* () {
        const artifactsCheck =
          "packages/site-runtime: bun run build-artifacts.ts --check";
        const atlasSources = [
          `specs/${slug}.lion.json`,
          `specs/${pkg}/${slug}.lion.json`,
          "policy/spec-targets.json",
          `policy/invariants/${slug}.json`,
          "packages/cli/src/index.ts",
          `packages/core/src/${slug}.ts`,
          `packages/ui/src/${slug}.ts`,
          "packages/site-runtime/src/site-catalog.ts",
          "packages/examples/capability-atlas.json",
          "docs/artifacts/capability-atlas.html",
        ];
        const unrelatedFiles = [
          "policy/repo-invariants.json",
          `policy/friction/${slug}.json`,
          `research/runs/${slug}/report.md`,
          `packages/metrics/src/${slug}.ts`,
        ];

        const declaredScopes = READS_SCOPE_MAP.get(artifactsCheck) ?? [];
        expect(declaredScopes).toContain("specs");
        expect(declaredScopes).toContain("policy/spec-targets.json");
        expect(declaredScopes).toContain("policy/invariants");
        expect(declaredScopes).toContain("packages/cli/src/index.ts");

        for (const sourcePath of atlasSources) {
          expect(isCapabilityAtlasTriggerPath(sourcePath)).toBe(true);
          expect(
            declaredScopes.some((scope) =>
              matchesRepositoryScope(sourcePath, scope)
            )
          ).toBe(true);
        }
        for (const unrelated of unrelatedFiles) {
          expect(isCapabilityAtlasTriggerPath(unrelated)).toBe(false);
          expect(
            declaredScopes.some((scope) =>
              matchesRepositoryScope(unrelated, scope)
            )
          ).toBe(false);
        }

        const m: ReachMap = {
          commit: "c0",
          tests: [
            {
              package: "packages/site-runtime",
              packages: [],
              reaches: [],
              repository: true,
              seconds: 5,
              test: artifactsCheck,
            },
          ],
        };
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          m,
          [
            ...atlasSources.map((file, idx) => ({
              files: [file],
              id: `atlas-${idx}`,
            })),
            ...unrelatedFiles.map((file, idx) => ({
              files: [file],
              id: `unrelated-${idx}`,
            })),
          ],
          []
        );
        for (let idx = 0; idx < atlasSources.length; idx += 1) {
          expect(got.tests[`atlas-${idx}`] ?? []).toContain(artifactsCheck);
        }
        for (let idx = 0; idx < unrelatedFiles.length; idx += 1) {
          expect(got.tests[`unrelated-${idx}`] ?? []).toEqual([]);
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
