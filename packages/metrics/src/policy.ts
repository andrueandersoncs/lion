/**
 * Declarative repository architecture and release policy gate evaluated in Lion. Extracts structural facts from the monorepo (workspace packages, package dependencies, `@lionlang/core` source files and imports, package.json exports, CLI version constants, and stdlib arity specs), loads `policy/repo-invariants.json` into a Lion `LogicDatabase`, derives `policy_violation(kind, subject, detail)`, and runs `why` + `proof/valid?` on every violation for verifiable provenance.
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  createProofEnvelope,
  type SigningKeyPair,
} from "@lionlang/core/logic/envelope";
import { Effect } from "effect";
import { evaluate, type Lion, newDatabase } from "./lion.ts";
import { parseJsonWithTrailingCommas as parseJsonWithTrailingCommasImpl } from "./lockfile-workspace-versions.ts";
import { factsToLionAtoms, q } from "./policy-atoms.ts";
import {
  collectCliVersionSources,
  collectCoreSourceData,
  collectDocsCoverageData,
  collectGuaranteeData,
  collectLockfileSyncData,
  collectMutationCatalog,
  collectReadMessages,
  collectSpecVerificationData,
  collectWorkspacePackageData,
  collectWorkspaceRuntimeImports,
  extractTakesKeys,
  readJsonFile,
} from "./policy-collectors.ts";
import { POLICY_EXTENSIONS } from "./policy-extensions.ts";
import {
  buildAttestationCertEntry,
  createAndVerifyAttestationBundle,
  type SignedAttestationBundle,
  type WrittenAttestationFiles,
  writeAndCheckAttestationBundle,
} from "./proof-envelope-attestation.ts";
import { REPOSITORY } from "./sources.ts";

export { factsToLionAtoms } from "./policy-atoms.ts";
export {
  collectWorkspaceRuntimeImports,
  extractModuleImports,
  extractReleaseGuidesFromModel,
  extractStdlibEntriesFromModel,
  findDuplicateJsonKeys,
  parseDocGuarantees,
} from "./policy-collectors.ts";

export interface WorkspacePackageFact {
  readonly dir: string;
  readonly isPublic: boolean;
  readonly name: string;
  readonly version: string;
}

export interface SourceFileFact {
  readonly isTest: boolean;
  readonly layer: string;
  readonly path: string;
  readonly pkg: string;
}

export interface FileImportFact {
  readonly path: string;
  readonly target: string;
  readonly targetLayer: string;
}

export interface VersionSourceFact {
  readonly pkg: string;
  readonly source: string;
  readonly version: string;
}

export interface HardestFunctionFact {
  readonly cyclomatic: number;
  readonly fn: string;
  readonly path: string;
}

export interface SpecModuleFact {
  readonly fnCount: number;
  readonly path: string;
  readonly runtimeOnlyCount: number;
  readonly theoremCount: number;
  readonly tier: string;
  readonly universalTheoremCount: number;
  readonly verifiableCount: number;
}

export interface SpecTheoremFact {
  readonly grounded: boolean;
  readonly name: string;
  readonly path: string;
  readonly universal: boolean;
}

export interface SpecTotalsFact {
  readonly groundedTheorems: number;
  readonly universalTheorems: number;
  readonly verifiableFns: number;
  readonly verifiedKernels: number;
}

export interface GuaranteeLimitFact {
  readonly name: string;
  readonly value: number;
}

export interface GuaranteeErrorFact {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;
}

export interface MutationCatalogFact {
  readonly autoRecoverable?: number;
  readonly stale: number;
  readonly total: number;
}

export interface WorkspaceDepRangeFact {
  readonly dir: string;
  readonly pkg: string;
  readonly range: string;
  readonly section: string;
}

export interface RuntimeImportFact {
  readonly from: string;
  readonly to: string;
}

export interface RepoFacts {
  readonly arityEntries: readonly string[];
  readonly cliSubcommands?: readonly string[];
  readonly codeGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly codeGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly coreExports: readonly string[];
  readonly coreHardestFunctions?: readonly HardestFunctionFact[];
  readonly coreMessages?: readonly string[];
  readonly coreModules: readonly string[];
  readonly docCliMentions?: readonly string[];
  readonly docGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly docGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly docReleaseGuides?: readonly (readonly [string, string])[];
  readonly docStdlibEntries?: readonly string[];
  readonly extraAtoms?: readonly unknown[];
  readonly fileImports: readonly FileImportFact[];
  readonly httpRoutes?: readonly string[];
  readonly lockfileWorkspaceDeps?: readonly WorkspaceDepRangeFact[];
  readonly mcpTools?: readonly string[];
  readonly mutationCatalog?: MutationCatalogFact;
  readonly readMessages?: readonly string[];
  readonly runtimeImports?: readonly RuntimeImportFact[];
  readonly sourceFiles: readonly SourceFileFact[];
  readonly specModules?: readonly SpecModuleFact[];
  readonly specTheorems?: readonly SpecTheoremFact[];
  readonly specTotals?: SpecTotalsFact;
  readonly stdlibFns: readonly string[];
  readonly versionSources: readonly VersionSourceFact[];
  readonly workspaceDeclaredDeps?: readonly WorkspaceDepRangeFact[];
  readonly workspaceDeps: readonly (readonly [string, string])[];
  readonly workspacePkgs: readonly WorkspacePackageFact[];
}

export interface PolicyViolation {
  readonly detail: string;
  readonly kind: string;
  readonly proofValid: boolean;
  readonly subject: string;
  readonly why: unknown;
}

export interface PolicyExtension {
  readonly collectAtoms: (
    repoRoot: string,
    workspacePkgs: readonly WorkspacePackageFact[]
  ) => readonly unknown[];
  readonly name: string;
}

export interface PolicyReport {
  readonly factCount: number;
  readonly ok: boolean;
  readonly violations: readonly PolicyViolation[];
}

export interface PolicyDiffReport {
  readonly current: PolicyReport;
  readonly newViolations: readonly PolicyViolation[];
  readonly resolvedViolations: readonly PolicyViolation[];
}

export interface ModuleImport {
  readonly isTypeOnly: boolean;
  readonly specifier: string;
}

export interface PolicyThresholds {
  readonly complexityCeiling: number;
  readonly mutationStaleCeiling: number;
  readonly specCoverageFloor: {
    readonly universalTheorems: number;
    readonly verifiableFns: number;
    readonly verifiedKernels: number;
  };
}

export const parseJsonWithTrailingCommas = parseJsonWithTrailingCommasImpl;

let cachedDefaultPolicyHints: ReadonlyMap<string, string> | undefined;

export const collectPolicyProgramFiles = (
  repoRoot: string
): readonly string[] => {
  const files = [] as string[];
  const legacyPath = join(repoRoot, "policy/repo-invariants.json");
  if (existsSync(legacyPath)) {
    files.push(legacyPath);
  }
  const dirPath = join(repoRoot, "policy/invariants");
  if (existsSync(dirPath)) {
    const entries = readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .sort();
    for (const name of entries) {
      files.push(join(dirPath, name));
    }
  }
  return files;
};

export const mergePolicyPrograms = (
  programs: readonly unknown[]
): unknown[] => {
  const forms = [] as unknown[];
  for (const program of programs) {
    if (Array.isArray(program) && program[0] === "begin") {
      forms.push(...program.slice(1));
    }
  }
  return ["begin", ...forms];
};

export const collectRepoFacts = (repoRoot: string, lion: Lion): RepoFacts => {
  const pkgData = collectWorkspacePackageData(repoRoot);
  const srcData = collectCoreSourceData(repoRoot);
  const docsData = collectDocsCoverageData(repoRoot);
  const specData = collectSpecVerificationData(repoRoot);
  const guaranteeData = collectGuaranteeData(repoRoot);
  const mutationCatalog = collectMutationCatalog(repoRoot);
  const lockData = collectLockfileSyncData(repoRoot);
  const extraAtoms = POLICY_EXTENSIONS.flatMap((ext) =>
    ext.collectAtoms(repoRoot, pkgData.workspacePkgs)
  );
  const stdlibFns = Object.keys(lion.stdlib).filter(
    (key) => typeof lion.stdlib[key] === "function"
  );
  return {
    arityEntries: extractTakesKeys(repoRoot),
    cliSubcommands: docsData.cliSubcommands,
    codeGuaranteeErrors: guaranteeData.codeGuaranteeErrors,
    codeGuaranteeLimits: guaranteeData.codeGuaranteeLimits,
    coreExports: pkgData.coreExports,
    coreHardestFunctions: srcData.coreHardestFunctions,
    coreMessages: srcData.coreMessages,
    coreModules: srcData.coreModules,
    docCliMentions: docsData.docCliMentions,
    docGuaranteeErrors: guaranteeData.docGuaranteeErrors,
    docGuaranteeLimits: guaranteeData.docGuaranteeLimits,
    docReleaseGuides: docsData.docReleaseGuides,
    docStdlibEntries: docsData.docStdlibEntries,
    extraAtoms,
    fileImports: srcData.fileImports,
    httpRoutes: docsData.httpRoutes,
    lockfileWorkspaceDeps: lockData.lockfileWorkspaceDeps,
    mcpTools: docsData.mcpTools,
    ...(mutationCatalog === undefined ? {} : { mutationCatalog }),
    readMessages: collectReadMessages(repoRoot),
    runtimeImports: collectWorkspaceRuntimeImports(repoRoot),
    sourceFiles: srcData.sourceFiles,
    specModules: specData.specModules,
    specTheorems: specData.specTheorems,
    ...(specData.specTotals === undefined
      ? {}
      : { specTotals: specData.specTotals }),
    stdlibFns,
    versionSources: [
      ...pkgData.versionSources,
      ...collectCliVersionSources(repoRoot),
    ],
    workspaceDeclaredDeps: lockData.workspaceDeclaredDeps,
    workspaceDeps: pkgData.workspaceDeps,
    workspacePkgs: pkgData.workspacePkgs,
  };
};

export const loadPolicyProgram = (repoRoot: string): unknown =>
  mergePolicyPrograms(
    collectPolicyProgramFiles(repoRoot).map((filePath) =>
      readJsonFile<unknown>(filePath)
    )
  );

const policyErrorReport = (
  factCount: number,
  kind: string,
  subject: string,
  detail: string
): PolicyReport => ({
  factCount,
  ok: false,
  violations: [{ detail, kind, proofValid: false, subject, why: null }],
});

const explainViolationRow = (
  lion: Lion,
  db: unknown,
  row: Record<string, unknown>
): Effect.Effect<PolicyViolation> =>
  Effect.gen(function* () {
    const kind = String(row.kind ?? "");
    const subject = String(row.subject ?? "");
    const detail = String(row.detail ?? "");
    const whyGoal = ["policy_violation", q(kind), q(subject), q(detail)];
    const whyOutcome = yield* evaluate(lion, ["why", whyGoal], {
      database: db,
    });
    const validOutcome = whyOutcome.ok
      ? yield* evaluate(lion, ["proof/valid?", ["why", whyGoal]], {
          database: db,
        })
      : { error: "why failed", ok: false as const };
    return {
      detail,
      kind,
      proofValid: validOutcome.ok && validOutcome.value === true,
      subject,
      why: whyOutcome.ok ? whyOutcome.value : null,
    };
  });

export const evaluateRepoPolicy = (
  lion: Lion,
  policyProgram: unknown,
  facts: RepoFacts
): Effect.Effect<PolicyReport> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    const loadOutcome = yield* evaluate(lion, policyProgram, { database: db });
    if (!loadOutcome.ok) {
      return policyErrorReport(
        0,
        "policy-load-error",
        "policy/repo-invariants.json",
        loadOutcome.error
      );
    }
    const declaredKinds = extractPolicyViolationKinds(policyProgram);
    const atoms = [
      ...factsToLionAtoms(facts),
      ...declaredKinds.map((kind) => ["policy_violation_kind", q(kind)]),
    ];
    if (atoms.length > 0) {
      const factOutcome = yield* evaluate(lion, ["fact", ...atoms], {
        database: db,
      });
      if (!factOutcome.ok) {
        return policyErrorReport(
          atoms.length,
          "policy-fact-error",
          "facts",
          factOutcome.error
        );
      }
    }
    const queried = yield* evaluate(
      lion,
      ["query", ["policy_violation", "?kind", "?subject", "?detail"]],
      { database: db }
    );
    if (!(queried.ok && Array.isArray(queried.value))) {
      return policyErrorReport(
        atoms.length,
        "policy-query-error",
        "policy_violation",
        queried.ok ? "unexpected query output" : queried.error
      );
    }
    const rows = queried.value as readonly Record<string, unknown>[];
    const violations = yield* Effect.forEach(rows, (row) =>
      explainViolationRow(lion, db, row)
    );
    violations.sort((a, b) =>
      `${a.kind}:${a.subject}:${a.detail}`.localeCompare(
        `${b.kind}:${b.subject}:${b.detail}`
      )
    );
    return { factCount: atoms.length, ok: violations.length === 0, violations };
  });

export const diffRepoPolicy = (
  lion: Lion,
  policyProgram: unknown,
  baseline: RepoFacts,
  candidate: RepoFacts
): Effect.Effect<PolicyDiffReport> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    yield* evaluate(lion, policyProgram, { database: db });
    yield* evaluate(
      lion,
      ["relation", "baseline_violation", ["kind", "subject", "detail"]],
      { database: db }
    );
    const declaredKindAtoms = extractPolicyViolationKinds(policyProgram).map(
      (kind) => ["policy_violation_kind", q(kind)]
    );
    const baseAtoms = [...factsToLionAtoms(baseline), ...declaredKindAtoms];
    if (baseAtoms.length > 0) {
      yield* evaluate(lion, ["fact", ...baseAtoms], { database: db });
    }
    const baseQueried = yield* evaluate(
      lion,
      ["query", ["policy_violation", "?kind", "?subject", "?detail"]],
      { database: db }
    );
    if (baseQueried.ok && Array.isArray(baseQueried.value)) {
      const baseViolAtoms = (
        baseQueried.value as Record<string, unknown>[]
      ).map((row) => [
        "baseline_violation",
        q(String(row.kind ?? "")),
        q(String(row.subject ?? "")),
        q(String(row.detail ?? "")),
      ]);
      if (baseViolAtoms.length > 0) {
        yield* evaluate(lion, ["fact", ...baseViolAtoms], { database: db });
      }
    }
    const candAtoms = [...factsToLionAtoms(candidate), ...declaredKindAtoms];
    const changes = [] as unknown[];
    for (const atom of baseAtoms) {
      changes.push(["retract", atom]);
    }
    if (candAtoms.length > 0) {
      changes.push(["fact", ...candAtoms]);
    }
    const newOutcome = yield* evaluate(
      lion,
      [
        "assuming",
        ...changes,
        [
          "find",
          { detail: "?detail", kind: "?kind", subject: "?subject" },
          [
            "and",
            ["policy_violation", "?kind", "?subject", "?detail"],
            ["not", ["baseline_violation", "?kind", "?subject", "?detail"]],
          ],
        ],
      ],
      { database: db }
    );
    const resolvedOutcome = yield* evaluate(
      lion,
      [
        "assuming",
        ...changes,
        [
          "find",
          { detail: "?detail", kind: "?kind", subject: "?subject" },
          [
            "and",
            ["baseline_violation", "?kind", "?subject", "?detail"],
            ["not", ["policy_violation", "?kind", "?subject", "?detail"]],
          ],
        ],
      ],
      { database: db }
    );
    const current = yield* evaluateRepoPolicy(lion, policyProgram, candidate);
    const toViolation = (row: Record<string, unknown>) => ({
      detail: String(row.detail ?? ""),
      kind: String(row.kind ?? ""),
      proofValid: true,
      subject: String(row.subject ?? ""),
      why: null,
    });
    const newViolations =
      newOutcome.ok && Array.isArray(newOutcome.value)
        ? (newOutcome.value as Record<string, unknown>[]).map(toViolation)
        : [];
    const resolvedViolations =
      resolvedOutcome.ok && Array.isArray(resolvedOutcome.value)
        ? (resolvedOutcome.value as Record<string, unknown>[]).map(toViolation)
        : [];
    return { current, newViolations, resolvedViolations };
  });

export const readPolicyThresholds = (
  policyProgram: unknown
): PolicyThresholds => {
  const factRows = (Array.isArray(policyProgram) ? policyProgram : [])
    .filter((form) => Array.isArray(form) && form[0] === "fact")
    .flatMap((form) => form.slice(1))
    .filter((row) => Array.isArray(row));
  const findRow = (name: string) => factRows.find((row) => row[0] === name);
  const complexityRow = findRow("complexity_ceiling");
  const floorRow = findRow("spec_coverage_floor");
  const staleRow = findRow("mutation_stale_ceiling");
  return {
    complexityCeiling:
      typeof (complexityRow ?? ([] as readonly unknown[]))[1] === "number"
        ? (complexityRow ?? ([] as readonly unknown[]))[1]
        : 0,
    mutationStaleCeiling:
      typeof (staleRow ?? ([] as readonly unknown[]))[1] === "number"
        ? (staleRow ?? ([] as readonly unknown[]))[1]
        : 0,
    specCoverageFloor: {
      universalTheorems:
        typeof (floorRow ?? ([] as readonly unknown[]))[3] === "number"
          ? (floorRow ?? ([] as readonly unknown[]))[3]
          : 0,
      verifiableFns:
        typeof (floorRow ?? ([] as readonly unknown[]))[2] === "number"
          ? (floorRow ?? ([] as readonly unknown[]))[2]
          : 0,
      verifiedKernels:
        typeof (floorRow ?? ([] as readonly unknown[]))[1] === "number"
          ? (floorRow ?? ([] as readonly unknown[]))[1]
          : 0,
    },
  };
};

export const extractPolicyViolationKinds = (
  policyProgram: unknown
): string[] => {
  const kinds = new Set<string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    if (
      Array.isArray(form) &&
      form[0] === "rule" &&
      Array.isArray(form[1]) &&
      form[1][0] === "policy_violation" &&
      typeof form[1][1] === "string"
    ) {
      kinds.add(form[1][1]);
    }
  }
  return [...kinds].sort();
};

export const extractPolicyHints = (
  policyProgram: unknown
): ReadonlyMap<string, string> => {
  const hints = new Map<string, string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const row of form.slice(1)) {
      if (
        Array.isArray(row) &&
        row[0] === "policy_hint" &&
        typeof row[1] === "string" &&
        typeof row[2] === "string"
      ) {
        hints.set(row[1], row[2]);
      }
    }
  }
  return hints;
};

const getDefaultPolicyHints = (): ReadonlyMap<string, string> => {
  if (cachedDefaultPolicyHints === undefined) {
    cachedDefaultPolicyHints = extractPolicyHints(
      loadPolicyProgram(REPOSITORY)
    );
  }
  return cachedDefaultPolicyHints;
};

export const formatPolicyHint = (
  violation: Pick<PolicyViolation, "detail" | "kind" | "subject">,
  hints: ReadonlyMap<string, string> = getDefaultPolicyHints()
): string | undefined => {
  const template = hints.get(violation.kind);
  if (template !== undefined) {
    return template
      .replaceAll("{subject_json}", JSON.stringify(violation.subject))
      .replaceAll("{subject}", violation.subject)
      .replaceAll("{detail}", violation.detail);
  }
  return undefined;
};

/** Creates and verifies a signed Ed25519 ProofEnvelope and lion check-certificate release certificate over a PolicyReport using ephemeral or env signing keys. */
export const createPolicyProofEnvelope = (
  report: PolicyReport,
  options: {
    readonly issuer?: string;
    readonly keyPair?: SigningKeyPair;
    readonly writeDir?: string;
  } = {}
): Effect.Effect<
  {
    readonly bundle: SignedAttestationBundle;
    readonly written?: WrittenAttestationFiles;
  },
  unknown
> => {
  return Effect.gen(function* () {
    const db = new LogicDatabase();
    const summary = {
      factCount: report.factCount,
      ok: report.ok,
      violationCount: report.violations.length,
    };
    const entry = yield* buildAttestationCertEntry(
      "policy-invariants",
      summary,
      report.ok ? "proven" : "failed"
    );
    const previewEnvelope = yield* createProofEnvelope({
      database: db,
      issuer: options.issuer ?? "lion-policy",
      query: ["policy_violation"],
      result: summary,
    });
    const bundle = yield* createAndVerifyAttestationBundle({
      artifactPayload: summary,
      database: db,
      entries: [entry],
      issuer: options.issuer ?? "lion-policy",
      ...(options.keyPair === undefined ? {} : { keyPair: options.keyPair }),
      kind: "policy",
      meta: { previewHash: previewEnvelope.payloadHash },
      query: ["policy_violation"],
      result: summary,
    });
    if (options.writeDir !== undefined) {
      return {
        bundle,
        written: writeAndCheckAttestationBundle(
          options.writeDir,
          "policy-attestation",
          bundle
        ),
      };
    }
    return { bundle };
  });
};
