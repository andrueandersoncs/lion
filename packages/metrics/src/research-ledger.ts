/**
 * Worktree-safe atomic persistent spend and triage ledger storing daily/weekly research costs and recent promotion history in both SqliteObjectStore-backed JournaledDatabase/ReadReplica and legacy JSON fallback for automated budget and circuit-breaker enforcement.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { SqliteObjectStore } from "@lionlang/cli/storage";
import { openJournal, openReadReplica } from "@lionlang/core/logic/journal";
import {
  ObjectStoreJournalStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  appendLedgerEntryBounded,
  extractLastLedgerTimestampMs,
  extractRecentPromotions,
  type LedgerEntry,
  summarizeSpendForDay,
  summarizeSpendForWeek,
  summarizeTokensForDay,
  summarizeTokensForWeek,
} from "./research-ledger-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface LedgerSnapshot {
  readonly dateCompact: string;
  readonly entries: readonly LedgerEntry[];
  readonly lastEntryAtMs: number;
  readonly ledgerPath: string;
  readonly recentPromotions: readonly number[];
  readonly spentTodayCents: number;
  readonly spentWeekCents: number;
  readonly tokensToday: number;
  readonly tokensWeek: number;
  readonly weekKey: string;
}

const RESEARCH_LEDGER_PREFIX: string = "research-ledger/";

const RESEARCH_LEDGER_SCHEMA: readonly unknown[] = [
  "relation",
  "research/ledger_entry",
  [
    "id",
    "date_compact",
    "week_key",
    "domain",
    "level",
    "channel",
    "outcome",
    "branch_name",
    "cost_cents",
    "tokens",
    "promoted",
  ],
  {
    description: "Durable research spend and promotion ledger entry",
    key: ["id"],
  },
];

const JSON_EXT_RE: RegExp = /\.json$/;

/** Computes a deterministic UTC ISO-8601 week key (YYYY-WNN) from a YYYYMMDD date string. */
export const isoWeekKeyFromDateCompact = (dateCompact: string): string => {
  const y = Number(dateCompact.slice(0, 4));
  const m = Number(dateCompact.slice(4, 6));
  const d = Number(dateCompact.slice(6, 8));
  if (
    dateCompact.length !== 8 ||
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d)
  ) {
    return "1970-W01";
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const diffDays = (dt.getTime() - yearStart.getTime()) / 86_400_000;
  const weekNo = Math.ceil((diffDays + 1) / 7);
  return `${dt.getUTCFullYear()}-W${(String(weekNo)).padStart(2, "0")}`;
};

/** Returns the default gitignored ledger file path under .cache/research-runner/ledger.json. */
export const defaultResearchLedgerPath = (
  repoRoot: string = REPOSITORY
): string => {
  return join(repoRoot, ".cache/research-runner/ledger.json");
};

/** Maps a legacy JSON ledger path (or explicit .sqlite path) to its companion durable SqliteObjectStore path. */
export const resolveResearchLedgerSqlitePath = (ledgerPath: string): string =>
  ledgerPath.endsWith(".sqlite")
    ? ledgerPath
    : `${ledgerPath.replace(JSON_EXT_RE, "")}.sqlite`;

/** Loads persisted research ledger entries from disk, returning an empty array when absent. */
export const loadResearchLedger = (
  ledgerPath: string
): readonly LedgerEntry[] => {
  if (!existsSync(ledgerPath)) {
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, "utf8")) as unknown;
    if (Array.isArray(parsed)) {
      return parsed as readonly LedgerEntry[];
    }
    const obj = parsed as { readonly entries?: readonly LedgerEntry[] } | null;
    return obj !== null && Array.isArray(obj.entries) ? obj.entries : [];
  } catch (err) {
    err;
    return [];
  }
};

/** Reads durable research ledger entries from a SqliteObjectStore-backed JournaledDatabase via a zero-contention SWMR ReadReplica. */
export const loadResearchLedgerFromSqlite = async (
  sqlitePath: string
): Promise<readonly LedgerEntry[]> => {
  if (!existsSync(sqlitePath)) {
    return [];
  }
  const sqlite = await Effect.runPromise(SqliteObjectStore.open(sqlitePath));
  try {
    const jStore = new ObjectStoreJournalStore(sqlite, RESEARCH_LEDGER_PREFIX);
    const replica = await Effect.runPromise(
      openReadReplica(jStore, safeStdlib)
    );
    if (!replica.database.relations.has("research/ledger_entry")) {
      return [];
    }
    const rows = (await Effect.runPromise(
      replica.read([
        "query",
        [
          "research/ledger_entry",
          "?id",
          "?date_compact",
          "?week_key",
          "?domain",
          "?level",
          "?channel",
          "?outcome",
          "?branch_name",
          "?cost_cents",
          "?tokens",
          "?promoted",
        ],
      ])
    )) as readonly Record<string, unknown>[];
    return rows.map((r: Record<string, unknown>) => ({
      branchName: String(r["branch_name"] ?? ""),
      channel: String(r["channel"] ?? ""),
      costCents: Number(r["cost_cents"] ?? 0),
      dateCompact: String(r["date_compact"] ?? ""),
      domain: String(r["domain"] ?? ""),
      id: String(r["id"] ?? ""),
      level: String(r["level"] ?? ""),
      outcome: String(r["outcome"] ?? ""),
      promoted: r["promoted"] === true,
      tokens: Number(r["tokens"] ?? 0),
      weekKey: String(r["week_key"] ?? ""),
    }));
  } finally {
    sqlite.close();
  }
};

/** Durably commits a research spend/promotion entry into a SqliteObjectStore-backed JournaledDatabase (auto-compacting every 20 revisions) and mirrors to legacy JSON when a .json path is supplied. */
export const recordResearchLedgerEntrySqlite = async (
  ledgerPath: string,
  entry: LedgerEntry,
  maxEntries = 500
): Promise<readonly LedgerEntry[]> => {
  const sqlitePath = resolveResearchLedgerSqlitePath(ledgerPath);
  mkdirSync(dirname(sqlitePath), { recursive: true });
  const sqlite = await Effect.runPromise(SqliteObjectStore.open(sqlitePath));
  try {
    const jStore = await Effect.runPromise(
      openObjectStoreJournal(sqlite, RESEARCH_LEDGER_PREFIX)
    );
    const journal = await Effect.runPromise(openJournal(jStore, safeStdlib));
    const factAtom = [
      "research/ledger_entry",
      ["quote", entry.id],
      ["quote", entry.dateCompact],
      ["quote", entry.weekKey],
      ["quote", entry.domain],
      ["quote", entry.level],
      ["quote", entry.channel],
      ["quote", entry.outcome],
      ["quote", entry.branchName],
      entry.costCents,
      entry.tokens ?? 0,
      entry.promoted,
    ];
    const program = journal.database.relations.has("research/ledger_entry")
      ? ["fact", factAtom]
      : ["begin", RESEARCH_LEDGER_SCHEMA, ["fact", factAtom]];
    await Effect.runPromise(journal.commit(program));
    if (journal.revision > 0 && journal.revision % 20 === 0) {
      await Effect.runPromise(journal.compact());
    }
  } finally {
    sqlite.close();
  }
  if (ledgerPath.endsWith(".json")) {
    return recordResearchLedgerEntry(ledgerPath, entry, maxEntries);
  }
  const allSqlite = await loadResearchLedgerFromSqlite(sqlitePath);
  return appendLedgerEntryBounded(allSqlite, entry, maxEntries);
};

/** Atomically appends a research spend/promotion entry via temp-file + rename so concurrent worktrees cannot corrupt the ledger. */
export const recordResearchLedgerEntry = (
  ledgerPath: string,
  entry: LedgerEntry,
  maxEntries = 500
): readonly LedgerEntry[] => {
  const existing = loadResearchLedger(ledgerPath);
  const stamped =
    entry.recordedAtMs !== undefined && entry.recordedAtMs > 0
      ? entry
      : { ...entry, recordedAtMs: Date.now() };
  const updated = appendLedgerEntryBounded(existing, stamped, maxEntries);
  mkdirSync(dirname(ledgerPath), { recursive: true });
  const tmpPath = `${ledgerPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(
    tmpPath,
    `${JSON.stringify({ entries: updated, version: 1 }, null, 2)}${"\n"}`,
    "utf8"
  );
  renameSync(tmpPath, ledgerPath);
  return updated;
};

/** Reads ledger entries and computes spentTodayCents, spentWeekCents, and trailing promotion window for the target dateCompact. */
export const readResearchLedgerSnapshot = (
  ledgerPath: string,
  dateCompact: string,
  circuitWindow = 3
): LedgerSnapshot => {
  const entries = loadResearchLedger(ledgerPath);
  let fileMtimeMs = 0;
  try {
    if (existsSync(ledgerPath)) {
      fileMtimeMs = statSync(ledgerPath).mtimeMs;
    }
  } catch (_stErr) {
    undefined;
  }
  const weekKey = isoWeekKeyFromDateCompact(dateCompact);
  return {
    dateCompact,
    entries,
    lastEntryAtMs: extractLastLedgerTimestampMs(entries, fileMtimeMs),
    ledgerPath,
    recentPromotions: extractRecentPromotions(entries, circuitWindow),
    spentTodayCents: summarizeSpendForDay(entries, dateCompact),
    spentWeekCents: summarizeSpendForWeek(entries, weekKey),
    tokensToday: summarizeTokensForDay(entries, dateCompact),
    tokensWeek: summarizeTokensForWeek(entries, weekKey),
    weekKey,
  };
};

/** Reads ledger entries preferring the durable SqliteObjectStore ReadReplica journal when present and falling back cleanly to legacy JSON. */
export const readResearchLedgerSnapshotAsync = async (
  ledgerPath: string,
  dateCompact: string,
  circuitWindow = 3
): Promise<LedgerSnapshot> => {
  const sqlitePath = resolveResearchLedgerSqlitePath(ledgerPath);
  const sqliteEntries = existsSync(sqlitePath)
    ? await loadResearchLedgerFromSqlite(sqlitePath)
    : [];
  const entries =
    sqliteEntries.length > 0 ? sqliteEntries : loadResearchLedger(ledgerPath);
  const statTarget = sqliteEntries.length > 0 ? sqlitePath : ledgerPath;
  let fileMtimeMs = 0;
  try {
    if (existsSync(statTarget)) {
      fileMtimeMs = statSync(statTarget).mtimeMs;
    }
  } catch (_stErr) {
    undefined;
  }
  const weekKey = isoWeekKeyFromDateCompact(dateCompact);
  return {
    dateCompact,
    entries,
    lastEntryAtMs: extractLastLedgerTimestampMs(entries, fileMtimeMs),
    ledgerPath,
    recentPromotions: extractRecentPromotions(entries, circuitWindow),
    spentTodayCents: summarizeSpendForDay(entries, dateCompact),
    spentWeekCents: summarizeSpendForWeek(entries, weekKey),
    tokensToday: summarizeTokensForDay(entries, dateCompact),
    tokensWeek: summarizeTokensForWeek(entries, weekKey),
    weekKey,
  };
};
