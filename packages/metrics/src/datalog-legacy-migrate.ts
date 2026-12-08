// Generated from specs/metrics/datalog-legacy-migrate.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/datalog-legacy-migrate.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canMigrateLegacySqliteWorkTables runs strictly on writable opens when legacy lion_work_* tables exist (exhaustive 4-state proof) (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";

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

export const canMigrateLegacySqliteWorkTables = (readOnly: boolean, hasLegacyTables: boolean): boolean =>
  !(readOnly) && hasLegacyTables;

const openRawLegacySqlite = (storePath: string): RawLegacySqliteDb => {
  const isBun = (typeof ((globalThis as { readonly Bun?: unknown })).Bun) !== "undefined";
  const req = createRequire(import.meta.url);
  const mod = req((isBun ? "bun:sqlite" : "node:sqlite")) as {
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
    const parsed = JSON.parse(String((raw ?? "[]")));
    if (Array.isArray(parsed)) {
      return (((parsed as readonly unknown[])).map(((x) => String(x)))).filter(((s) => s.length > 0));
    }
  } catch (_pErr) {
    undefined;
  }
  return [];
};

const parseLegacyScopeLocks = (raw: unknown): readonly { readonly mode: string; readonly pathPrefix: string }[] => {
  try {
    const parsed = JSON.parse(String((raw ?? "[]")));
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

export const migrateAndDropLegacySqliteWorkTables = async (storePath: string, session: LionRuntimeSession, readOnly = false): Promise<LegacySqliteMigrationResult> => {
  const empty: LegacySqliteMigrationResult = { "leases": 0, "mergeItems": 0, "migrated": false, "tasks": 0 };
  if ((readOnly || (storePath === ":memory:")) || !(existsSync(storePath))) {
    return empty;
  }
  let tableNames: string[] = [] as string[];
  let rawTasks: readonly Record<string, unknown>[] = [] as readonly Record<string, unknown>[];
  let rawLeases: readonly Record<string, unknown>[] = [] as readonly Record<string, unknown>[];
  let rawMerges: readonly Record<string, unknown>[] = [] as readonly Record<string, unknown>[];
  let expediteStreak: number = 0;
  const readDb = openRawLegacySqlite(storePath);
  try {
    const found = (readDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lion_work_tasks','lion_work_leases','lion_work_merge_items','lion_work_meta')")).all() as readonly { readonly name?: unknown }[];
    tableNames = found.map(((r) => String((r.name ?? ""))));
    if (!(canMigrateLegacySqliteWorkTables(readOnly, (tableNames.length > 0)))) {
      return empty;
    }
    if (tableNames.includes("lion_work_tasks")) {
      rawTasks = (readDb.prepare("SELECT task_id, title, magnitude, status, created_at_ms, blocked_by_json, expedited, expedited_at_ms FROM lion_work_tasks")).all() as readonly Record<string, unknown>[];
    }
    if (tableNames.includes("lion_work_leases")) {
      rawLeases = (readDb.prepare("SELECT task_id, agent_id, epoch, expires_at_ms, branch, pid, phase, heartbeat_at_ms, scope_locks_json FROM lion_work_leases")).all() as readonly Record<string, unknown>[];
    }
    if (tableNames.includes("lion_work_merge_items")) {
      rawMerges = (readDb.prepare("SELECT item_id, branch, base_sha, head_sha, epoch, status FROM lion_work_merge_items")).all() as readonly Record<string, unknown>[];
    }
    if (tableNames.includes("lion_work_meta")) {
      const streakRow = (readDb.prepare("SELECT value FROM lion_work_meta WHERE key = 'expedite_streak'")).get() as { readonly value?: unknown } | undefined;
      expediteStreak = Math.max(0, Number((streakRow?.value ?? 0)));
    }
  } finally {
    readDb.close();
  }
  const forms: unknown[] = [] as unknown[];
  const atoms: unknown[] = [] as unknown[];
  const rels = session.database.relations;
  let needExpRel: boolean = false;
  let needStreakRel: boolean = false;
  let needHbRel: boolean = false;
  for (const t of rawTasks) {
    const tid = String((t["task_id"] ?? ""));
    if (tid.length === 0) {
      continue;
    }
    const rawSt = String((t["status"] ?? "open"));
    const st = rawSt === "quarantined" ? "open" : rawSt;
    atoms.push(["work/task", ["quote", tid], ["quote", String((t["title"] ?? tid))], ["quote", String((t["magnitude"] ?? "S"))], ["quote", st], Number((t["created_at_ms"] ?? Date.now()))]);
    for (const blk of parseLegacyStringArray(t["blocked_by_json"])) {
      if ((blk.length > 0) && (blk !== tid)) {
        atoms.push(["work/blocks", ["quote", blk], ["quote", tid]]);
      }
    }
    if (Number((t["expedited"] ?? 0)) === 1) {
      needExpRel = true;
      atoms.push(["work/task_expedite", ["quote", tid], 1, ["quote", "migrated"], Number((t["expedited_at_ms"] ?? Date.now()))]);
    }
  }
  for (const l of rawLeases) {
    const tid = String((l["task_id"] ?? ""));
    const aid = String((l["agent_id"] ?? ""));
    if ((tid.length === 0) || (aid.length === 0)) {
      continue;
    }
    const ep = Math.max(1, Number((l["epoch"] ?? 1)));
    const exp = Number((l["expires_at_ms"] ?? 0));
    atoms.push(["work/lease", ["quote", tid], ["quote", aid], ep, exp]);
    for (const sl of parseLegacyScopeLocks(l["scope_locks_json"])) {
      const pref = (String((sl.pathPrefix ?? ""))).trim();
      const md = sl.mode === "read" ? "read" : "write";
      if (pref.length > 0) {
        atoms.push(["work/scope_lock", ["quote", tid], ["quote", aid], ["quote", pref], ["quote", md]]);
      }
    }
    const pid = Number((l["pid"] ?? 0));
    const br = String((l["branch"] ?? ""));
    if ((pid > 0) || (br.length > 0)) {
      needHbRel = true;
      atoms.push(["work/worker_heartbeat", ["quote", aid], ["quote", tid], ep, pid, ["quote", br], ["quote", String((l["phase"] ?? "running"))], Number((l["heartbeat_at_ms"] ?? Date.now()))]);
    }
  }
  for (const m of rawMerges) {
    const mid = String((m["item_id"] ?? ""));
    const br = String((m["branch"] ?? ""));
    if ((mid.length === 0) || (br.length === 0)) {
      continue;
    }
    atoms.push(["work/merge_item", ["quote", mid], ["quote", br], ["quote", String((m["base_sha"] ?? ""))], ["quote", String((m["head_sha"] ?? ""))], Math.max(1, Number((m["epoch"] ?? 1))), ["quote", String((m["status"] ?? "queued"))]]);
  }
  if (expediteStreak > 0) {
    needStreakRel = true;
    atoms.push(["work/expedite_streak", ["quote", "global"], expediteStreak, Date.now()]);
  }
  if (needExpRel && !(rels.has("work/task_expedite"))) {
    forms.push(["relation", "work/task_expedite", ["task_id", "active", "reason", "updated_at"], { "certified": true, "key": ["task_id"] }]);
  }
  if (needStreakRel && !(rels.has("work/expedite_streak"))) {
    forms.push(["relation", "work/expedite_streak", ["slot", "consecutive", "updated_at"], { "certified": true, "key": ["slot"] }]);
  }
  if (needHbRel && !(rels.has("work/worker_heartbeat"))) {
    forms.push(["relation", "work/worker_heartbeat", ["agent_id", "task_id", "epoch", "pid", "branch", "phase", "updated_at"], { "certified": true, "key": ["agent_id", "task_id", "epoch"] }]);
  }
  if (atoms.length > 0) {
    forms.push(["fact", ...(atoms)]);
    await Effect.runPromise(session.commit((forms.length === 1 ? forms[0] : ["begin", ...(forms)])));
  }
  const dropDb = openRawLegacySqlite(storePath);
  try {
    dropDb.exec("DROP TABLE IF EXISTS lion_work_tasks; DROP TABLE IF EXISTS lion_work_leases; DROP TABLE IF EXISTS lion_work_merge_items; DROP TABLE IF EXISTS lion_work_meta;");
  } finally {
    dropDb.close();
  }
  process.stderr.write(`[datalog-rpc] migrated ${rawTasks.length} tasks, ${rawLeases.length} leases, ${rawMerges.length} merge items from legacy lion_work_* into Lion Datalog and dropped shadow SQLite tables\n`);
  return { "leases": rawLeases.length, "mergeItems": rawMerges.length, "migrated": true, "tasks": rawTasks.length };
};

/** Fast (<0.1ms) read-only probe returning true iff any legacy lion_work_* raw SQLite shadow table still exists in storePath. */
export const hasLegacySqliteWorkTables = (storePath: string): boolean => {
  if ((storePath === ":memory:") || !(existsSync(storePath))) {
    return false;
  }
  const db = openRawLegacySqlite(storePath);
  try {
    const rows = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('lion_work_tasks','lion_work_leases','lion_work_merge_items','lion_work_meta')")).all();
    return rows.length > 0;
  } finally {
    db.close();
  }
};
