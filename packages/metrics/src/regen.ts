import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Append-only Lion friction ledger auto-merged by `friction_lesson` id. */
export const FRICTION_LEDGER_FILE = "policy/friction.json";

/** Declarative manifest of generated files and `.gitattributes` merge strategies. */
export const GENERATED_ARTIFACTS_MANIFEST_FILE =
  "policy/generated-artifacts.json";

export interface GitattributesArtifactEntry {
  readonly driver: string;
  readonly kind: string;
  readonly pattern: string;
}

export interface GeneratedArtifactsManifest {
  readonly gitattributes: readonly GitattributesArtifactEntry[];
  readonly historyOutputs: readonly string[];
  readonly prefixes: readonly string[];
  readonly staticFiles: readonly string[];
}

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, "../../..");

/** Loads the declarative generated-artifacts manifest from `policy/generated-artifacts.json`. */
export const readGeneratedArtifactsManifest = (
  root: string = DEFAULT_REPO_ROOT
): GeneratedArtifactsManifest =>
  JSON.parse(
    readFileSync(join(root, GENERATED_ARTIFACTS_MANIFEST_FILE), "utf8")
  ) as GeneratedArtifactsManifest;

const DEFAULT_MANIFEST = readGeneratedArtifactsManifest(DEFAULT_REPO_ROOT);

/** History-generated pages rewritten by `bun run history write`. */
export const HISTORY_OUTPUT_FILES: readonly string[] =
  DEFAULT_MANIFEST.historyOutputs;

/** Generated doc, build, and project-record files rebuilt deterministically by `bun run regen`. */
export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set(
  DEFAULT_MANIFEST.staticFiles
);

/** Directory prefixes whose files are fully generated from `docs-model/` or artifacts. */
export const GENERATED_PREFIXES: readonly string[] = DEFAULT_MANIFEST.prefixes;

/** Collects every generated target declared in `specs/*.lion.json` plus static generated outputs. */
export const generatedPathsOf = (root: string): ReadonlySet<string> => {
  const out = new Set<string>(STATIC_GENERATED_FILES);
  const specsDir = join(root, "specs");
  if (existsSync(specsDir)) {
    for (const file of readdirSync(specsDir)) {
      if (!file.endsWith(".lion.json")) {
        continue;
      }
      try {
        const parsed = JSON.parse(
          readFileSync(join(specsDir, file), "utf8")
        ) as { readonly target?: unknown };
        if (typeof parsed.target === "string" && parsed.target.length > 0) {
          out.add(parsed.target);
        }
      } catch {
        // Malformed spec JSON will be reported by `extract`.
      }
    }
  }
  return out;
};

/** True when `path` is a generated output that `bun run regen` can safely rebuild from source. */
export const isGeneratedPath = (
  path: string,
  generatedTargets: ReadonlySet<string>
): boolean =>
  generatedTargets.has(path) ||
  GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix));

/** Partitions conflicted file paths into generated outputs vs handwritten sources. */
export const classifyConflicts = (
  conflictedFiles: readonly string[],
  generatedTargets: ReadonlySet<string>
): {
  readonly generated: readonly string[];
  readonly handwritten: readonly string[];
} => {
  const generated: string[] = [];
  const handwritten: string[] = [];
  for (const file of conflictedFiles) {
    if (isGeneratedPath(file, generatedTargets)) {
      generated.push(file);
    } else {
      handwritten.push(file);
    }
  }
  return { generated, handwritten };
};

/** Hashes each existing file in `files` relative to `root` (`""` when absent). */
export const snapshotFileHashes = (
  root: string,
  files: readonly string[] = HISTORY_OUTPUT_FILES
): ReadonlyMap<string, string> => {
  const hashes = new Map<string, string>();
  for (const file of files) {
    const full = join(root, file);
    if (!existsSync(full)) {
      hashes.set(file, "");
      continue;
    }
    const digest = createHash("sha256")
      .update(readFileSync(full))
      .digest("hex");
    hashes.set(file, digest);
  }
  return hashes;
};

/**
 * True when `history write` exited non-zero but actually updated one or more
 * generated history outputs (e.g. `docs/changelog.html` changed template across
 * a merge), meaning one convergence pass can settle self-referencing probes.
 */
export const shouldRetryHistoryWrite = (
  beforeHashes: ReadonlyMap<string, string>,
  afterHashes: ReadonlyMap<string, string>,
  exitCode: number
): boolean => {
  if (exitCode === 0) {
    return false;
  }
  const keys = new Set([...beforeHashes.keys(), ...afterHashes.keys()]);
  for (const key of keys) {
    if (beforeHashes.get(key) !== afterHashes.get(key)) {
      return true;
    }
  }
  return false;
};

type FrictionRow = readonly [string, string, ...unknown[]];

export type FrictionMergeResult =
  | { readonly merged: string; readonly ok: true }
  | {
      readonly conflicts: readonly string[];
      readonly ok: false;
      readonly reason: string;
    };

const parseFrictionRows = (
  text: string
): readonly FrictionRow[] | undefined => {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      parsed[0] !== "begin" ||
      !Array.isArray(parsed[1]) ||
      parsed[1][0] !== "fact"
    ) {
      return undefined;
    }
    const rows: FrictionRow[] = [];
    const seen = new Set<string>();
    for (const entry of parsed[1].slice(1)) {
      if (
        !Array.isArray(entry) ||
        entry.length < 2 ||
        entry[0] !== "friction_lesson" ||
        typeof entry[1] !== "string" ||
        seen.has(entry[1])
      ) {
        return undefined;
      }
      seen.add(entry[1]);
      rows.push(entry as unknown as FrictionRow);
    }
    return rows;
  } catch {
    return undefined;
  }
};

const indexFrictionRows = (
  rows: readonly FrictionRow[]
): {
  readonly byId: ReadonlyMap<
    string,
    { readonly key: string; readonly row: FrictionRow }
  >;
  readonly order: readonly string[];
} => {
  const byId = new Map<
    string,
    { readonly key: string; readonly row: FrictionRow }
  >();
  const order: string[] = [];
  for (const row of rows) {
    const id = row[1];
    if (!byId.has(id)) {
      order.push(id);
    }
    byId.set(id, { key: JSON.stringify(row), row });
  }
  return { byId, order };
};

const mergeSingleFrictionId = (
  b: { readonly key: string; readonly row: FrictionRow } | undefined,
  o: { readonly key: string; readonly row: FrictionRow } | undefined,
  t: { readonly key: string; readonly row: FrictionRow } | undefined,
  preferOursOnConflict = false
): { readonly conflict: boolean; readonly row?: FrictionRow } => {
  if (o?.key === t?.key || t?.key === b?.key) {
    return o === undefined
      ? { conflict: false }
      : { conflict: false, row: o.row };
  }
  if (o?.key === b?.key) {
    return t === undefined
      ? { conflict: false }
      : { conflict: false, row: t.row };
  }
  if (preferOursOnConflict) {
    const chosen = o ?? t;
    return chosen === undefined
      ? { conflict: false }
      : { conflict: false, row: chosen.row };
  }
  return { conflict: true };
};

/**
 * Pure 3-way union-merger for `policy/friction.json`, keyed by
 * `friction_lesson` `id`. Preserves order and cleanly merges disjoint additions,
 * updates, or deletions across branches; fails safely with conflicting `id`s if
 * both sides modified the same `id` to different values (unless
 * `preferOursOnConflict` is enabled).
 */
export const mergeFrictionJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  options?: { readonly preferOursOnConflict?: boolean }
): FrictionMergeResult => {
  const baseRows = baseText === undefined ? [] : parseFrictionRows(baseText);
  const oursRows = parseFrictionRows(oursText);
  const theirsRows = parseFrictionRows(theirsText);
  if (
    baseRows === undefined ||
    oursRows === undefined ||
    theirsRows === undefined
  ) {
    return {
      conflicts: [],
      ok: false,
      reason: "invalid policy/friction.json structure",
    };
  }
  const base = indexFrictionRows(baseRows);
  const ours = indexFrictionRows(oursRows);
  const theirs = indexFrictionRows(theirsRows);
  const allIds = [...new Set([...ours.order, ...theirs.order, ...base.order])];
  const mergedRows: FrictionRow[] = [];
  const conflicts: string[] = [];
  const preferOurs = options?.preferOursOnConflict === true;
  for (const id of allIds) {
    const decision = mergeSingleFrictionId(
      base.byId.get(id),
      ours.byId.get(id),
      theirs.byId.get(id),
      preferOurs
    );
    if (decision.conflict) {
      conflicts.push(id);
    } else if (decision.row !== undefined) {
      mergedRows.push(decision.row);
    }
  }
  if (conflicts.length > 0) {
    return {
      conflicts,
      ok: false,
      reason: `conflicting edits to friction_lesson id(s): ${conflicts.join(", ")}`,
    };
  }
  const doc = ["begin", ["fact", ...mergedRows]];
  return { merged: `${JSON.stringify(doc, null, 2)}\n`, ok: true };
};

const readGitStage = (
  repoRoot: string,
  spec: string,
  env?: NodeJS.ProcessEnv
): string | undefined => {
  const res = spawnSync("git", ["show", spec], {
    cwd: repoRoot,
    encoding: "utf8",
    ...(env === undefined ? {} : { env }),
  });
  return res.status === 0 ? res.stdout : undefined;
};

/**
 * Resolves a conflicted `policy/friction.json` in `repoRoot` by reading git
 * index stages `:1:`, `:2:`, `:3:`, union-merging via `mergeFrictionJson`,
 * writing the merged ledger, and staging it with `git add`.
 */
export const resolveFrictionConflictInRepo = (
  repoRoot: string,
  mergeFn: typeof mergeFrictionJson = mergeFrictionJson,
  env?: NodeJS.ProcessEnv
): { readonly error?: string; readonly resolved: boolean } => {
  const base = readGitStage(repoRoot, `:1:${FRICTION_LEDGER_FILE}`, env);
  const ours = readGitStage(repoRoot, `:2:${FRICTION_LEDGER_FILE}`, env);
  const theirs = readGitStage(repoRoot, `:3:${FRICTION_LEDGER_FILE}`, env);
  if (ours === undefined || theirs === undefined) {
    return {
      error: `Missing :2: or :3: git stage for ${FRICTION_LEDGER_FILE}.`,
      resolved: false,
    };
  }
  const result = mergeFn(base, ours, theirs);
  if (!result.ok) {
    return { error: result.reason, resolved: false };
  }
  writeFileSync(join(repoRoot, FRICTION_LEDGER_FILE), result.merged, "utf8");
  const staged = spawnSync("git", ["add", FRICTION_LEDGER_FILE], {
    cwd: repoRoot,
    ...(env === undefined ? {} : { env }),
    stdio: "inherit",
  });
  return staged.status === 0
    ? { resolved: true }
    : { error: `git add ${FRICTION_LEDGER_FILE} failed.`, resolved: false };
};
