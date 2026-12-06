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
    ({ callee, inLambda, mode, paramName }) =>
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
                  body: ["lambda", [paramTuple], paramName],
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
});
