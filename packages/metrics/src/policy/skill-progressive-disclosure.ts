// Generated from specs/metrics/policy-skill-progressive-disclosure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing Lion's progressive-disclosure skill router, Agent Skills frontmatter & <=500-line SKILL.md budgets, supply-chain hygiene, and opencode.json / .claude-plugin manifest parity.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { auditSkillDocument, auditSkillManifests } from "../skill-router.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Collects skill_root_router_present, skill_doc_issue, and skill_manifest_issue Lion facts across skills/*, opencode.json, and .claude-plugin/*. */
export const collectSkillProgressiveDisclosureAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const skillsDir = join(repoRoot, "skills");
  const discoveredDirs = [] as string[];
  let hasRootRouter = false;
  if (existsSync(skillsDir)) {
    {
      const dirs = ((readdirSync(skillsDir, { "withFileTypes": true })).filter(((e) => e.isDirectory()))).sort(((a, b) => a.name.localeCompare(b.name)));
      for (const entry of dirs) {
        {
          const dirName = entry.name;
          const relPath = `skills/${dirName}/SKILL.md`;
          const absPath = join(repoRoot, relPath);
          if (!(existsSync(absPath))) {
            {
              atoms.push(["skill_doc_issue", ["quote", relPath], ["quote", "frontmatter"], ["quote", "skill directory is missing required SKILL.md"]]);
              continue;
            }
          }
          discoveredDirs.push(dirName);
          if (dirName.includes("root")) {
            hasRootRouter = true;
          }
          const md = readFileSync(absPath, "utf8");
          const audit = auditSkillDocument(dirName, relPath, md);
          for (const issue of audit.issues) {
            atoms.push(["skill_doc_issue", ["quote", issue.file], ["quote", issue.category], ["quote", issue.detail]]);
          }
        }
      }
    }
  }
  atoms.push(["skill_root_router_present", hasRootRouter]);
  const manifestAudit = auditSkillManifests(repoRoot, discoveredDirs);
  for (const issue of manifestAudit.issues) {
    atoms.push(["skill_manifest_issue", ["quote", issue.file], ["quote", issue.category], ["quote", issue.detail]]);
  }
  return atoms;
};

/** Formats actionable remediation guidance for progressive-disclosure skill router and validator policy violations. */
export const formatSkillProgressiveDisclosureHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "skill-root-router-missing") {
    return `add a max-3 progressive-disclosure root router at skills/lion-skills-root/SKILL.md (${violation.detail})`;
  }
  if (violation.kind === "skill-frontmatter-invalid") {
    return `fix Agent Skills YAML frontmatter in ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "skill-line-budget-exceeded") {
    return `move detailed reference sections from ${violation.subject} into references/ to stay <= 500 lines (${violation.detail})`;
  }
  if (violation.kind === "skill-supply-chain-unsafe") {
    return `remove supply-chain hazard in ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "skill-manifest-drift") {
    return `sync ${violation.subject} with packages/core/package.json and skills/* (${violation.detail})`;
  }
  return undefined;
};

export const skillProgressiveDisclosureExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSkillProgressiveDisclosureAtoms(repoRoot)), "formatHint": formatSkillProgressiveDisclosureHint, "name": "skill-progressive-disclosure" };
