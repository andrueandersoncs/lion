// Generated from specs/metrics/policy-living-arch-and-hook-hygiene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy collector enforcing living-architecture verbatim anchor + workspace Reflexion convergence on every commit, .gitignore .lion/* allowlist hygiene, and .husky/pre-commit git add -u safety.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { extractAnchorsFromJson, extractModeledEdgesFromJson, verifyAnchorsInRepo } from "../../../cli/src/arch-ops.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const REQUIRED_DOT_LION_ALLOWLIST: readonly string[] = ["!.lion/conventions.md", "!.lion/evidence.json", "!.lion/model.json"];

/** Checks .gitignore text for blanket .lion/ directory ignores or missing allowlist negations when .lion/* is ignored. */
export const auditGitignoreForDotLion = (content: string): readonly string[] => {
  const lines = (content.split(/\r?\n/)).map(((l) => l.trim()));
  const active = lines.filter(((l) => (l.length > 0) && !(l.startsWith("#"))));
  const activeSet = new Set(active);
  const issues = [] as string[];
  for (const line of active) {
    if ((line === ".lion/") || (line === ".lion")) {
      (issues).push(line);
    }
  }
  if ((activeSet).has(".lion/*")) {
    for (const req of REQUIRED_DOT_LION_ALLOWLIST) {
      if (!((activeSet).has(req))) {
        (issues).push(`missing ${req}`);
      }
    }
  }
  return issues;
};

/** Checks .husky/pre-commit for bare git add commands lacking -u which fail when re-staging gitignored tracked files. */
export const auditPrecommitForUnsafeGitAdd = (content: string): readonly string[] => {
  const lines = content.split(/\r?\n/);
  const issues = [] as string[];
  for (const rawLine of lines) {
    {
      const trimmed = rawLine.trim();
      if ((trimmed.length === 0) || trimmed.startsWith("#")) {
        continue;
      }
      if (trimmed.includes("git add ") && !(trimmed.includes("git add -u"))) {
        (issues).push(trimmed);
      }
    }
  }
  return issues;
};

/** Collects living_arch_problem, gitignore_blanket_ignores_dot_lion, and precommit_hook_unsafe_git_add Lion fact atoms for a repository. */
export const collectLivingArchAndHookHygieneAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  const modelPath = join(root, ".lion", "model.json");
  const evidencePath = join(root, ".lion", "evidence.json");
  if (existsSync(modelPath)) {
    try {
      {
        const modelJson = JSON.parse(readFileSync(modelPath, "utf8"));
        const evJson = existsSync(evidencePath) ? JSON.parse(readFileSync(evidencePath, "utf8")) : modelJson;
        const evidence = extractAnchorsFromJson(evJson);
        const modeledEdges = extractModeledEdgesFromJson(modelJson);
        const summary = verifyAnchorsInRepo({ evidence, modeledEdges, "reflexion": true, "repoRoot": root, "strictSecrets": true });
        for (const prob of summary.problems) {
          (atoms).push(["living_arch_problem", ["quote", prob.subject], ["quote", prob.kind], ["quote", prob.message]]);
        }
      }
    } catch (err) {
      {
        const errMsg = err instanceof Error ? err.message : String(err);
        (atoms).push(["living_arch_problem", ["quote", ".lion/model.json"], ["quote", "parse_error"], ["quote", errMsg]]);
      }
    }
  }
  const gitignorePath = join(root, ".gitignore");
  if (existsSync(gitignorePath)) {
    for (const line of auditGitignoreForDotLion(readFileSync(gitignorePath, "utf8"))) {
      (atoms).push(["gitignore_blanket_ignores_dot_lion", ["quote", line]]);
    }
  }
  const precommitPath = join(root, ".husky", "pre-commit");
  if (existsSync(precommitPath)) {
    for (const line of auditPrecommitForUnsafeGitAdd(readFileSync(precommitPath, "utf8"))) {
      (atoms).push(["precommit_hook_unsafe_git_add", ["quote", line]]);
    }
  }
  return atoms;
};

const formatLivingArchAndHookHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "living-arch-reflexion-problem") {
    return `update .lion/model.json and .lion/evidence.json to resolve ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "gitignore-blanket-ignores-dot-lion") {
    return `replace blanket .lion/ ignore in .gitignore (${violation.detail}) with .lion/* plus explicit !.lion/model.json, !.lion/evidence.json, !.lion/conventions.md`;
  }
  if (violation.kind === "precommit-hook-unsafe-git-add") {
    return `replace bare git add in .husky/pre-commit (${violation.detail}) with git add -u --`;
  }
  return undefined;
};

export const livingArchAndHookHygieneExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectLivingArchAndHookHygieneAtoms(repoRoot)), "formatHint": formatLivingArchAndHookHint, "name": "living-arch-and-hook-hygiene" };
