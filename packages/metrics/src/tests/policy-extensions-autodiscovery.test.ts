/**
 * Property-based tests for zero-edit `POLICY_EXTENSIONS` auto-discovery and
 * the self-dogfooded `policy-extension-missing-export` modular policy gate.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  discoverPolicyExtensionFiles,
  discoverPolicyExtensions,
  isPolicyExtensionSpec,
  POLICY_EXTENSIONS,
} from "../policy/extensions.ts";
import {
  collectPolicyExtensionExportAtoms,
  moduleExportsPolicyExtension,
} from "../policy/policy-extension-exports.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const SLUG_RE = /^[a-z][a-z0-9]{1,8}$/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);

const emptyFacts = (extraAtoms: readonly unknown[]): RepoFacts => ({
  arityEntries: [],
  coreExports: [],
  coreModules: [],
  extraAtoms,
  fileImports: [],
  sourceFiles: [],
  stdlibFns: [],
  versionSources: [],
  workspaceDeps: [],
  workspacePkgs: [],
});

const policyProgram = loadPolicyProgram(REPOSITORY);

describe("zero-edit policy extension auto-discovery", () => {
  it.prop(
    "discoverPolicyExtensions auto-discovers sibling collector modules sorted by name while ignoring infrastructure and tests",
    {
      a: slugArb,
      b: slugArb,
    },
    ({ a, b }) => {
      // Live registry automatically includes all four modular collectors
      expect(POLICY_EXTENSIONS.map((e) => e.name)).toEqual(
        expect.arrayContaining([
          "composite-vitest-tsconfig",
          "policy-extension-exports",
          "repo-probe-ops-parity",
          "unscaled-test-timeout",
        ])
      );
      expect(isPolicyExtensionSpec({ collectAtoms: () => [], name: "x" })).toBe(
        true
      );
      expect(isPolicyExtensionSpec({ collectAtoms: () => [], name: "" })).toBe(
        false
      );
      expect(isPolicyExtensionSpec({ name: "x" })).toBe(false);

      const dir = mkdtempSync(join(tmpdir(), "lion-ext-discover-"));
      try {
        const nameA = `ext-a-${a}`;
        const nameB = `ext-b-${b}`;
        writeFileSync(join(dir, "extensions.ts"), "export const x = 1;\n");
        writeFileSync(join(dir, "types.ts"), "export type T = number;\n");
        writeFileSync(join(dir, "demo.test.ts"), "export const t = 1;\n");
        writeFileSync(
          join(dir, "z-first.ts"),
          `export const extB = { collectAtoms: () => [], name: ${JSON.stringify(nameB)} };\n`
        );
        writeFileSync(
          join(dir, "a-second.ts"),
          `export const extA = { collectAtoms: () => [], name: ${JSON.stringify(nameA)} };\n`
        );

        expect(discoverPolicyExtensionFiles(dir)).toEqual([
          "a-second.ts",
          "z-first.ts",
        ]);
        const discovered = discoverPolicyExtensions(dir);
        expect(discovered.map((e) => e.name)).toEqual([nameA, nameB].sort());
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "policy-extension-missing-export flags modules lacking an exported PolicyExtensionSpec with kernel-verified why proofs",
    {
      exportsSpec: Schema.Boolean,
      stem: slugArb,
    },
    ({ exportsSpec, stem }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-ext-export-policy-"));
        try {
          mkdirSync(join(root, "packages/metrics/src/policy"), {
            recursive: true,
          });
          const relFile = `packages/metrics/src/policy/mod-${stem}.ts`;
          const source = exportsSpec
            ? `export const demoExt = { collectAtoms: () => [], name: "mod-${stem}" };\n`
            : `// export const fake = { collectAtoms: () => [], name: "commented" };\nexport const helper = () => 42;\n`;
          writeFileSync(join(root, relFile), source);

          expect(moduleExportsPolicyExtension(source)).toBe(exportsSpec);

          const atoms = collectPolicyExtensionExportAtoms(root);
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts(atoms)
          );
          const hit = report.violations.find(
            (v) =>
              v.kind === "policy-extension-missing-export" &&
              v.subject === relFile
          );
          if (exportsSpec) {
            expect(hit).toBeUndefined();
          } else {
            expect(hit).toBeDefined();
            expect(hit?.proofValid).toBe(true);
            expect(
              formatPolicyHint({
                detail: hit?.detail ?? "",
                kind: "policy-extension-missing-export",
                subject: relFile,
              })
            ).toContain("PolicyExtensionSpec");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
