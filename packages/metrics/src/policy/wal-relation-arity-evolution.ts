// Generated from specs/metrics/policy-wal-relation-arity-evolution.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing shared SQLite WAL relation-arity evolution safety: collects live_policy_relation_arity facts across policy/repo-invariants.json, policy/invariants/*.json, policy/work-queue.json, policy/project-db.json, packages/agent/src/board-ontology.json, packages/metrics/src/message-rules.json, and inline SESSION_MEMORY_PROGRAM / LEGACY_SUMMARY_SCHEMA in packages/metrics/src/mcp-repo.ts (checked against locked_policy_relation_arity and cross-file conflicts in Datalog), detects internal rule/fact/invariant arity mismatches, and enforces the runtime WAL arity-evolution guard in packages/metrics/src/mcp-repo.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type PolicyRelationArityEntry, type PolicyRelationArityIssue, scanPolicyInvariantRelationArities } from "../wal-schema-evolution.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface WalRelationArityAudit {
  readonly entries: readonly PolicyRelationArityEntry[];
  readonly issues: readonly PolicyRelationArityIssue[];
}

export const REQUIRED_MCP_REPO_ARITY_GUARD_TOKENS: readonly string[] = ["stripDeclaredAndIncompatibleForms", "filterCompatibleFactAtoms", "detectSchemaArityMismatches"];

/** Audits policy/repo-invariants.json, policy/invariants/*.json, policy/work-queue.json, policy/project-db.json, packages/agent/src/board-ontology.json, packages/metrics/src/message-rules.json, and inline SESSION_MEMORY_PROGRAM / LEGACY_SUMMARY_SCHEMA in packages/metrics/src/mcp-repo.ts for declared relation arities and internal arity mismatches, and checks packages/metrics/src/mcp-repo.ts for runtime WAL arity-evolution guard tokens. */
export const auditWalRelationArityEvolution = (repoRoot: string): WalRelationArityAudit => {
  const scan = scanPolicyInvariantRelationArities(repoRoot);
  const issues = [...(scan.internalIssues)] as PolicyRelationArityIssue[];
  const mcpRel = "packages/metrics/src/mcp-repo.ts";
  const mcpPath = join(repoRoot, mcpRel);
  if (existsSync(mcpPath)) {
    {
      const mcpText = readFileSync(mcpPath, "utf8");
      for (const tok of REQUIRED_MCP_REPO_ARITY_GUARD_TOKENS) {
        if (!(mcpText.includes(tok))) {
          issues.push({ "detail": `mcp-repo must guard shared SQLite WAL sessions against relation arity evolution (missing: ${tok})`, "subject": mcpRel });
        }
      }
    }
  }
  return { "entries": scan.entries, issues };
};

/** Collects live_policy_relation_arity and wal_relation_arity_violation Datalog atoms for Lion's modular policy engine. */
export const collectWalRelationArityEvolutionAtoms = (repoRoot: string): readonly unknown[] => {
  const audit = auditWalRelationArityEvolution(repoRoot);
  const atoms = [] as unknown[];
  for (const entry of audit.entries) {
    atoms.push(["live_policy_relation_arity", ["quote", entry.name], entry.arity, ["quote", entry.file]]);
  }
  for (const issue of audit.issues) {
    atoms.push(["wal_relation_arity_violation", ["quote", issue.subject], ["quote", issue.detail]]);
  }
  return atoms;
};

/** Formats actionable remediation hints for WAL relation-arity evolution policy violations. */
export const formatWalRelationArityEvolutionHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "wal-relation-arity-mutation") {
    return `declare a new versioned relation name instead of mutating existing WAL relation arity for ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "wal-relation-arity-conflict") {
    return `align conflicting relation arity declarations for ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "wal-relation-arity-guard") {
    return `fix arity mismatch or restore WAL arity guard in ${violation.subject} (${violation.detail})`;
  }
  return undefined;
};

export const walRelationArityEvolutionExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectWalRelationArityEvolutionAtoms(repoRoot)), "formatHint": formatWalRelationArityEvolutionHint, "name": "wal-relation-arity-evolution" };
