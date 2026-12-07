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

  it.effect.prop(
    "scans spec-generated files and root CLIs while allowlisting only explicit Stage-0 bootstrap pairs",
    {
      rawFnName: fnNameArb,
      caseKind: Arbitrary.schema(
        Schema.Literals([
          "generated-duplicate",
          "root-cli-duplicate",
          "bootstrap-pair-allowed",
          "bootstrap-third-copy-flagged",
        ])
      ),
    },
    ({ rawFnName, caseKind }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-dup-gen-"));
        try {
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
          mkdirSync(join(root, "packages/history/src"), { recursive: true });

          if (caseKind === "generated-duplicate") {
            const genSrc = [
              "// Generated from specs/metrics/foo.lion.json by `bun run extract`. Do not edit by hand.",
              `export const ${rawFnName} = (x: number): number => x + 1;`,
            ].join("\n");
            writeFileSync(join(root, "packages/metrics/src/a.ts"), genSrc);
            writeFileSync(join(root, "packages/history/src/b.ts"), genSrc);
          } else if (caseKind === "root-cli-duplicate") {
            const src = `export const ${rawFnName} = (x: number): number => x + 1;\n`;
            writeFileSync(join(root, "packages/metrics/cli-tool.ts"), src);
            writeFileSync(join(root, "packages/metrics/src/helper.ts"), src);
          } else {
            const bootSrc =
              "export const isBootstrapTargetPath = (p: string): boolean => p.startsWith('packages/');\n";
            writeFileSync(join(root, "packages/metrics/extract.ts"), bootSrc);
            writeFileSync(
              join(root, "packages/metrics/src/extract-bootstrap-kernel.ts"),
              bootSrc
            );
            if (caseKind === "bootstrap-third-copy-flagged") {
              writeFileSync(
                join(root, "packages/history/src/extra-copy.ts"),
                bootSrc
              );
            }
          }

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

          if (caseKind === "bootstrap-pair-allowed") {
            expect(violations).toEqual([]);
          } else {
            expect(violations.length).toBeGreaterThan(0);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 16 } }
  );
});
