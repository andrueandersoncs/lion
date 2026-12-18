/**
 * Pure database snapshot codec, semantic diff, 3-way `mergeKv3` reconciliation,
 * and durable `GcRootsStore` backing `DistributedStore`.
 */

import {
  canonicalSortedJson,
  DatalogEngine,
  encodeWire,
  fitsRow,
  type JsonExpr,
  keyCmp,
  loadDatabase,
  mergeKv3,
  type Outcome,
  prollyRoot,
  rat,
  type Schema,
  saveDatabase,
  schemaToJson,
  sha256Hex,
  type Val,
  vArr,
  vObj,
  vRat,
  vStr,
} from "@lionlang/core";
import {
  ConflictError,
  normalizeObjectKey,
  type ObjectStore,
  StoreError,
} from "./object-store.ts";

export const utf8Enc = new TextEncoder();
export const utf8Dec = new TextDecoder("utf-8", { fatal: true });
export const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PIN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface BranchRef {
  readonly branch: string;
  readonly epoch: number;
  readonly headCommitId: string | null;
  readonly updatedAtMs: number;
}

export interface CommitRecord {
  readonly baseFactCount: number;
  readonly branch: string;
  readonly commitId: string;
  readonly merkleRoot: string;
  readonly message?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly parents: readonly string[];
  readonly relations: readonly string[];
  readonly ruleCount: number;
  readonly snapshotHash: string;
  readonly timestampMs: number;
}

export interface CommitOptions {
  readonly expectedParent?: string | null;
  readonly idempotencyKey?: string;
  readonly message?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly parents?: readonly string[];
  readonly timestampMs?: number;
}

export interface DiffFact {
  readonly args: readonly unknown[];
  readonly key: string;
  readonly rel: string;
}

export interface CommitDiff {
  readonly factsAdded: readonly DiffFact[];
  readonly factsRemoved: readonly DiffFact[];
  readonly fromCommitId: string | null;
  readonly identical: boolean;
  readonly relationsAdded: readonly string[];
  readonly relationsModified: readonly string[];
  readonly relationsRemoved: readonly string[];
  readonly rulesAdded: readonly string[];
  readonly rulesModified: readonly string[];
  readonly rulesRemoved: readonly string[];
  readonly toCommitId: string | null;
}

export interface MergeConflict {
  readonly base: unknown;
  readonly key: string;
  readonly kind: "fact" | "relation" | "rule";
  readonly source: unknown;
  readonly target: unknown;
}

export interface MergeOptions {
  readonly conflictStrategy?: "fail" | "ours" | "theirs";
  readonly maxFacts?: number;
  readonly message?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly noFastForward?: boolean;
  readonly timestampMs?: number;
}

export interface MergeResult {
  readonly baseCommitId: string | null;
  readonly commit?: CommitRecord;
  readonly conflicts: readonly MergeConflict[];
  readonly status: "conflict" | "fast-forward" | "merged" | "up-to-date";
}

export interface CommitAuditIssue {
  readonly commitId: string;
  readonly kind:
    | "CID_MISMATCH"
    | "MERKLE_ROOT_MISMATCH"
    | "MISSING_COMMIT"
    | "MISSING_SNAPSHOT"
    | "SNAPSHOT_CORRUPT"
    | "SNAPSHOT_HASH_MISMATCH";
  readonly message: string;
}

export interface CommitAuditReport {
  readonly checkedCommits: number;
  readonly checkedSnapshots: number;
  readonly deep: boolean;
  readonly headCommitId: string;
  readonly issues: readonly CommitAuditIssue[];
  readonly ok: boolean;
}

export interface GcRootPin {
  readonly commitId: string;
  readonly createdAtMs: number;
  readonly name: string;
  readonly reason?: string;
}

export interface GcOptions {
  readonly dryRun?: boolean;
  readonly maxHistoryDepth?: number;
  readonly pinnedRoots?: readonly string[];
}

export interface GcResult {
  readonly deletedCommits: readonly string[];
  readonly deletedEpochRefs: readonly string[];
  readonly deletedSnapshots: readonly string[];
  readonly dryRun: boolean;
  readonly keptCommits: number;
  readonly keptSnapshots: number;
}

export interface DistributedStoreOptions {
  readonly now?: () => number;
  readonly prefix?: string;
}

export interface StoredSnapshot {
  readonly format: "lion-snapshot-v2";
  readonly program: JsonExpr;
}

export const encodeJsonBytes = (value: unknown): Uint8Array =>
  utf8Enc.encode(canonicalSortedJson(value));

export const decodeJsonBytes = <T>(bytes: Uint8Array, label: string): T => {
  try {
    return JSON.parse(utf8Dec.decode(bytes)) as T;
  } catch (error) {
    throw new StoreError(`Corrupt JSON in ${label}`, "CORRUPT_DATA", {
      cause: error,
    });
  }
};

export const normalizePrefix = (prefix?: string): string => {
  if (prefix === undefined || prefix === "") {
    return "";
  }
  const clean = normalizeObjectKey(prefix);
  return clean === "" || clean.endsWith("/") ? clean : `${clean}/`;
};

export const isValidBranchName = (branch: string): boolean =>
  BRANCH_RE.test(branch) &&
  !branch.includes("..") &&
  !branch.includes("//") &&
  !branch.endsWith("/");

export const validateBranchName = (branch: string): string => {
  if (!isValidBranchName(branch)) {
    throw new StoreError(`Invalid branch name "${branch}".`, "INVALID_KEY");
  }
  return branch;
};

export const validatePinName = (name: string): string => {
  if (!PIN_RE.test(name) || name.includes("..")) {
    throw new StoreError(`Invalid GC root pin name "${name}".`, "INVALID_KEY");
  }
  return name;
};

export const computeCommitId = (
  record: Omit<CommitRecord, "commitId">
): string => sha256Hex(canonicalSortedJson(record));

export const computeDbMerkleRoot = (db: DatalogEngine): string => {
  const entries: [string, Val][] = [];
  for (const [k, w] of db.baseFacts) {
    if (w > 0n) {
      entries.push([k, vRat(rat(w))]);
    }
  }
  return prollyRoot(entries);
};

export const putContentAddressed = async (
  store: ObjectStore,
  key: string,
  bytes: Uint8Array
): Promise<void> => {
  try {
    await store.putIfAbsent(key, bytes);
  } catch (error) {
    if (!(error instanceof ConflictError)) {
      throw error;
    }
  }
};

export const formatOutcomeFailure = (
  outcome: Exclude<Outcome<unknown, string>, { readonly tag: "ok" }>
): string => {
  switch (outcome.tag) {
    case "err":
      return outcome.error;
    case "wait":
      return `deferred (${outcome.reason})`;
    case "outOfFuel":
      return "evaluation fuel budget exhausted";
    case "blocked":
      return `capability blocked (${outcome.capability})`;
    default: {
      const _exhaustive: never = outcome;
      return String(_exhaustive);
    }
  }
};

export const parseProgramOrDb = (
  input: DatalogEngine | JsonExpr
): { readonly db: DatalogEngine; readonly program: JsonExpr } => {
  if (input instanceof DatalogEngine) {
    const program = saveDatabase(input);
    const reloaded = loadDatabase(program);
    if (reloaded.tag !== "ok") {
      throw new StoreError(
        `Failed to canonicalize database: ${formatOutcomeFailure(reloaded)}`,
        "CORRUPT_DATA"
      );
    }
    return { db: reloaded.value, program };
  }
  const loaded = loadDatabase(input);
  if (loaded.tag !== "ok") {
    throw new StoreError(
      `Invalid Lion database program: ${formatOutcomeFailure(loaded)}`,
      "CORRUPT_DATA"
    );
  }
  const hasClosureRule = loaded.value.rules.some((r) =>
    r.body.some((g) => g.tag === "filter" || g.tag === "compute")
  );
  return {
    db: loaded.value,
    program: hasClosureRule ? input : saveDatabase(loaded.value),
  };
};

interface ExtractedDbState {
  readonly facts: ReadonlyMap<string, DiffFact>;
  readonly kv: ReadonlyMap<string, Val>;
  readonly relations: ReadonlyMap<string, string>;
  readonly rules: ReadonlyMap<string, string>;
}

const extractDbState = (db: DatalogEngine): ExtractedDbState => {
  const kv = new Map<string, Val>();
  const relations = new Map<string, string>();
  const facts = new Map<string, DiffFact>();
  const rules = new Map<string, string>();
  for (const [name, cols] of db.schemas) {
    const canonSchema = canonicalSortedJson(cols.map(schemaToJson));
    relations.set(name, canonSchema);
    kv.set(`rel:${name}`, vStr(canonSchema));
  }
  const snap = db.evaluateWFS();
  for (const [k, w] of db.baseFacts) {
    if (w <= 0n) {
      continue;
    }
    const atom = snap.atomsByKey.get(k);
    if (atom === undefined) {
      continue;
    }
    facts.set(k, { args: atom.args.map(encodeWire), key: k, rel: atom.rel });
    kv.set(
      `fact:${k}`,
      vObj([
        ["args", vArr(atom.args)],
        ["rel", vStr(atom.rel)],
      ])
    );
  }
  const saved = saveDatabase(db);
  if (Array.isArray(saved) && saved[0] === "begin") {
    for (let i = 1; i < saved.length; i += 1) {
      const stmt = saved[i];
      if (
        Array.isArray(stmt) &&
        stmt[0] === "rule" &&
        typeof stmt[1] === "string"
      ) {
        const canonRule = canonicalSortedJson(stmt);
        rules.set(stmt[1], canonRule);
        kv.set(`rule:${stmt[1]}`, vStr(canonRule));
      }
    }
  }
  return { facts, kv, relations, rules };
};

const diffStringMap = (
  a: ReadonlyMap<string, string>,
  b: ReadonlyMap<string, string>
): {
  readonly added: readonly string[];
  readonly modified: readonly string[];
  readonly removed: readonly string[];
} => {
  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];
  for (const [k, v] of b) {
    const prev = a.get(k);
    if (prev === undefined) {
      added.push(k);
    } else if (prev !== v) {
      modified.push(k);
    }
  }
  for (const k of a.keys()) {
    if (!b.has(k)) {
      removed.push(k);
    }
  }
  return {
    added: added.sort(keyCmp),
    modified: modified.sort(keyCmp),
    removed: removed.sort(keyCmp),
  };
};

export const diffDatabases = (
  fromDb: DatalogEngine,
  toDb: DatalogEngine,
  fromCommitId: string | null,
  toCommitId: string | null
): CommitDiff => {
  const a = extractDbState(fromDb);
  const b = extractDbState(toDb);
  const relDiff = diffStringMap(a.relations, b.relations);
  const ruleDiff = diffStringMap(a.rules, b.rules);
  const factsAdded = [...b.facts.entries()]
    .filter(([k]) => !a.facts.has(k))
    .map(([, f]) => f)
    .sort((x, y) => keyCmp(x.key, y.key));
  const factsRemoved = [...a.facts.entries()]
    .filter(([k]) => !b.facts.has(k))
    .map(([, f]) => f)
    .sort((x, y) => keyCmp(x.key, y.key));
  const identical =
    relDiff.added.length === 0 &&
    relDiff.removed.length === 0 &&
    relDiff.modified.length === 0 &&
    factsAdded.length === 0 &&
    factsRemoved.length === 0 &&
    ruleDiff.added.length === 0 &&
    ruleDiff.removed.length === 0 &&
    ruleDiff.modified.length === 0;
  return {
    factsAdded,
    factsRemoved,
    fromCommitId,
    identical,
    relationsAdded: relDiff.added,
    relationsModified: relDiff.modified,
    relationsRemoved: relDiff.removed,
    rulesAdded: ruleDiff.added,
    rulesModified: ruleDiff.modified,
    rulesRemoved: ruleDiff.removed,
    toCommitId,
  };
};

const kvToProgram = (kv: ReadonlyMap<string, Val>): JsonExpr => {
  const rels: [string, JsonExpr][] = [];
  const facts: [string, JsonExpr][] = [];
  const rules: [string, JsonExpr][] = [];
  for (const [k, v] of kv) {
    if (k.startsWith("rel:") && v.tag === "str") {
      const name = k.slice(4);
      rels.push([
        name,
        ["rel", name, ["quote", JSON.parse(v.value) as JsonExpr]],
      ]);
    } else if (k.startsWith("fact:") && v.tag === "obj") {
      const fields = new Map(v.fields);
      const relVal = fields.get("rel");
      const argsVal = fields.get("args");
      if (relVal?.tag === "str" && argsVal?.tag === "arr") {
        facts.push([
          k,
          [
            "fact",
            relVal.value,
            ...argsVal.items.map(
              (item): JsonExpr => ["quote", encodeWire(item) as JsonExpr]
            ),
          ],
        ]);
      }
    } else if (k.startsWith("rule:") && v.tag === "str") {
      rules.push([k.slice(5), JSON.parse(v.value) as JsonExpr]);
    }
  }
  rels.sort(([a], [b]) => keyCmp(a, b));
  facts.sort(([a], [b]) => keyCmp(a, b));
  rules.sort(([a], [b]) => keyCmp(a, b));
  return [
    "begin",
    ...rels.map(([, s]) => s),
    ...facts.map(([, s]) => s),
    ...rules.map(([, s]) => s),
  ];
};

export const mergeDatabases3Way = (
  baseDb: DatalogEngine,
  targetDb: DatalogEngine,
  sourceDb: DatalogEngine,
  strategy: "fail" | "ours" | "theirs"
): {
  readonly baseFactCount?: number;
  readonly conflicts: readonly MergeConflict[];
  readonly program?: JsonExpr;
} => {
  const res = mergeKv3(
    extractDbState(baseDb).kv,
    extractDbState(targetDb).kv,
    extractDbState(sourceDb).kv
  );
  const resolved = new Map(res.merged);
  const conflicts: MergeConflict[] = [];
  const conflictedRelSchemas = new Map<string, readonly Schema[] | undefined>();
  for (const c of res.conflicts) {
    if (strategy === "ours") {
      if (c.left !== undefined) {
        resolved.set(c.key, c.left);
      }
      if (c.key.startsWith("rel:")) {
        const relName = c.key.slice(4);
        conflictedRelSchemas.set(relName, targetDb.schemas.get(relName));
      }
    } else if (strategy === "theirs") {
      if (c.right !== undefined) {
        resolved.set(c.key, c.right);
      }
      if (c.key.startsWith("rel:")) {
        const relName = c.key.slice(4);
        conflictedRelSchemas.set(relName, sourceDb.schemas.get(relName));
      }
    } else {
      const kind = c.key.startsWith("rel:")
        ? "relation"
        : c.key.startsWith("rule:")
          ? "rule"
          : "fact";
      const key = kind === "relation" ? c.key.slice(4) : c.key.slice(5);
      conflicts.push({
        base: c.base === undefined ? undefined : encodeWire(c.base),
        key,
        kind,
        source: c.right === undefined ? undefined : encodeWire(c.right),
        target: c.left === undefined ? undefined : encodeWire(c.left),
      });
    }
  }
  if (conflicts.length > 0) {
    return { conflicts };
  }
  if (conflictedRelSchemas.size > 0) {
    for (const [k, v] of [...resolved.entries()]) {
      if (!k.startsWith("fact:") || v.tag !== "obj") {
        continue;
      }
      const fields = new Map(v.fields);
      const relVal = fields.get("rel");
      const argsVal = fields.get("args");
      if (relVal?.tag !== "str" || argsVal?.tag !== "arr") {
        continue;
      }
      if (!conflictedRelSchemas.has(relVal.value)) {
        continue;
      }
      const winningCols = conflictedRelSchemas.get(relVal.value);
      if (winningCols !== undefined && !fitsRow(argsVal.items, winningCols)) {
        resolved.delete(k);
      }
    }
  }
  const program = kvToProgram(resolved);
  const check = loadDatabase(program);
  if (check.tag !== "ok") {
    return {
      conflicts: [
        {
          base: undefined,
          key: formatOutcomeFailure(check),
          kind: "relation",
          source: undefined,
          target: undefined,
        },
      ],
    };
  }
  let baseFactCount = 0;
  for (const w of check.value.baseFacts.values()) {
    if (w > 0n) {
      baseFactCount += 1;
    }
  }
  return { baseFactCount, conflicts: [], program };
};
