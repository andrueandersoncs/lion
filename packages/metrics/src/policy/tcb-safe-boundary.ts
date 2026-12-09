// Generated from specs/metrics/policy-tcb-safe-boundary.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying Lion's audited assume-safe TCB boundary manifest (policy/tcb-manifest.json) separating pure spec-generated safe-mode surface (>= 66% LOC) from explicitly bounded handwritten runtime primitives (<= 34% LOC).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface AssumeSafeBoundaryEntry {
  readonly justification: string;
  readonly kind: string;
  readonly maxLoc: number;
  readonly path: string;
}

export interface AssumeSafeTcbManifest {
  readonly assumeSafeBoundaries: readonly AssumeSafeBoundaryEntry[];
  readonly maxAssumeSafeLocPct: number;
  readonly minPureSurfaceLocPct: number;
  readonly package: string;
  readonly version: number;
}

export interface TcbBoundaryAuditResult {
  readonly assumeSafeLoc: number;
  readonly assumeSafeLocPct: number;
  readonly locExceeded: readonly { readonly loc: number; readonly maxLoc: number; readonly path: string }[];
  readonly missingJustification: readonly string[];
  readonly pureSurfaceLoc: number;
  readonly pureSurfaceLocPct: number;
  readonly staleEntries: readonly string[];
  readonly totalLoc: number;
  readonly unlistedFiles: readonly string[];
}

export const TCB_MANIFEST_PATH: string = "policy/tcb-manifest.json";

const walkCoreNonTestSources = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
    const name = entry.name;
    if ((name === "tests") || (name === "dist") || (name === "node_modules")) {
      continue;
    }
    const full = join(dir, name);
    if (entry.isDirectory()) {
      walkCoreNonTestSources(full, out);
    } else if (entry.isFile() && name.endsWith(".ts") && !(name.endsWith(".test.ts")) && !(name.endsWith(".d.ts"))) {
      out.push(full);
    }
  }
};

/** Audits packages/core/src/ non-test files against an AssumeSafeTcbManifest, verifying full handwritten TCB coverage, zero stale entries, non-empty justifications, per-entry LOC ceilings, and pure safe-mode LOC surface bounds. */
export const auditAssumeSafeTcbManifest = (repoRoot: string, manifest: AssumeSafeTcbManifest): TcbBoundaryAuditResult => {
  const coreSrc = join(repoRoot, "packages/core/src");
  const files = [] as string[];
  walkCoreNonTestSources(coreSrc, files);
  const byPath = new Map<string, AssumeSafeBoundaryEntry>();
  const missingJustification = [] as string[];
  for (const entry of manifest.assumeSafeBoundaries) {
    byPath.set(entry.path, entry);
    if (((typeof entry.justification) !== "string") || ((entry.justification.trim()).length === 0)) {
      missingJustification.push(entry.path);
    }
  }
  const handwrittenSet = new Set<string>();
  const unlistedFiles = [] as string[];
  const locExceeded = [] as Array<{ readonly loc: number; readonly maxLoc: number; readonly path: string }>;
  let pureSurfaceLoc = 0;
  let assumeSafeLoc = 0;
  for (const absPath of files) {
    const rel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
    const src = readFileSync(absPath, "utf8");
    const loc = (src.split("\n")).length;
    if (src.startsWith("// Generated from specs/")) {
      pureSurfaceLoc += loc;
    } else {
      assumeSafeLoc += loc;
      handwrittenSet.add(rel);
      const declared = byPath.get(rel);
      if (declared === undefined) {
        unlistedFiles.push(rel);
      } else if (loc > declared.maxLoc) {
        locExceeded.push({ loc, "maxLoc": declared.maxLoc, "path": rel });
      }
    }
  }
  const staleEntries = [] as string[];
  for (const entry of manifest.assumeSafeBoundaries) {
    if (!(handwrittenSet.has(entry.path))) {
      staleEntries.push(entry.path);
    }
  }
  const totalLoc = pureSurfaceLoc + assumeSafeLoc;
  const pureSurfaceLocPct = totalLoc > 0 ? Math.round(((pureSurfaceLoc * 100) / totalLoc)) : 100;
  const assumeSafeLocPct = totalLoc > 0 ? Math.round(((assumeSafeLoc * 100) / totalLoc)) : 0;
  return { assumeSafeLoc, assumeSafeLocPct, locExceeded, missingJustification, pureSurfaceLoc, pureSurfaceLocPct, staleEntries, totalLoc, unlistedFiles };
};

/** Collects audited assume-safe TCB boundary facts for packages/core/src/ against policy/tcb-manifest.json. */
export const collectTcbSafeBoundaryAtoms = (repoRoot: string): readonly unknown[] => {
  const coreSrc = join(repoRoot, "packages/core/src");
  if (!(existsSync(coreSrc))) {
    return [];
  }
  const manifestAbs = join(repoRoot, TCB_MANIFEST_PATH);
  if (!(existsSync(manifestAbs))) {
    return [["tcb_manifest_present", false]];
  }
  let parsed = undefined as AssumeSafeTcbManifest | undefined;
  try {
    parsed = JSON.parse(readFileSync(manifestAbs, "utf8")) as AssumeSafeTcbManifest;
  } catch (err) {
    return [["tcb_manifest_present", false]];
  }
  if ((parsed === undefined) || !(Array.isArray(parsed.assumeSafeBoundaries))) {
    return [["tcb_manifest_present", false]];
  }
  const audit = auditAssumeSafeTcbManifest(repoRoot, parsed);
  const atoms = [] as unknown[];
  atoms.push(["tcb_manifest_present", true]);
  atoms.push(["tcb_surface_budget", audit.pureSurfaceLocPct, audit.assumeSafeLocPct, parsed.minPureSurfaceLocPct, parsed.maxAssumeSafeLocPct]);
  for (const path of audit.unlistedFiles) {
    atoms.push(["tcb_unlisted_core_file", ["quote", path], ["quote", "handwritten-tcb"]]);
  }
  for (const path of audit.staleEntries) {
    atoms.push(["tcb_stale_manifest_entry", ["quote", path]]);
  }
  for (const path of audit.missingJustification) {
    atoms.push(["tcb_missing_justification", ["quote", path]]);
  }
  for (const item of audit.locExceeded) {
    atoms.push(["tcb_entry_loc_exceeded", ["quote", item.path], item.loc, item.maxLoc]);
  }
  return atoms;
};

export const formatTcbSafeBoundaryHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "tcb-manifest-missing") {
    return "restore audited assume-safe TCB manifest `policy/tcb-manifest.json`";
  }
  if (violation.kind === "tcb-unlisted-core-file") {
    return `extract \`${violation.subject}\` to a Lion spec or add an audited assume-safe entry in \`policy/tcb-manifest.json\` (${violation.detail})`;
  }
  if (violation.kind === "tcb-stale-manifest-entry") {
    return `remove stale or spec-generated entry \`${violation.subject}\` from \`policy/tcb-manifest.json\``;
  }
  if (violation.kind === "tcb-missing-justification") {
    return `add a non-empty audit justification for \`${violation.subject}\` in \`policy/tcb-manifest.json\``;
  }
  if (violation.kind === "tcb-entry-loc-exceeded") {
    return `reduce \`${violation.subject}\` below its audited maxLoc ceiling in \`policy/tcb-manifest.json\` (${violation.detail})`;
  }
  if (violation.kind === "tcb-surface-budget-exceeded") {
    return `keep @lionlang/core pure safe-mode surface >= 66% LOC and assume-safe TCB <= 34% LOC (${violation.detail})`;
  }
  return undefined;
};

export const tcbSafeBoundaryExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectTcbSafeBoundaryAtoms(repoRoot)), "formatHint": formatTcbSafeBoundaryHint, "name": "tcb-safe-boundary" };
