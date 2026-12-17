/**
 * Shared Node.js I/O, exact JSON parsing, `--bind` / `--bind-file` injection,
 * `--database` persistence (preserving `when`/`bind` rule ASTs), and kernel
 * evaluation helpers for `@lionlang/cli`.
 */

import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import {
  DatalogEngine,
  decodeWire,
  defaultEnv,
  formatLionProgram,
  type JsonExpr,
  KernelState,
  loadDatabase,
  type Outcome,
  type RuntimeVal,
  runEval,
  runIncomplete,
  saveDatabase,
} from "@lionlang/core";
import {
  encodeRuntimeVal,
  liftWireExpr,
  parseExactJson,
} from "@lionlang/server";
import {
  createBoundedFuel,
  type ExecutionLimits,
} from "./execution-limits-kernel.ts";
import { formatJsonParseErrorWithCaret } from "./span-caret.ts";

const REPO_GIT_ENV_KEYS = new Set<string>([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
]);

const cleanGitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !REPO_GIT_ENV_KEYS.has(key))
  ) as NodeJS.ProcessEnv;

/** Reads a file at a verified Git revision (`--git-base`), returning undefined only when absent at that commit. */
export const loadGitBaseText = (
  repoRoot: string,
  gitRef: string,
  relPath: string
): string | undefined => {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
  const commit = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${gitRef}^{commit}`
  ).trim();
  const file = relative(
    git("rev-parse", "--show-toplevel").trim(),
    resolve(repoRoot, relPath)
  )
    .split("\\")
    .join("/");
  const entry = git(
    "ls-tree",
    "-z",
    "--full-tree",
    commit,
    "--",
    `:(top,literal)${file}`
  );
  return entry === "" ? undefined : git("show", `${commit}:${file}`);
};

/** Attaches an optional source filename prefix to an Error. */
export const withOptionalLabel =
  (label: string | undefined) =>
  (cause: Error): Error =>
    label === undefined ? cause : new Error(`${label}: ${cause.message}`);

/** Reads UTF-8 text from standard input. */
export const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** Reads UTF-8 text from a file path or standard input when `filePath === "-"`. */
export const readTextOrStdin = (filePath: string): Promise<string> =>
  filePath === "-" ? readStdin() : readFile(filePath, "utf8");

/** Parses exact Lion JSON with a grapheme-aligned caret error on syntax errors. */
export const parseLionSourceText = (text: string, label?: string): JsonExpr => {
  try {
    return parseExactJson(text) as JsonExpr;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(formatJsonParseErrorWithCaret(text, msg, label));
  }
};

/** Collects raw `["rule", id, ...]` expressions from a program so closure-backed `when`/`bind` rules survive snapshots. */
export const collectRuleSources = (
  expr: JsonExpr,
  out: Map<string, JsonExpr>
): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return;
  }
  if (expr[0] === "rule" && typeof expr[1] === "string") {
    out.set(expr[1], expr);
    return;
  }
  if (expr[0] === "begin") {
    for (let i = 1; i < expr.length; i += 1) {
      collectRuleSources(expr[i] as JsonExpr, out);
    }
  }
};

/** Serializes a `DatalogEngine` into a canonical `["begin", ...]` program, preserving any recorded `when`/`bind` rules. */
export const saveDatabaseWithRules = (
  db: DatalogEngine,
  ruleSources?: ReadonlyMap<string, JsonExpr>
): JsonExpr => {
  const saved = saveDatabase(db);
  if (ruleSources === undefined || ruleSources.size === 0) {
    return saved;
  }
  const stmts: JsonExpr[] = Array.isArray(saved) ? [...saved] : ["begin"];
  const emittedRuleIds = new Set<string>();
  for (let i = 1; i < stmts.length; i += 1) {
    const stmt = stmts[i];
    if (
      Array.isArray(stmt) &&
      stmt[0] === "rule" &&
      typeof stmt[1] === "string"
    ) {
      emittedRuleIds.add(stmt[1]);
    }
  }
  for (const r of db.rules) {
    if (!emittedRuleIds.has(r.id)) {
      const src = ruleSources.get(r.id);
      if (src !== undefined) {
        stmts.push(src);
        emittedRuleIds.add(r.id);
      }
    }
  }
  return stmts;
};

/** Formats a non-`ok` kernel `Outcome` into an actionable Error, distinguishing duration timeouts from fuel exhaustion. */
export const outcomeToError = (
  outcome: Exclude<Outcome<unknown, string>, { readonly tag: "ok" }>,
  durationMs?: number
): Error => {
  switch (outcome.tag) {
    case "err":
      return new Error(outcome.error);
    case "outOfFuel":
      return durationMs === undefined
        ? new Error("Evaluation step/fuel budget exhausted.")
        : new Error(
            `Evaluation exceeded maximum duration (${durationMs}ms limit).`
          );
    case "blocked":
      return new Error(`Capability "${outcome.capability}" is blocked.`);
    case "wait":
      return new Error(`Evaluation deferred (${outcome.reason}).`);
    default: {
      const _exhaustive: never = outcome;
      return new Error(String(_exhaustive));
    }
  }
};

export interface LoadedDatabaseHandle {
  readonly existed: boolean;
  readonly ruleSources: Map<string, JsonExpr>;
  readonly store: DatalogEngine;
}

/** Loads an existing Lion database file into a `DatalogEngine` alongside its rule AST map. */
export const loadExistingDatabase = async (
  path: string
): Promise<LoadedDatabaseHandle> => {
  const text = await readFile(path, "utf8");
  const parsed = parseLionSourceText(text, path);
  const lifted = liftWireExpr(parsed);
  const ruleSources = new Map<string, JsonExpr>();
  collectRuleSources(lifted, ruleSources);
  const loaded = loadDatabase(lifted);
  if (loaded.tag !== "ok") {
    throw withOptionalLabel(path)(outcomeToError(loaded));
  }
  return { existed: true, ruleSources, store: loaded.value };
};

/** Loads a Lion database file if present, or initializes an empty `DatalogEngine` on ENOENT. */
export const readDatabaseOrEmpty = async (
  path: string
): Promise<LoadedDatabaseHandle> => {
  try {
    return await loadExistingDatabase(path);
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      (err as { readonly code?: string }).code === "ENOENT"
    ) {
      return {
        existed: false,
        ruleSources: new Map(),
        store: new DatalogEngine(),
      };
    }
    throw err;
  }
};

/** Persists a `DatalogEngine` as a deterministically formatted Lion JSON program. */
export const writeDatabase = async (
  path: string,
  store: DatalogEngine,
  ruleSources?: ReadonlyMap<string, JsonExpr>
): Promise<void> => {
  const program = saveDatabaseWithRules(store, ruleSources);
  await writeFile(path, formatLionProgram(program), "utf8");
};

const splitBinding = (
  flag: string,
  spec: string
): readonly [string, string] => {
  const eq = spec.indexOf("=");
  const name = eq <= 0 ? "" : spec.slice(0, eq);
  if (name.length === 0 || name === "__proto__") {
    throw new Error(
      `Invalid ${flag} ${JSON.stringify(spec)}: expected name=value with a valid name.`
    );
  }
  return [name, spec.slice(eq + 1)];
};

/** Reads `--bind-file` and `--bind` flags into canonical `@lionlang/core` `RuntimeVal` bindings (exact numbers preserved). */
export const readBindings = async (
  binds: readonly string[],
  bindFiles: readonly string[]
): Promise<Record<string, RuntimeVal>> => {
  const out: Record<string, RuntimeVal> = {};
  for (const spec of bindFiles) {
    const [name, filePath] = splitBinding("--bind-file", spec);
    const text = await readFile(filePath, "utf8");
    const parsed = parseLionSourceText(text, filePath);
    out[name] = decodeWire(parsed);
  }
  for (const spec of binds) {
    const [name, raw] = splitBinding("--bind", spec);
    try {
      out[name] = decodeWire(parseExactJson(raw));
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`--bind ${name}: ${msg}`);
    }
  }
  return out;
};

/** Reads a single program source from `filePath`, inline `evalText`, or piped stdin. */
export const readProgramSource = (
  filePath: string | undefined,
  evalText: string | undefined
): Promise<string> => {
  if (filePath !== undefined && evalText !== undefined) {
    return Promise.reject(
      new Error("Give either a program file or --eval, not both.")
    );
  }
  if (evalText !== undefined) {
    return Promise.resolve(evalText);
  }
  if (filePath === "-") {
    return readStdin();
  }
  if (filePath !== undefined) {
    return readFile(filePath, "utf8");
  }
  if (!process.stdin.isTTY) {
    return readStdin();
  }
  return Promise.reject(
    new Error("Give a program file, - for standard input, or --eval '<json>'.")
  );
};

/** Reads one or more program sources from positional `fileList`, inline `evalText`, or piped stdin. */
export const readProgramSources = async (
  fileList: readonly string[],
  evalText: string | undefined
): Promise<readonly (readonly [string | undefined, string])[]> => {
  if (fileList.length > 0 && evalText !== undefined) {
    throw new Error("Give either a program file or --eval, not both.");
  }
  if (evalText !== undefined) {
    return [[undefined, evalText]];
  }
  if (fileList.length === 0) {
    if (!process.stdin.isTTY) {
      return [[undefined, await readStdin()]];
    }
    throw new Error(
      "Give a program file, - for standard input, or --eval '<json>'."
    );
  }
  const out: [string | undefined, string][] = [];
  for (const filePath of fileList) {
    out.push([filePath, await readTextOrStdin(filePath)]);
  }
  return out;
};

/** Evaluates a canonical Lion expression against `db`, enforcing execution limits and returning wire-encoded JSON. */
export const evalOnDatabase = (params: {
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  readonly db: DatalogEngine;
  readonly expr: JsonExpr;
  readonly incomplete?: boolean;
  readonly limits?: ExecutionLimits;
}): unknown => {
  const env = defaultEnv();
  if (params.bindings !== undefined) {
    for (const [k, v] of Object.entries(params.bindings)) {
      env.set(k, v);
    }
  }
  const bounded = createBoundedFuel(params.limits);
  const state = new KernelState({ db: params.db, fuel: bounded.fuel });

  if (params.incomplete) {
    const report = runIncomplete(params.expr, env, state);
    if (
      report.outcome.tag === "outOfFuel" ||
      report.outcome.tag === "blocked"
    ) {
      throw outcomeToError(
        report.outcome,
        bounded.didExceedDuration() ? params.limits?.maxDurationMs : undefined
      );
    }
    return {
      complete: report.complete,
      holes: report.holes,
      outcome:
        report.outcome.tag === "ok"
          ? { tag: "ok", value: encodeRuntimeVal(report.outcome.value) }
          : report.outcome,
    };
  }

  const outcome = runEval(params.expr, env, state);
  if (outcome.tag !== "ok") {
    throw outcomeToError(
      outcome,
      bounded.didExceedDuration() ? params.limits?.maxDurationMs : undefined
    );
  }
  return encodeRuntimeVal(outcome.value);
};
