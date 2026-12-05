// Generated from specs/metrics/policy-research-core-parity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every relation declared in `skills/lion-research/assets/core.json` is also declared with matching arity in `research/steps/00-core.json` so repository research models never drift behind the `lion-research` skill's canonical core vocabulary. Auto-discovered by `packages/metrics/src/policy/extensions.ts` with zero edits to any shared registry file.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface DeclaredRelation {
  readonly arity: number;
  readonly name: string;
}

const SKILL_CORE_REL = "skills/lion-research/assets/core.json";

const REPO_CORE_REL = "research/steps/00-core.json";

export const extractDeclaredRelations = (program: unknown): readonly DeclaredRelation[] => {
  if (!(Array.isArray(program)) || (program[0] !== "begin")) {
    {
      return [];
    }
  }
  const seen = new Map<string, number>();
  for (const form of program.slice(1)) {
    {
      if (((Array.isArray(form) && (form[0] === "relation")) && ((typeof form[1]) === "string")) && Array.isArray(form[2])) {
        {
          seen.set(form[1], form[2].length);
        }
      }
    }
  }
  return (([...(seen.entries())]).sort(((__p0, __p1) => {
  const a = __p0[0];
  const b = __p1[0];
  return a < b ? -1 : Number((a > b));
}))).map(((__p0) => {
  const name = __p0[0];
  const arity = __p0[1];
  return { arity, name };
}));
};

const readRelationsFromFile = (repoRoot: string, relPath: string): readonly DeclaredRelation[] => {
  const full = join(repoRoot, relPath);
  if (!(existsSync(full))) {
    {
      return [];
    }
  }
  try {
    {
      return extractDeclaredRelations(JSON.parse(readFileSync(full, "utf8")));
    }
  } catch (_err) {
    {
      return [];
    }
  }
};

export const collectResearchCoreParityAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const rel of readRelationsFromFile(repoRoot, SKILL_CORE_REL)) {
    {
      atoms.push(["skill_research_core_relation", ["quote", rel.name], rel.arity]);
    }
  }
  for (const rel of readRelationsFromFile(repoRoot, REPO_CORE_REL)) {
    {
      atoms.push(["repo_research_core_relation", ["quote", rel.name], rel.arity]);
    }
  }
  return atoms;
};

export const formatResearchCoreParityHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "research-core-relation-drift" ? `sync relation \`${violation.subject}\` in \`${REPO_CORE_REL}\` with \`${SKILL_CORE_REL}\` (${violation.detail})` : undefined;

export const researchCoreParityExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchCoreParityAtoms(repoRoot)), "formatHint": formatResearchCoreParityHint, "name": "research-core-parity" };
