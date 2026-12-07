// Generated from specs/metrics/at-risk.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Analyzes staged diffs against reach maps and history probes to surface at-risk tests and claims.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractStaticProbeCalls, probeGlobBaseDir as globBaseDir } from "./probe-ast.ts";
import { resolveLocalTsClosure } from "./ts-module-graph.ts";

export const AT_RISK_READ_OPS = ["repo/exports", "repo/files", "repo/json", "repo/read", "repo/read-closure", "repo/run"] as const;

const READS = new Set<string>(AT_RISK_READ_OPS);

export const LION = "packages/core/src";

const readPathForCall = (op: string, named: string | undefined, commands: Readonly<Record<string, { readonly cwd: string }>>): string => {
  if (named === undefined) {
    return ".";
  }
  if (op === "repo/run") {
    return commands[named]?.cwd ?? ".";
  }
  return op === "repo/files" ? globBaseDir(named) : named;
};

export const pathsOf = (program: unknown, commands: Readonly<Record<string, { readonly cwd: string }>>, root?: string): string[] => {
  const found = [] as string[];
  for (const call of extractStaticProbeCalls(program, READS)) {
    {
      const base = readPathForCall(call.op, call.arg, commands);
      found.push(base);
      if ((root !== undefined) && (call.arg !== undefined) && ((call.op === "repo/read-closure") || (call.op === "repo/exports"))) {
        found.push(...(resolveLocalTsClosure(root, call.arg)));
      }
    }
  }
  return found.length === 0 ? [LION] : ([...(new Set(found))]).sort();
};

export const probeReads = (root: string): (readonly [string, string])[] => {
  const probes = [] as { case?: string; program: unknown }[];
  const probesDir = join(root, "history/research/probes");
  if (existsSync(probesDir)) {
    for (const file of ((readdirSync(probesDir)).filter(((f) => f.endsWith(".json")))).sort()) {
      {
        const entries = JSON.parse(readFileSync(join(probesDir, file), "utf8")) as { case?: string; program: unknown }[];
        probes.push(...(entries));
      }
    }
  }
  const single = join(root, "history/research/probes.json");
  if (existsSync(single)) {
    const entries = JSON.parse(readFileSync(single, "utf8")) as { case?: string; program: unknown }[];
    probes.push(...(entries));
  }
  const commands = JSON.parse(readFileSync(join(root, "history/research/commands.json"), "utf8")) as Record<string, { cwd: string }>;
  return probes.flatMap(((probe) => probe.case === undefined ? [] : (pathsOf(probe.program, commands, root)).map(((path) => [(probe.case as string), path] as const))));
};

export const rulePredictions = (root: string): (readonly [string, string])[] => {
  const folder = join(root, "history/notes");
  const pairs = new Set<string>();
  const visit = (term: unknown) => {
  if (Array.isArray(term)) {
    term.forEach(visit);
    return;
  }
  if (((typeof term) !== "object") || (term === null)) {
    return;
  }
  const says = term as { predicts?: { behavior?: unknown }[]; rule?: unknown };
  if (((typeof says.rule) === "string") && Array.isArray(says.predicts)) {
    for (const predicted of says.predicts) {
      if ((typeof predicted.behavior) === "string") {
        pairs.add(JSON.stringify([says.rule, predicted.behavior]));
      }
    }
  }
  return (Object.values(term)).forEach(visit);
};
  for (const file of (readdirSync(folder)).filter(((f) => f.endsWith(".json")))) {
    visit(JSON.parse(readFileSync(join(folder, file), "utf8")));
  }
  return (([...(pairs)]).sort()).map(((pair) => JSON.parse(pair) as [string, string]));
};
