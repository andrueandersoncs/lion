// Generated from specs/metrics/policy-cli-flag-and-default-hygiene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/policy/cli-flag-and-default-hygiene.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveAgentModelFromEnv } from "../../../agent/src/models.ts";
import { resolveRunnerKind } from "../agent-runner.ts";
import { normalizeIntegrityMode } from "../worker-verifier.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const STALE_CLAUDE_USAGE_RE = /--runner\s+<[^>]*claude[^>]*>|Agent runner:\s*agy\s*\(default\),\s*claude/i;

const STALE_DOMAIN_RE = /https?:\/\/lionlang\.org\b/i;

export function auditCliDefaultContractText(relPath: string, content: string): readonly string[] {
  const issues: string[] = [] as string[];
  if (relPath.startsWith("packages/cli/src/") && STALE_DOMAIN_RE.test(content)) {
    {
      issues.push("stale-domain: replace lionlang.org with lionlang.dev");
    }
  }
  if (relPath.startsWith("packages/metrics/src/") && STALE_CLAUDE_USAGE_RE.test(content)) {
    {
      issues.push("stale-runner-help: usage text still advertises removed claude runner");
    }
  }
  return issues;
}

export function auditLiveAppDefaults(repoRoot?: string): readonly [string, string, string][] {
  const problems: [string, string, string][] = [] as [string, string, string][];
  if (normalizeIntegrityMode(undefined) !== "strict") {
    {
      problems.push(["worker-verifier", "default", "normalizeIntegrityMode(undefined) must default to strict"]);
    }
  }
  if (resolveRunnerKind(undefined) !== "lion") {
    {
      problems.push(["agent-runner", "default", "resolveRunnerKind(undefined) must default to lion"]);
    }
  }
  const agentDef = resolveAgentModelFromEnv({  });
  if (agentDef.provider !== "agy") {
    {
      problems.push(["agent", "default", "resolveAgentModelFromEnv({}) must fall back cleanly to agy"]);
    }
  }
  if (repoRoot !== undefined) {
    {
      const root = resolve(repoRoot);
      const checks: readonly [string, string, string, string][] = [["packages/metrics/worker.ts", "slot-child", "worker", "bun run worker must support --slot-child process isolation and opt-in --strict-procedure fast path"], ["packages/metrics/merge-queue.ts", "no-auto-resolve-conflicts", "merge-queue", "bun run merge-queue must default autoResolveConflicts ON with --no-auto-resolve-conflicts opt-out"], ["packages/metrics/ops.ts", "no-research", "ops", "bun run ops must default 24/7 autonomy ON with --no-research opt-out"], ["packages/metrics/quality.ts", "no-proof", "quality", "bun run quality must default proof ON with --no-proof opt-out"]];
      for (const row of checks) {
        {
          const full = join(root, row[0]);
          if (existsSync(full)) {
            {
              const text = readFileSync(full, "utf8");
              if (!(text.includes(row[1]))) {
                {
                  problems.push([row[2], "default", row[3]]);
                }
              }
            }
          }
        }
      }
    }
  }
  return problems;
}

function scanDirTsFiles(root: string, relDir: string, out: string[]): void {
  const abs = join(root, relDir);
  if (!(existsSync(abs))) {
    {
      return;
    }
  }
  for (const entry of readdirSync(abs, { "withFileTypes": true })) {
    {
      const childRel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        {
          if ((entry.name === "tests") || (entry.name === "dist")) {
            {
              continue;
            }
          }
          scanDirTsFiles(root, childRel, out);
        }
      } else if (entry.name.endsWith(".ts") && !(entry.name.endsWith(".test.ts"))) {
        {
          out.push(childRel);
        }
      }
    }
  }
}

export function collectCliDefaultHygieneAtoms(repoRoot: string): readonly unknown[] {
  const atoms: unknown[] = [] as unknown[];
  const root = resolve(repoRoot);
  const files: string[] = [] as string[];
  scanDirTsFiles(root, "packages/cli/src", files);
  scanDirTsFiles(root, "packages/metrics/src", files);
  for (const rel of files) {
    {
      const full = join(root, rel);
      const content = readFileSync(full, "utf8");
      for (const issue of auditCliDefaultContractText(rel, content)) {
        {
          atoms.push(["cli_default_hygiene_problem", ["quote", rel], ["quote", "text"], ["quote", issue]]);
        }
      }
    }
  }
  for (const item of auditLiveAppDefaults(root)) {
    {
      atoms.push(["cli_default_hygiene_problem", ["quote", item[0]], ["quote", item[1]], ["quote", item[2]]]);
    }
  }
  return atoms;
}

export const CLI_FLAG_AND_DEFAULT_HYGIENE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectCliDefaultHygieneAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "cli-flag-and-default-hygiene" ? `Fix Lion app default/help hygiene in ${violation.subject}: ${violation.detail}.` : undefined), "name": "cli-flag-and-default-hygiene" };
