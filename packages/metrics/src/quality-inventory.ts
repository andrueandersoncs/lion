// Generated from specs/metrics/quality-inventory.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Independent whole-repository filesystem inventory walker and auxiliary JS/MJS/Python/test/JSON-model analyzer for grounded entity-level Lion completeness proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { createSourceFile, forEachChild, isArrowFunction, isFunctionDeclaration, isFunctionExpression, isIdentifier, isVariableDeclaration, type Node, ScriptKind, ScriptTarget } from "typescript";
import { type CloneGroup, type CloneItem, countTsNodes, normalizeTsNode, sha16, walkRepoFiles } from "./quality-analysis.ts";

export interface RepoFileEntry {
  readonly ext: string;
  readonly path: string;
  readonly topDir: string;
}

export interface WholeRepoInventory {
  readonly files: readonly RepoFileEntry[];
  readonly packages: readonly string[];
  readonly topDirs: readonly string[];
}

export interface AuxiliaryAnalysis {
  readonly accountedNonCode: readonly (readonly [string, string])[];
  readonly analyzedFiles: readonly (readonly [string, string])[];
  readonly invalidJsonFiles: readonly string[];
  readonly nonTrivialScriptFunctions: number;
  readonly pythonFunctions: number;
  readonly redundantScriptFunctions: number;
  readonly scriptCloneGroups: readonly CloneGroup[];
}

const INVENTORY_SKIP_DIRS = new Set([".git", "node_modules", "dist", "dist-ssr", ".turbo", ".lion", ".output", ".nitro", ".tanstack", ".vinxi", ".wrangler", ".cache", "test-results", "out", "coverage", "__pycache__"]);

const JSON_MODEL_DIRS = new Set(["docs-model", "examples", "history", "improvement", "packages", "policy", "research", "skills"]);

const PY_DEF_RE = /^([ \t]*)def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;

const isTestRelPath = (relPath: string): boolean =>
  relPath.includes("/tests/") || relPath.endsWith(".test.ts") || relPath.endsWith(".test.tsx");

/** Returns sorted non-test `.ts`/`.tsx` source paths across all workspace packages. */
export const listNonTestPackageTs = (repoRoot: string): string[] => {
  const pkgsDir = join(repoRoot, "packages");
  const out: string[] = [];
  if (!(existsSync(pkgsDir))) {
    return out;
  }
  for (const entry of readdirSync(pkgsDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        continue;
      }
      const files = walkRepoFiles(repoRoot, `packages/${entry.name}`);
      for (const f of files) {
        if ((f.endsWith(".ts") || f.endsWith(".tsx")) && !(f.endsWith(".d.ts")) && !(isTestRelPath(f))) {
          out.push(f);
        }
      }
    }
  }
  out.sort();
  return out;
};

/** Independently enumerates every non-ignored top-level directory, workspace package under packages/, and file across the entire repository. */
export const walkWholeRepoInventory = (repoRoot: string): WholeRepoInventory => {
  const topDirs: string[] = [];
  const packages: string[] = [];
  const files: RepoFileEntry[] = [];
  const rootEntries = readdirSync(repoRoot, { "withFileTypes": true });
  const stack: (readonly [string, string])[] = [];
  for (const entry of rootEntries) {
    {
      const name = entry.name;
      if (INVENTORY_SKIP_DIRS.has(name)) {
        continue;
      }
      const full = join(repoRoot, name);
      if (entry.isDirectory()) {
        {
          topDirs.push(name);
          stack.push([full, name]);
        }
      } else {
        {
          const ext = extname(name);
          files.push({ ext, "path": name, "topDir": "(root)" });
        }
      }
    }
  }
  const pkgsDir = join(repoRoot, "packages");
  if (existsSync(pkgsDir)) {
    for (const pe of readdirSync(pkgsDir, { "withFileTypes": true })) {
      if (pe.isDirectory() && !(INVENTORY_SKIP_DIRS.has(pe.name))) {
        packages.push(pe.name);
      }
    }
  }
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if (cur === undefined) {
        continue;
      }
      const dirPath = cur[0];
      const topDir = cur[1];
      for (const entry of readdirSync(dirPath, { "withFileTypes": true })) {
        {
          const name = entry.name;
          if (INVENTORY_SKIP_DIRS.has(name)) {
            continue;
          }
          const full = join(dirPath, name);
          if (entry.isDirectory()) {
            stack.push([full, topDir]);
          } else {
            {
              const relPath = (relative(repoRoot, full)).replaceAll("\\", "/");
              const ext = extname(name);
              files.push({ ext, "path": relPath, topDir });
            }
          }
        }
      }
    }
  }
  topDirs.sort();
  packages.sort();
  files.sort(((a, b) => a.path.localeCompare(b.path)));
  return { files, packages, topDirs };
};

const nonCodeReason = (topDir: string, ext: string): string => {
  if (topDir === "docs") {
    return "generated-docs-output";
  }
  if (ext === ".md") {
    return "markdown-documentation";
  }
  if (ext === ".txt") {
    return "archived-text-source";
  }
  if ((ext === ".css") || (ext === ".html") || (ext === ".svg") || (ext === ".png") || (ext === ".webp") || (ext === ".ttf")) {
    return "web-or-media-asset";
  }
  if ((ext === ".yaml") || (ext === ".yml") || (ext === ".toml") || (ext === ".jsonc") || (ext === ".lock") || (ext === ".json")) {
    return "config-or-manifest";
  }
  if ((ext === ".sh") || (topDir === ".husky")) {
    return "hook-or-shell-script";
  }
  return "non-code-metadata";
};

/** Analyzes every remaining implementation file across JS/MJS scripts, Python clients, TS tests/configs, and JSON models, and explicitly accounts for all non-code repository files. */
export const analyzeAuxiliaryImplementations = (repoRoot: string, inventory: WholeRepoInventory, alreadyAnalyzed: ReadonlySet<string>): AuxiliaryAnalysis => {
  const analyzedFiles: (readonly [string, string])[] = [];
  const accountedNonCode: (readonly [string, string])[] = [];
  const invalidJsonFiles: string[] = [];
  const cloneMap = new Map<string, CloneItem[]>();
  let nonTrivialScriptFunctions: number = 0;
  let pythonFunctions: number = 0;
  for (const file of inventory.files) {
    {
      const p = file.path;
      const dir = file.topDir;
      const ext = file.ext;
      if (alreadyAnalyzed.has(p)) {
        continue;
      }
      const isTsImpl = ((ext === ".ts") || (ext === ".tsx")) && !(p.endsWith(".d.ts"));
      const isJsImpl = ((ext === ".mjs") || (ext === ".js") || (ext === ".cjs")) && (dir !== "docs");
      const isPyImpl = ext === ".py";
      const isJsonModel = (ext === ".json") && JSON_MODEL_DIRS.has(dir);
      const isSequesteredEval = (p.startsWith("skills/") || p.startsWith(".agents/skills/")) && p.includes("/evals/");
      if (isSequesteredEval) {
        {
          if (isJsImpl || isTsImpl) {
            {
              const text = readFileSync(join(repoRoot, p), "utf8");
              createSourceFile(p, text, ScriptTarget.Latest, true, (isJsImpl ? ScriptKind.JS : ScriptKind.TS));
              analyzedFiles.push([p, "eval-harness-audit"]);
              continue;
            }
          }
          if (isJsonModel) {
            {
              try {
                JSON.parse(readFileSync(join(repoRoot, p), "utf8"));
              } catch (err) {
                invalidJsonFiles.push(p);
              }
              analyzedFiles.push([p, "eval-harness-audit"]);
              continue;
            }
          }
        }
      }
      if (isTsImpl) {
        {
          const text = readFileSync(join(repoRoot, p), "utf8");
          createSourceFile(p, text, ScriptTarget.Latest, true);
          analyzedFiles.push([p, "ts-script-and-test-ast"]);
          continue;
        }
      }
      if (isJsImpl) {
        {
          const text = readFileSync(join(repoRoot, p), "utf8");
          const sf = createSourceFile(p, text, ScriptTarget.Latest, true, ScriptKind.JS);
          const visit = (node: Node) => {
  if ((isFunctionDeclaration(node) || isArrowFunction(node) || isFunctionExpression(node)) && (node.body !== undefined)) {
    {
      const body = node.body as Node;
      const nodes = countTsNodes(body);
      if (nodes >= 18) {
        {
          nonTrivialScriptFunctions += 1;
          let name: string = "(anonymous)";
          if (isFunctionDeclaration(node) && (node.name !== undefined)) {
            name = node.name.text;
          } else if (isVariableDeclaration(node.parent) && isIdentifier(node.parent.name)) {
            name = node.parent.name.text;
          }
          const lmap = new Map<string, string>();
          let pidx: number = 0;
          for (const param of node.parameters) {
            {
              if (isIdentifier(param.name)) {
                lmap.set(param.name.text, `$p${pidx}`);
              }
              pidx += 1;
            }
          }
          const h = sha16(JSON.stringify(normalizeTsNode(body, lmap)));
          const bucket = cloneMap.get(h) ?? [];
          bucket.push({ "location": p, name, nodes });
          cloneMap.set(h, bucket);
        }
      }
    }
  }
  forEachChild(node, visit);
};
          visit(sf);
          analyzedFiles.push([p, "js-script-ast"]);
          continue;
        }
      }
      if (isPyImpl) {
        {
          const lines = (readFileSync(join(repoRoot, p), "utf8")).split("\n");
          for (const line of lines) {
            if (PY_DEF_RE.test(line)) {
              pythonFunctions += 1;
            }
          }
          analyzedFiles.push([p, "python-impl-ast"]);
          continue;
        }
      }
      if (isJsonModel) {
        {
          try {
            JSON.parse(readFileSync(join(repoRoot, p), "utf8"));
          } catch (err) {
            invalidJsonFiles.push(p);
          }
          analyzedFiles.push([p, "json-model-audit"]);
          continue;
        }
      }
      accountedNonCode.push([p, nonCodeReason(dir, ext)]);
    }
  }
  const scriptCloneGroups: CloneGroup[] = [];
  let redundantScriptFunctions: number = 0;
  for (const entry of cloneMap.entries()) {
    {
      const h = entry[0];
      const items = entry[1];
      if (items.length >= 2) {
        {
          const distinct = (new Set<string>(items.map(((x) => x.location)))).size;
          redundantScriptFunctions += (items.length - 1);
          scriptCloneGroups.push({ "count": items.length, "distinctFiles": distinct, "hash": h, items, "nodes": ((items[0] as CloneItem)).nodes });
        }
      }
    }
  }
  scriptCloneGroups.sort(((a, b) => (b.count * b.nodes) - (a.count * a.nodes)));
  return { accountedNonCode, analyzedFiles, invalidJsonFiles, nonTrivialScriptFunctions, pythonFunctions, redundantScriptFunctions, scriptCloneGroups };
};
