// Generated from specs/metrics/affected-root-scope.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure zero-I/O root config diff classification (package.json, turbo.json, bun.lock), bun.lock reverse dependency reachability graph, and trailing-comma JSON parser extracted from affected.ts and policy.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export interface LockReverseGraph {
  readonly reverse: ReadonlyMap<string, ReadonlySet<string>>;
  readonly wsByName: ReadonlyMap<string, string>;
}

export type ScopedRootClassification = | {
      readonly packages: readonly string[];
      readonly scoped: true;
    }
  | {
      readonly scoped: false;
    };

const WHITESPACE_RE: RegExp = /\s/;

const GLOBAL_ROOT_SCRIPTS: ReadonlySet<string> = new Set<string>(["build", "check", "fix", "prepare", "test", "typecheck"]);

const PACKAGE_PATH_RE: RegExp = /packages\/([a-z0-9-]+)/g;

const FILTER_PKG_RE: RegExp = /--filter(?:=|\s+)@lionlang\/([a-z0-9-]+)/g;

const TURBO_PKG_TASK_RE: RegExp = /^@lionlang\/([a-z0-9-]+)#.+$/;

const LION_SCOPE_PREFIX: string = "@lionlang/";

const TYPE_ONLY_PACKAGES: ReadonlySet<string> = new Set<string>(["bun-types", "undici-types"]);

const LOCK_DEP_FIELDS: readonly string[] = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

const WS_NODE_PREFIX: string = "ws:";

const PKG_NODE_PREFIX: string = "pkg:";

const isTrailingComma = (text: string, index: number): boolean => {
  let next = index + 1;
  while ((next < text.length) && WHITESPACE_RE.test((text[next] ?? ""))) {
    next += 1;
  }
  const lookahead = text[next];
  return (lookahead === "}") || (lookahead === "]");
};

/** Strips trailing commas outside JSON strings (correctly preserving escaped quotes and backslashes inside strings) so bun.lock parses cleanly. */
export const parseJsonWithTrailingCommas = (text: string): unknown => {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    {
      const ch = text[i] ?? "";
      if (inString) {
        {
          out = `${out}${ch}`;
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === "\"") {
            inString = false;
          }
          continue;
        }
      }
      if (ch === "\"") {
        inString = true;
      }
      if ((ch === ",") && isTrailingComma(text, i)) {
        continue;
      }
      out = `${out}${ch}`;
    }
  }
  return JSON.parse(out);
};

const isRecord = (value: unknown): boolean => {
  return ((typeof value) === "object") && (value !== null) && !(Array.isArray(value));
};

const changedKeys = (before: Record<string, unknown>, after: Record<string, unknown>): string[] => {
  const keys = new Set<string>();
  for (const k of Object.keys(before)) {
    keys.add(k);
  }
  for (const k of Object.keys(after)) {
    keys.add(k);
  }
  const changed = [] as string[];
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changed.push(key);
    }
  }
  return changed;
};

const extractReferencedPackages = (text: string, knownPackages: ReadonlySet<string>): string[] => {
  const found = new Set<string>();
  for (const match of text.matchAll(PACKAGE_PATH_RE)) {
    {
      const pkg = `${"packages/"}${(match[1] ?? "")}`;
      if (knownPackages.has(pkg)) {
        found.add(pkg);
      }
    }
  }
  for (const match of text.matchAll(FILTER_PKG_RE)) {
    {
      const pkg = `${"packages/"}${(match[1] ?? "")}`;
      if (knownPackages.has(pkg)) {
        found.add(pkg);
      }
    }
  }
  return [...(found)] as string[];
};

const classifyPackageJsonChange = (before: Record<string, unknown>, after: Record<string, unknown>, knownPackages: ReadonlySet<string>): ScopedRootClassification => {
  const topKeys = changedKeys(before, after);
  if (topKeys.length === 0) {
    return { "packages": [], "scoped": true };
  }
  for (const key of topKeys) {
    if (key !== "scripts") {
      return { "scoped": false };
    }
  }
  const beforeScripts = before.scripts;
  const afterScripts = after.scripts;
  if (!((isRecord(beforeScripts) && isRecord(afterScripts)))) {
    return { "scoped": false };
  }
  const beforeRec = beforeScripts as Record<string, unknown>;
  const afterRec = afterScripts as Record<string, unknown>;
  const packages = new Set<string>();
  for (const key of changedKeys(beforeRec, afterRec)) {
    {
      if (GLOBAL_ROOT_SCRIPTS.has(key)) {
        return { "scoped": false };
      }
      const combined = `${String((beforeRec[key] ?? ""))}${" "}${String((afterRec[key] ?? ""))}`;
      const refs = extractReferencedPackages(combined, knownPackages);
      if (refs.length === 0) {
        return { "scoped": false };
      }
      for (const pkg of refs) {
        packages.add(pkg);
      }
    }
  }
  const sorted = [...(packages)] as string[];
  sorted.sort();
  return { "packages": sorted, "scoped": true };
};

const isTestExclusionGlob = (entry: unknown): boolean => {
  if ((typeof entry) !== "string") {
    return false;
  }
  const text = entry as string;
  return text.startsWith("!") && (text.includes(".test.") || text.includes("/tests/"));
};

/** True when a turbo.json tasks.build edit only adds or removes test-exclusion globs alongside $TURBO_DEFAULT$. */
export const isTestExclusionOnlyBuildChange = (beforeTask: unknown, afterTask: unknown): boolean => {
  if (!((isRecord(beforeTask) && isRecord(afterTask)))) {
    return false;
  }
  const beforeRec = beforeTask as Record<string, unknown>;
  const afterRec = afterTask as Record<string, unknown>;
  const taskKeys = changedKeys(beforeRec, afterRec);
  if ((taskKeys.length !== 1) || (taskKeys[0] !== "inputs")) {
    return false;
  }
  const beforeInputs = beforeRec.inputs;
  const afterInputs = afterRec.inputs;
  if (!((Array.isArray(afterInputs) && afterInputs.includes("$TURBO_DEFAULT$")))) {
    return false;
  }
  if ((beforeInputs !== undefined) && !(Array.isArray(beforeInputs))) {
    return false;
  }
  const beforeSet = new Set<unknown>();
  if (beforeInputs === undefined) {
    beforeSet.add("$TURBO_DEFAULT$");
  } else {
    for (const item of beforeInputs as readonly unknown[]) {
      beforeSet.add(item);
    }
  }
  const afterSet = new Set<unknown>();
  for (const item of afterInputs as readonly unknown[]) {
    afterSet.add(item);
  }
  for (const item of afterSet) {
    if (!((beforeSet.has(item) || isTestExclusionGlob(item)))) {
      return false;
    }
  }
  for (const item of beforeSet) {
    if (!((afterSet.has(item) || isTestExclusionGlob(item)))) {
      return false;
    }
  }
  return true;
};

const classifyTurboJsonChange = (before: Record<string, unknown>, after: Record<string, unknown>, knownPackages: ReadonlySet<string>): ScopedRootClassification => {
  const topKeys = changedKeys(before, after);
  if (topKeys.length === 0) {
    return { "packages": [], "scoped": true };
  }
  for (const key of topKeys) {
    if (key !== "tasks") {
      return { "scoped": false };
    }
  }
  const beforeTasks = before.tasks;
  const afterTasks = after.tasks;
  if (!((isRecord(beforeTasks) && isRecord(afterTasks)))) {
    return { "scoped": false };
  }
  const beforeRec = beforeTasks as Record<string, unknown>;
  const afterRec = afterTasks as Record<string, unknown>;
  const packages = new Set<string>();
  for (const key of changedKeys(beforeRec, afterRec)) {
    {
      if (key === "dev") {
        continue;
      }
      if (key === "docs") {
        {
          if (!(knownPackages.has("packages/site-runtime"))) {
            return { "scoped": false };
          }
          packages.add("packages/site-runtime");
          continue;
        }
      }
      if ((key === "build") && knownPackages.has("packages/metrics") && isTestExclusionOnlyBuildChange(beforeRec.build, afterRec.build)) {
        {
          packages.add("packages/metrics");
          continue;
        }
      }
      const pkgMatch = TURBO_PKG_TASK_RE.exec(key);
      const pkg = pkgMatch === null ? undefined : `${"packages/"}${(pkgMatch[1] ?? "")}`;
      if ((pkg === undefined) || !(knownPackages.has(pkg))) {
        return { "scoped": false };
      }
      packages.add(pkg);
    }
  }
  const sorted = [...(packages)] as string[];
  sorted.sort();
  return { "packages": sorted, "scoped": true };
};

const isTypeOnlyPackageName = (name: string): boolean => {
  return name.startsWith("@types/") || TYPE_ONLY_PACKAGES.has(name);
};

/** Splits a bun.lock packages key into package names (@scope/pkg intact). */
export const lockPackageSegments = (key: string): readonly string[] => {
  const parts = key.split("/");
  const out = [] as string[];
  let i = 0;
  while (i < parts.length) {
    {
      const part = parts[i] ?? "";
      if (part.startsWith("@") && ((i + 1) < parts.length)) {
        {
          out.push(`${part}${"/"}${(parts[(i + 1)] ?? "")}`);
          i += 2;
        }
      } else {
        {
          if (part.length > 0) {
            out.push(part);
          }
          i += 1;
        }
      }
    }
  }
  return out;
};

const addReverseEdge = (reverse: Map<string, Set<string>>, from: string, to: string): void => {
  const existing = reverse.get(from);
  if (existing === undefined) {
    {
      const created = new Set<string>();
      created.add(to);
      reverse.set(from, created);
    }
  } else {
    existing.add(to);
  }
};

const collectLockDepNames = (record: Record<string, unknown>): readonly string[] => {
  const names = [] as string[];
  for (const field of LOCK_DEP_FIELDS) {
    {
      const deps = record[field];
      if (!(isRecord(deps))) {
        continue;
      }
      for (const depName of Object.keys((deps as Record<string, unknown>))) {
        names.push(depName);
      }
    }
  }
  return names;
};

const addLockWorkspaceEdges = (workspaces: Record<string, unknown>, reverse: Map<string, Set<string>>, wsByName: Map<string, string>): void => {
  for (const pair of Object.entries(workspaces)) {
    {
      const wsDir = pair[0];
      const entry = pair[1];
      if (!(isRecord(entry))) {
        continue;
      }
      const entryRec = entry as Record<string, unknown>;
      const wsNode = `${WS_NODE_PREFIX}${wsDir}`;
      const entryName = entryRec.name;
      if (((typeof entryName) === "string") && (((entryName as string)).length > 0)) {
        {
          const nameStr = entryName as string;
          wsByName.set(nameStr, wsDir);
          const nameNode = `${PKG_NODE_PREFIX}${nameStr}`;
          addReverseEdge(reverse, nameNode, wsNode);
          addReverseEdge(reverse, wsNode, nameNode);
        }
      }
      for (const dep of collectLockDepNames(entryRec)) {
        addReverseEdge(reverse, `${PKG_NODE_PREFIX}${dep}`, wsNode);
      }
    }
  }
};

const addLockPackageEdges = (packagesMap: Record<string, unknown>, reverse: Map<string, Set<string>>): void => {
  for (const pair of Object.entries(packagesMap)) {
    {
      const key = pair[0];
      const entry = pair[1];
      const segments = lockPackageSegments(key);
      const base = segments.at(-1);
      if (base === undefined) {
        continue;
      }
      const baseNode = `${PKG_NODE_PREFIX}${base}`;
      if (Array.isArray(entry) && isRecord(entry[2])) {
        for (const dep of collectLockDepNames((entry[2] as Record<string, unknown>))) {
          addReverseEdge(reverse, `${PKG_NODE_PREFIX}${dep}`, baseNode);
        }
      }
      if (segments.length > 1) {
        {
          const parent = segments.at(-2);
          if (parent !== undefined) {
            addReverseEdge(reverse, `${"key:"}${key}`, `${PKG_NODE_PREFIX}${parent}`);
          }
        }
      }
    }
  }
};

/** Builds a reverse dependency graph (dependency -> dependents) from bun.lock workspaces and packages entries so any changed lockfile entry can be mapped soundly to the exact workspaces that transitively depend on it. */
export const buildLockReverseGraph = (workspaces: Record<string, unknown>, packagesMap: Record<string, unknown>): LockReverseGraph => {
  const reverse = new Map<string, Set<string>>();
  const wsByName = new Map<string, string>();
  addLockWorkspaceEdges(workspaces, reverse, wsByName);
  addLockPackageEdges(packagesMap, reverse);
  return { reverse, wsByName };
};

const seedNodesForLockKey = (key: string, graph: LockReverseGraph): string[] => {
  const segments = lockPackageSegments(key);
  const base = segments.at(-1);
  if (base === undefined) {
    return [];
  }
  const seeds = [] as string[];
  if (segments.length > 1) {
    {
      seeds.push(`${"key:"}${key}`);
      const parent = segments.at(-2);
      if (parent !== undefined) {
        seeds.push(`${PKG_NODE_PREFIX}${parent}`);
      }
    }
  } else {
    seeds.push(`${PKG_NODE_PREFIX}${base}`);
  }
  const first = segments[0];
  if (first !== undefined) {
    {
      const wsDir = graph.wsByName.get(first);
      if (wsDir !== undefined) {
        seeds.push(`${WS_NODE_PREFIX}${wsDir}`);
      } else if (first.startsWith(LION_SCOPE_PREFIX)) {
        seeds.push(`${WS_NODE_PREFIX}${"packages/"}${first.slice(LION_SCOPE_PREFIX.length)}`);
      }
    }
  }
  return seeds;
};

/** Returns every workspace directory (including "" for the monorepo root) that transitively depends on bun.lock package key in graph. */
export const reachableWorkspacesForLockKey = (key: string, graph: LockReverseGraph): ReadonlySet<string> => {
  const queue = seedNodesForLockKey(key, graph);
  const visited = new Set<string>();
  for (const seed of queue) {
    visited.add(seed);
  }
  const workspaces = new Set<string>();
  while (queue.length > 0) {
    {
      const node = queue.shift();
      if (node === undefined) {
        continue;
      }
      if (node.startsWith(WS_NODE_PREFIX)) {
        workspaces.add(node.slice(WS_NODE_PREFIX.length));
      }
      const neighbors = graph.reverse.get(node);
      if (neighbors !== undefined) {
        for (const next of neighbors) {
          if (!(visited.has(next))) {
            {
              visited.add(next);
              queue.push(next);
            }
          }
        }
      }
    }
  }
  return workspaces;
};

const resolvedSpecsByBase = (packagesMap: Record<string, unknown>): Map<string, Set<string>> => {
  const byBase = new Map<string, Set<string>>();
  for (const pair of Object.entries(packagesMap)) {
    {
      const key = pair[0];
      const entry = pair[1];
      const base = (lockPackageSegments(key)).at(-1);
      const spec = Array.isArray(entry) ? entry[0] : undefined;
      if ((base === undefined) || ((typeof spec) !== "string")) {
        continue;
      }
      const existing = byBase.get(base);
      if (existing === undefined) {
        {
          const created = new Set<string>();
          created.add((spec as string));
          byBase.set(base, created);
        }
      } else {
        existing.add((spec as string));
      }
    }
  }
  return byBase;
};

const sameStringSet = (a: ReadonlySet<string> | undefined, b: ReadonlySet<string> | undefined): boolean => {
  if ((a === undefined) || (b === undefined) || (a.size !== b.size)) {
    return false;
  }
  for (const value of a) {
    if (!(b.has(value))) {
      return false;
    }
  }
  return true;
};

const collectLockPackageScope = (beforeWs: Record<string, unknown>, afterWs: Record<string, unknown>, beforePkgs: Record<string, unknown>, afterPkgs: Record<string, unknown>, knownPackages: ReadonlySet<string>, affected: Set<string>): boolean => {
  const beforeSpecs = resolvedSpecsByBase(beforePkgs);
  const afterSpecs = resolvedSpecsByBase(afterPkgs);
  const beforeGraph = buildLockReverseGraph(beforeWs, beforePkgs);
  const afterGraph = buildLockReverseGraph(afterWs, afterPkgs);
  for (const key of changedKeys(beforePkgs, afterPkgs)) {
    {
      const base = (lockPackageSegments(key)).at(-1);
      if (base === undefined) {
        return false;
      }
      if (isTypeOnlyPackageName(base) || sameStringSet(beforeSpecs.get(base), afterSpecs.get(base))) {
        continue;
      }
      const reached = new Set<string>();
      for (const wsDir of reachableWorkspacesForLockKey(key, beforeGraph)) {
        reached.add(wsDir);
      }
      for (const wsDir of reachableWorkspacesForLockKey(key, afterGraph)) {
        reached.add(wsDir);
      }
      if (reached.size === 0) {
        return false;
      }
      for (const wsDir of reached) {
        {
          if ((wsDir === "") || !(knownPackages.has(wsDir))) {
            return false;
          }
          affected.add(wsDir);
        }
      }
    }
  }
  return true;
};

/** Classifies edits to root bun.lock into affected workspace packages via reverse dependency reachability, or falls back conservatively to unscoped. */
export const classifyBunLockChange = (before: Record<string, unknown>, after: Record<string, unknown>, knownPackages: ReadonlySet<string>): ScopedRootClassification => {
  const topKeys = changedKeys(before, after);
  if (topKeys.length === 0) {
    return { "packages": [], "scoped": true };
  }
  for (const key of topKeys) {
    if ((key !== "workspaces") && (key !== "packages")) {
      return { "scoped": false };
    }
  }
  const beforeWs = before.workspaces;
  const afterWs = after.workspaces;
  if (!((isRecord(beforeWs) && isRecord(afterWs)))) {
    return { "scoped": false };
  }
  const beforeWsRec = beforeWs as Record<string, unknown>;
  const afterWsRec = afterWs as Record<string, unknown>;
  const affected = new Set<string>();
  for (const dir of changedKeys(beforeWsRec, afterWsRec)) {
    {
      if ((dir === "") || !(knownPackages.has(dir))) {
        return { "scoped": false };
      }
      affected.add(dir);
    }
  }
  if (knownPackages.has("packages/metrics")) {
    affected.add("packages/metrics");
  }
  if (topKeys.includes("packages")) {
    {
      const beforePkgs = before.packages;
      const afterPkgs = after.packages;
      if (!((isRecord(beforePkgs) && isRecord(afterPkgs) && collectLockPackageScope(beforeWsRec, afterWsRec, (beforePkgs as Record<string, unknown>), (afterPkgs as Record<string, unknown>), knownPackages, affected)))) {
        return { "scoped": false };
      }
    }
  }
  const sorted = [...(affected)] as string[];
  sorted.sort();
  return { "packages": sorted, "scoped": true };
};

/** Classifies edits to root package.json, turbo.json, and bun.lock so workspace-scoped edits only trigger their referenced packages (plus direct-reading and repository-reading tests), while any root dependency, global script/task, shared runtime lockfile upgrade, or malformed file falls back conservatively to the full monorepo test blast radius ({ scoped: false }). */
export const classifyScopedRootChange = (file: string, beforeText: string | undefined, afterText: string | undefined, packages: readonly string[]): ScopedRootClassification => {
  if (((file !== "package.json") && (file !== "turbo.json") && (file !== "bun.lock")) || (beforeText === undefined) || (afterText === undefined)) {
    return { "scoped": false };
  }
  try {
    {
      const before = file === "bun.lock" ? parseJsonWithTrailingCommas(beforeText) : JSON.parse(beforeText);
      const after = file === "bun.lock" ? parseJsonWithTrailingCommas(afterText) : JSON.parse(afterText);
      if (!((isRecord(before) && isRecord(after)))) {
        return { "scoped": false };
      }
      const knownPackages = new Set<string>();
      for (const pkg of packages) {
        knownPackages.add(pkg);
      }
      const beforeRec = before as Record<string, unknown>;
      const afterRec = after as Record<string, unknown>;
      if (file === "package.json") {
        return classifyPackageJsonChange(beforeRec, afterRec, knownPackages);
      }
      if (file === "turbo.json") {
        return classifyTurboJsonChange(beforeRec, afterRec, knownPackages);
      }
      return classifyBunLockChange(beforeRec, afterRec, knownPackages);
    }
  } catch (_err) {
    return { "scoped": false };
  }
};
