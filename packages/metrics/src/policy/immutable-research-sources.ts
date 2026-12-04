// Generated from specs/metrics/policy-immutable-research-sources.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension ensuring every research/probes/**\/*.mjs runner writing into research/sources/ routes through research/probes/safe-runner.mjs and every cited research/sources/*.txt exists on disk.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ResearchProbeWriteAudit {
  readonly file: string;
  readonly guarded: boolean;
  readonly writesSources: boolean;
}

const CITED_SOURCE_RE: RegExp = /research\/sources\/[A-Za-z0-9._-]+\.txt/g;

const DIRECT_SOURCES_WRITE_RE: RegExp = /\bwriteFile(?:Sync)?\s*\(\s*(?:join\([^)]*sources|["'`][^"'`]*research\/sources)/;

const DIRECT_VAR_WRITE_RE: RegExp = /\bwriteFile(?:Sync)?\s*\(\s*(?:outPath|path)\b/;

const SOURCES_ASSIGN_RE: RegExp = /(?:const|let|var)\s+(?:outPath|path)\s*=[^\n]*(?:research\/sources|["']sources["'])/;

const walkMjsFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const ent of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walkMjsFiles(full, out);
      } else if (ent.isFile() && ent.name.endsWith(".mjs")) {
        (out).push(full);
      }
    }
  }
};

/** Checks whether a research/probes/**\/*.mjs script writes into research/sources/ and whether it routes writes through safe-runner.mjs (emitOrSnapshot). */
export const auditResearchProbeScript = (relPath: string, sourceText: string): ResearchProbeWriteAudit => {
  if (relPath === "research/probes/safe-runner.mjs") {
    return { "file": relPath, "guarded": true, "writesSources": false };
  }
  const usesSafeRunner = sourceText.includes("safe-runner.mjs");
  const hasDirectSourcesWrite = DIRECT_SOURCES_WRITE_RE.test(sourceText) || (DIRECT_VAR_WRITE_RE.test(sourceText) && SOURCES_ASSIGN_RE.test(sourceText));
  const writesSources = usesSafeRunner || hasDirectSourcesWrite;
  const guarded = !(writesSources) || (usesSafeRunner && !(hasDirectSourcesWrite));
  return { "file": relPath, guarded, writesSources };
};

export const collectImmutableResearchSourcesAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const scripts = [] as string[];
  walkMjsFiles(join(repoRoot, "research/probes"), scripts);
  scripts.sort();
  for (const absPath of scripts) {
    {
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const audit = auditResearchProbeScript(relPath, readFileSync(absPath, "utf8"));
      if (audit.writesSources) {
        (atoms).push(["research_probe_write_guard", ["quote", audit.file], audit.guarded]);
      }
    }
  }
  const cited = new Set<string>();
  const stepsDir = join(repoRoot, "research/steps");
  if (existsSync(stepsDir)) {
    for (const ent of readdirSync(stepsDir, { "withFileTypes": true })) {
      if (ent.isFile() && ent.name.endsWith(".json")) {
        {
          const txt = readFileSync(join(stepsDir, ent.name), "utf8");
          const matches = txt.match(CITED_SOURCE_RE);
          if (!(((matches) === null))) {
            for (const m of matches) {
              (cited).add(m);
            }
          }
        }
      }
    }
  }
  for (const srcRel of (Array.from(cited)).sort()) {
    (atoms).push(["cited_research_source_exists", ["quote", srcRel], existsSync(join(repoRoot, srcRel))]);
  }
  return atoms;
};

const formatImmutableResearchHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "mutable-research-probe-write") {
    return `route research/sources/ output in ${violation.subject} through emitOrSnapshot from research/probes/safe-runner.mjs (read-only by default, fail-closed on cited sources) (${violation.detail})`;
  }
  if (violation.kind === "missing-cited-research-source") {
    return `restore missing research source ${violation.subject} cited by research/steps/*.json (${violation.detail})`;
  }
  return undefined;
};

export const immutableResearchSourcesExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectImmutableResearchSourcesAtoms(repoRoot)), "formatHint": formatImmutableResearchHint, "name": "immutable-research-sources" };
