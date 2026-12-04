/**
 * Shared property generators, empty fact fixtures, and loaded policy program
 * for Lion's modular repository policy test suites.
 */
import { Arbitrary, Schema } from "effect";
import {
  loadPolicyProgram,
  type PolicyReport,
  type PolicyViolation,
  type RepoFacts,
} from "../policy.ts";
import { REPOSITORY } from "../sources.ts";

export const identSchema = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/)
);
export const identArb = Arbitrary.schema(identSchema);

export const ioTargetArb = Arbitrary.schema(
  Schema.Literals(["node:fs", "node:http", "bun:sqlite", "fs", "child_process"])
);

export const layerPairArb = Arbitrary.schema(
  Schema.Literals([
    "evaluation->analysis",
    "logic->analysis",
    "numbers->logic",
    "types->evaluation",
  ])
);

export const emptyFacts = (overrides?: Partial<RepoFacts>): RepoFacts => ({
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
  ...overrides,
});

export const policyProgram = loadPolicyProgram(REPOSITORY);

/**
 * Filter policy violations by kind while failing fast on any `policy-load-error`
 * so broken policy rules are never masked as silently non-firing invariants.
 */
export const violationsOfKind = (
  report: PolicyReport,
  kind: string
): readonly PolicyViolation[] => {
  const loadErrors = report.violations.filter(
    (v) => v.kind === "policy-load-error"
  );
  if (loadErrors.length > 0) {
    throw new Error(
      `Policy failed to load: ${loadErrors.map((v) => v.detail).join("; ")}`
    );
  }
  return report.violations.filter((v) => v.kind === kind);
};
