// Generated from specs/metrics/policy-feature-dogfood-and-provenance.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/policy/feature-dogfood-and-provenance.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";
import { loadOpsAppProgram } from "../ops-app-loader.ts";

const ENQUEUE_CALL_RE = /\benqueueWorkTask\s*\(/g;

export function auditEnqueueProvenanceInSource(relPath: string, content: string): readonly string[] {
  const issues: string[] = [] as string[];
  if (((relPath.includes("/tests/") || relPath.endsWith(".test.ts")) || relPath.endsWith("work-queue.ts")) || relPath.includes("/policy/")) {
    {
      return issues;
    }
  }
  const matches = content.matchAll(ENQUEUE_CALL_RE);
  for (const m of matches) {
    {
      const idx = m.index ?? 0;
      const windowText = content.slice(idx, Math.min(content.length, (idx + 900)));
      if (!(windowText.includes("provenance")) && !(windowText.includes("task.provenance"))) {
        {
          issues.push(`unattributed-enqueueWorkTask at offset ${idx}: every production enqueueWorkTask call must pass explicit provenance`);
        }
      }
    }
  }
  return issues;
}

const countBareUiTablesOutsideAllowed = (node: unknown, insideAllowed: boolean): number => {
  if (Array.isArray(node)) {
    {
      if (node[0] === "ui/table") {
        {
          return insideAllowed ? 0 : 1;
        }
      }
      let nextAllowed = insideAllowed;
      if ((node[0] === "define") && ((node[1] === "paginate_table") || (node[1] === "render_md_table"))) {
        {
          nextAllowed = true;
        }
      }
      let sum = 0;
      for (const child of node) {
        {
          sum += countBareUiTablesOutsideAllowed(child, nextAllowed);
        }
      }
      return sum;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      let sum = 0;
      for (const val of Object.values((node as Record<string, unknown>))) {
        {
          sum += countBareUiTablesOutsideAllowed(val, insideAllowed);
        }
      }
      return sum;
    }
  }
  return 0;
};

export function auditOpsAppPagination(appForms: unknown): readonly string[] {
  const issues: string[] = [] as string[];
  if (!(Array.isArray(appForms))) {
    {
      return ["ops-app-invalid: packages/metrics/ops/app.lion.json must be a Lion array"];
    }
  }
  const hasPaginate = appForms.some(((f) => (Array.isArray(f) && (f[0] === "define")) && (f[1] === "paginate_table")));
  if (!(hasPaginate)) {
    {
      issues.push("missing-paginate-table: packages/metrics/ops/app.lion.json must define universal paginate_table");
    }
  }
  const bareCount = countBareUiTablesOutsideAllowed(appForms, false);
  if (bareCount > 0) {
    {
      issues.push(`unpaginated-ui-table: found ${bareCount} bare ui/table call(s) outside paginate_table`);
    }
  }
  return issues;
}

export function auditAgentsDogfoodMandate(text: string): readonly string[] {
  const issues: string[] = [] as string[];
  if ((!(text.includes("Mission Control")) || !(text.includes("dogfood"))) || !(text.includes("work/task_provenance"))) {
    {
      issues.push("missing-dogfood-mandate: AGENTS.md / docs-model/repo/agents.json must mandate immediate Mission Control + AGENTS.md dogfooding and work/task_provenance");
    }
  }
  if ((!(text.includes("comprehensiveness")) || !(text.includes("combinatorial"))) || (!(text.includes("intensional")) || !(text.includes("proof/prove")))) {
    {
      issues.push("missing-comprehensiveness-mandate: AGENTS.md / docs-model/repo/agents.json must mandate Lion comprehensiveness/combinatorial-pair proofs via proof/prove for finite-set enumerations");
    }
  }
  return issues;
}

const collectTsFiles = (dir: string, root: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    {
      return;
    }
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          if ((((entry.name !== "dist") && (entry.name !== "node_modules")) && (entry.name !== "tests")) && (entry.name !== "policy")) {
            {
              collectTsFiles(full, root, out);
            }
          }
        }
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        {
          out.push(full.slice((root.length + 1)));
        }
      }
    }
  }
};

export const FEATURE_DOGFOOD_AND_PROVENANCE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => {
  const root = resolve(repoRoot);
  const facts: unknown[] = [] as unknown[];
  const files: string[] = [] as string[];
  collectTsFiles(join(root, "packages/metrics/src"), root, files);
  for (const rel of files) {
    {
      const content = readFileSync(join(root, rel), "utf8");
      for (const issue of auditEnqueueProvenanceInSource(rel, content)) {
        {
          facts.push(["feature_dogfood_provenance_problem", ["quote", rel], ["quote", "provenance"], ["quote", issue]]);
        }
      }
    }
  }
  const appPath = join(root, "packages/metrics/ops/app.lion.json");
  if (existsSync(appPath)) {
    {
      const parsed = loadOpsAppProgram(root) as unknown;
      for (const issue of auditOpsAppPagination(parsed)) {
        {
          facts.push(["feature_dogfood_provenance_problem", ["quote", "packages/metrics/ops/app.lion.json"], ["quote", "pagination"], ["quote", issue]]);
        }
      }
    }
  }
  for (const rel of ["docs-model/repo/agents.json", "AGENTS.md"]) {
    {
      const full = join(root, rel);
      if (existsSync(full)) {
        {
          const text = readFileSync(full, "utf8");
          for (const issue of auditAgentsDogfoodMandate(text)) {
            {
              facts.push(["feature_dogfood_provenance_problem", ["quote", rel], ["quote", "dogfood"], ["quote", issue]]);
            }
          }
        }
      }
    }
  }
  if (!(existsSync(join(root, "packages/core/src/evaluation/incomplete.ts")))) {
    {
      facts.push(["feature_dogfood_provenance_problem", ["quote", "packages/core/src/evaluation/incomplete.ts"], ["quote", "core-typed-holes"], ["quote", "typed-hole live incomplete evaluation must live in @lionlang/core/evaluation/incomplete"]]);
    }
  }
  return facts;
}), "formatHint": ((input: PolicyViolationHintInput) => {
  if (input.kind !== "feature-dogfood-and-provenance") {
    {
      return undefined;
    }
  }
  return `Fix ${input.subject}: ${input.detail}. Ensure every enqueueWorkTask passes provenance, every Mission Control table uses paginate_table, and new features are wired into Mission Control + AGENTS.md.`;
}), "name": "feature-dogfood-and-provenance" };
