/**
 * Declarative repository architecture and release policy gate evaluated directly
 * on the unified 5-in-1 `@lionlang/core` kernel (`createKernel`, `DatalogEngine`,
 * `checkWfsCert`, `why`). Zero `effect`, zero legacy `LogicDatabase`.
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  atomKey,
  checkWfsCert,
  createKernel,
  decodeWire,
  encodeWire,
  type JsonExpr,
  type Val,
  vStr,
  type WhyExplanation,
} from "@lionlang/core";
import { parseJsonWithTrailingCommas as parseJsonWithTrailingCommasImpl } from "./lockfile-workspace-versions.ts";
import { factsToLionAtoms, q } from "./policy-atoms.ts";
import {
  collectCliVersionSources,
  collectCoreSourceData,
  collectDocsCoverageData,
  collectGuaranteeData,
  collectLockfileSyncData,
  collectWorkspacePackageData,
  collectWorkspaceRuntimeImports,
  readJsonFile,
} from "./policy-collectors.ts";
import { POLICY_EXTENSIONS } from "./policy-extensions.ts";
import { REPOSITORY } from "./sources.ts";

export { factsToLionAtoms } from "./policy-atoms.ts";
export {
  collectWorkspaceRuntimeImports,
  extractModuleImports,
  extractReleaseGuidesFromModel,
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

export interface GuaranteeLimitFact {
  readonly name: string;
  readonly value: number;
}

export interface GuaranteeErrorFact {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;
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
  readonly cliSubcommands?: readonly string[];
  readonly codeGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly codeGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly coreExports: readonly string[];
  readonly coreModules: readonly string[];
  readonly docCliMentions?: readonly string[];
  readonly docGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly docGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly docReleaseGuides?: readonly (readonly [string, string])[];
  readonly extraAtoms?: readonly unknown[];
  readonly fileImports: readonly FileImportFact[];
  readonly httpRoutes?: readonly string[];
  readonly lockfileWorkspaceDeps?: readonly WorkspaceDepRangeFact[];
  readonly mcpTools?: readonly string[];
  readonly runtimeImports?: readonly RuntimeImportFact[];
  readonly sourceFiles: readonly SourceFileFact[];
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

export const parseJsonWithTrailingCommas = parseJsonWithTrailingCommasImpl;

let cachedDefaultPolicyHints: ReadonlyMap<string, string> | undefined;

export const collectPolicyProgramFiles = (
  repoRoot: string
): readonly string[] => {
  const files: string[] = [];
  const mainPath = join(repoRoot, "policy/repo-invariants.json");
  if (existsSync(mainPath)) {
    files.push(mainPath);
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

export const mergePolicyPrograms = (programs: readonly unknown[]): JsonExpr => {
  const forms: JsonExpr[] = [];
  for (const program of programs) {
    if (Array.isArray(program) && program[0] === "begin") {
      forms.push(...(program.slice(1) as JsonExpr[]));
    }
  }
  return ["begin", ...forms];
};

export const collectRepoFacts = (repoRoot: string): RepoFacts => {
  const pkgData = collectWorkspacePackageData(repoRoot);
  const srcData = collectCoreSourceData(repoRoot);
  const docsData = collectDocsCoverageData(repoRoot);
  const guaranteeData = collectGuaranteeData(repoRoot);
  const lockData = collectLockfileSyncData(repoRoot);
  const extraAtoms = POLICY_EXTENSIONS.flatMap((ext) =>
    ext.collectAtoms(repoRoot, pkgData.workspacePkgs)
  );
  return {
    cliSubcommands: docsData.cliSubcommands,
    codeGuaranteeErrors: guaranteeData.codeGuaranteeErrors,
    codeGuaranteeLimits: guaranteeData.codeGuaranteeLimits,
    coreExports: pkgData.coreExports,
    coreModules: srcData.coreModules,
    docCliMentions: docsData.docCliMentions,
    docGuaranteeErrors: guaranteeData.docGuaranteeErrors,
    docGuaranteeLimits: guaranteeData.docGuaranteeLimits,
    docReleaseGuides: docsData.docReleaseGuides,
    extraAtoms,
    fileImports: srcData.fileImports,
    httpRoutes: docsData.httpRoutes,
    lockfileWorkspaceDeps: lockData.lockfileWorkspaceDeps,
    mcpTools: docsData.mcpTools,
    runtimeImports: collectWorkspaceRuntimeImports(repoRoot),
    sourceFiles: srcData.sourceFiles,
    versionSources: [
      ...pkgData.versionSources,
      ...collectCliVersionSources(repoRoot),
    ],
    workspaceDeclaredDeps: lockData.workspaceDeclaredDeps,
    workspaceDeps: pkgData.workspaceDeps,
    workspacePkgs: pkgData.workspacePkgs,
  };
};

export const loadPolicyProgram = (repoRoot: string): JsonExpr =>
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

const unwrapQuote = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 2 && value[0] === "quote"
    ? value[1]
    : value;

const valToStr = (v: Val | undefined): string => {
  if (v === undefined) {
    return "";
  }
  if (v.tag === "str") {
    return v.value;
  }
  return String(encodeWire(v));
};

const encodeWhy = (why: WhyExplanation): unknown => {
  const atom = {
    args: why.atom.args.map((arg) => encodeWire(arg)),
    rel: why.atom.rel,
  };
  if (why.kind === "derived") {
    return {
      absentNegs: why.absentNegs,
      atom,
      kind: why.kind,
      premises: why.premises.map(encodeWhy),
      ruleId: why.ruleId,
      truth: why.truth,
    };
  }
  return { ...why, atom };
};

export const evaluateRepoPolicy = (
  policyProgram: JsonExpr,
  facts: RepoFacts
): PolicyReport => {
  const kernel = createKernel({ fuelBudget: 2_000_000 });
  const loadOutcome = kernel.eval(policyProgram);
  if (loadOutcome.tag !== "ok") {
    return policyErrorReport(
      0,
      "policy-load-error",
      "policy/repo-invariants.json",
      loadOutcome.tag === "err" ? loadOutcome.error : loadOutcome.tag
    );
  }
  const db = kernel.state.db;
  const declaredKinds = extractPolicyViolationKinds(policyProgram);
  const atoms = [
    ...factsToLionAtoms(facts),
    ...declaredKinds.map((kind) => ["policy_violation_kind", q(kind)]),
  ];
  for (const atom of atoms) {
    if (!Array.isArray(atom) || typeof atom[0] !== "string") {
      return policyErrorReport(
        atoms.length,
        "policy-fact-error",
        "facts",
        `Malformed policy fact atom: ${JSON.stringify(atom)}`
      );
    }
    const rel = atom[0];
    const args = atom.slice(1).map((a) => decodeWire(unwrapQuote(a)));
    const res = db.assertFact(rel, args);
    if (res.tag !== "ok") {
      return policyErrorReport(
        atoms.length,
        "policy-fact-error",
        rel,
        res.tag === "err" ? res.error : res.tag
      );
    }
  }
  const snap = db.evaluateWFS();
  if (!snap.converged || snap.inconsistent || snap.steering !== undefined) {
    return policyErrorReport(
      atoms.length,
      "policy-query-error",
      "policy_violation",
      snap.inconsistent
        ? "inconsistent EGD conflict in policy database"
        : snap.steering === undefined
          ? "policy WFS evaluation did not converge"
          : `WFS steering signal: ${snap.steering.tag}`
    );
  }
  const rows = db.query(
    {
      rel: "policy_violation",
      args: [
        { tag: "var", name: "?kind" },
        { tag: "var", name: "?subject" },
        { tag: "var", name: "?detail" },
      ],
    },
    snap
  );
  const violations: PolicyViolation[] = rows.map((env) => {
    const kind = valToStr(env.get("?kind"));
    const subject = valToStr(env.get("?subject"));
    const detail = valToStr(env.get("?detail"));
    const args: readonly Val[] = [vStr(kind), vStr(subject), vStr(detail)];
    const why = encodeWhy(db.why("policy_violation", args, snap));
    const cert = db.emitWfsCert("policy_violation", args, snap);
    const proofValid =
      cert !== undefined &&
      checkWfsCert(
        {
          baseFacts: cert.baseFacts,
          groundRules: cert.groundRules,
          universe: cert.universe,
        },
        cert,
        atomKey("policy_violation", args)
      );
    return { detail, kind, proofValid, subject, why };
  });
  violations.sort((a, b) =>
    `${a.kind}:${a.subject}:${a.detail}`.localeCompare(
      `${b.kind}:${b.subject}:${b.detail}`
    )
  );
  return { factCount: atoms.length, ok: violations.length === 0, violations };
};

const violationKey = (v: PolicyViolation): string =>
  `${v.kind}\u0000${v.subject}\u0000${v.detail}`;

export const diffRepoPolicy = (
  policyProgram: JsonExpr,
  baseline: RepoFacts,
  candidate: RepoFacts
): PolicyDiffReport => {
  const baseReport = evaluateRepoPolicy(policyProgram, baseline);
  const current = evaluateRepoPolicy(policyProgram, candidate);
  const baseKeys = new Set(baseReport.violations.map(violationKey));
  const currKeys = new Set(current.violations.map(violationKey));
  return {
    current,
    newViolations: current.violations.filter(
      (v) => !baseKeys.has(violationKey(v))
    ),
    resolvedViolations: baseReport.violations.filter(
      (v) => !currKeys.has(violationKey(v))
    ),
  };
};

export const extractPolicyViolationKinds = (
  policyProgram: unknown
): string[] => {
  const kinds = new Set<string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    if (!Array.isArray(form) || form[0] !== "rule") {
      continue;
    }
    // Canonical 5-in-1 form: ["rule", id, ["policy_violation", ["quote", kind], ...], ...]
    const head = form[2];
    if (Array.isArray(head) && head[0] === "policy_violation") {
      const kind = unwrapQuote(head[1]);
      if (typeof kind === "string" && !kind.startsWith("?")) {
        kinds.add(kind);
      }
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
    if (form[1] === "policy_hint") {
      const kind = unwrapQuote(form[2]);
      const template = unwrapQuote(form[3]);
      if (typeof kind === "string" && typeof template === "string") {
        hints.set(kind, template);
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
