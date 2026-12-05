// Generated from specs/metrics/research-ledger.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Worktree-safe atomic persistent spend and triage ledger storing daily/weekly research costs and recent promotion history for automated budget and circuit-breaker enforcement.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendLedgerEntryBounded, extractRecentPromotions, type LedgerEntry, summarizeSpendForDay, summarizeSpendForWeek, summarizeTokensForDay, summarizeTokensForWeek } from "./research-ledger-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface LedgerSnapshot {
  readonly dateCompact: string;
  readonly entries: readonly LedgerEntry[];
  readonly ledgerPath: string;
  readonly recentPromotions: readonly number[];
  readonly spentTodayCents: number;
  readonly spentWeekCents: number;
  readonly tokensToday: number;
  readonly tokensWeek: number;
  readonly weekKey: string;
}

/** Computes a deterministic UTC ISO-8601 week key (YYYY-WNN) from a YYYYMMDD date string. */
export const isoWeekKeyFromDateCompact = (dateCompact: string): string => {
  const y = Number(dateCompact.slice(0, 4));
  const m = Number(dateCompact.slice(4, 6));
  const d = Number(dateCompact.slice(6, 8));
  if ((dateCompact.length !== 8) || !(Number.isFinite(y)) || !(Number.isFinite(m)) || !(Number.isFinite(d))) {
    return "1970-W01";
  }
  const dt = new Date(Date.UTC(y, (m - 1), d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(((dt.getUTCDate() + 4) - dayNum));
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const diffDays = (dt.getTime() - yearStart.getTime()) / 86_400_000;
  const weekNo = Math.ceil(((diffDays + 1) / 7));
  return `${dt.getUTCFullYear()}-W${(String(weekNo)).padStart(2, "0")}`;
};

/** Returns the default gitignored ledger file path under .cache/research-runner/ledger.json. */
export const defaultResearchLedgerPath = (repoRoot: string = REPOSITORY): string => {
  return join(repoRoot, ".cache/research-runner/ledger.json");
};

/** Loads persisted research ledger entries from disk, returning an empty array when absent. */
export const loadResearchLedger = (ledgerPath: string): readonly LedgerEntry[] => {
  if (!(existsSync(ledgerPath))) {
    return [];
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(ledgerPath, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        return parsed as readonly LedgerEntry[];
      }
      const obj = parsed as { readonly entries?: readonly LedgerEntry[] } | null;
      return (obj !== null) && Array.isArray(obj.entries) ? obj.entries : [];
    }
  } catch (err) {
    {
      err;
      return [];
    }
  }
};

/** Atomically appends a research spend/promotion entry via temp-file + rename so concurrent worktrees cannot corrupt the ledger. */
export const recordResearchLedgerEntry = (ledgerPath: string, entry: LedgerEntry, maxEntries: number = 500): readonly LedgerEntry[] => {
  const existing = loadResearchLedger(ledgerPath);
  const updated = appendLedgerEntryBounded(existing, entry, maxEntries);
  mkdirSync(dirname(ledgerPath), { "recursive": true });
  const tmpPath = `${ledgerPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify({ "entries": updated, "version": 1 }, null, 2)}${"\n"}`, "utf8");
  renameSync(tmpPath, ledgerPath);
  return updated;
};

/** Reads ledger entries and computes spentTodayCents, spentWeekCents, and trailing promotion window for the target dateCompact. */
export const readResearchLedgerSnapshot = (ledgerPath: string, dateCompact: string, circuitWindow: number = 3): LedgerSnapshot => {
  const entries = loadResearchLedger(ledgerPath);
  const weekKey = isoWeekKeyFromDateCompact(dateCompact);
  return { dateCompact, entries, ledgerPath, "recentPromotions": extractRecentPromotions(entries, circuitWindow), "spentTodayCents": summarizeSpendForDay(entries, dateCompact), "spentWeekCents": summarizeSpendForWeek(entries, weekKey), "tokensToday": summarizeTokensForDay(entries, dateCompact), "tokensWeek": summarizeTokensForWeek(entries, weekKey), weekKey };
};
