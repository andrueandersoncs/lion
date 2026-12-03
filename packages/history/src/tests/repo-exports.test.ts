/**
 * Property-based tests for `extractTsExports` and the `repo/exports` history
 * probe builtin (including cache fingerprinting via `REPO_FILE_OPS`).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { probeFingerprint } from "../cache.ts";
import { observe, type Probe, probeEnvironment } from "../probes.ts";
import { extractTsExports, REPO_FILE_OPS, REPO_PATH_OPS } from "../repo.ts";

const IDENT_RE = /^[a-z][a-zA-Z0-9]{1,10}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);

describe("export-aware repo/exports probe builtin", () => {
  it.prop(
    "extractTsExports extracts sorted unique public exports while ignoring private bindings and formatting",
    {
      aliasName: identArb,
      constName: identArb,
      fnName: identArb,
      localName: identArb,
      typeName: identArb,
    },
    ({ aliasName, constName, fnName, localName, typeName }) => {
      const pubConst = `c_${constName}`;
      const pubFn = `f_${fnName}`;
      const pubType = `T_${typeName}`;
      const pubAlias = `a_${aliasName}`;
      const priv = `priv_${localName}`;

      const source = [
        "// export const fakeCommented = 1;",
        "/* export function fakeBlock() {} */",
        'const fakeStr = "export const fakeInString = 1;";',
        `const ${priv} = { ${pubConst}: 1 };`,
        `export const { ${pubConst} } = ${priv};`,
        `export async function ${pubFn}() { return fakeStr; }`,
        `export interface ${pubType} { readonly ok: boolean; }`,
        "export {",
        `  ${priv} as ${pubAlias}, // comment`,
        `  type ${pubType},`,
        "};",
      ].join("\n");

      const exportsList = extractTsExports(source);
      const expected = [pubConst, pubFn, pubType, pubAlias].sort();
      expect(exportsList).toEqual(expected);
      expect(exportsList).not.toContain(priv);
      expect(exportsList).not.toContain("fakeCommented");
      expect(exportsList).not.toContain("fakeBlock");
      expect(exportsList).not.toContain("fakeInString");
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "repo/exports evaluates in Lion probes and invalidates probeFingerprint when the inspected file changes",
    {
      nameA: identArb,
      nameB: identArb,
    },
    ({ nameA, nameB }) =>
      Effect.gen(function* () {
        expect(REPO_FILE_OPS).toContain("repo/exports");
        expect(REPO_PATH_OPS).toContain("repo/exports");

        const root = mkdtempSync(join(tmpdir(), "lion-repo-exports-"));
        try {
          const relPath = "mod.ts";
          const expA = `alpha_${nameA}`;
          const expB = `beta_${nameB}`;
          writeFileSync(join(root, relPath), `export const ${expA} = 1;\n`);

          const probe: Probe = {
            area: "record",
            case: "check-exports",
            program: [
              "begin",
              ["define", "ex", ["repo/exports", relPath]],
              [
                "cond",
                [
                  ["array/includes?", "ex", expA],
                  ["quote", "present"],
                ],
                ["else", ["quote", "missing"]],
              ],
            ],
          };

          const fpBefore = probeFingerprint(root, probe, new Map());
          expect(fpBefore).toBeDefined();

          const env = probeEnvironment(root);
          const obsBefore = yield* observe(probe, env);
          expect(obsBefore.is).toBe("present");

          writeFileSync(join(root, relPath), `export const ${expB} = 2;\n`);
          const fpAfter = probeFingerprint(root, probe, new Map());
          expect(fpAfter).toBeDefined();
          expect(fpAfter).not.toBe(fpBefore);

          const obsAfter = yield* observe(probe, env);
          expect(obsAfter.is).toBe("missing");
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );
});
