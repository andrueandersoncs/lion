// Generated from specs/metrics/policy-structural-lion-editing-merge-skills.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing dogfooding of Lion's 12 structural AST, refactoring, semantic merge-file, doc, and skill CLI subcommands across @lionlang/agent, .gitattributes, worker prompts, AGENTS.md, and CLI_SUBCOMMAND_REGISTRY.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const REQUIRED_AGENT_STRUCTURAL_TOOLS: readonly string[] = ["lion-view", "lion-edit", "lion-rename", "lion-refs", "lion-find", "lion-holes", "lion-move", "lion-doc"];

export const REQUIRED_STRUCTURAL_CLI_COMMANDS: readonly string[] = ["view", "holes", "edit", "done", "abort", "rename", "move", "find", "refs", "merge-file", "doc", "skill"];

const readRepoText = (repoRoot: string, relPath: string): string => {
  const full = join(repoRoot, relPath);
  if (!(existsSync(full))) {
    {
      return "";
    }
  }
  return readFileSync(full, "utf8");
};

const pushGap = (atoms: unknown[], surface: string, subject: string, detail: string): void => {
  atoms.push(["structural_editing_dogfood_gap", surface, ["quote", subject], ["quote", detail]]);
};

const auditAgentStructuralTools = (repoRoot: string, atoms: unknown[]): void => {
  const models = readRepoText(repoRoot, "packages/agent/src/models.ts");
  const runtime = readRepoText(repoRoot, "packages/agent/src/runtime.ts");
  const headless = readRepoText(repoRoot, "packages/agent/src/headless.ts");
  for (const toolName of REQUIRED_AGENT_STRUCTURAL_TOOLS) {
    {
      const quoted = `"${toolName}"`;
      if (!(models.includes(quoted))) {
        pushGap(atoms, "agent-tool", toolName, "missing from packages/agent/src/models.ts");
      }
      if (!(runtime.includes(`case ${quoted}:`))) {
        pushGap(atoms, "agent-tool", `${toolName}:runtime`, "missing dispatch case in packages/agent/src/runtime.ts");
      }
      if (!(headless.includes(quoted))) {
        pushGap(atoms, "agent-tool", `${toolName}:quarantine`, "missing from QUARANTINED_BLOCKED_TOOLS in packages/agent/src/headless.ts");
      }
    }
  }
};

const auditMergeFileAndPrompts = (repoRoot: string, atoms: unknown[]): void => {
  const ga = readRepoText(repoRoot, ".gitattributes");
  if (!(ga.includes("lion merge-file"))) {
    pushGap(atoms, "merge-file", ".gitattributes:lion-merge-file", "missing lion merge-file driver documentation/routing in .gitattributes");
  }
  if (!(ga.includes("merge=lion-merge-file"))) {
    pushGap(atoms, "merge-file", ".gitattributes:attr", "missing merge=lion-merge-file attribute mapping in .gitattributes");
  }
  const md = readRepoText(repoRoot, "packages/metrics/src/merge-driver.ts");
  if (!(md.includes("LION_MERGE_FILE_DRIVER_NAME"))) {
    pushGap(atoms, "merge-file", "merge-driver:install", "missing LION_MERGE_FILE_DRIVER_NAME in packages/metrics/src/merge-driver.ts");
  }
  const wh = readRepoText(repoRoot, "packages/metrics/src/worker-cli-helpers.ts");
  if (!((wh.includes("lion-edit") && wh.includes("lion doc")))) {
    pushGap(atoms, "worker-prompt", "worker-cli-helpers", "worker prompt must direct agents to lion-edit and lion doc");
  }
  const ag = readRepoText(repoRoot, "docs-model/repo/agents.json");
  if (!(((ag.includes("lion ast merge-file") || ag.includes("lion merge-file")) && ag.includes("lion skill")))) {
    pushGap(atoms, "worker-prompt", "docs-model/repo/agents.json", "AGENTS.md source must document lion merge-file and lion skill");
  }
};

/** Collects Datalog facts auditing structural Lion AST editing tools, lion merge-file driver wiring, worker prompts, and all 12 CLI subcommands. */
export const collectStructuralEditingMergeSkillsAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  auditAgentStructuralTools(repoRoot, atoms);
  auditMergeFileAndPrompts(repoRoot, atoms);
  const cliIdx = readRepoText(repoRoot, "packages/cli/src/index.ts");
  const astCmds = readRepoText(repoRoot, "packages/cli/src/ast-commands.ts");
  const hasAstGroup = cliIdx.includes("\"name\": \"ast\"");
  for (const cmd of REQUIRED_STRUCTURAL_CLI_COMMANDS) {
    if (!((cliIdx.includes(`"name": "${cmd}"`) || (hasAstGroup && astCmds.includes(`Command.make("${cmd}"`))))) {
      pushGap(atoms, "cli-cmd", cmd, "missing from CLI_SUBCOMMAND_REGISTRY or astCommand subcommands in packages/cli/src/");
    }
  }
  return atoms;
};

/** Formats actionable policy hints for structural Lion editing, merge-file, and skills dogfooding gaps. */
export const formatStructuralEditingMergeSkillsHint = (violation: PolicyViolationHintInput): string | undefined => {
  if ((violation.kind === "structural-agent-tool-missing") || (violation.kind === "structural-merge-file-driver-missing") || (violation.kind === "structural-worker-prompt-missing") || (violation.kind === "structural-cli-cmd-missing")) {
    {
      return `restore structural Lion dogfooding wiring for ${violation.subject} (${violation.detail})`;
    }
  }
  return undefined;
};

export const structuralLionEditingMergeSkillsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectStructuralEditingMergeSkillsAtoms(repoRoot)), "formatHint": formatStructuralEditingMergeSkillsHint, "name": "structural-lion-editing-merge-skills" };
