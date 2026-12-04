// Generated from specs/metrics/at-risk.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Analyzes staged diffs against reach maps and history probes to surface at-risk tests and claims.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createSourceFile, isExportDeclaration, isImportDeclaration, isStringLiteral, ScriptTarget } from "typescript";
import { extractStaticProbeCalls, probeGlobBaseDir as globBaseDir } from "./probe-ast.ts";

export const AT_RISK_READ_OPS = ["repo/exports", "repo/files", "repo/json", "repo/read", "repo/read-closure", "repo/run"] as const;

const READS = new Set<string>(AT_RISK_READ_OPS);

const PACKAGE_PREFIX_RE = /^packages\/[^/]+\//;

const JS_EXT_RE = /\.(?:[cm]?js)$/;

export const LION = "packages/core/src";

const collectRelativeSpecifiers = (source: string): readonly string[] => {
  const sf = createSourceFile("module.ts", source, ScriptTarget.Latest, false);
  const out = [] as string[];
  for (const stmt of sf.statements) {
    {
      if (((isImportDeclaration(stmt) || isExportDeclaration(stmt)) && (stmt.moduleSpecifier !== undefined)) && isStringLiteral(stmt.moduleSpecifier)) {
        {
          const mod = stmt.moduleSpecifier.text;
          if (mod.startsWith("./") || mod.startsWith("../")) {
            {
              out.push(mod);
            }
          }
        }
      }
    }
  }
  return out;
};

const resolveRelativeCandidate = (root: string, fromRel: string, mod: string, scopePrefix: string): string | undefined => {
  const raw = resolve(dirname(resolve(root, fromRel)), mod);
  const stripped = raw.replace(JS_EXT_RE, "");
  const candidates = raw === stripped ? [raw, `${raw}.ts`, `${raw}.tsx`, join(raw, "index.ts")] : [raw, `${stripped}.ts`, `${stripped}.tsx`];
  for (const candidate of candidates) {
    {
      const rel = (relative(root, candidate)).replaceAll("\\", "/");
      if ((rel.startsWith("..") || isAbsolute(rel)) || ((scopePrefix.length > 0) && !(rel.startsWith(scopePrefix)))) {
        {
          continue;
        }
      }
      if (existsSync(candidate) && (statSync(candidate)).isFile()) {
        {
          return rel;
        }
      }
    }
  }
  return undefined;
};

const resolveClosurePaths = (root: string, entryPath: string): readonly string[] => {
  const full = resolve(root, entryPath);
  const entryRel = (relative(root, full)).replaceAll("\\", "/");
  if (((entryRel.startsWith("..") || isAbsolute(entryRel)) || !(existsSync(full))) || !((statSync(full)).isFile())) {
    {
      return [entryPath];
    }
  }
  const pkgMatch = PACKAGE_PREFIX_RE.exec(entryRel);
  const scopePrefix = pkgMatch === null ? "" : pkgMatch[0];
  const visited = new Set<string>([entryRel]);
  const queue = [entryRel];
  while (queue.length > 0) {
    {
      const cur = queue.shift() as string;
      const source = readFileSync(resolve(root, cur), "utf8");
      for (const mod of collectRelativeSpecifiers(source)) {
        {
          const target = resolveRelativeCandidate(root, cur, mod, scopePrefix);
          if ((target !== undefined) && !(visited.has(target))) {
            {
              visited.add(target);
              queue.push(target);
            }
          }
        }
      }
    }
  }
  return ([...(visited)]).sort();
};

const readPathForCall = (op: string, named: string | undefined, commands: Readonly<Record<string, { readonly cwd: string }>>): string => {
  if (named === undefined) {
    {
      return ".";
    }
  }
  if (op === "repo/run") {
    {
      return commands[named]?.cwd ?? ".";
    }
  }
  return op === "repo/files" ? globBaseDir(named) : named;
};

export const pathsOf = (program: unknown, commands: Readonly<Record<string, { readonly cwd: string }>>, root?: string): string[] => {
  const found = [] as string[];
  for (const call of extractStaticProbeCalls(program, READS)) {
    {
      const base = readPathForCall(call.op, call.arg, commands);
      found.push(base);
      if (((root !== undefined) && (call.arg !== undefined)) && ((call.op === "repo/read-closure") || (call.op === "repo/exports"))) {
        {
          found.push(...(resolveClosurePaths(root, call.arg)));
        }
      }
    }
  }
  return found.length === 0 ? [LION] : ([...(new Set(found))]).sort();
};

export const probeReads = (root: string): (readonly [string, string])[] => {
  const probes = [] as { case?: string; program: unknown }[];
  const probesDir = join(root, "history/research/probes");
  if (existsSync(probesDir)) {
    {
      for (const file of ((readdirSync(probesDir)).filter(((f) => f.endsWith(".json")))).sort()) {
        {
          const entries = JSON.parse(readFileSync(join(probesDir, file), "utf8")) as { case?: string; program: unknown }[];
          probes.push(...(entries));
        }
      }
    }
  }
  const single = join(root, "history/research/probes.json");
  if (existsSync(single)) {
    {
      const entries = JSON.parse(readFileSync(single, "utf8")) as {
      case?: string;
      program: unknown;
    }[];
      probes.push(...(entries));
    }
  }
  const commands = JSON.parse(readFileSync(join(root, "history/research/commands.json"), "utf8")) as Record<string, { cwd: string }>;
  return probes.flatMap(((probe) => probe.case === undefined ? [] : (pathsOf(probe.program, commands, root)).map(((path) => [(probe.case as string), path] as const))));
};

export const rulePredictions = (root: string): (readonly [string, string])[] => {
  const folder = join(root, "history/notes");
  const pairs = new Set<string>();
  const visit = (term: unknown) => {
  if (Array.isArray(term)) {
    {
      term.forEach(visit);
      return;
    }
  }
  if (((typeof term) !== "object") || (term === null)) {
    {
      return;
    }
  }
  const says = term as {
      predicts?: { behavior?: unknown }[];
      rule?: unknown;
    };
  if (((typeof says.rule) === "string") && Array.isArray(says.predicts)) {
    {
      for (const predicted of says.predicts) {
        {
          if ((typeof predicted.behavior) === "string") {
            {
              pairs.add(JSON.stringify([says.rule, predicted.behavior]));
            }
          }
        }
      }
    }
  }
  return (Object.values(term)).forEach(visit);
};
  for (const file of (readdirSync(folder)).filter(((f) => f.endsWith(".json")))) {
    {
      visit(JSON.parse(readFileSync(join(folder, file), "utf8")));
    }
  }
  return (([...(pairs)]).sort()).map(((pair) => JSON.parse(pair) as [string, string]));
};
