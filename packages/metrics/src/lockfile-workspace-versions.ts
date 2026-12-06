// Generated from specs/metrics/lockfile-workspace-versions.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared workspace package version and bun.lock drift helpers used by both release.ts (metrics/(root)) and policy/lockfile-workspace-version-sync.ts (metrics/policy) so metrics/(root) never imports metrics/policy.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonWithTrailingCommas } from "./affected-root-scope.ts";

export interface LockfileWorkspaceVersionRecord {
  readonly lockfileVersion: string;
  readonly pkg: string;
  readonly pkgVersion: string;
}

interface LockfileWorkspaceEntry {
  readonly name?: unknown;
  readonly version?: unknown;
}

interface LockfileShape {
  readonly workspaces?: Readonly<Record<string, LockfileWorkspaceEntry>>;
}

interface PkgManifestShape {
  readonly name?: unknown;
  readonly version?: unknown;
}

/** Parses declared workspace package versions from bun.lock text. */
export const parseLockfileWorkspaceVersions = (lockfileText: string): Readonly<Record<string, string>> => {
  let parsed = undefined as LockfileShape | undefined;
  try {
    parsed = parseJsonWithTrailingCommas(lockfileText) as LockfileShape;
  } catch (err) {
    {
      return {  };
    }
  }
  if (!(parsed) || !(parsed.workspaces)) {
    return {  };
  }
  const workspaces = parsed.workspaces;
  const out = {  } as Record<string, string>;
  for (const key of (Object.keys(workspaces)).sort()) {
    {
      if (key === "") {
        continue;
      }
      const entry = workspaces[key];
      if (!(entry)) {
        continue;
      }
      if (((typeof entry.name) === "string") && (((entry.name as string)).length > 0) && ((typeof entry.version) === "string")) {
        out[(entry.name as string)] = entry.version as string;
      }
    }
  }
  return out;
};

/** Compares declared workspace package versions against bun.lock workspace versions in deterministic package-name order. */
export const auditLockfileWorkspaceVersions = (declaredVersions: Readonly<Record<string, string>>, lockVersions: Readonly<Record<string, string>>): readonly LockfileWorkspaceVersionRecord[] => {
  const out = [] as LockfileWorkspaceVersionRecord[];
  for (const pkg of (Object.keys(declaredVersions)).sort()) {
    {
      const pkgVersion = declaredVersions[pkg];
      if (!(pkgVersion)) {
        continue;
      }
      const lockfileVersion = lockVersions[pkg] ?? "(missing)";
      out.push({ lockfileVersion, pkg, pkgVersion });
    }
  }
  return out;
};

/** Reads declared name/version pairs from packages/*\/package.json under repoRoot. */
export const collectDeclaredWorkspaceVersions = (repoRoot: string): Readonly<Record<string, string>> => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    return {  };
  }
  const declared = {  } as Record<string, string>;
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const pkgPath = join(packagesDir, entry.name, "package.json");
      if (!(existsSync(pkgPath))) {
        continue;
      }
      let manifest = undefined as PkgManifestShape | undefined;
      try {
        manifest = JSON.parse(readFileSync(pkgPath, "utf8")) as PkgManifestShape;
      } catch (err) {
        {
          continue;
        }
      }
      if (manifest && ((typeof manifest.name) === "string") && ((typeof manifest.version) === "string") && (((manifest.version as string)).length > 0)) {
        declared[(manifest.name as string)] = manifest.version as string;
      }
    }
  }
  return declared;
};
