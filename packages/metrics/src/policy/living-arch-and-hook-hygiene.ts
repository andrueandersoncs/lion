/**
 * Modular policy collector enforcing living-architecture verbatim anchor +
 * workspace Reflexion convergence, direct `.lion/model.json` Datalog
 * `layer_violation` and `in_cycle` evaluation via `@lionlang/arch` (5-in-1 kernel),
 * and `.gitignore` `.lion/*` allowlist hygiene.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  evaluateArchModelInvariants,
  verifyLionArchitecture,
} from "@lionlang/arch";
import type { PolicyExtensionSpec } from "./types.ts";

export interface ArchModelDatalogProblem {
  readonly kind: "layer_violation" | "in_cycle";
  readonly message: string;
  readonly subject: string;
}

export const REQUIRED_DOT_LION_ALLOWLIST: readonly string[] = [
  "!.lion/conventions.md",
  "!.lion/evidence.json",
  "!.lion/model.json",
];

/** Evaluates a `.lion/model.json` program on the 5-in-1 `@lionlang/core` kernel via `@lionlang/arch` and reports derived `layer_violation` or `in_cycle` rows. */
export const evaluateArchModelDatalog = (
  modelRaw: string
): readonly ArchModelDatalogProblem[] => {
  const parsed: unknown = JSON.parse(modelRaw);
  const summary = evaluateArchModelInvariants(parsed);
  const problems: ArchModelDatalogProblem[] = [];
  for (const lv of summary.layerViolations) {
    problems.push({
      kind: "layer_violation",
      message: lv.reason,
      subject: `${lv.src} -> ${lv.tgt}`,
    });
  }
  for (const nodeId of summary.cycles) {
    problems.push({
      kind: "in_cycle",
      message: `architecture cycle involves ${nodeId}`,
      subject: nodeId,
    });
  }
  return problems;
};

/** Checks `.gitignore` text for blanket `.lion/` directory ignores or missing allowlist negations when `.lion/*` is ignored. */
export const auditGitignoreForDotLion = (
  content: string
): readonly string[] => {
  const lines = content.split(/\r?\n/).map((l) => l.trim());
  const active = lines.filter((l) => l.length > 0 && !l.startsWith("#"));
  const activeSet = new Set(active);
  const issues: string[] = [];
  for (const line of active) {
    if (line === ".lion/" || line === ".lion") {
      issues.push(line);
    }
  }
  if (activeSet.has(".lion/*")) {
    for (const req of REQUIRED_DOT_LION_ALLOWLIST) {
      if (!activeSet.has(req)) {
        issues.push(`missing ${req}`);
      }
    }
  }
  return issues;
};

/** Collects `living_arch_problem` (anchors, Reflexion, and Datalog `layer_violation`/`in_cycle`) and `gitignore_blanket_ignores_dot_lion` Lion fact atoms. */
export const collectLivingArchAndHookHygieneAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  const root = resolve(repoRoot);
  const modelPath = join(root, ".lion", "model.json");
  if (existsSync(modelPath)) {
    try {
      const modelRaw = readFileSync(modelPath, "utf8");
      for (const dprob of evaluateArchModelDatalog(modelRaw)) {
        atoms.push([
          "living_arch_problem",
          ["quote", dprob.subject],
          ["quote", dprob.kind],
          ["quote", dprob.message],
        ]);
      }
      const summary = verifyLionArchitecture(root);
      for (const prob of summary.problems) {
        atoms.push([
          "living_arch_problem",
          ["quote", prob.subject],
          ["quote", prob.kind],
          ["quote", prob.message],
        ]);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      atoms.push([
        "living_arch_problem",
        ["quote", ".lion/model.json"],
        ["quote", "parse_error"],
        ["quote", errMsg],
      ]);
    }
  }
  const gitignorePath = join(root, ".gitignore");
  if (existsSync(gitignorePath)) {
    for (const line of auditGitignoreForDotLion(
      readFileSync(gitignorePath, "utf8")
    )) {
      atoms.push(["gitignore_blanket_ignores_dot_lion", ["quote", line]]);
    }
  }
  return atoms;
};

export const livingArchAndHookHygieneExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectLivingArchAndHookHygieneAtoms(repoRoot),
  name: "living-arch-and-hook-hygiene",
};
