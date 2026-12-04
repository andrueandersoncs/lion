// Generated from specs/metrics/policy-lockfile-workspace-version-sync.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every versioned workspace package in packages/*\/package.json matches its recorded workspace version in bun.lock so bun pm pack / bun publish never resolve workspace:* to a stale version.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonWithTrailingCommas } from "../affected-root-scope.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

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

export const collectLockfileWorkspaceVersionAtoms = (repoRoot: string): readonly unknown[] => {
  const lockPath = join(repoRoot, "bun.lock");
  if (!(existsSync(lockPath))) {
    return [];
  }
  const declared = collectDeclaredWorkspaceVersions(repoRoot);
  const lockVersions = parseLockfileWorkspaceVersions(readFileSync(lockPath, "utf8"));
  const records = auditLockfileWorkspaceVersions(declared, lockVersions);
  const atoms = [] as unknown[];
  for (const rec of records) {
    {
      atoms.push(["lockfile_workspace_version", ["quote", rec.pkg], ["quote", rec.pkgVersion], ["quote", rec.lockfileVersion]]);
    }
  }
  return atoms;
};

export const formatLockfileWorkspaceVersionHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "lockfile-workspace-version-drift" ? `run \`bun install --lockfile-only\` so \`bun.lock\` matches \`packages/*/package.json\` for \`${violation.subject}\` (${violation.detail}) before packing or publishing` : undefined;

export const lockfileWorkspaceVersionSyncExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectLockfileWorkspaceVersionAtoms(repoRoot)), "formatHint": formatLockfileWorkspaceVersionHint, "name": "lockfile-workspace-version-sync" };
