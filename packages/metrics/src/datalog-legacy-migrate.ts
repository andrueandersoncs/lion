import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { Effect } from "effect";

interface RawLegacySqliteStmt {
  readonly all: (...params: unknown[]) => unknown[];
  readonly get: (...params: unknown[]) => unknown;
  readonly run: (...params: unknown[]) => unknown;
}

interface RawLegacySqliteDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawLegacySqliteStmt;
}

export interface LegacySqliteMigrationResult {
  readonly leases: number;
  readonly mergeItems: number;
  readonly migrated: boolean;
  readonly tasks: number;
}

export const canMigrateLegacySqliteWorkTables = (
  readOnly: boolean,
  hasLegacyTables: boolean
): boolean => !readOnly && hasLegacyTables;

export const reconcileMigratedLeaseEpoch = (
  legacyEpoch: number,
  existingEpoch: number,
  sameAgent: boolean
): number => {
  if (existingEpoch <= 0) {
    if (legacyEpoch < 1) {
      return 1;
    }
    return legacyEpoch;
  }
  if (sameAgent) {
    if (legacyEpoch < existingEpoch) {
      return existingEpoch;
    }
    return legacyEpoch;
  }
  if (legacyEpoch <= existingEpoch) {
    return existingEpoch + 1;
  }
  return legacyEpoch;
};

const openRawLegacySqlite = (storePath: string): RawLegacySqliteDb => {
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  const req = createRequire(import.meta.url);
  const mod = req(isBun ? "bun:sqlite" : "node:sqlite") as {
    readonly Database?: new (path: string) => RawLegacySqliteDb;
    readonly DatabaseSync?: new (path: string) => RawLegacySqliteDb;
  };
  const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (
    path: string
  ) => RawLegacySqliteDb;
  return new Ctor(storePath);
};

const parseLegacyStringArray = (raw: unknown): readonly string[] => {
  try {
    const parsed = JSON.parse(String(raw ?? "[]"));
    if (Array.isArray(parsed)) {
      return (parsed as readonly unknown[])
        .map((x) => String(x))
        .filter((s) => s.length > 0);
    }
  } catch (_pErr) {
    undefined;
  }
  return [];
};

const parseLegacyScopeLocks = (
  raw: unknown
): readonly { readonly mode: string; readonly pathPrefix: string }[] => {
  try {
    const parsed = JSON.parse(String(raw ?? "[]"));
    if (Array.isArray(parsed)) {
      return parsed as readonly {
        readonly mode: string;
        readonly pathPrefix: string;
      }[];
    }
  } catch (_sErr) {
    undefined;
  }
  return [];
};

const wouldBlockEdgeCreateCycle = (
  adj: ReadonlyMap<string, ReadonlySet<string>>,
  fromId: string,
  toId: string
): boolean => {
  if (fromId === toId) {
    return true;
  }
  const visited = new Set<string>([toId]);
  const stack: string[] = [toId];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined) {
      continue;
    }
    const nexts = adj.get(cur);
    if (nexts === undefined) {
      continue;
    }
    for (const nxt of nexts) {
      if (nxt === fromId) {
        return true;
      }
      if (!visited.has(nxt)) {
        visited.add(nxt);
        stack.push(nxt);
      }
    }
  }
  return false;
};

const pathsOverlapForScopeLock = (a: string, b: string): boolean => {
  if (a === b) {
    return true;
  }
  const aSlash = a.endsWith("/") ? a : `${a}/`;
  const bSlash = b.endsWith("/") ? b : `${b}/`;
  return b.startsWith(aSlash) || a.startsWith(bSlash);
};

const hasScopeLockConflict = (
  locks: readonly {
    readonly mode: string;
    readonly pathPrefix: string;
    readonly taskId: string;
  }[],
  taskId: string,
  pathPrefix: string,
  mode: string
): boolean => {
  for (const existing of locks) {
    if (existing.taskId === taskId) {
      continue;
    }
    if (
      (existing.mode === "write" || mode === "write") &&
      pathsOverlapForScopeLock(existing.pathPrefix, pathPrefix)
    ) {
      return true;
    }
  }
  return false;
};

export const migrateAndDropLegacySqliteWorkTables = async (
  storePath: string,
  session: LionRuntimeSession,
  readOnly = false
): Promise<LegacySqliteMigrationResult> => {
  const empty: LegacySqliteMigrationResult = {
    leases: 0,
    mergeItems: 0,
    migrated: false,
    tasks: 0,
  };
  if (readOnly || storePath === ":memory:" || !existsSync(storePath)) {
    return empty;
  }
  let tableNames: string[] = [] as string[];
  let rawTasks: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let rawLeases: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let rawMerges: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let expediteStreak = 0;
  const readDb = openRawLegacySqlite(storePath);
  try {
    const found = readDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lion_work_tasks','lion_work_leases','lion_work_merge_items','lion_work_meta')"
      )
      .all() as readonly { readonly name?: unknown }[];
    tableNames = found.map((r) => String(r.name ?? ""));
    if (!canMigrateLegacySqliteWorkTables(readOnly, tableNames.length > 0)) {
      return empty;
    }
    if (tableNames.includes("lion_work_tasks")) {
      rawTasks = readDb
        .prepare(
          "SELECT task_id, title, magnitude, status, created_at_ms, blocked_by_json, expedited, expedited_at_ms FROM lion_work_tasks"
        )
        .all() as readonly Record<string, unknown>[];
    }
    if (tableNames.includes("lion_work_leases")) {
      rawLeases = readDb
        .prepare(
          "SELECT task_id, agent_id, epoch, expires_at_ms, branch, pid, phase, heartbeat_at_ms, scope_locks_json FROM lion_work_leases"
        )
        .all() as readonly Record<string, unknown>[];
    }
    if (tableNames.includes("lion_work_merge_items")) {
      rawMerges = readDb
        .prepare(
          "SELECT item_id, branch, base_sha, head_sha, epoch, status FROM lion_work_merge_items"
        )
        .all() as readonly Record<string, unknown>[];
    }
    if (tableNames.includes("lion_work_meta")) {
      const streakRow = readDb
        .prepare(
          "SELECT value FROM lion_work_meta WHERE key = 'expedite_streak'"
        )
        .get() as { readonly value?: unknown } | undefined;
      expediteStreak = Math.max(0, Number(streakRow?.value ?? 0));
    }
  } finally {
    readDb.close();
  }
  const rels = session.database.relations;
  const nowMs = Date.now();
  const existingDoneTasks = new Set<string>();
  const existingLeases = new Map<
    string,
    { readonly agentId: string; readonly epoch: number }
  >();
  const blocksAdj = new Map<string, Set<string>>();
  const passedGates = new Set<string>();
  const existingLocks: {
    readonly mode: string;
    readonly pathPrefix: string;
    readonly taskId: string;
  }[] = [] as {
    readonly mode: string;
    readonly pathPrefix: string;
    readonly taskId: string;
  }[];
  if (rels.has("work/task")) {
    const doneRes = await Effect.runPromise(
      session.evalReadOnly([
        "query",
        ["work/task", "?t", "?_ti", "?_m", ["quote", "done"], "?_c"],
      ])
    );
    for (const r of (doneRes.value ?? []) as readonly Record<
      string,
      unknown
    >[]) {
      const id = String(r["t"] ?? "");
      if (id.length > 0) {
        existingDoneTasks.add(id);
      }
    }
  }
  if (rels.has("work/lease")) {
    const leaseRes = await Effect.runPromise(
      session.evalReadOnly(["query", ["work/lease", "?t", "?a", "?e", "?_x"]])
    );
    for (const r of (leaseRes.value ?? []) as readonly Record<
      string,
      unknown
    >[]) {
      const id = String(r["t"] ?? "");
      const aid = String(r["a"] ?? "");
      const ep = Number(r["e"] ?? 0);
      if (id.length > 0) {
        const prev = existingLeases.get(id);
        if (prev === undefined || ep >= prev.epoch) {
          existingLeases.set(id, { agentId: aid, epoch: ep });
        }
      }
    }
  }
  if (rels.has("work/scope_lock")) {
    const lockRes = await Effect.runPromise(
      session.evalReadOnly([
        "query",
        ["work/scope_lock", "?t", "?_a", "?p", "?m"],
      ])
    );
    for (const r of (lockRes.value ?? []) as readonly Record<
      string,
      unknown
    >[]) {
      const t = String(r["t"] ?? "");
      const p = String(r["p"] ?? "");
      const m = String(r["m"] ?? "write");
      if (t.length > 0 && p.length > 0) {
        existingLocks.push({ mode: m, pathPrefix: p, taskId: t });
      }
    }
  }
  if (rels.has("work/blocks")) {
    const blkRes = await Effect.runPromise(
      session.evalReadOnly(["query", ["work/blocks", "?b", "?t"]])
    );
    for (const r of (blkRes.value ?? []) as readonly Record<
      string,
      unknown
    >[]) {
      const b = String(r["b"] ?? "");
      const t = String(r["t"] ?? "");
      if (b.length > 0 && t.length > 0) {
        const set = blocksAdj.get(b) ?? new Set<string>();
        set.add(t);
        blocksAdj.set(b, set);
      }
    }
  }
  if (rels.has("work/verification_gate")) {
    const gateRes = await Effect.runPromise(
      session.evalReadOnly([
        "query",
        [
          "work/verification_gate",
          "?t",
          "?e",
          "?v",
          "?_m",
          ["quote", "passed"],
          "?_h",
          "?_c",
          "?_mode",
          "?_ts",
        ],
      ])
    );
    for (const r of (gateRes.value ?? []) as readonly Record<
      string,
      unknown
    >[]) {
      passedGates.add(
        `${String(r["t"] ?? "")}|${String(r["v"] ?? "")}|${Number(r["e"] ?? 0)}`
      );
    }
  }
  const forms: unknown[] = [] as unknown[];
  const atoms: unknown[] = [] as unknown[];
  let needExpRel = false;
  let needStreakRel = false;
  let needHbRel = false;
  for (const t of rawTasks) {
    const tid = String(t["task_id"] ?? "");
    if (tid.length === 0) {
      continue;
    }
    const rawSt = String(t["status"] ?? "open");
    const st = existingDoneTasks.has(tid)
      ? "done"
      : rawSt === "quarantined"
        ? "open"
        : rawSt;
    atoms.push([
      "work/task",
      ["quote", tid],
      ["quote", String(t["title"] ?? tid)],
      ["quote", String(t["magnitude"] ?? "S")],
      ["quote", st],
      Number(t["created_at_ms"] ?? nowMs),
    ]);
    for (const blk of parseLegacyStringArray(t["blocked_by_json"])) {
      if (
        blk.length > 0 &&
        blk !== tid &&
        !wouldBlockEdgeCreateCycle(blocksAdj, blk, tid)
      ) {
        const set = blocksAdj.get(blk) ?? new Set<string>();
        set.add(tid);
        blocksAdj.set(blk, set);
        atoms.push(["work/blocks", ["quote", blk], ["quote", tid]]);
      }
    }
    if (Number(t["expedited"] ?? 0) === 1) {
      needExpRel = true;
      atoms.push([
        "work/task_expedite",
        ["quote", tid],
        1,
        ["quote", "migrated"],
        Number(t["expedited_at_ms"] ?? nowMs),
      ]);
    }
  }
  for (const l of rawLeases) {
    const tid = String(l["task_id"] ?? "");
    const aid = String(l["agent_id"] ?? "");
    if (tid.length === 0 || aid.length === 0) {
      continue;
    }
    const prevLease = existingLeases.get(tid);
    let ep = reconcileMigratedLeaseEpoch(
      Math.trunc(Number(l["epoch"] ?? 1)),
      prevLease?.epoch ?? 0,
      prevLease !== undefined && prevLease.agentId === aid
    );
    while (passedGates.has(`${tid}|${aid}|${ep}`)) {
      ep += 1;
    }
    existingLeases.set(tid, { agentId: aid, epoch: ep });
    const exp = Number(l["expires_at_ms"] ?? 0);
    atoms.push(["work/lease", ["quote", tid], ["quote", aid], ep, exp]);
    if (exp > nowMs) {
      for (const sl of parseLegacyScopeLocks(l["scope_locks_json"])) {
        const pref = String(sl.pathPrefix ?? "").trim();
        const md = sl.mode === "read" ? "read" : "write";
        if (
          pref.length > 0 &&
          !hasScopeLockConflict(existingLocks, tid, pref, md)
        ) {
          existingLocks.push({ mode: md, pathPrefix: pref, taskId: tid });
          atoms.push([
            "work/scope_lock",
            ["quote", tid],
            ["quote", aid],
            ["quote", pref],
            ["quote", md],
          ]);
        }
      }
    }
    const pid = Number(l["pid"] ?? 0);
    const br = String(l["branch"] ?? "");
    if (pid > 0 || br.length > 0) {
      needHbRel = true;
      atoms.push([
        "work/worker_heartbeat",
        ["quote", aid],
        ["quote", tid],
        ep,
        pid,
        ["quote", br],
        ["quote", String(l["phase"] ?? "running")],
        Number(l["heartbeat_at_ms"] ?? nowMs),
      ]);
    }
  }
  for (const m of rawMerges) {
    const mid = String(m["item_id"] ?? "");
    const br = String(m["branch"] ?? "");
    if (mid.length === 0 || br.length === 0) {
      continue;
    }
    atoms.push([
      "work/merge_item",
      ["quote", mid],
      ["quote", br],
      ["quote", String(m["base_sha"] ?? "")],
      ["quote", String(m["head_sha"] ?? "")],
      Math.max(1, Number(m["epoch"] ?? 1)),
      ["quote", String(m["status"] ?? "queued")],
    ]);
  }
  if (expediteStreak > 0) {
    needStreakRel = true;
    atoms.push([
      "work/expedite_streak",
      ["quote", "global"],
      expediteStreak,
      nowMs,
    ]);
  }
  if (needExpRel && !rels.has("work/task_expedite")) {
    forms.push([
      "relation",
      "work/task_expedite",
      ["task_id", "active", "reason", "updated_at"],
      { certified: true, key: ["task_id"] },
    ]);
  }
  if (needStreakRel && !rels.has("work/expedite_streak")) {
    forms.push([
      "relation",
      "work/expedite_streak",
      ["slot", "consecutive", "updated_at"],
      { certified: true, key: ["slot"] },
    ]);
  }
  if (needHbRel && !rels.has("work/worker_heartbeat")) {
    forms.push([
      "relation",
      "work/worker_heartbeat",
      ["agent_id", "task_id", "epoch", "pid", "branch", "phase", "updated_at"],
      { certified: true, key: ["agent_id"] },
    ]);
  }
  if (atoms.length > 0) {
    forms.push(["fact", ...atoms]);
    await Effect.runPromise(
      session.commit(forms.length === 1 ? forms[0] : ["begin", ...forms])
    );
  }
  const dropDb = openRawLegacySqlite(storePath);
  try {
    dropDb.exec(
      "DROP TABLE IF EXISTS lion_work_tasks; DROP TABLE IF EXISTS lion_work_leases; DROP TABLE IF EXISTS lion_work_merge_items; DROP TABLE IF EXISTS lion_work_meta;"
    );
  } finally {
    dropDb.close();
  }
  process.stderr.write(
    `[datalog-rpc] migrated ${rawTasks.length} tasks, ${rawLeases.length} leases, ${rawMerges.length} merge items from legacy lion_work_* into Lion Datalog and dropped shadow SQLite tables\n`
  );
  return {
    leases: rawLeases.length,
    mergeItems: rawMerges.length,
    migrated: true,
    tasks: rawTasks.length,
  };
};

export const hasLegacySqliteWorkTables = (storePath: string): boolean => {
  if (storePath === ":memory:" || !existsSync(storePath)) {
    return false;
  }
  const db = openRawLegacySqlite(storePath);
  try {
    const rows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lion_work_tasks','lion_work_leases','lion_work_merge_items','lion_work_meta')"
      )
      .all();
    return rows.length > 0;
  } finally {
    db.close();
  }
};
