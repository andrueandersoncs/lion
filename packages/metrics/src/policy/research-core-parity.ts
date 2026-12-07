// Generated from specs/metrics/policy-research-core-parity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every relation declared in `skills/lion-research/assets/core.json` matches `research/steps/00-core.json`, every typographic quote normalizer surface stays synced with canonical `@lionlang/core/modules/string`, and published standalone skill scripts carry zero workspace or cross-skill imports. Auto-discovered by `packages/metrics/src/policy/extensions.ts`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isCanonicalTypographicSource, isStandaloneSkillScript } from "../research-core-parity-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface DeclaredRelation {
  readonly arity: number;
  readonly name: string;
}

const SKILL_CORE_REL = "skills/lion-research/assets/core.json";

const REPO_CORE_REL = "research/steps/00-core.json";

const SINGLE_QUOTES_SIG = "SINGLE_QUOTES = /[\\u2018\\u2019\\u201a\\u201b\\u2032]/g";

const DOUBLE_QUOTES_SIG = "DOUBLE_QUOTES = /[\\u201c\\u201d\\u201e\\u201f\\u2033]/g";

const DASHES_SIG = "DASHES = /[\\u2010-\\u2015\\u2212]/g";

const ELLIPSIS_SIG = "ELLIPSIS = /\\u2026/g";

const WHITESPACE_SIG = "WHITESPACE = /\\s+/g";

const WORKSPACE_IMPORT_RE: RegExp = /(?:from\s+|import\(\s*)["'`]@lionlang\//;

const CROSS_SKILL_IMPORT_RE: RegExp = /from\s+["'`][^"'`]*\.\.\/lion-(?:reasoning|research)\//;

const REGEX_NORMALIZER_SURFACES: readonly (readonly [string, string])[] = [["packages/core/src/modules/string.ts", "export const normalizeText"], ["skills/lion-research/scripts/check-quotes.mjs", "export const normalize"], ["skills/lion-reasoning/scripts/lib.mjs", "export const normalize"]];

const CORE_IMPORT_NORMALIZER_SURFACES: readonly string[] = ["packages/agent/src/grounding.ts", "packages/site-runtime/src/research-markdown.ts"];

const STANDALONE_SKILL_DIRS: readonly string[] = ["skills/lion-research/scripts", "skills/lion-research/evals", "skills/lion-reasoning/scripts"];

const REPO_ONLY_SKILL_SCRIPTS: ReadonlySet<string> = new Set<string>(["skills/lion-research/scripts/live-probes.mjs"]);

export const extractDeclaredRelations = (program: unknown): readonly DeclaredRelation[] => {
  if (!(Array.isArray(program)) || (program[0] !== "begin")) {
    return [];
  }
  const seen = new Map<string, number>();
  for (const form of program.slice(1)) {
    if (Array.isArray(form) && (form[0] === "relation") && ((typeof form[1]) === "string") && Array.isArray(form[2])) {
      seen.set(form[1], form[2].length);
    }
  }
  return (([...(seen.entries())]).sort(((__p0, __p1) => {
  const a = __p0[0];
  const b = __p1[0];
  return a < b ? -1 : Number((a > b));
}))).map(((__p0) => ({ "arity": __p0[1], "name": __p0[0] })));
};

const readRelationsFromFile = (repoRoot: string, relPath: string): readonly DeclaredRelation[] => {
  const full = join(repoRoot, relPath);
  if (!(existsSync(full))) {
    return [];
  }
  try {
    return extractDeclaredRelations(JSON.parse(readFileSync(full, "utf8")));
  } catch (_err) {
    return [];
  }
};

/** Checks whether a standalone or canonical source file defines all 5 canonical typographic normalizer regexes and its expected export. */
export const checkCanonicalTypographicSurface = (sourceText: string, requiredExport: string): boolean =>
  isCanonicalTypographicSource(sourceText.includes(SINGLE_QUOTES_SIG), sourceText.includes(DOUBLE_QUOTES_SIG), sourceText.includes(DASHES_SIG), sourceText.includes(ELLIPSIS_SIG), sourceText.includes(WHITESPACE_SIG), sourceText.includes(requiredExport));

/** Checks whether a workspace consumer imports and calls normalizeText from @lionlang/core/modules/string. */
export const checkCoreNormalizerConsumer = (sourceText: string): boolean =>
  sourceText.includes("@lionlang/core/modules/string") && sourceText.includes("normalizeText(");

/** Returns true iff a published skill script has zero workspace (@lionlang/*) or cross-skill sibling imports. */
export const auditStandaloneSkillScript = (sourceText: string): boolean =>
  isStandaloneSkillScript(WORKSPACE_IMPORT_RE.test(sourceText), CROSS_SKILL_IMPORT_RE.test(sourceText));

const walkSkillMjsFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const ent of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walkSkillMjsFiles(full, out);
      } else if (ent.isFile() && ent.name.endsWith(".mjs")) {
        out.push(full);
      }
    }
  }
};

const collectTypographicParityAtoms = (repoRoot: string, atoms: unknown[]): void => {
  for (const entry of REGEX_NORMALIZER_SURFACES) {
    {
      const relPath = entry[0];
      const requiredExport = entry[1];
      const full = join(repoRoot, relPath);
      const ok = existsSync(full) && checkCanonicalTypographicSurface(readFileSync(full, "utf8"), requiredExport);
      atoms.push(["typographic_normalizer_surface", ["quote", relPath], ok]);
    }
  }
  for (const relPath of CORE_IMPORT_NORMALIZER_SURFACES) {
    {
      const full = join(repoRoot, relPath);
      const ok = existsSync(full) && checkCoreNormalizerConsumer(readFileSync(full, "utf8"));
      atoms.push(["typographic_normalizer_surface", ["quote", relPath], ok]);
    }
  }
};

const collectStandaloneSkillAtoms = (repoRoot: string, atoms: unknown[]): void => {
  const files = [] as string[];
  for (const dirRel of STANDALONE_SKILL_DIRS) {
    walkSkillMjsFiles(join(repoRoot, dirRel), files);
  }
  files.sort();
  for (const absPath of files) {
    {
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      if (REPO_ONLY_SKILL_SCRIPTS.has(relPath)) {
        continue;
      }
      const ok = auditStandaloneSkillScript(readFileSync(absPath, "utf8"));
      atoms.push(["skill_standalone_script", ["quote", relPath], ok]);
    }
  }
};

export const collectResearchCoreParityAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const rel of readRelationsFromFile(repoRoot, SKILL_CORE_REL)) {
    atoms.push(["skill_research_core_relation", ["quote", rel.name], rel.arity]);
  }
  for (const rel of readRelationsFromFile(repoRoot, REPO_CORE_REL)) {
    atoms.push(["repo_research_core_relation", ["quote", rel.name], rel.arity]);
  }
  collectTypographicParityAtoms(repoRoot, atoms);
  collectStandaloneSkillAtoms(repoRoot, atoms);
  return atoms;
};

export const formatResearchCoreParityHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "research-core-relation-drift") {
    return `sync relation \`${violation.subject}\` in \`${REPO_CORE_REL}\` with \`${SKILL_CORE_REL}\` (${violation.detail})`;
  }
  if (violation.kind === "typographic-normalizer-drift") {
    return `sync typographic quote/dash/ellipsis normalizer in \`${violation.subject}\` with \`@lionlang/core/modules/string\` (${violation.detail})`;
  }
  if (violation.kind === "skill-standalone-import") {
    return `remove workspace (\`@lionlang/*\`) or sibling skill import from \`${violation.subject}\` (${violation.detail})`;
  }
  return undefined;
};

export const researchCoreParityExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchCoreParityAtoms(repoRoot)), "formatHint": formatResearchCoreParityHint, "name": "research-core-parity" };
