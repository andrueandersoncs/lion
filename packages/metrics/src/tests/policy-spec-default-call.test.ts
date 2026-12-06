/**
 * Property-based tests for the modular `spec-default-call` policy extension
 * (`packages/metrics/src/policy/spec-default-call.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectSpecStringifiedDefaultCalls,
  findSpecStringifiedDefaultCalls,
  specDefaultCallExtension,
} from "../policy/spec-default-call.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { emptyFacts, identArb } from "./policy-test-helpers.ts";

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension: spec-default-call", () => {
  it.effect.prop(
    "flags spec-stringified-default-call iff a parameter default is an unquoted call-like string such as fn()",
    {
      callee: identArb,
      inLambda: Schema.Boolean,
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"])
      ),
      mode: Arbitrary.schema(
        Schema.Literals([
          "bare-call-str",
          "call-array",
          "quoted-str",
          "plain-str",
        ])
      ),
      paramName: identArb,
    },
    ({ callee, inLambda, lambdaHead, mode, paramName }) =>
      Effect.gen(function* () {
        const defaultExprByMode: Record<typeof mode, unknown> = {
          "bare-call-str": `${callee}()`,
          "call-array": [callee],
          "plain-str": callee,
          "quoted-str": ["quote", `${callee}()`],
        };
        const defaultExpr = defaultExprByMode[mode];
        const paramTuple = [paramName, "string", defaultExpr];
        const spec = inLambda
          ? {
              functions: [
                {
                  body: [lambdaHead, [paramTuple], paramName],
                  name: "wrapper",
                  params: [],
                },
              ],
            }
          : {
              functions: [
                {
                  body: paramName,
                  name: "direct",
                  params: [paramTuple],
                },
              ],
            };

        const expectedFlag = mode === "bare-call-str";
        const findings = findSpecStringifiedDefaultCalls(spec);
        expect(findings.length > 0).toBe(expectedFlag);

        const root = mkdtempSync(join(tmpdir(), "lion-spec-default-call-"));
        try {
          mkdirSync(join(root, "specs/agent"), { recursive: true });
          writeFileSync(
            join(root, `specs/agent/${callee}.lion.json`),
            JSON.stringify(spec)
          );
          const records = collectSpecStringifiedDefaultCalls(root);
          expect(records.length > 0).toBe(expectedFlag);

          const lion = yield* load(join(REPOSITORY, CORE));
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: specDefaultCallExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) => v.kind === "spec-stringified-default-call"
          );
          expect(hit !== undefined).toBe(expectedFlag);
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("Lion call array");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "skips destr parameter tuples (entry[0] === 'destr') without false positives while still flagging sibling bare call defaults across functions, methods, and all lambda heads",
    {
      callee: identArb,
      container: Arbitrary.schema(
        Schema.Literals(["constant", "function", "method"])
      ),
      hasSiblingCallDefault: Schema.Boolean,
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"])
      ),
      paramName: identArb,
      useLambda: Schema.Boolean,
    },
    ({
      callee,
      container,
      hasSiblingCallDefault,
      lambdaHead,
      paramName,
      useLambda,
    }) => {
      const safeParam = paramName === "destr" ? `${paramName}_p` : paramName;
      const destrWithCallLikeSlot = [
        "destr",
        `{ ${safeParam} }`,
        `${callee}()`,
      ];
      const destrWithNamesArray = ["destr", `{ ${safeParam} }`, [safeParam]];
      const params: unknown[] = [destrWithCallLikeSlot, destrWithNamesArray];
      if (hasSiblingCallDefault) {
        params.push([safeParam, "string", `${callee}()`]);
      }

      const lambdaExpr = [lambdaHead, params, safeParam];
      let spec: Record<string, unknown>;
      if (container === "constant") {
        spec = {
          constants: [{ name: "genConst", value: lambdaExpr }],
        };
      } else if (container === "method") {
        spec = {
          classes: [
            {
              methods: [
                useLambda
                  ? { body: lambdaExpr, name: "run", params: [] }
                  : { body: safeParam, name: "run", params },
              ],
              name: "Runner",
            },
          ],
        };
      } else {
        spec = {
          functions: [
            useLambda
              ? { body: lambdaExpr, name: "wrapper", params: [] }
              : { body: safeParam, name: "direct", params },
          ],
        };
      }

      const findings = findSpecStringifiedDefaultCalls(spec);
      if (hasSiblingCallDefault) {
        expect(findings).toHaveLength(1);
        expect(findings[0]?.paramName).toBe(safeParam);
        expect(findings[0]?.defaultExpr).toBe(`${callee}()`);
        expect(findings[0]?.at.endsWith("/2")).toBe(true);
      } else {
        expect(findings).toEqual([]);
      }
    },
    { arbitrary: { runs: 24 } }
  );

  it.prop(
    "scans ts/gen lambdas alongside lambda, ts/async-lambda, and ts/fn across function bodies, class methods, constants, and nested lambdas while ignoring quoted forms",
    {
      callee: identArb,
      container: Arbitrary.schema(
        Schema.Literals(["constant", "function", "method", "nested-in-ts-gen"])
      ),
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"])
      ),
      mode: Arbitrary.schema(
        Schema.Literals([
          "bare-call-str",
          "call-array",
          "plain-str",
          "quoted-form",
          "quoted-str",
        ])
      ),
      paramName: identArb,
    },
    ({ callee, container, lambdaHead, mode, paramName }) => {
      const safeParam = paramName === "destr" ? `${paramName}_p` : paramName;
      const defaultExprByMode: Record<typeof mode, unknown> = {
        "bare-call-str": `${callee}()`,
        "call-array": [callee],
        "plain-str": callee,
        "quoted-form": `${callee}()`,
        "quoted-str": ["quote", `${callee}()`],
      };
      const defaultExpr = defaultExprByMode[mode];
      const innerLambda = [
        lambdaHead,
        [[safeParam, "string", defaultExpr]],
        safeParam,
      ];
      const expr =
        mode === "quoted-form" ? ["quote", innerLambda] : innerLambda;

      let spec: Record<string, unknown>;
      if (container === "constant") {
        spec = {
          constants: [{ name: "c", value: expr }],
        };
      } else if (container === "method") {
        spec = {
          classes: [
            {
              methods: [{ body: expr, name: "m", params: [] }],
              name: "C",
            },
          ],
        };
      } else if (container === "nested-in-ts-gen") {
        spec = {
          functions: [
            {
              body: ["ts/gen", [["destr", "{ x }", `${callee}()`]], expr],
              name: "outer",
              params: [],
            },
          ],
        };
      } else {
        spec = {
          functions: [{ body: expr, name: "f", params: [] }],
        };
      }

      const findings = findSpecStringifiedDefaultCalls(spec);
      const expectedFlag = mode === "bare-call-str";
      expect(findings.length > 0).toBe(expectedFlag);
      if (expectedFlag) {
        expect(findings).toHaveLength(1);
        expect(findings[0]?.paramName).toBe(safeParam);
        expect(findings[0]?.defaultExpr).toBe(`${callee}()`);
      }
    },
    { arbitrary: { runs: 24 } }
  );

  it.prop(
    "delegates spec discovery to listSpecFilesRecursive (sorted POSIX order across sibling dirs, skips dotfiles/dotdirs, tolerates invalid JSON and missing specs/)",
    {
      dirA: identArb,
      dirB: identArb,
      sym: identArb,
    },
    ({ dirA, dirB, sym }) => {
      const emptyRoot = mkdtempSync(join(tmpdir(), "lion-spec-def-empty-"));
      try {
        expect(collectSpecStringifiedDefaultCalls(emptyRoot)).toEqual([]);
      } finally {
        rmSync(emptyRoot, { force: true, recursive: true });
      }

      const root = mkdtempSync(join(tmpdir(), "lion-spec-walk-def-"));
      try {
        const makeDirtySpec = (name: string) =>
          JSON.stringify({
            functions: [
              {
                body: name,
                name: "entry",
                params: [[name, "string", `${name}()`]],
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
        const records = collectSpecStringifiedDefaultCalls(root);
        expect(records.map((r) => r.specRef)).toEqual(expectedRefs);
        expect(records.some((r) => r.specRef.includes("/."))).toBe(false);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "scans function/method/lambda param default expressions, class field initializers, and top-level statements via scanSpecNode without duplicates while ignoring quoted forms",
    {
      callee: identArb,
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"])
      ),
      location: Arbitrary.schema(
        Schema.Literals([
          "class-field-init",
          "class-field-unnamed-init",
          "fn-param-default",
          "lambda-param-default",
          "method-param-default",
          "top-level-statement",
        ])
      ),
      mode: Arbitrary.schema(
        Schema.Literals([
          "bare-call-str",
          "call-array",
          "plain-str",
          "quoted-form",
          "quoted-str",
        ])
      ),
      paramName: identArb,
      wrapInObject: Schema.Boolean,
    },
    ({ callee, lambdaHead, location, mode, paramName, wrapInObject }) => {
      const safeParam = paramName === "destr" ? `${paramName}_p` : paramName;
      const defaultExprByMode: Record<typeof mode, unknown> = {
        "bare-call-str": `${callee}()`,
        "call-array": [callee],
        "plain-str": callee,
        "quoted-form": `${callee}()`,
        "quoted-str": ["quote", `${callee}()`],
      };
      const innerLambda = [
        lambdaHead,
        [[safeParam, "string", defaultExprByMode[mode]]],
        safeParam,
      ];
      const baseExpr =
        mode === "quoted-form" ? ["quote", innerLambda] : innerLambda;
      const expr = wrapInObject ? { handler: baseExpr } : baseExpr;

      let spec: Record<string, unknown>;
      let expectedPrefix: string;
      if (location === "fn-param-default") {
        spec = {
          functions: [
            {
              body: "cb",
              name: "run",
              params: [["cb", "unknown", expr]],
            },
          ],
        };
        expectedPrefix = "functions/run/params/0/2/";
      } else if (location === "method-param-default") {
        spec = {
          classes: [
            {
              methods: [
                {
                  body: "cb",
                  name: "exec",
                  params: [["cb", "unknown", expr]],
                },
              ],
              name: "Runner",
            },
          ],
        };
        expectedPrefix = "classes/0/exec/params/0/2/";
      } else if (location === "lambda-param-default") {
        spec = {
          functions: [
            {
              body: ["lambda", [["cb", "unknown", expr]], "cb"],
              name: "outer",
              params: [],
            },
          ],
        };
        expectedPrefix = "functions/outer/body/1/0/2/";
      } else if (location === "class-field-init") {
        spec = {
          classes: [
            {
              fields: [
                { name: "uninit", type: "string" },
                { init: expr, name: "handler", type: "unknown" },
              ],
              name: "Box",
            },
          ],
        };
        expectedPrefix = "classes/0/fields/handler/init/";
      } else if (location === "class-field-unnamed-init") {
        spec = {
          classes: [
            {
              fields: [{ init: expr }],
              name: "AnonBox",
            },
          ],
        };
        expectedPrefix = "classes/0/fields/#0/init/";
      } else {
        spec = {
          statements: [["define", "boot", expr]],
        };
        expectedPrefix = "statements/0/2/";
      }

      const findings = findSpecStringifiedDefaultCalls(spec);
      const expectedFlag = mode === "bare-call-str";
      expect(findings.length > 0).toBe(expectedFlag);
      if (expectedFlag) {
        expect(findings).toHaveLength(1);
        expect(findings[0]?.paramName).toBe(safeParam);
        expect(findings[0]?.defaultExpr).toBe(`${callee}()`);
        expect(findings[0]?.at.startsWith(expectedPrefix)).toBe(true);
      }
    },
    { arbitrary: { runs: 48 } }
  );
});
