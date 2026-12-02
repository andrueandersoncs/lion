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

import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { evaluate, type Lion } from "./lion.ts";
import { DEFAULT_TESTS, type Mutation } from "./mutation.ts";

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
    const pkgMatch = TURBO_PKG_TASK_RE.exec(key);
    const pkg = pkgMatch === null ? undefined : `packages/${pkgMatch[1]}`;
    if (pkg === undefined || !knownPackages.has(pkg)) {
      return { scoped: false };
    }
    packages.add(pkg);
  }
  return { packages: [...packages].sort(), scoped: true };
};

/**
 * Classifies edits to root `package.json` and `turbo.json` so changes limited
 * to workspace-scoped scripts or tasks only trigger their referenced packages
 * (plus direct-reading and repository-reading tests), while any dependency,
 * global script, global task, or malformed JSON edit falls back conservatively
 * to the full monorepo test blast radius (`{ scoped: false }`).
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
    (file !== "package.json" && file !== "turbo.json") ||
    beforeText === undefined ||
    afterText === undefined
  ) {
    return { scoped: false };
  }
  try {
    const before = JSON.parse(beforeText) as unknown;
    const after = JSON.parse(afterText) as unknown;
    if (!(isRecord(before) && isRecord(after))) {
      return { scoped: false };
    }
    const knownPackages = new Set(packages);
    return file === "package.json"
      ? classifyPackageJsonChange(before, after, knownPackages)
      : classifyTurboJsonChange(before, after, knownPackages);
  } catch {
    return { scoped: false };
  }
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
