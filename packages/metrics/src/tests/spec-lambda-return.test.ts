import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  collectSpecLambdaReturnAtoms,
  findLambdaIfMissingReturns,
} from "../policy/spec-lambda-return.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,12}$/))
);

describe("spec-lambda-return modular policy invariant", () => {
  it.prop(
    "detects bare value-level 4-arg if inside lambda/ts/async-lambda and accepts explicit return or cond",
    {
      fallback: identArb,
      key: identArb,
    },
    ({ fallback, key }) => {
      const badSync = [
        "lambda",
        [["k", "string"]],
        ["if", ["=", "k", ["quote", key]], ["quote", key], ["quote", fallback]],
      ];
      expect(findLambdaIfMissingReturns(badSync).length).toBe(1);

      const badAsync = [
        "ts/async-lambda",
        [["k", "string"]],
        ["if", ["=", "k", ["quote", key]], ["quote", key], ["array/make"]],
      ];
      expect(findLambdaIfMissingReturns(badAsync).length).toBe(1);

      const goodBlock = [
        "lambda",
        [["k", "string"]],
        [
          "block",
          [
            "if",
            ["=", "k", ["quote", key]],
            ["return", ["quote", key]],
            ["return", ["quote", fallback]],
          ],
        ],
      ];
      expect(findLambdaIfMissingReturns(goodBlock).length).toBe(0);

      const goodCond = [
        "lambda",
        [["k", "string"]],
        [
          "cond",
          [
            ["=", "k", ["quote", key]],
            ["quote", key],
          ],
          ["else", ["quote", fallback]],
        ],
      ];
      expect(findLambdaIfMissingReturns(goodCond).length).toBe(0);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "delegates spec discovery to listSpecFilesRecursive (sorted POSIX order across sibling dirs, skips dotfiles/dotdirs, tolerates invalid JSON and missing specs/)",
    {
      dirA: identArb,
      dirB: identArb,
      sym: identArb,
    },
    ({ dirA, dirB, sym }) => {
      const emptyRoot = mkdtempSync(join(tmpdir(), "lion-lambda-ret-empty-"));
      try {
        expect(collectSpecLambdaReturnAtoms(emptyRoot)).toEqual([]);
      } finally {
        rmSync(emptyRoot, { force: true, recursive: true });
      }

      const root = mkdtempSync(join(tmpdir(), "lion-spec-walk-lambda-ret-"));
      try {
        const makeDirtySpec = (name: string) =>
          JSON.stringify({
            functions: [
              {
                body: [
                  "lambda",
                  [["k", "string"]],
                  [
                    "if",
                    ["=", "k", ["quote", name]],
                    ["quote", name],
                    ["quote", "fallback"],
                  ],
                ],
                name: "entry",
                params: [],
              },
            ],
          });

        const firstDir = `a_${dirA}`;
        const secondDir = `z_${dirB}`;
        mkdirSync(join(root, "specs", secondDir), { recursive: true });
        mkdirSync(join(root, "specs", firstDir), { recursive: true });
        mkdirSync(join(root, "specs", ".hidden"), { recursive: true });

        writeFileSync(
          join(root, "specs", secondDir, `z_${sym}.lion.json`),
          makeDirtySpec(`z_${sym}`)
        );
        writeFileSync(
          join(root, "specs", firstDir, `a_${sym}.lion.json`),
          makeDirtySpec(`a_${sym}`)
        );
        writeFileSync(
          join(root, "specs", ".hidden", `${sym}.lion.json`),
          makeDirtySpec(`hidden_${sym}`)
        );
        writeFileSync(
          join(root, "specs", `.dot_${sym}.lion.json`),
          makeDirtySpec(`dot_${sym}`)
        );
        writeFileSync(
          join(root, "specs", firstDir, "broken.lion.json"),
          "{not valid json"
        );
        writeFileSync(
          join(root, "specs", firstDir, "notes.json"),
          makeDirtySpec("ignored_non_spec")
        );

        const discovered = listSpecFilesRecursive(root).map((abs) =>
          relative(root, abs).replaceAll("\\", "/")
        );
        const expectedRefs = discovered.filter(
          (rel) => !rel.endsWith("broken.lion.json")
        );
        const atoms = collectSpecLambdaReturnAtoms(root) as readonly [
          string,
          readonly [string, string],
          readonly [string, string],
        ][];
        const refs = atoms.map((atom) => atom[1][1]);
        expect(refs).toEqual(expectedRefs);
        expect(refs.some((ref) => ref.includes("/."))).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );
});
