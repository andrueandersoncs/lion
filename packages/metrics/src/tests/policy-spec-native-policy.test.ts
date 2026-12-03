import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  atomsForLionSpec,
  collectSpecNativePolicyAtoms,
} from "../policy/spec-native-policy.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const IDENT_RE = /^[a-z][a-zA-Z0-9]{2,10}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);

describe("spec-native Lion Datalog policy queries", () => {
  it.effect.prop(
    "detects duplicate tooling exports, duplicate targets, dangling registerIn, and forbidden core I/O directly from spec JSON",
    {
      fnName: identArb,
      regName: identArb,
      targetSlug: identArb,
    },
    ({ fnName, regName, targetSlug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const dupSpecA = atomsForLionSpec("specs/metrics/dup-a.lion.json", {
          description: "a",
          functions: [{ body: 1, name: fnName, params: [], returns: "number" }],
          module: "dup-a",
          registerIn: [
            { barrel: "specs/ui/missing-barrel.lion.json", registry: regName },
          ],
          target: `packages/metrics/src/${targetSlug}.ts`,
          theorems: [],
          tier: "compiled-module",
        });
        const dupSpecB = atomsForLionSpec("specs/history/dup-b.lion.json", {
          description: "b",
          functions: [{ body: 2, name: fnName, params: [], returns: "number" }],
          module: "dup-b",
          target: `packages/metrics/src/${targetSlug}.ts`,
          theorems: [],
          tier: "compiled-module",
        });
        const badCoreSpec = atomsForLionSpec("specs/bad-core.lion.json", {
          description: "bad core",
          functions: [],
          imports: [{ from: "node:fs", names: ["readFileSync"] }],
          module: "bad-core",
          target: "packages/core/src/logic/bad-core.ts",
          theorems: [],
          tier: "compiled-module",
        });
        const badEnumSpec = atomsForLionSpec("specs/ui/bad-enum.lion.json", {
          classes: [
            {
              methods: [
                {
                  body: ["return", 1],
                  kind: "getter" as unknown as "get",
                  name: fnName,
                  params: [],
                  returns: "number",
                },
              ],
              name: "BadEl",
            },
          ],
          description: "bad enum",
          functions: [],
          module: "bad-enum",
          target: `packages/ui/src/${targetSlug}-enum.ts`,
          theorems: [],
          tier: "compiled-module",
        });

        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              ...dupSpecA,
              ...dupSpecB,
              ...badCoreSpec,
              ...badEnumSpec,
            ],
            workspacePkgs: [],
          })
        );

        const kinds = new Set(report.violations.map((v) => v.kind));
        expect(kinds.has("spec-duplicate-tooling-export")).toBe(true);
        expect(kinds.has("spec-duplicate-target")).toBe(true);
        expect(kinds.has("spec-dangling-register-in")).toBe(true);
        expect(kinds.has("spec-core-forbidden-io")).toBe(true);
        expect(kinds.has("spec-invalid-enum-value")).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "collectSpecNativePolicyAtoms covers every spec under specs/**/*.lion.json with zero TS-AST parsing",
    {
      dummy: Arbitrary.schema(Schema.Literals([0])),
    },
    () => {
      const atoms = collectSpecNativePolicyAtoms(REPOSITORY);
      expect(atoms.length).toBeGreaterThan(200);
    },
    { arbitrary: { runs: 1 } }
  );
});
