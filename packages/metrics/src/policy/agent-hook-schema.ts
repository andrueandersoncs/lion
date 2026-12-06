// Generated from specs/metrics/policy-agent-hook-schema.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy collector enforcing Antigravity's native .agents/hooks.json named-hook schema, worktree-safe CLI hook resolution, and zero config drift across Antigravity and Claude Code hooks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ANTIGRAVITY_LION_HOOK_NAME, checkHooks } from "../../../cli/src/hook-install.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Audits raw .agents/hooks.json text for Antigravity schema violations (legacy Claude top-level hooks key, missing named lion hook, Claude Write|Edit matchers, or bare relative packages/cli/dist/bin.mjs commands). */
export const auditAntigravityHooksJson = (rawJson: string): readonly string[] => {
  const issues = [] as string[];
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!(((parsed.hooks) === undefined))) {
      (issues).push("legacy-claude-hooks-key: top-level `hooks` key is ignored by Antigravity (use named hook key `lion`)");
    }
    const lionBlock = parsed[ANTIGRAVITY_LION_HOOK_NAME];
    if (((typeof lionBlock) !== "object") || (lionBlock === null) || Array.isArray(lionBlock)) {
      (issues).push("missing-named-lion-hook: expected top-level `lion` hook configuration object");
      return issues;
    }
    const lionObj = lionBlock as Record<string, unknown>;
    for (const flatEv of ["SessionStart", "PreInvocation", "Stop"]) {
      {
        const arr = lionObj[flatEv];
        if (!(Array.isArray(arr)) || (arr.length === 0)) {
          (issues).push(`missing-event: ${flatEv}`);
        } else {
          const first = arr[0] as Record<string, unknown>;
          if (!(((first.hooks) === undefined))) {
            (issues).push(`nested-non-tool-event: ${flatEv} must be a flat array of command entries, not wrapped in {hooks:[...]}`);
          }
        }
      }
    }
    for (const toolEv of ["PreToolUse", "PostToolUse"]) {
      {
        const arr = lionObj[toolEv];
        if (!(Array.isArray(arr)) || (arr.length === 0)) {
          (issues).push(`missing-event: ${toolEv}`);
        } else {
          const first = arr[0] as Record<string, unknown>;
          const matcher = String((first.matcher ?? ""));
          if (matcher.includes("Write|Edit")) {
            (issues).push(`claude-tool-matcher: ${toolEv} uses Claude matcher Write|Edit instead of Antigravity edit_file|write_file`);
          }
          if (!(matcher.includes("edit_file"))) {
            (issues).push(`missing-antigravity-matcher: ${toolEv} matcher must match edit_file`);
          }
        }
      }
    }
    if (rawJson.includes("\"bun packages/cli/dist/bin.mjs")) {
      (issues).push("non-worktree-safe-command: bare `bun packages/cli/dist/bin.mjs` fails from .agents/ CWD and unbuilt worktrees");
    }
    return issues;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (issues).push(`invalid-json: ${msg}`);
    return issues;
  }
};

/** Collects agent_hook_schema_problem Lion fact atoms for .agents/hooks.json and .claude/settings.json. */
export const collectAgentHookSchemaAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  const agyPath = join(root, ".agents", "hooks.json");
  if (existsSync(agyPath)) {
    for (const issue of auditAntigravityHooksJson(readFileSync(agyPath, "utf8"))) {
      (atoms).push(["agent_hook_schema_problem", ["quote", ".agents/hooks.json"], ["quote", "schema"], ["quote", issue]]);
    }
  } else {
    (atoms).push(["agent_hook_schema_problem", ["quote", ".agents/hooks.json"], ["quote", "missing"], ["quote", ".agents/hooks.json does not exist"]]);
  }
  try {
    const chk = checkHooks({ "cwd": root, "hosts": ["claude", "antigravity"] });
    for (const rep of chk.reports) {
      if (!(rep.inSync)) {
        const detail = `missing=[${rep.missingEvents.join(",")}] drifted=[${rep.driftedEvents.join(",")}]`;
        (atoms).push(["agent_hook_schema_problem", ["quote", rep.configPath], ["quote", "drift"], ["quote", detail]]);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (atoms).push(["agent_hook_schema_problem", ["quote", ".agents/hooks.json"], ["quote", "check_error"], ["quote", msg]]);
  }
  return atoms;
};

const formatAgentHookSchemaHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "agent-hook-schema-problem") {
    return `run \`bun packages/cli/dist/bin.mjs hooks install --host antigravity && bun packages/cli/dist/bin.mjs hooks install --host claude\` to repair ${violation.subject} (${violation.detail})`;
  }
  return undefined;
};

export const agentHookSchemaExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectAgentHookSchemaAtoms(repoRoot)), "formatHint": formatAgentHookSchemaHint, "name": "agent-hook-schema" };
