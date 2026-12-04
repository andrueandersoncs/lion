/**
 * What a probe can see of the repository, as functions a probe's program
 * calls. Lion evaluates in memory and its library reads no file and runs no
 * command, so these are given by the host that runs the probes:
 *
 * - `["repo/files", path]` gives the paths of the files under a folder of the
 *   repository, in order, and none for a path that names nothing.
 * - `["repo/read", path]` gives the text of a file of the repository.
 * - `["repo/json", path]` gives a JSON file of the repository as a value.
 * - `["repo/run", name]` runs a command `commands.json` declares, and gives
 *   `{"exit", "output"}`: its exit code, and what it wrote.
 *
 * A probe cannot name a command of its own: the commands a probe may run are
 * the ones the file lists, each as the words of one command line, with no
 * shell between them. A command runs once in a build, however many probes
 * ask for it, so every probe is told the same.
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { logicError } from "@lionlang/core/errors/evaluation";
import { overEffect } from "@lionlang/core/modules/lib/shared";
import { Effect, Schema } from "effect";
import ts from "typescript";
import {
  collectExportsWithStarReExports,
  resolveLocalTsClosure as resolveLocalTsClosureImpl,
} from "./ts-closure.ts";

export const resolveLocalTsClosure = resolveLocalTsClosureImpl;

/** The file that declares the commands a probe may run, in the research folder. */
export const COMMANDS = "commands.json";

/** `repo/*` functions that read or inspect repository files/directories by path. */
export const REPO_FILE_OPS = [
  "repo/exports",
  "repo/files",
  "repo/json",
  "repo/read",
  "repo/read-closure",
] as const;

/** `repo/*` functions whose first argument names a repository path or command. */
export const REPO_PATH_OPS = [...REPO_FILE_OPS, "repo/run"] as const;

/** Complete canonical list of `repo/*` host functions exposed to history probes. */
export const REPO_READ_OPS = [
  ...REPO_FILE_OPS,
  "repo/includes-normalized?",
  "repo/includes-tokens?",
  "repo/run",
] as const;

/** The longest a declared command may run. */
export const COMMAND_TIMEOUT = 120_000;

/** A command a probe may run: its words, and the folder it runs in. */
export interface Command {
  /** The program and its arguments, as they are passed: no shell reads them. */
  readonly command: readonly string[];
  /** The folder it runs in, relative to the repository. The repository, when absent. */
  readonly cwd?: string;
}

/** What a command gave: its exit code, and what it wrote, output then errors. */
export interface Ran {
  readonly exit: number;
  readonly output: string;
}

/** Options controlling strict path, symlink, case, and self-reference containment. */
export interface RepoSafeReadOptions {
  /** Directory prefixes (relative to repo root) forbidden from being read (anti-self-reference). */
  readonly denyPrefixes?: readonly string[] | undefined;
  /** Enforce exact directory-entry filename case even on case-insensitive filesystems. */
  readonly exactCase?: boolean | undefined;
  /** Reject any symbolic link segment, even intra-repo symlinks (Wiremap anchor discipline). */
  readonly rejectSymlinks?: boolean | undefined;
}

const isWithinRoot = (rootReal: string, candidateReal: string): boolean => {
  const rel = relative(rootReal, candidateReal);
  return rel === "" || !(rel.startsWith("..") || isAbsolute(rel));
};

/** The path inside the repository, or nothing when it leads out of it. */
const inside = (repository: string, path: string) => {
  if (path.includes("\\")) {
    return undefined;
  }
  const full = resolve(repository, path);
  const from = relative(repository, full);
  return from.startsWith("..") || isAbsolute(from) ? undefined : full;
};

const EDGE_SLASHES_RE = /^\/+|\/+$/g;

const walkRepoSegments = (
  repository: string,
  relPath: string,
  walkParts: readonly string[],
  options: RepoSafeReadOptions
): string | undefined => {
  let cur = repository;
  for (const part of walkParts) {
    if (
      options.exactCase &&
      existsSync(cur) &&
      !readdirSync(cur).includes(part)
    ) {
      return `the repository has no file "${relPath}" (case mismatch).`;
    }
    cur = join(cur, part);
    if (!existsSync(cur)) {
      return `the repository has no file "${relPath}".`;
    }
    if (options.rejectSymlinks && lstatSync(cur).isSymbolicLink()) {
      return `"${relPath}" traverses a symbolic link.`;
    }
  }
  return undefined;
};

const checkDeniedRepoPrefix = (
  relPath: string,
  realRelPosix: string,
  denied: readonly string[]
): string | undefined => {
  for (const prefix of denied) {
    const cleanPrefix = prefix.replace(EDGE_SLASHES_RE, "");
    if (
      cleanPrefix.length > 0 &&
      (realRelPosix === cleanPrefix ||
        realRelPosix.startsWith(`${cleanPrefix}/`))
    ) {
      return `"${relPath}" is inside denied directory "${cleanPrefix}/".`;
    }
  }
  return undefined;
};

/**
 * Validates and resolves `relPath` inside `repository`:
 * - Rejects `..`, backslashes, empty segments, and paths outside `repository`.
 * - Resolves `realpathSync` and verifies containment inside `realpathSync(repository)`
 *   so symlinks can NEVER escape outside the repository root.
 * - Optionally rejects all symbolic link segments (`lstatSync`), verifies exact
 *   directory-entry casing, and blocks `denyPrefixes` (anti-self-reference).
 */
export const resolveRepoPathSafe = (
  repository: string,
  relPath: string,
  options: RepoSafeReadOptions = {}
):
  | { readonly ok: true; readonly fullPath: string }
  | { readonly ok: false; readonly reason: string } => {
  if (relPath.includes("\\")) {
    return { ok: false, reason: `"${relPath}" must use / as its separator.` };
  }
  const full = inside(repository, relPath);
  if (full === undefined) {
    return { ok: false, reason: `"${relPath}" is outside the repository.` };
  }
  const repoReal = existsSync(repository)
    ? realpathSync(repository)
    : resolve(repository);
  const relFromRepo = relative(repository, full);
  const walkParts = relFromRepo.length === 0 ? [] : relFromRepo.split(sep);
  const walkErr = walkRepoSegments(repository, relPath, walkParts, options);
  if (walkErr !== undefined) {
    return { ok: false, reason: walkErr };
  }
  const targetReal = realpathSync(full);
  if (!isWithinRoot(repoReal, targetReal)) {
    return {
      ok: false,
      reason: `"${relPath}" resolves outside the repository via symbolic link.`,
    };
  }
  const realRelPosix = relative(repoReal, targetReal).replaceAll("\\", "/");
  const denyErr = checkDeniedRepoPrefix(
    relPath,
    realRelPosix,
    options.denyPrefixes ?? []
  );
  if (denyErr !== undefined) {
    return { ok: false, reason: denyErr };
  }
  if (!statSync(full).isFile()) {
    return { ok: false, reason: `"${relPath}" is not a regular file.` };
  }
  return { fullPath: full, ok: true };
};

/** Synchronously reads a regular file inside `repository` with symlink, case, and deny-prefix checks. */
export const readRepoFileSafe = (
  repository: string,
  relPath: string,
  options: RepoSafeReadOptions = {}
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string } => {
  const resolved = resolveRepoPathSafe(repository, relPath, options);
  if (!resolved.ok) {
    return resolved;
  }
  return { ok: true, text: readFileSync(resolved.fullPath, "utf8") };
};

/** Folders no probe looks into: git's own, agent worktrees, and installed packages. */
const SKIPPED = new Set([".claude", ".git", "node_modules"]);

const HAS_GLOB = /[*?]/;
const LEADING_DOT_SLASH = /^\.\//;
const WHITESPACE_RUN_RE = /\s+/g;
const SPACE_BEFORE_PUNCT_RE = /\s+([()[\]{},;:.])/g;
const SPACE_AFTER_PUNCT_RE = /([()[\]{},;:.])\s+/g;

/**
 * Strips any glob suffix from a `repo/files` pattern, returning its static base
 * directory (or `"."` when the first segment is a wildcard).
 */
export const globBaseDir = (pattern: string): string => {
  const cleaned = pattern.replace(LEADING_DOT_SLASH, "");
  if (!HAS_GLOB.test(cleaned)) {
    return cleaned.length === 0 ? "." : cleaned;
  }
  const base: string[] = [];
  for (const part of cleaned.split("/")) {
    if (HAS_GLOB.test(part)) {
      break;
    }
    base.push(part);
  }
  return base.length === 0 ? "." : base.join("/");
};

export type RepoPathOp = (typeof REPO_PATH_OPS)[number];

export interface StaticRepoCall {
  readonly arg: string | undefined;
  readonly op: RepoPathOp;
}

const REPO_PATH_OP_SET: ReadonlySet<string> = new Set(REPO_PATH_OPS);

const staticPathArg = (
  term: unknown,
  bound: ReadonlySet<string>
): string | undefined => {
  if (
    Array.isArray(term) &&
    term.length === 2 &&
    term[0] === "quote" &&
    typeof term[1] === "string"
  ) {
    return term[1];
  }
  if (typeof term === "string" && !bound.has(term) && !term.startsWith("?")) {
    return term;
  }
  return undefined;
};

const addLambdaParams = (
  params: unknown,
  bound: ReadonlySet<string>
): Set<string> => {
  const next = new Set(bound);
  if (typeof params === "string") {
    next.add(params);
  } else if (Array.isArray(params)) {
    for (const p of params) {
      if (typeof p === "string") {
        next.add(p);
      }
    }
  }
  return next;
};

const defineTargetName = (target: unknown): string | undefined => {
  if (typeof target === "string") {
    return target;
  }
  return Array.isArray(target) && typeof target[0] === "string"
    ? target[0]
    : undefined;
};

const visitLetForm = (
  form: readonly unknown[],
  bound: ReadonlySet<string>,
  sequential: boolean,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): void => {
  const bindings = form[1];
  const next = new Set(bound);
  if (Array.isArray(bindings)) {
    for (const pair of bindings) {
      if (Array.isArray(pair) && pair.length >= 2) {
        visit(pair[1], sequential ? next : bound);
        if (typeof pair[0] === "string") {
          next.add(pair[0]);
        }
      }
    }
  }
  for (const bodyForm of form.slice(2)) {
    visit(bodyForm, next);
  }
};

const visitBeginForm = (
  forms: readonly unknown[],
  bound: ReadonlySet<string>,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): void => {
  const next = new Set(bound);
  for (const form of forms) {
    visit(form, next);
    if (Array.isArray(form) && form[0] === "define") {
      const name = defineTargetName(form[1]);
      if (name !== undefined) {
        next.add(name);
      }
    }
  }
};

const visitSpecialForm = (
  term: readonly unknown[],
  bound: ReadonlySet<string>,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): boolean => {
  const head = term[0];
  if (head === "quote") {
    return true;
  }
  if (head === "lambda") {
    const inner = addLambdaParams(term[1], bound);
    for (const bodyForm of term.slice(2)) {
      visit(bodyForm, inner);
    }
    return true;
  }
  if (head === "let" || head === "let*") {
    visitLetForm(term, bound, head === "let*", visit);
    return true;
  }
  if (head === "begin") {
    visitBeginForm(term.slice(1), bound, visit);
    return true;
  }
  if (head === "define") {
    const inner = Array.isArray(term[1])
      ? addLambdaParams(term[1].slice(1), bound)
      : bound;
    for (const bodyForm of term.slice(2)) {
      visit(bodyForm, inner);
    }
    return true;
  }
  return false;
};

/**
 * Extracts every `repo/*` path/command call in a Lion probe AST while tracking
 * lexical bindings (`lambda`, `define`, `let`, `let*`, and `?var` logic vars).
 * Bound variable arguments yield `arg: undefined` (dynamic) so caches never
 * hash fake filenames like `"file"` and `at-risk` never misses dynamic reads.
 */
export const extractStaticRepoCalls = (
  program: unknown
): readonly StaticRepoCall[] => {
  const calls: StaticRepoCall[] = [];
  const visit = (term: unknown, bound: ReadonlySet<string>): void => {
    if (!Array.isArray(term)) {
      if (typeof term === "object" && term !== null) {
        for (const value of Object.values(term)) {
          visit(value, bound);
        }
      }
      return;
    }
    if (visitSpecialForm(term, bound, visit)) {
      return;
    }
    const head = term[0];
    if (typeof head === "string" && REPO_PATH_OP_SET.has(head)) {
      calls.push({
        arg: staticPathArg(term[1], bound),
        op: head as RepoPathOp,
      });
    }
    for (const child of term) {
      visit(child, bound);
    }
  };
  visit(program, new Set());
  return calls;
};

/**
 * Normalizes whitespace in source text so repository probes stay resilient
 * across formatter line wraps and indentation changes while preserving
 * identifier boundaries.
 */
export const normalizeProbeSource = (text: string): string =>
  text
    .replace(WHITESPACE_RUN_RE, " ")
    .replace(SPACE_BEFORE_PUNCT_RE, "$1")
    .replace(SPACE_AFTER_PUNCT_RE, "$1")
    .trim();

const hasExportKeyword = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ??
    false);

const collectBindingNames = (name: ts.BindingName, out: Set<string>): void => {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  for (const el of name.elements) {
    if (ts.isBindingElement(el)) {
      collectBindingNames(el.name, out);
    }
  }
};

const collectExportDeclarationNames = (
  stmt: ts.ExportDeclaration,
  names: Set<string>
): void => {
  const clause = stmt.exportClause;
  if (clause === undefined) {
    return;
  }
  if (ts.isNamedExports(clause)) {
    for (const spec of clause.elements) {
      names.add(spec.name.text);
    }
  } else if (ts.isNamespaceExport(clause)) {
    names.add(clause.name.text);
  }
};

const collectExportedStatementNames = (
  stmt: ts.Statement,
  names: Set<string>
): void => {
  if (ts.isExportDeclaration(stmt)) {
    collectExportDeclarationNames(stmt, names);
    return;
  }
  if (!hasExportKeyword(stmt)) {
    return;
  }
  if (ts.isVariableStatement(stmt)) {
    for (const decl of stmt.declarationList.declarations) {
      collectBindingNames(decl.name, names);
    }
    return;
  }
  if (
    (ts.isFunctionDeclaration(stmt) ||
      ts.isClassDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt) ||
      ts.isEnumDeclaration(stmt)) &&
    stmt.name !== undefined
  ) {
    names.add(stmt.name.text);
  }
};

/**
 * Extracts sorted unique public export names from TypeScript source text
 * via the TypeScript compiler AST (`ts.createSourceFile`), handling exported
 * declarations, destructuring bindings, named re-exports, and namespace
 * re-exports while ignoring comments, string literals, and private bindings.
 */
export const extractTsExports = (source: string): readonly string[] => {
  const sf = ts.createSourceFile(
    "module.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const names = new Set<string>();
  for (const stmt of sf.statements) {
    collectExportedStatementNames(stmt, names);
  }
  return [...names].sort();
};

/** True when `needle` appears in `text` after formatting-insensitive normalization. */
export const includesNormalized = (text: string, needle: string): boolean => {
  const normalizedNeedle = normalizeProbeSource(needle);
  return normalizedNeedle.length === 0
    ? true
    : normalizeProbeSource(text).includes(normalizedNeedle);
};

/** True when every token in `tokens` appears in `text` after formatting-insensitive normalization. */
export const includesAllTokens = (
  text: string,
  tokens: readonly string[]
): boolean => {
  const normalizedText = normalizeProbeSource(text);
  return tokens.every((token) => {
    const normalizedToken = normalizeProbeSource(token);
    return (
      normalizedToken.length === 0 || normalizedText.includes(normalizedToken)
    );
  });
};

/** Compiles a repository-relative glob (`*`, `**`, `?`) into a RegExp matching POSIX paths. */
const globToRegex = (pattern: string): RegExp => {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] ?? "";
    if (ch === "*" && pattern[i + 1] === "*") {
      if (pattern[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$+?.()|[]{}".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`${out}$`);
};

/**
 * The files at a path, as paths from the repository: the file itself, every
 * file under a folder, or none when nothing is there. A link is not followed.
 */
const filesAt = (repository: string, full: string): string[] => {
  if (!existsSync(full)) {
    return [];
  }
  const st = lstatSync(full);
  if (st.isSymbolicLink()) {
    return [];
  }
  if (st.isFile()) {
    return [relative(repository, full)];
  }
  return readdirSync(full, { withFileTypes: true })
    .filter((entry) => !SKIPPED.has(entry.name))
    .flatMap((entry) => {
      if (entry.isDirectory()) {
        return filesAt(repository, join(full, entry.name));
      }
      return entry.isFile()
        ? [relative(repository, join(full, entry.name))]
        : [];
    })
    .sort();
};

const readClosureText = (repository: string, entryPath: string) =>
  Effect.map(
    readText(repository, "repo/read-closure", entryPath),
    (initial) => {
      const closure = resolveLocalTsClosure(repository, entryPath);
      return closure.length <= 1
        ? initial
        : closure
            .map((rel) => readFileSync(resolve(repository, rel), "utf8"))
            .join("\n");
    }
  );

const readText = (repository: string, name: string, path: string) => {
  const safe = readRepoFileSafe(repository, path);
  if (!safe.ok) {
    return logicError(`${name}: ${safe.reason}`);
  }
  return Effect.succeed(safe.text);
};

const spawnDeclaredCommand = (
  name: string,
  program: string,
  args: readonly string[],
  cwd: string
): Promise<
  | { readonly ok: true; readonly ran: Ran }
  | { readonly error: string; readonly ok: false }
> =>
  new Promise((resolvePromise) => {
    const child = spawn(program, [...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (
      outcome:
        | { readonly ok: true; readonly ran: Ran }
        | { readonly error: string; readonly ok: false }
    ) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolvePromise(outcome);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({
        error: `repo/run: the command "${name}" did not finish: timed out after ${COMMAND_TIMEOUT}ms.`,
        ok: false,
      });
    }, COMMAND_TIMEOUT);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      finish({
        error: `repo/run: the command "${name}" did not finish: ${err.message}.`,
        ok: false,
      });
    });
    child.on("close", (code, signal) => {
      if (code === null) {
        finish({
          error: `repo/run: the command "${name}" did not finish: ${signal ?? "stopped"}.`,
          ok: false,
        });
        return;
      }
      finish({
        ok: true,
        ran: { exit: code, output: `${stdout}${stderr}` },
      });
    });
  });

/** The functions a probe of the repository at `repository` is given. */
export const repositoryFunctions = (
  repository: string,
  commands: Readonly<Record<string, Command>> = {}
) => {
  const ran = new Map<string, Ran>();
  const inFlight = new Map<
    string,
    Promise<
      | { readonly ok: true; readonly ran: Ran }
      | { readonly error: string; readonly ok: false }
    >
  >();
  const runCommand = (name: string) => {
    const declared = Object.hasOwn(commands, name) ? commands[name] : undefined;
    const [program, ...args] = declared?.command ?? [];
    if (declared === undefined || program === undefined) {
      return logicError(
        `repo/run: no command "${name}" is declared in ${COMMANDS}.`
      );
    }
    const cwd = inside(repository, declared.cwd ?? ".");
    if (cwd === undefined) {
      return logicError(
        `repo/run: the command "${name}" runs outside the repository.`
      );
    }
    const before = ran.get(name);
    if (before !== undefined) {
      return Effect.succeed(before);
    }
    let pending = inFlight.get(name);
    if (pending === undefined) {
      pending = spawnDeclaredCommand(name, program, args, cwd).then((res) => {
        inFlight.delete(name);
        if (res.ok) {
          ran.set(name, res.ran);
        }
        return res;
      });
      inFlight.set(name, pending);
    }
    return Effect.flatMap(
      Effect.promise(() => pending),
      (outcome) =>
        outcome.ok ? Effect.succeed(outcome.ran) : logicError(outcome.error)
    );
  };
  return {
    "repo/exports": overEffect([Schema.String], (path) =>
      Effect.map(readText(repository, "repo/exports", path), (src) =>
        collectExportsWithStarReExports(repository, path, src, extractTsExports)
      )
    ),
    "repo/files": overEffect([Schema.String], (path) => {
      if (HAS_GLOB.test(path)) {
        const base = globBaseDir(path);
        const fullBase = inside(repository, base);
        if (fullBase === undefined) {
          return logicError(`repo/files: "${path}" is outside the repository.`);
        }
        const matcher = globToRegex(path.replace(LEADING_DOT_SLASH, ""));
        return Effect.succeed(
          filesAt(repository, fullBase).filter((f) => matcher.test(f))
        );
      }
      const full = inside(repository, path);
      return full === undefined
        ? logicError(`repo/files: "${path}" is outside the repository.`)
        : Effect.succeed(filesAt(repository, full));
    }),
    "repo/includes-normalized?": overEffect(
      [Schema.String, Schema.String],
      (text, needle) => Effect.succeed(includesNormalized(text, needle))
    ),
    "repo/includes-tokens?": overEffect(
      [Schema.String, Schema.Array(Schema.String)],
      (text, tokens) => Effect.succeed(includesAllTokens(text, tokens))
    ),
    "repo/json": overEffect([Schema.String], (path) =>
      Effect.flatMap(readText(repository, "repo/json", path), (text) =>
        Effect.try({
          catch: () => undefined,
          try: () => JSON.parse(text) as unknown,
        }).pipe(
          Effect.catch(() => logicError(`repo/json: "${path}" is not JSON.`))
        )
      )
    ),
    "repo/read": overEffect([Schema.String], (path) =>
      readText(repository, "repo/read", path)
    ),
    "repo/read-closure": overEffect([Schema.String], (path) =>
      readClosureText(repository, path)
    ),
    "repo/run": overEffect([Schema.String], runCommand),
  };
};

/** The commands the research folder declares, or none when it has no file. */
export const readCommands = (
  repository: string,
  folder: string
): Record<string, Command> => {
  const file = join(repository, folder, COMMANDS);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, Command>)
    : {};
};
