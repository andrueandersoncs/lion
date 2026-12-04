// Generated from specs/metrics/policy-turbo-test-deps.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every custom @lionlang/<pkg>#test override in turbo.json declares <dep>#build (or ^build) for all internal dist-exporting workspace dependencies.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractPkgNameFromTestTask, isBuildDepCovered, isCustomPkgTestTask, isDistExportTarget } from "../turbo-test-deps-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface WorkspacePkgDepInfo {
  readonly hasDistExports: boolean;
  readonly internalDeps: readonly string[];
  readonly name: string;
}

export interface TurboTestDepAudit {
  readonly covered: boolean;
  readonly dep: string;
  readonly task: string;
}

interface PkgManifestShape {
  readonly bin?: unknown;
  readonly dependencies?: Readonly<Record<string, unknown>>;
  readonly devDependencies?: Readonly<Record<string, unknown>>;
  readonly exports?: unknown;
  readonly main?: unknown;
  readonly module?: unknown;
  readonly name?: unknown;
}

interface TurboTaskShape {
  readonly dependsOn?: readonly string[];
}

interface TurboConfigShape {
  readonly tasks?: Readonly<Record<string, TurboTaskShape>>;
}

/** Recursively checks whether a package.json exports/main/module/bin field contains any dist/ target. */
export const valueHasDistExportTarget = (val: unknown): boolean => {
  if ((typeof val) === "string") {
    return isDistExportTarget((val as string));
  }
  if (Array.isArray(val)) {
    return ((val as readonly unknown[])).some(((item) => valueHasDistExportTarget(item)));
  }
  if (((typeof val) === "object") && (val !== null)) {
    return (Object.values((val as Record<string, unknown>))).some(((entry) => valueHasDistExportTarget(entry)));
  }
  return false;
};

/** Scans packages/*\/package.json to determine dist-exporting packages and internal @lionlang/* dependency lists. */
export const collectWorkspacePackageDeps = (repoRoot: string): ReadonlyMap<string, WorkspacePkgDepInfo> => {
  const result = new Map<string, WorkspacePkgDepInfo>();
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return result;
  }
  for (const entry of (readdirSync(packagesDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const pkgJsonPath = join(packagesDir, entry.name, "package.json");
      if (!(existsSync(pkgJsonPath))) {
        continue;
      }
      let manifest = undefined as PkgManifestShape | undefined;
      try {
        manifest = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as PkgManifestShape;
      } catch (err) {
        {
          continue;
        }
      }
      if (!(manifest) || ((typeof manifest.name) !== "string")) {
        continue;
      }
      const pkgName = manifest.name as string;
      const hasDistExports = valueHasDistExportTarget(manifest.exports) || valueHasDistExportTarget(manifest.main) || valueHasDistExportTarget(manifest.module) || valueHasDistExportTarget(manifest.bin);
      const depsSet = new Set<string>();
      if (manifest.dependencies) {
        for (const d of Object.keys(manifest.dependencies)) {
          if (d.startsWith("@lionlang/") && (d !== pkgName)) {
            depsSet.add(d);
          }
        }
      }
      if (manifest.devDependencies) {
        for (const d of Object.keys(manifest.devDependencies)) {
          if (d.startsWith("@lionlang/") && (d !== pkgName)) {
            depsSet.add(d);
          }
        }
      }
      result.set(pkgName, { hasDistExports, "internalDeps": (Array.from(depsSet)).sort(), "name": pkgName });
    }
  }
  return result;
};

/** Audits custom @lionlang/<pkg>#test tasks in turbo.json against dist-exporting internal workspace dependencies. */
export const auditTurboTestDeps = (tasks: Readonly<Record<string, TurboTaskShape>>, pkgMap: ReadonlyMap<string, WorkspacePkgDepInfo>): readonly TurboTestDepAudit[] => {
  const audits = [] as TurboTestDepAudit[];
  const taskNames = (Object.keys(tasks)).sort();
  for (const taskName of taskNames) {
    {
      if (!(isCustomPkgTestTask(taskName))) {
        continue;
      }
      const cfg = tasks[taskName];
      if (!(cfg) || !(Array.isArray(cfg.dependsOn))) {
        continue;
      }
      const pkgName = extractPkgNameFromTestTask(taskName);
      const pkgInfo = pkgMap.get(pkgName);
      if (!(pkgInfo)) {
        continue;
      }
      const declared = cfg.dependsOn;
      for (const dep of pkgInfo.internalDeps) {
        {
          const depInfo = pkgMap.get(dep);
          if (!(depInfo) || !(depInfo.hasDistExports)) {
            continue;
          }
          audits.push({ "covered": isBuildDepCovered(declared, dep), dep, "task": taskName });
        }
      }
    }
  }
  return audits;
};

export const collectTurboTestDepsAtoms = (repoRoot: string): readonly unknown[] => {
  const turboPath = join(repoRoot, "turbo.json");
  if (!(existsSync(turboPath))) {
    return [];
  }
  let parsed = undefined as TurboConfigShape | undefined;
  try {
    parsed = JSON.parse(readFileSync(turboPath, "utf8")) as TurboConfigShape;
  } catch (err) {
    {
      return [];
    }
  }
  if (!(parsed) || !(parsed.tasks)) {
    return [];
  }
  const pkgMap = collectWorkspacePackageDeps(repoRoot);
  const audits = auditTurboTestDeps(parsed.tasks, pkgMap);
  const atoms = [] as unknown[];
  for (const a of audits) {
    atoms.push(["turbo_test_dep", ["quote", a.task], ["quote", a.dep], a.covered]);
  }
  return atoms;
};

export const formatTurboTestDepsHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "turbo-test-missing-dep-build" ? `add missing \`<dep>#build\` (or \`^build\`) to \`${violation.subject}\` dependsOn in \`turbo.json\` so parallel \`turbo test\` never races with \`tsdown\` clean/rebuild (${violation.detail})` : undefined;

export const turboTestDepsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectTurboTestDepsAtoms(repoRoot)), "formatHint": formatTurboTestDepsHint, "name": "turbo-test-deps" };
