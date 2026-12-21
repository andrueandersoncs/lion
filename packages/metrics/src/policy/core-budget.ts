/**
 * Modular policy collector enforcing total, bundle, and per-subsystem
 * complexity budgets for `@lionlang/core` (`policy/core-budget.json`).
 *
 * Blocks heuristic bloat and file-splitting workarounds while cleanly
 * permitting genuinely new Lean-backed features that cite a real
 * `featureBasis` record in `factory/project.json`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { indexLionDatabaseFacts } from "../decision-research.ts";
import {
  type CoreLeanMap,
  loadCoreLeanMap,
  walkCoreTsFiles,
} from "./core-lean-map.ts";
import type { PolicyExtensionSpec } from "./types.ts";

export interface CoreSubsystemBudget {
  readonly featureBasis?: string;
  readonly files: readonly string[];
  readonly maxFiles: number;
  readonly maxLoc: number;
}

export interface CoreBudgetConfig {
  readonly description?: string;
  readonly maxBundleGzipBytes: number;
  readonly maxCoreFiles: number;
  readonly maxCoreLoc: number;
  readonly shrinkStep: number;
  readonly subsystems: Readonly<Record<string, CoreSubsystemBudget>>;
}

export interface CoreBudgetViolation {
  readonly detail: string;
  readonly kind:
    | "core-budget-exceeded"
    | "core-budget-invalid-feature-basis"
    | "core-budget-stale-file"
    | "core-budget-stale-ratchet"
    | "core-budget-unassigned";
  readonly subject: string;
}

export interface CoreBudgetAuditInput {
  readonly budget: CoreBudgetConfig;
  readonly bundleGzipBytes?: number | undefined;
  readonly fileLocByName: ReadonlyMap<string, number>;
  readonly leanMap?: CoreLeanMap | undefined;
  readonly projectBasisIds?: ReadonlySet<string> | undefined;
}

/** Loads `policy/core-budget.json` if present. */
export const loadCoreBudget = (
  repoRoot: string
): CoreBudgetConfig | undefined => {
  const abs = join(repoRoot, "policy", "core-budget.json");
  if (!existsSync(abs)) {
    return undefined;
  }
  return JSON.parse(readFileSync(abs, "utf8")) as CoreBudgetConfig;
};

/** Collects non-test `.ts` relative paths and line counts in `packages/core/src/`. */
export const collectCoreFileLocs = (repoRoot: string): Map<string, number> => {
  const dir = join(repoRoot, "packages", "core", "src");
  const locs = new Map<string, number>();
  for (const rel of walkCoreTsFiles(repoRoot)) {
    const text = readFileSync(join(dir, rel), "utf8");
    locs.set(rel, text.split(/\r?\n/).length);
  }
  return locs;
};

/** Collects valid feature-basis IDs (`goal`, `research_choice`, `specification`, `decision`) from `factory/project.json`. */
export const loadProjectBasisIds = (repoRoot: string): Set<string> => {
  const abs = join(repoRoot, "factory", "project.json");
  const ids = new Set<string>();
  if (!existsSync(abs)) {
    return ids;
  }
  const index = indexLionDatabaseFacts(
    JSON.parse(readFileSync(abs, "utf8")) as unknown
  );
  if (!index) {
    return ids;
  }
  for (const rel of ["goal", "research_choice", "specification", "decision"]) {
    for (const id of index.factIdsByRelation.get(rel) ?? []) {
      ids.add(id);
    }
  }
  return ids;
};

/** Pure audit of `@lionlang/core` file counts, LOC, bundle size, shrink ratchet, and feature basis. */
export const auditCoreBudget = (
  input: CoreBudgetAuditInput
): readonly CoreBudgetViolation[] => {
  const violations: CoreBudgetViolation[] = [];
  const { budget, fileLocByName, bundleGzipBytes, leanMap, projectBasisIds } =
    input;
  const assigned = new Map<string, string>();
  if (!Number.isFinite(budget.shrinkStep) || budget.shrinkStep <= 0) {
    violations.push({
      detail: `shrinkStep (${String(budget.shrinkStep)}) must be a positive number`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:shrink-step",
    });
  }
  if (
    !Number.isFinite(budget.maxBundleGzipBytes) ||
    budget.maxBundleGzipBytes <= 0
  ) {
    violations.push({
      detail: `maxBundleGzipBytes (${String(budget.maxBundleGzipBytes)}) must be positive`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:bundle-gzip",
    });
  }
  const actualFiles = fileLocByName.size;
  let actualLoc = 0;
  for (const loc of fileLocByName.values()) {
    actualLoc += loc;
  }

  if (!Number.isFinite(budget.maxCoreFiles) || budget.maxCoreFiles < 0) {
    violations.push({
      detail: `maxCoreFiles (${String(budget.maxCoreFiles)}) must be a non-negative finite number`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:files",
    });
  } else if (actualFiles > budget.maxCoreFiles) {
    violations.push({
      detail: `${actualFiles} > ${budget.maxCoreFiles} files`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:files",
    });
  } else if (actualFiles < budget.maxCoreFiles) {
    violations.push({
      detail: `now ${actualFiles} files (budget ${budget.maxCoreFiles})`,
      kind: "core-budget-stale-ratchet",
      subject: "@lionlang/core:files",
    });
  }

  if (!Number.isFinite(budget.maxCoreLoc) || budget.maxCoreLoc < 0) {
    violations.push({
      detail: `maxCoreLoc (${String(budget.maxCoreLoc)}) must be a non-negative finite number`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:loc",
    });
  } else if (actualLoc > budget.maxCoreLoc) {
    violations.push({
      detail: `${actualLoc} > ${budget.maxCoreLoc} LOC`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:loc",
    });
  } else if (budget.maxCoreLoc - actualLoc >= budget.shrinkStep) {
    violations.push({
      detail: `now ${actualLoc} LOC (budget ${budget.maxCoreLoc}, shrinkStep ${budget.shrinkStep})`,
      kind: "core-budget-stale-ratchet",
      subject: "@lionlang/core:loc",
    });
  }

  if (
    bundleGzipBytes !== undefined &&
    bundleGzipBytes > budget.maxBundleGzipBytes
  ) {
    violations.push({
      detail: `${bundleGzipBytes} > ${budget.maxBundleGzipBytes} gzip bytes`,
      kind: "core-budget-exceeded",
      subject: "@lionlang/core:bundle-gzip",
    });
  }

  for (const [subName, sub] of Object.entries(budget.subsystems).sort(
    ([a], [b]) => a.localeCompare(b)
  )) {
    let subLoc = 0;
    let presentCount = 0;
    for (const file of sub.files) {
      const prevSub = assigned.get(file);
      if (prevSub === undefined) {
        assigned.set(file, subName);
      } else {
        violations.push({
          detail: `listed in both "${prevSub}" and "${subName}"`,
          kind: "core-budget-unassigned",
          subject: `packages/core/src/${file}`,
        });
      }
      const loc = fileLocByName.get(file);
      if (loc === undefined) {
        violations.push({
          detail: `listed in subsystem "${subName}" but missing on disk`,
          kind: "core-budget-stale-file",
          subject: `packages/core/src/${file}`,
        });
      } else {
        presentCount += 1;
        subLoc += loc;
      }
    }

    if (!Number.isFinite(sub.maxFiles) || sub.maxFiles < 0) {
      violations.push({
        detail: `maxFiles (${String(sub.maxFiles)}) must be a non-negative finite number`,
        kind: "core-budget-exceeded",
        subject: `subsystem:${subName}:files`,
      });
    } else if (presentCount > sub.maxFiles) {
      violations.push({
        detail: `${presentCount} > ${sub.maxFiles} files`,
        kind: "core-budget-exceeded",
        subject: `subsystem:${subName}:files`,
      });
    } else if (presentCount < sub.maxFiles) {
      violations.push({
        detail: `now ${presentCount} files (budget ${sub.maxFiles})`,
        kind: "core-budget-stale-ratchet",
        subject: `subsystem:${subName}:files`,
      });
    }

    if (!Number.isFinite(sub.maxLoc) || sub.maxLoc < 0) {
      violations.push({
        detail: `maxLoc (${String(sub.maxLoc)}) must be a non-negative finite number`,
        kind: "core-budget-exceeded",
        subject: `subsystem:${subName}:loc`,
      });
    } else if (subLoc > sub.maxLoc) {
      violations.push({
        detail: `${subLoc} > ${sub.maxLoc} LOC`,
        kind: "core-budget-exceeded",
        subject: `subsystem:${subName}:loc`,
      });
    } else if (sub.maxLoc - subLoc >= budget.shrinkStep) {
      violations.push({
        detail: `now ${subLoc} LOC (budget ${sub.maxLoc}, shrinkStep ${budget.shrinkStep})`,
        kind: "core-budget-stale-ratchet",
        subject: `subsystem:${subName}:loc`,
      });
    }

    if (sub.featureBasis !== undefined) {
      const basisId = sub.featureBasis.trim();
      if (
        basisId.length === 0 ||
        (projectBasisIds !== undefined && !projectBasisIds.has(basisId))
      ) {
        violations.push({
          detail: `unknown featureBasis "${sub.featureBasis}"`,
          kind: "core-budget-invalid-feature-basis",
          subject: subName,
        });
      }
      if (leanMap !== undefined) {
        for (const file of sub.files) {
          const entry = leanMap.modules[file];
          if (entry?.kind !== "lean") {
            violations.push({
              detail: `featureBasis "${basisId}" module "${file}" must have kind="lean" in policy/core-lean-map.json`,
              kind: "core-budget-invalid-feature-basis",
              subject: subName,
            });
          }
        }
      }
    }
  }

  for (const file of [...fileLocByName.keys()].sort()) {
    if (!assigned.has(file)) {
      violations.push({
        detail: "missing from policy/core-budget.json subsystems",
        kind: "core-budget-unassigned",
        subject: `packages/core/src/${file}`,
      });
    }
  }

  return violations;
};

/** Collects `core_budget_violation` Lion fact atoms for the live repository. */
export const collectCoreBudgetAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const budget = loadCoreBudget(repoRoot);
  if (!budget) {
    return [
      [
        "core_budget_violation",
        ["quote", "core-budget-unassigned"],
        ["quote", "policy/core-budget.json"],
        ["quote", "missing policy/core-budget.json manifest"],
      ],
    ];
  }
  const bundlePath = join(repoRoot, "packages", "core", "dist", "index.mjs");
  const bundleGzipBytes = existsSync(bundlePath)
    ? gzipSync(readFileSync(bundlePath)).byteLength
    : undefined;
  return auditCoreBudget({
    budget,
    bundleGzipBytes,
    fileLocByName: collectCoreFileLocs(repoRoot),
    leanMap: loadCoreLeanMap(repoRoot),
    projectBasisIds: loadProjectBasisIds(repoRoot),
  }).map((v) => [
    "core_budget_violation",
    ["quote", v.kind],
    ["quote", v.subject],
    ["quote", v.detail],
  ]);
};

export const coreBudgetPolicyExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectCoreBudgetAtoms(repoRoot),
  name: "core-budget",
};
