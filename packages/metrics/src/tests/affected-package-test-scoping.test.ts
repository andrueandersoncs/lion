/**
 * Property-based tests verifying that package test files (`*.test.ts`,
 * `*.test.tsx`, `/tests/`) never trigger downstream `reaches_package`
 * propagation in `affected.json` while production package files still do.
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { isPackageTestFile, pick, type ReachMap } from "../affected.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { element, word } from "./generators.ts";

const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));
const booleanArb = Arbitrary.schema(Schema.Boolean);

describe("affected package test file blast-radius scoping", () => {
  it.effect.prop(
    "package test files (*.test.ts, *.test.tsx, /tests/) never trigger downstream reaches_package tests while production package files still do",
    {
      ext: element([".test.ts", ".test.tsx", ".ts"] as const),
      inTestsDir: booleanArb,
      stem: word,
    },
    ({ ext, inTestsDir, stem }) =>
      Effect.gen(function* () {
        const changedFile = inTestsDir
          ? `packages/core/src/logic/tests/${stem}${ext}`
          : `packages/core/src/logic/${stem}${ext}`;
        const expectedIsTest = inTestsDir || ext !== ".ts";
        expect(isPackageTestFile(changedFile)).toBe(expectedIsTest);

        const ownTest = "packages/core/src/logic/tests/own.test.ts";
        const downstreamTest = "packages/ui/src/tests/downstream.test.ts";
        const testMap: ReachMap = {
          commit: "c0",
          tests: [
            {
              package: "packages/core",
              packages: [],
              reaches: [ownTest, changedFile],
              repository: false,
              seconds: 1,
              test: ownTest,
            },
            {
              package: "packages/ui",
              packages: ["packages/core"],
              reaches: [downstreamTest],
              repository: false,
              seconds: 1,
              test: downstreamTest,
            },
          ],
        };
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          testMap,
          [{ files: [changedFile], id: "edit" }],
          []
        );
        const picked = got.tests.edit ?? [];
        expect(picked).toContain(ownTest);
        expect(picked.includes(downstreamTest)).toBe(!expectedIsTest);
      }),
    { arbitrary: { runs: 30 } }
  );
});
