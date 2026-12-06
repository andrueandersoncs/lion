// Generated from specs/metrics/policy-lockfile-workspace-version-sync.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every versioned workspace package in packages/*\/package.json matches its recorded workspace version in bun.lock so bun pm pack / bun publish never resolve workspace:* to a stale version.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { auditLockfileWorkspaceVersions, collectDeclaredWorkspaceVersions, parseLockfileWorkspaceVersions } from "../lockfile-workspace-versions.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export { auditLockfileWorkspaceVersions, collectDeclaredWorkspaceVersions, type LockfileWorkspaceVersionRecord, parseLockfileWorkspaceVersions } from "../lockfile-workspace-versions.ts";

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
