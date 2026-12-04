// Generated from specs/metrics/policy-bundled-asset-paths.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring tsdown-bundled workspace packages do not reference unbundled relative files via new URL(..., import.meta.url) instead of static JSON imports or explicit tsdown copy targets.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isBundledAssetUrlSafe, isRelativeAssetUrl } from "../bundled-asset-path-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface BundledAssetSourceFile {
  readonly path: string;
  readonly source: string;
}

export interface BundledAssetUrlAudit {
  readonly file: string;
  readonly pkg: string;
  readonly safe: boolean;
  readonly urlSpec: string;
}

const NEW_URL_IMPORT_META_RE = /\bnew\s+URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)/g;

const COPY_BLOCK_RE = /\bcopy\s*:\s*\[([\s\S]*?)\]/g;

const COPY_OBJ_RE = /\{([\s\S]*?)\}/g;

const RENAME_PROP_RE = /\brename\s*:\s*["']([^"']+)["']/;

const FROM_PROP_RE = /\bfrom\s*:\s*["']([^"']+)["']/;

const STRING_ENTRY_RE = /["']([^"']+)["']/g;

const TRAILING_SLASH_RE = /\/+$/;

const basenameFromSlashPath = (raw: string): string => {
  const trimmed = raw.replace(TRAILING_SLASH_RE, "");
  const parts = trimmed.split("/");
  return parts.at(-1) ?? trimmed;
};

/** Extracts dist-relative target names declared in tsdown.config.ts copy entries. */
export const extractCopiedTargetsFromTsdown = (tsdownConfigRaw: string): readonly string[] => {
  const targets = new Set<string>();
  for (const blockMatch of tsdownConfigRaw.matchAll(COPY_BLOCK_RE)) {
    {
      const body = blockMatch[1] ?? "";
      let matchedObj = false;
      for (const objMatch of body.matchAll(COPY_OBJ_RE)) {
        {
          matchedObj = true;
          const objText = objMatch[1] ?? "";
          const renameMatch = RENAME_PROP_RE.exec(objText);
          if ((renameMatch !== null) && ((typeof renameMatch[1]) === "string")) {
            {
              targets.add(basenameFromSlashPath(renameMatch[1]));
              continue;
            }
          }
          const fromMatch = FROM_PROP_RE.exec(objText);
          if ((fromMatch !== null) && ((typeof fromMatch[1]) === "string")) {
            targets.add(basenameFromSlashPath(fromMatch[1]));
          }
        }
      }
      if (!(matchedObj)) {
        for (const strMatch of body.matchAll(STRING_ENTRY_RE)) {
          {
            const rawTarget = strMatch[1];
            if ((typeof rawTarget) === "string") {
              targets.add(basenameFromSlashPath(rawTarget));
            }
          }
        }
      }
    }
  }
  return (Array.from(targets)).sort();
};

const isTestSourcePath = (relPath: string): boolean =>
  relPath.endsWith(".test.ts") || relPath.endsWith(".test.tsx") || relPath.includes("/tests/") || relPath.includes("/e2e/");

const walkNonTestSourceFiles = (repoRoot: string, dir: string, out: BundledAssetSourceFile[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
    {
      const name = entry.name;
      if ((name === "node_modules") || (name === "dist") || name.startsWith(".")) {
        continue;
      }
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walkNonTestSourceFiles(repoRoot, full, out);
      } else if (entry.isFile() && (name.endsWith(".ts") || name.endsWith(".tsx")) && !(name.endsWith(".d.ts"))) {
        {
          const relPath = (relative(repoRoot, full)).replaceAll("\\", "/");
          if (isTestSourcePath(relPath)) {
            continue;
          }
          out.push({ "path": relPath, "source": readFileSync(full, "utf8") });
        }
      }
    }
  }
};

/** Audits every relative new URL(..., import.meta.url) reference in a tsdown-bundled package's non-test sources against its tsdown copy configuration. */
export const auditPackageBundledAssetUrls = (pkg: string, files: readonly BundledAssetSourceFile[], tsdownConfigRaw: string): readonly BundledAssetUrlAudit[] => {
  const copiedTargets = extractCopiedTargetsFromTsdown(tsdownConfigRaw);
  const audits = [] as BundledAssetUrlAudit[];
  const seen = new Set<string>();
  for (const file of files) {
    for (const m of file.source.matchAll(NEW_URL_IMPORT_META_RE)) {
      {
        const urlSpec = m[1];
        if (((typeof urlSpec) !== "string") || !(isRelativeAssetUrl(urlSpec))) {
          continue;
        }
        const dedupeKey = `${file.path}\u0000${urlSpec}`;
        if (seen.has(dedupeKey)) {
          continue;
        }
        seen.add(dedupeKey);
        audits.push({ "file": file.path, pkg, "safe": isBundledAssetUrlSafe(urlSpec, copiedTargets), urlSpec });
      }
    }
  }
  return audits;
};

export const collectBundledAssetPathsAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return atoms;
  }
  for (const entry of (readdirSync(packagesDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const pkg = entry.name;
      const tsdownPath = join(packagesDir, pkg, "tsdown.config.ts");
      if (!(existsSync(tsdownPath))) {
        continue;
      }
      const files = [] as BundledAssetSourceFile[];
      walkNonTestSourceFiles(repoRoot, join(packagesDir, pkg, "src"), files);
      const tsdownRaw = readFileSync(tsdownPath, "utf8");
      const audits = auditPackageBundledAssetUrls(pkg, files, tsdownRaw);
      for (const a of audits) {
        atoms.push(["bundled_asset_url", ["quote", a.pkg], ["quote", a.file], ["quote", a.urlSpec], a.safe]);
      }
    }
  }
  return atoms;
};

const formatBundledAssetPathHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "unbundled-import-meta-url") {
    return `${"replace relative `new URL(..., import.meta.url)` in "}${violation.subject}${" with a static JSON import (`import data from \"./file.json\" with { type: \"json\" }`) or copy the asset into `dist/` via `copy` in `tsdown.config.ts` ("}${violation.detail}${")"}`;
  }
  return undefined;
};

export const bundledAssetPathsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectBundledAssetPathsAtoms(repoRoot)), "formatHint": formatBundledAssetPathHint, "name": "bundled-asset-paths" };
