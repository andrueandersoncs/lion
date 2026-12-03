import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  collectNonDelegatingToolingExports,
  duplicateToolingExportsExtension,
  extractNonDelegatingExportedFunctions,
} from "../policy/duplicate-tooling-exports.ts";
import { REPOSITORY } from "../sources.ts";

const fnNameArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(4),
    Schema.isMaxLength(16),
    Schema.isPattern(/^[a-z][a-zA-Z0-9]*$/)
  )
);

describe("duplicate-tooling-exports modular Lion policy extension", () => {
  it.effect.prop(
    "flags duplicate non-delegating exported functions across tooling modules via Lion Datalog while permitting thin forwarding shims and allowed_shared_tooling_export",
    {
      mode: Arbitrary.schema(
        Schema.Literals([
          "duplicate-real-defs",
          "thin-arrow-delegation",
          "thin-alias-delegation",
          "allowed-shared",
        ])
      ),
      rawFnName: fnNameArb,
    },
    ({ mode, rawFnName }) =>
      Effect.gen(function* () {
        const fnName = mode === "allowed-shared" ? "programOf" : rawFnName;
        const root = mkdtempSync(join(tmpdir(), "lion-dup-export-"));
        try {
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
          mkdirSync(join(root, "packages/history/src"), { recursive: true });

          const canonicalSrc = `export const ${fnName} = (x: number): number => x + 1;\n`;
          let secondSrc: string;
          if (mode === "duplicate-real-defs" || mode === "allowed-shared") {
            secondSrc = `export function ${fnName}(x: number): number { return x + 2; }\n`;
          } else if (mode === "thin-arrow-delegation") {
            secondSrc = [
              `import { ${fnName} as impl } from "../../metrics/src/a.ts";`,
              `export const ${fnName} = (x: number): number => impl(x);`,
            ].join("\n");
          } else {
            secondSrc = [
              `import { ${fnName} as impl } from "../../metrics/src/a.ts";`,
              `export const ${fnName} = impl;`,
            ].join("\n");
          }

          writeFileSync(join(root, "packages/metrics/src/a.ts"), canonicalSrc);
          writeFileSync(join(root, "packages/history/src/b.ts"), secondSrc);

          expect(extractNonDelegatingExportedFunctions(canonicalSrc)).toEqual([
            fnName,
          ]);
          const secondExtracted =
            extractNonDelegatingExportedFunctions(secondSrc);
          expect(secondExtracted).toEqual(
            mode === "duplicate-real-defs" || mode === "allowed-shared"
              ? [fnName]
              : []
          );

          const defs = collectNonDelegatingToolingExports(root);
          expect(defs.some((d) => d.file === "packages/metrics/src/a.ts")).toBe(
            true
          );

          const atoms = duplicateToolingExportsExtension.collectAtoms(root, []);
          const invariantProgram = JSON.parse(
            readFileSync(
              join(
                REPOSITORY,
                "policy/invariants/duplicate-tooling-exports.json"
              ),
              "utf8"
            )
          ) as unknown[];
          const db = new LogicDatabase();
          yield* run(
            [
              "begin",
              [
                "relation",
                "policy_hint",
                ["kind", "template"],
                { key: ["kind"] },
              ],
              [
                "relation",
                "policy_violation",
                ["kind", "subject", "detail"],
                { key: ["kind", "subject", "detail"] },
              ],
              ...invariantProgram.slice(1),
              ...(atoms.length === 0 ? [] : [["fact", ...atoms]]),
            ] as never,
            stdlib,
            { database: db }
          );
          const violations = (yield* run(
            [
              "query",
              [
                "policy_violation",
                "duplicate-tooling-export",
                "?sym",
                "?detail",
              ],
            ] as never,
            stdlib,
            { database: db }
          )) as readonly { readonly detail: string; readonly sym: string }[];

          if (mode === "duplicate-real-defs") {
            expect(violations).toEqual([
              {
                detail:
                  "packages/history/src/b.ts vs packages/metrics/src/a.ts",
                sym: fnName,
              },
            ]);
          } else {
            expect(violations).toEqual([]);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 24 } }
  );

  it("ignores generated specs/*.lion.json compiler outputs", () => {
    const generated = [
      "// Generated from specs/lion-compiler.lion.json — DO NOT EDIT.",
      "export const compileExpr = (x: unknown) => x;",
    ].join("\n");
    expect(extractNonDelegatingExportedFunctions(generated)).toEqual([]);
  });
});
