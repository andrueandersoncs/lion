/**
 * The checks a change can reach: which test files and which mutations a
 * change to some files can make give another result. A Lion program in
 * `affected.json` picks them from a map of what each test file reached when
 * it last ran, the source files whose functions it ran, the files it read,
 * and whether it ran git, which reads files the map cannot see.
 *
 * Every change in the program has an id, so the same rules pick the checks
 * for the working tree, for each commit of a replay, and for each listed
 * mutation, whose own change is the file it breaks. A mutation whose
 * declared tests are not picked for its own change is unsound: picking
 * would skip a test that catches it.
 */

import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { Effect } from "effect";
import { evaluate, type Lion } from "./lion.ts";
import { DEFAULT_TESTS, type Mutation } from "./mutation.ts";
import { extractModuleImports, parseJsonWithTrailingCommas } from "./policy.ts";

/** What one test file reached when it last ran. */
export interface Reached {
  /**
   * The named functions it ran, as file and name. A map made before these
   * were kept has none, and its changes are read a file at a time.
   */
  readonly functions?: readonly (readonly [string, string])[];
  /** The package it is in, as the folder, such as `packages/core`. */
  readonly package: string;
  /** The packages whose built code it ran where no source file is known. */
  readonly packages: readonly string[];
  /** Files of the repository whose functions it ran, or that it read. */
  readonly reaches: readonly string[];
  /** Whether it ran git, and so may read any file. */
  readonly repository: boolean;
  /** Optional repository path scopes when a repository-reading test only inspects specific paths. */
  readonly scopes?: readonly string[];
  /** How long it took, in seconds. */
  readonly seconds: number;
  /** Its path from the repository root. */
  readonly test: string;
}

/** What every test reached, at a commit. */
export interface ReachMap {
  readonly commit: string;
  /**
   * The files the repository held at the commit, when git still has it. A
   * file it lacks is new since, so no test was seen to reach it.
   */
  readonly files?: readonly string[];
  readonly tests: readonly Reached[];
}

/**
 * Some files changed together, under an id. `functions` names the named
 * functions that hold its changed lines, as file and name, and `whole` the
 * files where a changed line is in no named function, or that are no
 * script. A change without them is read a file at a time.
 */
export interface Change {
  readonly files: readonly string[];
  readonly functions?: readonly (readonly [string, string])[];
  readonly id: string;
  /** New files inside packages whose static/directory consumers are fully mapped. */
  readonly scopedNewFiles?: readonly (readonly [string, readonly string[]])[];
  /** Root JSON config files whose diff is scoped to specific workspace packages instead of every test. */
  readonly scopedRoot?: readonly (readonly [string, readonly string[]])[];
  readonly whole?: readonly string[];
}

/**
 * Declarative 3-way merge specification evaluated directly by `affected.json`:
 * a test/mutation/rule is picked for `id` iff it is picked by `conflict`
 * (conflict resolutions, regenerated outputs, or manual merge edits) OR picked
 * by BOTH `head` and `other` (cross-branch semantic interaction).
 */
export interface MergeSpec {
  readonly conflict: string;
  readonly head: string;
  readonly id: string;
  readonly other: string;
}

/** File partition for a live 2-parent merge commit. */
export interface MergeFileSets {
  readonly conflict: readonly string[];
  readonly head: readonly string[];
  readonly other: readonly string[];
}

/**
 * Classifies files in a live 2-parent merge commit into:
 * - `conflict`: files whose working-tree/staged bytes differ from BOTH `HEAD`
 *   and `MERGE_HEAD` (conflict resolutions, regenerated outputs, manual edits),
 *   plus any untracked files.
 * - `head`: files changed on `HEAD` since `merge-base(HEAD, MERGE_HEAD)`.
 * - `other`: files changed on `MERGE_HEAD` since `merge-base(HEAD, MERGE_HEAD)`.
 */
export const classifyMergeFiles = (input: {
  readonly headToWt: readonly string[];
  readonly mergeBaseToHead: readonly string[];
  readonly mergeBaseToMergeHead: readonly string[];
  readonly mergeHeadToWt: readonly string[];
  readonly untracked?: readonly string[];
}): MergeFileSets => {
  const mergeHeadChanged = new Set(input.mergeHeadToWt);
  const conflict = new Set<string>(input.untracked ?? []);
  for (const file of input.headToWt) {
    if (mergeHeadChanged.has(file)) {
      conflict.add(file);
    }
  }
  return {
    conflict: [...conflict].sort(),
    head: [...new Set(input.mergeBaseToHead)].sort(),
    other: [...new Set(input.mergeBaseToMergeHead)].sort(),
  };
};

/**
 * A mutation as the rules see it: the file it breaks and the tests that
 * should catch it, and, when the file's named functions are known, the
 * ones its text is in, or `"whole"` when it is in none.
 */
export interface Checked {
  readonly file: string;
  readonly functions?: readonly string[] | "whole";
  readonly name: string;
  readonly tests: readonly string[];
}

/** A mutation as a change read by function. */
const functionsOfMutation = (m: Checked) =>
  m.functions === "whole" || m.functions === undefined
    ? { functions: [], whole: [m.file] }
    : {
        functions: m.functions.map((n) => [m.file, n] as const),
        whole: [],
      };

/**
 * What the project record's rules protect: each probe's case and the paths
 * it reads, and each rule and the cases it predicts (see `at-risk.ts`).
 */
export interface Protections {
  readonly predicts: readonly (readonly [string, string])[];
  readonly reads: readonly (readonly [string, string])[];
}

/** What the rules pick. */
export interface Picked {
  /** The rules in force each change puts at risk, by change. */
  readonly atRisk: Readonly<Record<string, readonly string[]>>;
  /** Each change's picked mutations. */
  readonly mutations: Readonly<Record<string, readonly string[]>>;
  /** Each change's picked test files. */
  readonly tests: Readonly<Record<string, readonly string[]>>;
  /** Each change's files that no test reached. */
  readonly unmapped: Readonly<Record<string, readonly string[]>>;
  /** Mutations whose declared tests are not picked for their own change. */
  readonly unsound: readonly (readonly [string, string])[];
}

const RULES = join(import.meta.dirname, "affected.json");

/** The rules, as the forms of their program. */
const rules = (): readonly unknown[] =>
  (JSON.parse(readFileSync(RULES, "utf8")) as unknown[]).slice(1);

const unquoteString = (form: unknown): string | undefined => {
  if (typeof form === "string") {
    return form;
  }
  if (
    Array.isArray(form) &&
    form.length === 2 &&
    form[0] === "quote" &&
    typeof form[1] === "string"
  ) {
    return form[1];
  }
  return undefined;
};

/**
 * Root-level non-runtime metadata/lint/editor files (such as `biome.jsonc`)
 * declared in `affected.json` via `non_runtime_root` facts. Edits to these
 * files do not trigger the unmapped root-file blast radius (every test in the
 * monorepo); tests that explicitly read them or run `git` still run.
 */
export const NON_RUNTIME_ROOT_FILES: readonly string[] = rules()
  .filter(
    (form): form is unknown[] => Array.isArray(form) && form[0] === "fact"
  )
  .flatMap((form) => form.slice(1))
  .filter(
    (row): row is [string, unknown] =>
      Array.isArray(row) && row.length === 2 && row[0] === "non_runtime_root"
  )
  .map(([, value]) => unquoteString(value))
  .filter((value): value is string => value !== undefined);

const NON_RUNTIME_ROOT_SET = new Set(NON_RUNTIME_ROOT_FILES);

/**
 * True when an unmapped file is a root-level runtime/build/test config file
 * whose change conservatively affects every test in the monorepo.
 */
export const isRuntimeRootFile = (file: string): boolean =>
  !(
    file.includes("/") ||
    file.endsWith(".md") ||
    NON_RUNTIME_ROOT_SET.has(file)
  );

/** True when `file` is a root-level non-runtime file (Markdown or lint/editor config like `biome.jsonc`). */
export const isNonRuntimeRootFile = (file: string): boolean =>
  !file.includes("/") &&
  (file.endsWith(".md") || NON_RUNTIME_ROOT_SET.has(file));

const GLOBAL_ROOT_SCRIPTS = new Set([
  "build",
  "check",
  "fix",
  "prepare",
  "test",
  "typecheck",
]);
const PACKAGE_PATH_RE = /packages\/([a-z0-9-]+)/g;
const FILTER_PKG_RE = /--filter(?:=|\s+)@lionlang\/([a-z0-9-]+)/g;
const TURBO_PKG_TASK_RE = /^@lionlang\/([a-z0-9-]+)#.+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const changedKeys = (
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] => {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])
  );
};

const extractReferencedPackages = (
  text: string,
  knownPackages: ReadonlySet<string>
): string[] => {
  const found = new Set<string>();
  for (const match of text.matchAll(PACKAGE_PATH_RE)) {
    const pkg = `packages/${match[1]}`;
    if (knownPackages.has(pkg)) {
      found.add(pkg);
    }
  }
  for (const match of text.matchAll(FILTER_PKG_RE)) {
    const pkg = `packages/${match[1]}`;
    if (knownPackages.has(pkg)) {
      found.add(pkg);
    }
  }
  return [...found];
};

const classifyPackageJsonChange = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  knownPackages: ReadonlySet<string>
):
  | { readonly packages: readonly string[]; readonly scoped: true }
  | { readonly scoped: false } => {
  const topKeys = changedKeys(before, after);
  if (topKeys.length === 0) {
    return { packages: [], scoped: true };
  }
  if (topKeys.some((key) => key !== "scripts")) {
    return { scoped: false };
  }
  const beforeScripts = before.scripts;
  const afterScripts = after.scripts;
  if (!(isRecord(beforeScripts) && isRecord(afterScripts))) {
    return { scoped: false };
  }
  const packages = new Set<string>();
  for (const key of changedKeys(beforeScripts, afterScripts)) {
    if (GLOBAL_ROOT_SCRIPTS.has(key)) {
      return { scoped: false };
    }
    const refs = extractReferencedPackages(
      `${String(beforeScripts[key] ?? "")} ${String(afterScripts[key] ?? "")}`,
      knownPackages
    );
    if (refs.length === 0) {
      return { scoped: false };
    }
    for (const pkg of refs) {
      packages.add(pkg);
    }
  }
  return { packages: [...packages].sort(), scoped: true };
};

const isTestExclusionGlob = (entry: unknown): boolean =>
  typeof entry === "string" &&
  entry.startsWith("!") &&
  (entry.includes(".test.") || entry.includes("/tests/"));

const isTestExclusionOnlyBuildChange = (
  beforeTask: unknown,
  afterTask: unknown
): boolean => {
  if (!(isRecord(beforeTask) && isRecord(afterTask))) {
    return false;
  }
  const taskKeys = changedKeys(beforeTask, afterTask);
  if (taskKeys.length !== 1 || taskKeys[0] !== "inputs") {
    return false;
  }
  const beforeInputs = beforeTask.inputs;
  const afterInputs = afterTask.inputs;
  if (
    !(Array.isArray(afterInputs) && afterInputs.includes("$TURBO_DEFAULT$"))
  ) {
    return false;
  }
  if (beforeInputs !== undefined && !Array.isArray(beforeInputs)) {
    return false;
  }
  const beforeSet = new Set(
    beforeInputs === undefined ? ["$TURBO_DEFAULT$"] : beforeInputs
  );
  const afterSet = new Set(afterInputs);
  for (const item of afterSet) {
    if (!(beforeSet.has(item) || isTestExclusionGlob(item))) {
      return false;
    }
  }
  for (const item of beforeSet) {
    if (!(afterSet.has(item) || isTestExclusionGlob(item))) {
      return false;
    }
  }
  return true;
};

const classifyTurboJsonChange = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  knownPackages: ReadonlySet<string>
):
  | { readonly packages: readonly string[]; readonly scoped: true }
  | { readonly scoped: false } => {
  const topKeys = changedKeys(before, after);
  if (topKeys.length === 0) {
    return { packages: [], scoped: true };
  }
  if (topKeys.some((key) => key !== "tasks")) {
    return { scoped: false };
  }
  const beforeTasks = before.tasks;
  const afterTasks = after.tasks;
  if (!(isRecord(beforeTasks) && isRecord(afterTasks))) {
    return { scoped: false };
  }
  const packages = new Set<string>();
  for (const key of changedKeys(beforeTasks, afterTasks)) {
    if (key === "dev") {
      continue;
    }
    if (key === "docs") {
      if (!knownPackages.has("packages/site-runtime")) {
        return { scoped: false };
      }
      packages.add("packages/site-runtime");
      continue;
    }
    if (
      key === "build" &&
      knownPackages.has("packages/metrics") &&
      isTestExclusionOnlyBuildChange(beforeTasks.build, afterTasks.build)
    ) {
      packages.add("packages/metrics");
      continue;
    }
    const pkgMatch = TURBO_PKG_TASK_RE.exec(key);
    const pkg = pkgMatch === null ? undefined : `packages/${pkgMatch[1]}`;
    if (pkg === undefined || !knownPackages.has(pkg)) {
      return { scoped: false };
    }
    packages.add(pkg);
  }
  return { packages: [...packages].sort(), scoped: true };
};

const LION_SCOPE_PREFIX = "@lionlang/";
const TYPE_ONLY_PACKAGES = new Set(["bun-types", "undici-types"]);
const LOCK_DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;
const WS_NODE_PREFIX = "ws:";
const PKG_NODE_PREFIX = "pkg:";

const isTypeOnlyPackageName = (name: string): boolean =>
  name.startsWith("@types/") || TYPE_ONLY_PACKAGES.has(name);

/** Reverse dependency graph built directly from a `bun.lock` document's `workspaces` and `packages`. */
export interface LockReverseGraph {
  readonly reverse: ReadonlyMap<string, ReadonlySet<string>>;
  readonly wsByName: ReadonlyMap<string, string>;
}

const addReverseEdge = (
  reverse: Map<string, Set<string>>,
  from: string,
  to: string
): void => {
  const next = reverse.get(from) ?? new Set<string>();
  next.add(to);
  reverse.set(from, next);
};

const collectLockDepNames = (
  record: Record<string, unknown>
): readonly string[] => {
  const names: string[] = [];
  for (const field of LOCK_DEP_FIELDS) {
    const deps = record[field];
    if (!isRecord(deps)) {
      continue;
    }
    for (const depName of Object.keys(deps)) {
      names.push(depName);
    }
  }
  return names;
};

const addLockWorkspaceEdges = (
  workspaces: Record<string, unknown>,
  reverse: Map<string, Set<string>>,
  wsByName: Map<string, string>
): void => {
  for (const [wsDir, entry] of Object.entries(workspaces)) {
    if (!isRecord(entry)) {
      continue;
    }
    const wsNode = `${WS_NODE_PREFIX}${wsDir}`;
    if (typeof entry.name === "string" && entry.name.length > 0) {
      wsByName.set(entry.name, wsDir);
      const nameNode = `${PKG_NODE_PREFIX}${entry.name}`;
      addReverseEdge(reverse, nameNode, wsNode);
      addReverseEdge(reverse, wsNode, nameNode);
    }
    for (const dep of collectLockDepNames(entry)) {
      addReverseEdge(reverse, `${PKG_NODE_PREFIX}${dep}`, wsNode);
    }
  }
};

const addLockPackageEdges = (
  packagesMap: Record<string, unknown>,
  reverse: Map<string, Set<string>>
): void => {
  for (const [key, entry] of Object.entries(packagesMap)) {
    const segments = lockPackageSegments(key);
    const base = segments.at(-1);
    if (base === undefined) {
      continue;
    }
    const baseNode = `${PKG_NODE_PREFIX}${base}`;
    const meta = Array.isArray(entry) && isRecord(entry[2]) ? entry[2] : null;
    if (meta !== null) {
      for (const dep of collectLockDepNames(meta)) {
        addReverseEdge(reverse, `${PKG_NODE_PREFIX}${dep}`, baseNode);
      }
    }
    const parent = segments.length > 1 ? segments.at(-2) : undefined;
    if (parent !== undefined) {
      addReverseEdge(reverse, `key:${key}`, `${PKG_NODE_PREFIX}${parent}`);
    }
  }
};

/**
 * Builds a reverse dependency graph (`dependency -> dependents`) from `bun.lock`
 * `workspaces` and `packages` entries so any changed lockfile entry can be
 * mapped soundly to the exact workspaces that transitively depend on it.
 */
export const buildLockReverseGraph = (
  workspaces: Record<string, unknown>,
  packagesMap: Record<string, unknown>
): LockReverseGraph => {
  const reverse = new Map<string, Set<string>>();
  const wsByName = new Map<string, string>();
  addLockWorkspaceEdges(workspaces, reverse, wsByName);
  addLockPackageEdges(packagesMap, reverse);
  return { reverse, wsByName };
};

const seedNodesForLockKey = (
  key: string,
  graph: LockReverseGraph
): string[] => {
  const segments = lockPackageSegments(key);
  const base = segments.at(-1);
  if (base === undefined) {
    return [];
  }
  const seeds: string[] = [];
  if (segments.length > 1) {
    seeds.push(`key:${key}`);
    const parent = segments.at(-2);
    if (parent !== undefined) {
      seeds.push(`${PKG_NODE_PREFIX}${parent}`);
    }
  } else {
    seeds.push(`${PKG_NODE_PREFIX}${base}`);
  }
  const first = segments[0];
  if (first !== undefined) {
    const wsDir = graph.wsByName.get(first);
    if (wsDir !== undefined) {
      seeds.push(`${WS_NODE_PREFIX}${wsDir}`);
    } else if (first.startsWith(LION_SCOPE_PREFIX)) {
      seeds.push(
        `${WS_NODE_PREFIX}packages/${first.slice(LION_SCOPE_PREFIX.length)}`
      );
    }
  }
  return seeds;
};

/**
 * Returns every workspace directory (including `""` for the monorepo root) that
 * transitively depends on `bun.lock` package `key` in `graph`.
 */
export const reachableWorkspacesForLockKey = (
  key: string,
  graph: LockReverseGraph
): ReadonlySet<string> => {
  const queue = seedNodesForLockKey(key, graph);
  const visited = new Set<string>(queue);
  const workspaces = new Set<string>();
  while (queue.length > 0) {
    const node = queue.shift();
    if (node === undefined) {
      continue;
    }
    if (node.startsWith(WS_NODE_PREFIX)) {
      workspaces.add(node.slice(WS_NODE_PREFIX.length));
    }
    for (const next of graph.reverse.get(node) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return workspaces;
};

/** Splits a `bun.lock` `packages` key into package names (`@scope/pkg` intact). */
export const lockPackageSegments = (key: string): readonly string[] => {
  const parts = key.split("/");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? "";
    if (part.startsWith("@") && i + 1 < parts.length) {
      out.push(`${part}/${parts[i + 1] ?? ""}`);
      i += 1;
    } else if (part.length > 0) {
      out.push(part);
    }
  }
  return out;
};

const resolvedSpecsByBase = (
  packagesMap: Record<string, unknown>
): Map<string, Set<string>> => {
  const byBase = new Map<string, Set<string>>();
  for (const [key, entry] of Object.entries(packagesMap)) {
    const base = lockPackageSegments(key).at(-1);
    const spec = Array.isArray(entry) ? entry[0] : undefined;
    if (base === undefined || typeof spec !== "string") {
      continue;
    }
    const specs = byBase.get(base) ?? new Set<string>();
    specs.add(spec);
    byBase.set(base, specs);
  }
  return byBase;
};

const sameStringSet = (
  a: ReadonlySet<string> | undefined,
  b: ReadonlySet<string> | undefined
): boolean => {
  if (a === undefined || b === undefined || a.size !== b.size) {
    return false;
  }
  for (const value of a) {
    if (!b.has(value)) {
      return false;
    }
  }
  return true;
};

const collectLockPackageScope = (
  beforeWs: Record<string, unknown>,
  afterWs: Record<string, unknown>,
  beforePkgs: Record<string, unknown>,
  afterPkgs: Record<string, unknown>,
  knownPackages: ReadonlySet<string>,
  affected: Set<string>
): boolean => {
  const beforeSpecs = resolvedSpecsByBase(beforePkgs);
  const afterSpecs = resolvedSpecsByBase(afterPkgs);
  const beforeGraph = buildLockReverseGraph(beforeWs, beforePkgs);
  const afterGraph = buildLockReverseGraph(afterWs, afterPkgs);
  for (const key of changedKeys(beforePkgs, afterPkgs)) {
    const base = lockPackageSegments(key).at(-1);
    if (base === undefined) {
      return false;
    }
    if (
      isTypeOnlyPackageName(base) ||
      sameStringSet(beforeSpecs.get(base), afterSpecs.get(base))
    ) {
      continue;
    }
    const reached = new Set<string>([
      ...reachableWorkspacesForLockKey(key, beforeGraph),
      ...reachableWorkspacesForLockKey(key, afterGraph),
    ]);
    if (reached.size === 0) {
      return false;
    }
    for (const wsDir of reached) {
      if (wsDir === "" || !knownPackages.has(wsDir)) {
        return false;
      }
      affected.add(wsDir);
    }
  }
  return true;
};

const classifyBunLockChange = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  knownPackages: ReadonlySet<string>
):
  | { readonly packages: readonly string[]; readonly scoped: true }
  | { readonly scoped: false } => {
  const topKeys = changedKeys(before, after);
  if (topKeys.length === 0) {
    return { packages: [], scoped: true };
  }
  if (topKeys.some((key) => key !== "workspaces" && key !== "packages")) {
    return { scoped: false };
  }
  const beforeWs = before.workspaces;
  const afterWs = after.workspaces;
  if (!(isRecord(beforeWs) && isRecord(afterWs))) {
    return { scoped: false };
  }
  const affected = new Set<string>();
  for (const dir of changedKeys(beforeWs, afterWs)) {
    if (dir === "" || !knownPackages.has(dir)) {
      return { scoped: false };
    }
    affected.add(dir);
  }
  if (knownPackages.has("packages/metrics")) {
    affected.add("packages/metrics");
  }
  if (topKeys.includes("packages")) {
    const beforePkgs = before.packages;
    const afterPkgs = after.packages;
    if (
      !(
        isRecord(beforePkgs) &&
        isRecord(afterPkgs) &&
        collectLockPackageScope(
          beforeWs,
          afterWs,
          beforePkgs,
          afterPkgs,
          knownPackages,
          affected
        )
      )
    ) {
      return { scoped: false };
    }
  }
  return { packages: [...affected].sort(), scoped: true };
};

/**
 * Classifies edits to root `package.json`, `turbo.json`, and `bun.lock` so
 * workspace-scoped edits only trigger their referenced packages (plus
 * direct-reading and repository-reading tests), while any root dependency,
 * global script/task, shared runtime lockfile upgrade, or malformed file
 * falls back conservatively to the full monorepo test blast radius (`{ scoped: false }`).
 */
export const classifyScopedRootChange = (
  file: string,
  beforeText: string | undefined,
  afterText: string | undefined,
  packages: readonly string[]
):
  | { readonly packages: readonly string[]; readonly scoped: true }
  | { readonly scoped: false } => {
  if (
    (file !== "package.json" && file !== "turbo.json" && file !== "bun.lock") ||
    beforeText === undefined ||
    afterText === undefined
  ) {
    return { scoped: false };
  }
  try {
    const parse =
      file === "bun.lock" ? parseJsonWithTrailingCommas : JSON.parse;
    const before = parse(beforeText) as unknown;
    const after = parse(afterText) as unknown;
    if (!(isRecord(before) && isRecord(after))) {
      return { scoped: false };
    }
    const knownPackages = new Set(packages);
    if (file === "package.json") {
      return classifyPackageJsonChange(before, after, knownPackages);
    }
    if (file === "turbo.json") {
      return classifyTurboJsonChange(before, after, knownPackages);
    }
    return classifyBunLockChange(before, after, knownPackages);
  } catch {
    return { scoped: false };
  }
};

const SOURCE_MODULE_RE = /^packages\/([^/]+)\/src\/.+\.(?:ts|tsx|mts|js|mjs)$/;
const TEST_MODULE_RE = /\.(?:test|spec)\.(?:ts|tsx|mts|js|mjs)$/;
const JS_EXT_RE = /\.(?:js|mjs)$/;
const TRAILING_SLASH_RE = /\/+$/;
const DYNAMIC_IMPORT_RE = /\bimport\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g;
const DIR_SCAN_CALL_RE = /\b(?:readdirSync|readdir|globSync)\b/;
const QUOTED_PATH_RE = /["']([^"'\n]+)["']/g;
const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs"] as const;

const isScannableModule = (name: string): boolean =>
  !name.endsWith(".d.ts") &&
  MODULE_EXTENSIONS.some((ext) => name.endsWith(ext));

const walkPackageModules = (
  repoRoot: string,
  pkgDir: string
): readonly string[] => {
  const out: string[] = [];
  const rootDir = join(repoRoot, pkgDir);
  if (!existsSync(rootDir)) {
    return out;
  }
  const visit = (absDir: string, relDir: string, recurse: boolean): void => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name.startsWith(".")
      ) {
        continue;
      }
      const nextRel = `${relDir}/${entry.name}`;
      const nextAbs = join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (recurse || entry.name === "src") {
          visit(nextAbs, nextRel, true);
        }
      } else if (entry.isFile() && isScannableModule(entry.name)) {
        out.push(nextRel);
      }
    }
  };
  visit(rootDir, pkgDir, false);
  return out;
};

const resolveRelativeModuleTarget = (
  importerRel: string,
  specifier: string,
  knownPackageFiles: ReadonlySet<string>
): string | undefined => {
  if (!(specifier.startsWith("./") || specifier.startsWith("../"))) {
    return undefined;
  }
  const base = posix.normalize(posix.join(dirname(importerRel), specifier));
  if (knownPackageFiles.has(base)) {
    return base;
  }
  const withoutJs = base.replace(JS_EXT_RE, "");
  for (const ext of MODULE_EXTENSIONS) {
    if (knownPackageFiles.has(`${withoutJs}${ext}`)) {
      return `${withoutJs}${ext}`;
    }
    if (knownPackageFiles.has(`${base}/index${ext}`)) {
      return `${base}/index${ext}`;
    }
  }
  return undefined;
};

interface DirScannerInfo {
  readonly dir: string;
  readonly file: string;
  readonly literals: ReadonlySet<string>;
  readonly scansOwnDir: boolean;
}

interface PackageConsumerIndex {
  readonly dirScanners: readonly DirScannerInfo[];
  readonly reverseImports: ReadonlyMap<string, ReadonlySet<string>>;
}

const collectRuntimeSpecifiers = (
  source: string,
  file: string
): ReadonlySet<string> => {
  const specifiers = new Set<string>();
  for (const imp of extractModuleImports(source, file)) {
    if (!imp.isTypeOnly) {
      specifiers.add(imp.specifier);
    }
  }
  for (const match of source.matchAll(DYNAMIC_IMPORT_RE)) {
    if (match[1] !== undefined) {
      specifiers.add(match[1]);
    }
  }
  return specifiers;
};

const extractDirScannerInfo = (
  source: string,
  file: string
): DirScannerInfo | undefined => {
  if (!DIR_SCAN_CALL_RE.test(source)) {
    return undefined;
  }
  const literals = new Set<string>();
  for (const match of source.matchAll(QUOTED_PATH_RE)) {
    const lit = match[1];
    if (lit !== undefined && lit.length >= 2 && lit.length <= 120) {
      literals.add(lit.replace(TRAILING_SLASH_RE, ""));
    }
  }
  return {
    dir: dirname(file),
    file,
    literals,
    scansOwnDir:
      source.includes("import.meta.dirname") || source.includes("__dirname"),
  };
};

const readModuleText = (repoRoot: string, file: string): string | undefined => {
  try {
    return readFileSync(join(repoRoot, file), "utf8");
  } catch {
    return undefined;
  }
};

const buildPackageConsumerIndex = (
  repoRoot: string,
  pkgDir: string
): PackageConsumerIndex => {
  const files = walkPackageModules(repoRoot, pkgDir);
  const fileSet = new Set(files);
  const reverseImports = new Map<string, Set<string>>();
  const dirScanners: DirScannerInfo[] = [];

  for (const file of files) {
    const source = readModuleText(repoRoot, file);
    if (source === undefined) {
      continue;
    }
    for (const spec of collectRuntimeSpecifiers(source, file)) {
      const target = resolveRelativeModuleTarget(file, spec, fileSet);
      if (target !== undefined) {
        const list = reverseImports.get(target) ?? new Set<string>();
        list.add(file);
        reverseImports.set(target, list);
      }
    }
    const scanner = extractDirScannerInfo(source, file);
    if (scanner !== undefined) {
      dirScanners.push(scanner);
    }
  }

  return { dirScanners, reverseImports };
};

const scannerWatchesDir = (
  scanner: PackageConsumerIndex["dirScanners"][number],
  targetDir: string,
  pkgDir: string
): boolean => {
  if (scanner.scansOwnDir && scanner.dir === targetDir) {
    return true;
  }
  const pkgRelDir = targetDir.startsWith(`${pkgDir}/`)
    ? targetDir.slice(pkgDir.length + 1)
    : targetDir;
  for (const lit of scanner.literals) {
    if (
      lit === targetDir ||
      lit === pkgRelDir ||
      targetDir.startsWith(`${lit}/`) ||
      pkgRelDir.startsWith(`${lit}/`)
    ) {
      return true;
    }
  }
  return false;
};

const directConsumersOf = (
  file: string,
  pkgDir: string,
  index: PackageConsumerIndex,
  mappedTestSet: ReadonlySet<string>
): ReadonlySet<string> => {
  const consumers = new Set<string>();
  for (const importer of index.reverseImports.get(file) ?? []) {
    consumers.add(importer);
  }
  const targetDir = dirname(file);
  for (const scanner of index.dirScanners) {
    if (
      scanner.file !== file &&
      scannerWatchesDir(scanner, targetDir, pkgDir)
    ) {
      consumers.add(scanner.file);
    }
  }
  if (TEST_MODULE_RE.test(file) && mappedTestSet.has(file)) {
    consumers.add(file);
  }
  return consumers;
};

/**
 * Soundly resolves consumer files for brand-new TypeScript/JavaScript modules
 * under `packages/<pkg>/src/` so adding a modular plugin or test file does not
 * fall back to running every test in the package.
 *
 * A new file is scoped ONLY when:
 * 1. It exists on disk as a non-`.d.ts` module under `packages/<pkg>/src/`.
 * 2. Every transitive static importer and same-package directory scanner
 *    (`readdirSync`/`readdir`/`globSync`) resolves to either a test in `map`
 *    or a file already reached by at least one test in `map`.
 * 3. At least one resolved consumer exists.
 *
 * Otherwise the file is omitted from the result so `affected.json` falls back
 * conservatively to the full package blast radius.
 */
const collectNewFileCandidates = (
  repoRoot: string,
  files: readonly string[],
  knownFiles: ReadonlySet<string>,
  mappedPackages: ReadonlySet<string>
): readonly { readonly file: string; readonly pkgDir: string }[] => {
  const candidates: { readonly file: string; readonly pkgDir: string }[] = [];
  for (const file of files) {
    if (knownFiles.has(file) || file.endsWith(".d.ts")) {
      continue;
    }
    const match = SOURCE_MODULE_RE.exec(file);
    if (match === null) {
      continue;
    }
    const pkgDir = `packages/${match[1]}`;
    if (mappedPackages.has(pkgDir) && existsSync(join(repoRoot, file))) {
      candidates.push({ file, pkgDir });
    }
  }
  return candidates;
};

const traceConsumersToMapped = (
  file: string,
  pkgDir: string,
  index: PackageConsumerIndex,
  mappedTests: ReadonlySet<string>,
  reachedFiles: ReadonlySet<string>
): readonly string[] | undefined => {
  const initial = directConsumersOf(file, pkgDir, index, mappedTests);
  if (initial.size === 0) {
    return undefined;
  }
  const resolved = new Set<string>();
  const visited = new Set<string>([file]);
  const queue: string[] = [];
  for (const consumer of initial) {
    if (consumer === file) {
      resolved.add(file);
    } else {
      queue.push(consumer);
    }
  }
  while (queue.length > 0) {
    const node = queue.shift();
    if (node === undefined || visited.has(node)) {
      continue;
    }
    visited.add(node);
    if (mappedTests.has(node) || reachedFiles.has(node)) {
      resolved.add(node);
      continue;
    }
    const next = directConsumersOf(node, pkgDir, index, mappedTests);
    const unvisited = [...next].filter((c) => !visited.has(c));
    if (unvisited.length === 0) {
      return undefined;
    }
    queue.push(...unvisited);
  }
  return resolved.size > 0 ? [...resolved].sort() : undefined;
};

export const resolveScopedNewFileConsumers = (
  repoRoot: string,
  files: readonly string[],
  map: Pick<ReachMap, "files" | "tests">
): readonly (readonly [string, readonly string[]])[] => {
  if (map.files === undefined) {
    return [];
  }
  const mappedPackages = new Set([
    ...map.tests.map((t) => t.package),
    ...map.tests.flatMap((t) => t.packages),
  ]);
  const candidates = collectNewFileCandidates(
    repoRoot,
    files,
    new Set(map.files),
    mappedPackages
  );
  if (candidates.length === 0) {
    return [];
  }

  const mappedTests = new Set(map.tests.map((t) => t.test));
  const reachedFiles = new Set(map.tests.flatMap((t) => t.reaches));
  const indexByPkg = new Map<string, PackageConsumerIndex>();
  const scoped: (readonly [string, readonly string[]])[] = [];

  for (const { file, pkgDir } of candidates) {
    const index =
      indexByPkg.get(pkgDir) ?? buildPackageConsumerIndex(repoRoot, pkgDir);
    indexByPkg.set(pkgDir, index);
    const consumers = traceConsumersToMapped(
      file,
      pkgDir,
      index,
      mappedTests,
      reachedFiles
    );
    if (consumers !== undefined) {
      scoped.push([file, consumers]);
    }
  }

  return scoped.sort(([a], [b]) => a.localeCompare(b));
};

const factRowsOf = (relation: string): readonly (readonly string[])[] =>
  rules()
    .filter(
      (form): form is unknown[] => Array.isArray(form) && form[0] === "fact"
    )
    .flatMap((form) => form.slice(1))
    .filter(
      (row): row is unknown[] => Array.isArray(row) && row[0] === relation
    )
    .map((row) =>
      row
        .slice(1)
        .map(unquoteString)
        .filter((v): v is string => v !== undefined)
    );

/**
 * Declarative repository path scopes for repository-reading tests/checks,
 * parsed directly from `reads_scope` facts in `affected.json`.
 */
export const READS_SCOPE_MAP: ReadonlyMap<string, readonly string[]> = (() => {
  const out = new Map<string, string[]>();
  for (const row of factRowsOf("reads_scope")) {
    const [test, scope] = row;
    if (test !== undefined && scope !== undefined) {
      const list = out.get(test) ?? [];
      list.push(scope);
      out.set(test, list);
    }
  }
  return out;
})();

/** Tests/checks declared with `runs_probes` in `affected.json` whose scopes also include `probe_reads`. */
export const RUNS_PROBES_TESTS: ReadonlySet<string> = new Set(
  factRowsOf("runs_probes")
    .map(([test]) => test)
    .filter((test): test is string => test !== undefined)
);

/** True when `file` lies at or under `scope` (matching `affected.json`'s `under` relation). */
export const matchesRepositoryScope = (file: string, scope: string): boolean =>
  scope === "." || file === scope || file.startsWith(`${scope}/`);

/** The folder of a package, from its name in a mutation: `packages/<name>`. */
export const packageFolder = (name = "core") => `packages/${name}`;

/**
 * Reads a working-tree entry as text: symlink target for symlinks (including
 * symlinks to directories, matching `git show`), UTF-8 contents for regular
 * files, or `undefined` for directories and missing paths.
 */
export const readWorkingTreeEntry = (fullPath: string): string | undefined => {
  try {
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      return readlinkSync(fullPath, "utf8");
    }
    return stat.isFile() ? readFileSync(fullPath, "utf8") : undefined;
  } catch {
    return undefined;
  }
};

/** A mutation's file and the tests that should catch it, from the repository root. */
export const checkedOf = (mutation: Mutation): Checked => {
  const folder = packageFolder(mutation.package);
  return {
    file: mutation.file,
    name: mutation.name,
    tests: (mutation.tests ?? DEFAULT_TESTS).map((test) => `${folder}/${test}`),
  };
};

const quoted = (value: unknown) => ["quote", value];

const fact = (relation: string, rows: readonly (readonly unknown[])[]) =>
  rows.length === 0
    ? []
    : [["fact", ...rows.map((row) => [relation, ...row.map(quoted)])]];

/** The program that asks the rules what each change picks. */
export const programOf = (
  map: ReachMap,
  changes: readonly Change[],
  mutations: readonly Checked[],
  asMutations: readonly Checked[] = [],
  protections: Protections = { predicts: [], reads: [] },
  merges: readonly MergeSpec[] = []
): unknown => {
  const packages = [
    ...new Set([
      ...map.tests.map((t) => t.package),
      ...map.tests.flatMap((t) => t.packages),
    ]),
  ];
  const asked: Change[] = [
    ...changes,
    ...asMutations.map((m) => ({
      files: [m.file],
      id: m.name,
      ...(m.functions === undefined ? {} : functionsOfMutation(m)),
    })),
  ];
  // A change read by function names the files it touches apart from the
  // files it changes whole; one read a file at a time changes every file.
  const wholeOf = (c: Change) =>
    c.whole === undefined || c.functions === undefined ? c.files : c.whole;
  const touchedOf = (c: Change) =>
    c.files.filter((f) => !wholeOf(c).includes(f));
  const touchedFiles = new Set(asked.flatMap(touchedOf));
  const held = map.files === undefined ? undefined : new Set(map.files);
  const allFiles = [
    ...new Set([
      ...asked.flatMap((c) => c.files),
      ...mutations.map((m) => m.file),
    ]),
  ];
  const newFiles = allFiles.filter((f) => held !== undefined && !held.has(f));
  const nonRuntimeRoots = allFiles.filter(isNonRuntimeRootFile);
  return [
    "begin",
    ...rules(),
    ...fact(
      "package",
      packages.map((p) => [p])
    ),
    ...fact(
      "test",
      map.tests.map((t) => [t.test, t.package, t.seconds])
    ),
    ...fact(
      "reaches",
      map.tests.flatMap((t) => t.reaches.map((f) => [t.test, f]))
    ),
    ...fact(
      "reaches_package",
      map.tests.flatMap((t) => t.packages.map((p) => [t.test, p]))
    ),
    ...fact(
      "reads_repository",
      map.tests.filter((t) => t.repository).map((t) => [t.test])
    ),
    ...fact(
      "reads_scope",
      map.tests.flatMap((t) =>
        (t.scopes ?? []).map((scope) => [t.test, scope] as const)
      )
    ),
    ...fact(
      "changed",
      asked.flatMap((c) => wholeOf(c).map((f) => [c.id, f]))
    ),
    ...fact(
      "touched",
      asked.flatMap((c) => touchedOf(c).map((f) => [c.id, f]))
    ),
    ...fact(
      "function_change",
      asked.flatMap((c) =>
        c.whole === undefined || c.functions === undefined
          ? []
          : c.functions.map(([f, n]) => [c.id, f, n])
      )
    ),
    ...fact(
      "reaches_function",
      map.tests.flatMap((t) =>
        (t.functions ?? [])
          .filter(([f]) => touchedFiles.has(f))
          .map(([f, n]) => [t.test, f, n])
      )
    ),
    ...fact(
      "new_file",
      newFiles.map((f) => [f])
    ),
    ...fact(
      "scoped_new_file",
      asked.flatMap((c) => (c.scopedNewFiles ?? []).map(([f]) => [c.id, f]))
    ),
    ...fact(
      "new_file_consumer",
      asked.flatMap((c) =>
        (c.scopedNewFiles ?? []).flatMap(([f, consumers]) =>
          consumers.map((consumer) => [c.id, f, consumer])
        )
      )
    ),
    ...fact(
      "non_runtime_root_file",
      nonRuntimeRoots.map((f) => [f])
    ),
    ...fact(
      "scoped_root",
      asked.flatMap((c) => (c.scopedRoot ?? []).map(([f]) => [c.id, f]))
    ),
    ...fact(
      "scoped_root_package",
      asked.flatMap((c) =>
        (c.scopedRoot ?? []).flatMap(([f, pkgs]) =>
          pkgs.map((p) => [c.id, f, p])
        )
      )
    ),
    ...fact(
      "mutation",
      mutations.map((m) => [m.name, m.file])
    ),
    ...fact("probe_reads", protections.reads),
    ...fact("predicts", protections.predicts),
    ...fact(
      "mutation_test",
      mutations.flatMap((m) => m.tests.map((t) => [m.name, t]))
    ),
    ...fact(
      "merge_change",
      merges.map((m) => [m.id, m.conflict, m.head, m.other])
    ),
    {
      atRisk: ["find", ["array/make", "?c", "?r"], ["at_risk", "?c", "?r"]],
      mutations: [
        "find",
        ["array/make", "?c", "?m"],
        ["picked_mutation", "?c", "?m"],
      ],
      tests: ["find", ["array/make", "?c", "?t"], ["picked", "?c", "?t"]],
      unmapped: ["find", ["array/make", "?c", "?f"], ["unmapped", "?c", "?f"]],
      unsound: ["find", ["array/make", "?m", "?t"], ["unsound", "?m", "?t"]],
    },
  ];
};

/** Rows of change and item, grouped by change, each list sorted. */
const grouped = (rows: readonly (readonly [string, string])[]) => {
  const groups: Record<string, string[]> = {};
  for (const [change, item] of rows) {
    groups[change] = [...(groups[change] ?? []), item];
  }
  for (const list of Object.values(groups)) {
    list.sort();
  }
  return groups;
};

/** Asks the rules, run by `lion`, what each change picks. */
export const pick = (
  lion: Lion,
  map: ReachMap,
  changes: readonly Change[],
  mutations: readonly Checked[],
  asMutations: readonly Checked[] = [],
  protections?: Protections,
  merges: readonly MergeSpec[] = []
): Effect.Effect<Picked, string> =>
  evaluate(
    lion,
    programOf(map, changes, mutations, asMutations, protections, merges)
  ).pipe(
    Effect.flatMap((outcome) => {
      if (!outcome.ok) {
        return Effect.fail(outcome.error);
      }
      const value = outcome.value as Record<
        string,
        (readonly [string, string])[]
      >;
      const unique = (rows: (readonly [string, string])[] | undefined) => [
        ...new Map(
          (rows ?? []).map((row) => [JSON.stringify(row), row] as const)
        ).values(),
      ];
      return Effect.succeed({
        atRisk: grouped(unique(value.atRisk)),
        mutations: grouped(unique(value.mutations)),
        tests: grouped(unique(value.tests)),
        unmapped: grouped(unique(value.unmapped)),
        unsound: unique(value.unsound).sort(
          ([a, b], [c, d]) => Number(a + b > c + d) - Number(a + b < c + d)
        ),
      });
    })
  );
