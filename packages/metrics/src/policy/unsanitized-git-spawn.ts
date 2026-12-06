// Generated from specs/metrics/policy-unsanitized-git-spawn.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension scanning TypeScript ASTs under packages/ for git child-process spawns on dynamic cwd or init/clone/worktree subcommands that omit an explicit env option.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createSourceFile, forEachChild, isArrayLiteralExpression, isCallExpression, isIdentifier, isObjectLiteralExpression, isPropertyAccessExpression, isPropertyAssignment, isShorthandPropertyAssignment, isSpreadAssignment, isStringLiteral, type Node, ScriptKind, ScriptTarget } from "typescript";
import { gitSpawnEnvSafe } from "../git-spawn-env-kernel.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface GitSpawnAudit {
  readonly file: string;
  readonly line: number;
  readonly safe: boolean;
}

const SPAWN_CALLEES = new Set<string>(["spawnSync", "spawn", "execFileSync", "execFile"]);

const REPO_INIT_SUBCOMMANDS = new Set<string>(["init", "clone", "worktree"]);

const walkTsFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const name = entry.name;
      if ((name === "node_modules") || (name === "dist") || name.startsWith(".")) {
        continue;
      }
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walkTsFiles(full, out);
      } else if (entry.isFile() && (name.endsWith(".ts") || name.endsWith(".tsx")) && !(name.endsWith(".d.ts"))) {
        out.push(full);
      }
    }
  }
};

const isRawProcessEnvExpr = (node: Node): boolean => {
  if (isPropertyAccessExpression(node) && isIdentifier(node.expression) && (node.expression.text === "process") && (node.name.text === "env")) {
    return true;
  }
  if (isObjectLiteralExpression(node)) {
    for (const p of node.properties) {
      if (isSpreadAssignment(p) && isRawProcessEnvExpr(p.expression)) {
        return true;
      }
    }
  }
  return false;
};

/** Scans a TypeScript source string for git child-process spawns and reports whether each satisfies explicit env sanitization rules. */
export const auditGitSpawnsInSource = (relPath: string, sourceText: string): readonly GitSpawnAudit[] => {
  const kind = relPath.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS;
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, kind);
  const results = [] as GitSpawnAudit[];
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    {
      const node = stack.pop();
      if (node === undefined) {
        continue;
      }
      if (isCallExpression(node)) {
        {
          const expr = node.expression;
          const calleeName = isIdentifier(expr) ? expr.text : (isPropertyAccessExpression(expr) ? expr.name.text : "");
          const arg0 = node.arguments[0];
          if (SPAWN_CALLEES.has(calleeName) && (arg0 !== undefined) && isStringLiteral(arg0) && (arg0.text === "git")) {
            {
              const arg1 = node.arguments[1];
              let isRepoInit = false;
              if ((arg1 !== undefined) && isArrayLiteralExpression(arg1)) {
                {
                  const firstElem = arg1.elements[0];
                  if ((firstElem !== undefined) && isStringLiteral(firstElem) && REPO_INIT_SUBCOMMANDS.has(firstElem.text)) {
                    isRepoInit = true;
                  }
                }
              }
              const arg2 = node.arguments[2];
              let isDynamicCwd = false;
              let hasEnv = false;
              let envSpreadsRawProcessEnv = false;
              if ((arg2 !== undefined) && isObjectLiteralExpression(arg2)) {
                for (const prop of arg2.properties) {
                  {
                    if (isSpreadAssignment(prop)) {
                      {
                        hasEnv = true;
                        continue;
                      }
                    }
                    if (isShorthandPropertyAssignment(prop)) {
                      {
                        const pName = prop.name.text;
                        if (pName === "env") {
                          hasEnv = true;
                        }
                        if (pName === "cwd") {
                          isDynamicCwd = true;
                        }
                        continue;
                      }
                    }
                    if (isPropertyAssignment(prop)) {
                      {
                        const pNode = prop.name;
                        const pName = isIdentifier(pNode) || isStringLiteral(pNode) ? pNode.text : "";
                        if (pName === "env") {
                          {
                            hasEnv = true;
                            if (isRawProcessEnvExpr(prop.initializer)) {
                              envSpreadsRawProcessEnv = true;
                            }
                          }
                        }
                        if (pName === "cwd") {
                          {
                            const init = prop.initializer;
                            if (!((isIdentifier(init) && (init.text === "REPOSITORY")))) {
                              isDynamicCwd = true;
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
              const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              const line = pos.line + 1;
              const safe = gitSpawnEnvSafe(isDynamicCwd, isRepoInit, hasEnv, envSpreadsRawProcessEnv);
              results.push({ "file": relPath, line, safe });
            }
          }
        }
      }
      forEachChild(node, ((child: Node) => {
  stack.push(child);
}));
    }
  }
  return results;
};

export const collectUnsanitizedGitSpawnAtoms = (repoRoot: string): readonly unknown[] => {
  const packagesDir = join(repoRoot, "packages");
  const files = [] as string[];
  walkTsFiles(packagesDir, files);
  files.sort();
  const atoms = [] as unknown[];
  for (const absPath of files) {
    {
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const text = readFileSync(absPath, "utf8");
      if (!(text.includes("\"git\""))) {
        continue;
      }
      for (const audit of auditGitSpawnsInSource(relPath, text)) {
        atoms.push(["git_spawn_env", ["quote", audit.file], audit.line, audit.safe]);
      }
    }
  }
  return atoms;
};

const formatUnsanitizedGitSpawnHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "unsanitized-git-spawn" ? `pass \`env: cleanGitEnv()\` / \`gitEnvForCwd(cwd)\` / \`ownEnvironment()\` on git spawn in ${violation.subject} (${violation.detail})` : undefined;

export const unsanitizedGitSpawnExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectUnsanitizedGitSpawnAtoms(repoRoot)), "formatHint": formatUnsanitizedGitSpawnHint, "name": "unsanitized-git-spawn" };
