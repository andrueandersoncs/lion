/**
 * What the project record's rules protect, for the rules a change puts at
 * risk (M2 of the self-improvement plan). A rule in force predicts what
 * cases give, and a probe in `history/research/probes.json` checks each case
 * by a Lion program, which reads the repository only through `repo/read`,
 * `repo/json`, `repo/files`, and `repo/run`. So a rule protects the paths
 * its probes name: a file, a folder, or the folder a command runs in. A
 * probe that names none checks what Lion does, so it protects the core.
 * A change to a path a rule protects puts the rule at risk.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Path-reading `repo/*` probe ops tracked for at-risk rule impact analysis. */
export const AT_RISK_READ_OPS = [
  "repo/exports",
  "repo/files",
  "repo/json",
  "repo/read",
  "repo/run",
] as const;

const READS = new Set<string>(AT_RISK_READ_OPS);
const GLOB_CHARS_RE = /[*?]/;
/** What a probe that reads nothing of the repository checks: Lion itself. */
export const LION = "packages/core/src";

/** Strips a trailing glob segment (e.g. `policy/friction/*.json` -> `policy/friction`). */
const globBaseDir = (pattern: string): string => {
  if (!GLOB_CHARS_RE.test(pattern)) {
    return pattern;
  }
  const parts = pattern.split("/");
  const base: string[] = [];
  for (const part of parts) {
    if (GLOB_CHARS_RE.test(part)) {
      break;
    }
    base.push(part);
  }
  return base.length === 0 ? "." : base.join("/");
};

/** A path a call names: a string written as it is or quoted. */
const literal = (term: unknown): string | undefined => {
  if (typeof term === "string") {
    return term;
  }
  return Array.isArray(term) &&
    term[0] === "quote" &&
    typeof term[1] === "string"
    ? term[1]
    : undefined;
};

const readPathForCall = (
  op: string,
  rawArg: unknown,
  commands: Readonly<Record<string, { readonly cwd: string }>>
): string => {
  const named = literal(rawArg);
  if (named === undefined) {
    return ".";
  }
  if (op === "repo/run") {
    return commands[named]?.cwd ?? ".";
  }
  return op === "repo/files" ? globBaseDir(named) : named;
};

/**
 * The paths a probe's program names, a command as the folder it runs in.
 * A path the program computes could be any, so it is the whole repository,
 * and a program that names none checks Lion itself.
 */
export const pathsOf = (
  program: unknown,
  commands: Readonly<Record<string, { readonly cwd: string }>>
): string[] => {
  const found: string[] = [];
  const visit = (term: unknown) => {
    if (Array.isArray(term)) {
      if (typeof term[0] === "string" && READS.has(term[0])) {
        found.push(readPathForCall(term[0], term[1], commands));
      }
      term.forEach(visit);
      return;
    }
    if (typeof term === "object" && term !== null) {
      Object.values(term).forEach(visit);
    }
  };
  visit(program);
  return found.length === 0 ? [LION] : [...new Set(found)].sort();
};

/** Each probe's case and the paths it reads. */
export const probeReads = (root: string): (readonly [string, string])[] => {
  const probes: { case?: string; program: unknown }[] = [];
  const probesDir = join(root, "history/research/probes");
  if (existsSync(probesDir)) {
    for (const file of readdirSync(probesDir)
      .filter((f) => f.endsWith(".json"))
      .sort()) {
      const entries = JSON.parse(
        readFileSync(join(probesDir, file), "utf8")
      ) as { case?: string; program: unknown }[];
      probes.push(...entries);
    }
  }
  const single = join(root, "history/research/probes.json");
  if (existsSync(single)) {
    const entries = JSON.parse(readFileSync(single, "utf8")) as {
      case?: string;
      program: unknown;
    }[];
    probes.push(...entries);
  }
  const commands = JSON.parse(
    readFileSync(join(root, "history/research/commands.json"), "utf8")
  ) as Record<string, { cwd: string }>;
  return probes.flatMap((probe) =>
    probe.case === undefined
      ? []
      : pathsOf(probe.program, commands).map(
          (path) => [probe.case as string, path] as const
        )
  );
};

/** Each rule a note states and each case it predicts. */
export const rulePredictions = (
  root: string
): (readonly [string, string])[] => {
  const folder = join(root, "history/notes");
  const pairs = new Set<string>();
  const visit = (term: unknown) => {
    if (Array.isArray(term)) {
      term.forEach(visit);
      return;
    }
    if (typeof term !== "object" || term === null) {
      return;
    }
    const says = term as {
      predicts?: { behavior?: unknown }[];
      rule?: unknown;
    };
    if (typeof says.rule === "string" && Array.isArray(says.predicts)) {
      for (const predicted of says.predicts) {
        if (typeof predicted.behavior === "string") {
          pairs.add(JSON.stringify([says.rule, predicted.behavior]));
        }
      }
    }
    Object.values(term).forEach(visit);
  };
  for (const file of readdirSync(folder).filter((f) => f.endsWith(".json"))) {
    visit(JSON.parse(readFileSync(join(folder, file), "utf8")));
  }
  return [...pairs].sort().map((pair) => JSON.parse(pair) as [string, string]);
};
