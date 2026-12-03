/**
 * Property-based tests for Lion's modular policy anti-monolith and
 * extension-registration policy gates (`policy/invariants/policy-modularity.json`).
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  countPolicyViolationRules,
  findRegisteredExtensionModules,
  listPolicyExtensionFiles,
  policyModularityExtension,
} from "../policy/policy-modularity.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,10}$/))
);
const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const emptyFacts = (): RepoFacts => ({
  arityEntries: [],
  coreExports: [],
  coreModules: [],
  fileImports: [],
  sourceFiles: [],
  stdlibFns: [],
  versionSources: [],
  workspaceDeps: [],
  workspacePkgs: [
    {
      dir: "packages/core",
      isPublic: true,
      name: "@lionlang/core",
      version: "0.23.0",
    },
  ],
});

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("modular policy extension registration & anti-monolith ceiling", () => {
  it.effect.prop(
    "findRegisteredExtensionModules parses value imports listed in POLICY_EXTENSIONS while ignoring type-only imports, comments, and unregistered modules, and Lion derives kernel-verified violations",
    {
      includeInArray: Schema.Boolean,
      modA: slugArb,
      modB: slugArb,
      monolithicCount: intBetween(50, 60),
      typeOnly: Schema.Boolean,
    },
    ({ includeInArray, modA, modB, monolithicCount, typeOnly }) =>
      Effect.gen(function* () {
        const fileA = `${modA}-ext.ts`;
        const fileB = `${modB === modA ? `${modB}x` : modB}-ext.ts`;
        const importA = typeOnly
          ? `import type { extA } from "./${fileA}";`
          : `import { extA } from "./${fileA}";`;
        const source = [
          importA,
          `import { extB } from "./${fileB}";`,
          `// import { fake } from "./commented-out.ts";`,
          `const note = 'import { str } from "./in-string.ts";';`,
          `export const POLICY_EXTENSIONS = [${includeInArray ? "extA, " : ""}extB];`,
        ].join("\n");

        const registered = findRegisteredExtensionModules(source);
        expect(registered.has(fileB)).toBe(true);
        expect(registered.has("commented-out.ts")).toBe(false);
        expect(registered.has("in-string.ts")).toBe(false);
        const aRegistered = includeInArray && !typeOnly;
        expect(registered.has(fileA)).toBe(aRegistered);

        const syntheticProgram = [
          "begin",
          ...Array.from({ length: monolithicCount }, (_, i) => [
            "rule",
            ["policy_violation", `k-${i}`, "?x", "?d"],
            ["other_rel", "?x", "?d"],
          ]),
          ["rule", ["helper_rel", "?x"], ["other_rel", "?x", "?_"]],
        ];
        expect(countPolicyViolationRules(syntheticProgram)).toBe(
          monolithicCount
        );

        const lion = yield* load(join(REPOSITORY, CORE));
        const modPath = `packages/metrics/src/policy/${fileA}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: [
            ["policy_extension_registration", ["quote", modPath], aRegistered],
            ["monolithic_policy_rule_count", monolithicCount],
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const unregHit = report.violations.find(
          (v) =>
            v.kind === "unregistered-policy-extension" && v.subject === modPath
        );
        const monoHit = report.violations.find(
          (v) => v.kind === "monolithic-policy-growth"
        );

        if (aRegistered) {
          expect(unregHit).toBeUndefined();
        } else {
          expect(unregHit).toBeDefined();
          if (unregHit !== undefined) {
            expect(unregHit.proofValid).toBe(true);
            expect(formatPolicyHint(unregHit)).toContain("POLICY_EXTENSIONS");
          }
        }

        if (monolithicCount > 54) {
          expect(monoHit).toBeDefined();
          if (monoHit !== undefined) {
            expect(monoHit.proofValid).toBe(true);
            expect(formatPolicyHint(monoHit)).toContain("policy/invariants/");
          }
        } else {
          expect(monoHit).toBeUndefined();
        }

        // Live repo invariant: every policy collector file is registered and ceiling holds.
        const liveFiles = listPolicyExtensionFiles(REPOSITORY);
        expect(liveFiles).toContain("policy-modularity.ts");
        expect(liveFiles).toContain("vitest-shared-config.ts");
        const liveAtoms = policyModularityExtension.collectAtoms(
          REPOSITORY,
          []
        );
        expect(
          liveAtoms.some(
            (a) =>
              Array.isArray(a) &&
              a[0] === "policy_extension_registration" &&
              a[2] === false
          )
        ).toBe(false);
      }),
    { arbitrary: { runs: 25 } }
  );
});
