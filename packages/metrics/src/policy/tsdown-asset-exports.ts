// Generated from specs/metrics/policy-tsdown-asset-exports.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring workspace packages using tsdown exports auto-generation preserve all non-TS asset subpath exports (such as .css or .json) via customExports.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isNonTsAssetSubpath, tsdownExportsPreservesAsset } from "../tsdown-asset-exports-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface TsdownAssetExportAudit {
  readonly pkg: string;
  readonly preserved: boolean;
  readonly subpath: string;
}

const EXPORTS_AUTO_RE = /\bexports\s*:\s*(?:true|\{)/;

const CUSTOM_EXPORTS_RE = /\bcustomExports\b/;

const ASSET_IMPORT_RE = /["']@lionlang\/([a-z0-9-]+)\/([^"']+\.(?:css|json|svg|wasm|txt|html))["']/g;

const walkSourceTexts = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const name = entry.name;
      if ((name === "node_modules") || (name === "dist") || name.startsWith(".")) {
        continue;
      }
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walkSourceTexts(full, out);
      } else if (entry.isFile() && (name.endsWith(".ts") || name.endsWith(".tsx"))) {
        out.push(readFileSync(full, "utf8"));
      }
    }
  }
};

export const collectWorkspaceAssetImports = (repoRoot: string): ReadonlyMap<string, ReadonlySet<string>> => {
  const byPkg = new Map() as Map<string, Set<string>>;
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return byPkg;
  }
  const texts = [] as string[];
  walkSourceTexts(packagesDir, texts);
  for (const text of texts) {
    for (const m of text.matchAll(ASSET_IMPORT_RE)) {
      {
        const pkg = m[1];
        const sub = `${"./"}${m[2]}`;
        if (((typeof pkg) === "string") && isNonTsAssetSubpath(sub)) {
          const set = byPkg.get(pkg) ?? (new Set() as Set<string>);
          set.add(sub);
          byPkg.set(pkg, set);
        }
      }
    }
  }
  return byPkg;
};

export const auditPackageTsdownAssetExports = (pkg: string, pkgJsonRaw: string, tsdownConfigRaw: string | undefined, importedSubpaths: readonly string[]): readonly TsdownAssetExportAudit[] => {
  if (tsdownConfigRaw === undefined) {
    return [];
  }
  const autoExports = EXPORTS_AUTO_RE.test(tsdownConfigRaw);
  const hasCustomExports = CUSTOM_EXPORTS_RE.test(tsdownConfigRaw);
  const subpaths = new Set(importedSubpaths);
  try {
    const parsed = JSON.parse(pkgJsonRaw);
    const exp = parsed.exports;
    if (((typeof exp) === "object") && (exp !== null)) {
      for (const key of Object.keys(exp)) {
        if (isNonTsAssetSubpath(key)) {
          subpaths.add(key);
        }
      }
    }
  } catch (err) {
    {

    }
  }
  const audits = [] as TsdownAssetExportAudit[];
  for (const subpath of (Array.from(subpaths)).sort()) {
    {
      const preserved = tsdownExportsPreservesAsset(autoExports, (hasCustomExports && tsdownConfigRaw.includes(subpath)));
      audits.push({ pkg, preserved, subpath });
    }
  }
  return audits;
};

export const collectTsdownAssetExportsAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return atoms;
  }
  const importedByPkg = collectWorkspaceAssetImports(repoRoot);
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const pkg = entry.name;
      const pkgJsonPath = join(packagesDir, pkg, "package.json");
      const tsdownPath = join(packagesDir, pkg, "tsdown.config.ts");
      if (!(existsSync(pkgJsonPath)) || !(existsSync(tsdownPath))) {
        continue;
      }
      const imported = Array.from((importedByPkg.get(pkg) ?? (new Set() as Set<string>)));
      const audits = auditPackageTsdownAssetExports(pkg, readFileSync(pkgJsonPath, "utf8"), readFileSync(tsdownPath, "utf8"), imported);
      for (const a of audits) {
        atoms.push(["tsdown_asset_export", ["quote", a.pkg], ["quote", a.subpath], a.preserved]);
      }
    }
  }
  return atoms;
};

const formatTsdownAssetExportHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "tsdown-unpreserved-asset-export") {
    return `${"configure `exports: { customExports(pkg) { ... } }` in packages/"}${violation.subject}${"/tsdown.config.ts so `bun run build` does not strip non-TS asset subpath export ("}${violation.detail}${")"}`;
  }
  return undefined;
};

export const tsdownAssetExportsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectTsdownAssetExportsAtoms(repoRoot)), "formatHint": formatTsdownAssetExportHint, "name": "tsdown-asset-exports" };
