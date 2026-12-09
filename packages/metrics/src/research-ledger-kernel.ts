// Generated from specs/metrics/research-ledger-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified spend and triage ledger aggregation kernel computing daily spend, weekly spend, sliding-window promotion outcomes for yield circuit-breaking, and bounded deduplicated retention.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] summarizeSpendForDay and summarizeSpendForWeek partition spend strictly by dateCompact and weekKey (proved: true, proof/valid?: true)
 * - [prove] extractRecentPromotions slices exact trailing binary promotion window and ignores wip_checkpoint rotations (proved: true, proof/valid?: true)
 * - [prove] appendLedgerEntryBounded deduplicates same (id, dateCompact) and enforces maxEntries ceiling (proved: true, proof/valid?: true)
 * - [prove] extractLastLedgerTimestampMs prefers trailing recordedAtMs, falls back to positive fileMtimeMs, and returns 0 when empty (proved: true, proof/valid?: true)
 */

export interface LedgerEntry {
  readonly branchName: string;
  readonly channel: string;
  readonly costCents: number;
  readonly dateCompact: string;
  readonly domain: string;
  readonly id: string;
  readonly level: string;
  readonly outcome: string;
  readonly promoted: boolean;
  readonly recordedAtMs?: number | undefined;
  readonly tokens?: number | undefined;
  readonly weekKey: string;
}

/** Sums non-negative costCents across all ledger entries recorded on targetDate (YYYYMMDD). */
export const summarizeSpendForDay = (entries: readonly LedgerEntry[], targetDate: string): number =>
  ((entries).filter(((e) => (e).dateCompact === targetDate))).reduce(((acc, e) => {
  const c = (e).costCents;
  if (c > 0) {
    return acc + c;
  }
  return acc;
}), 0);

/** Sums non-negative costCents across all ledger entries recorded in targetWeek (YYYY-WNN). */
export const summarizeSpendForWeek = (entries: readonly LedgerEntry[], targetWeek: string): number =>
  ((entries).filter(((e) => (e).weekKey === targetWeek))).reduce(((acc, e) => {
  const c = (e).costCents;
  if (c > 0) {
    return acc + c;
  }
  return acc;
}), 0);

/** Sums non-negative tokens across all ledger entries recorded on targetDate (YYYYMMDD). */
export const summarizeTokensForDay = (entries: readonly LedgerEntry[], targetDate: string): number =>
  ((entries).filter(((e) => (e).dateCompact === targetDate))).reduce(((acc, e) => {
  const t = Object.hasOwn(e, "tokens") ? (e).tokens : 0;
  if ((typeof (t) === "number" && Number.isFinite(t)) && (t > 0)) {
    return acc + t;
  }
  return acc;
}), 0);

/** Sums non-negative tokens across all ledger entries recorded in targetWeek (YYYY-WNN). */
export const summarizeTokensForWeek = (entries: readonly LedgerEntry[], targetWeek: string): number =>
  ((entries).filter(((e) => (e).weekKey === targetWeek))).reduce(((acc, e) => {
  const t = Object.hasOwn(e, "tokens") ? (e).tokens : 0;
  if ((typeof (t) === "number" && Number.isFinite(t)) && (t > 0)) {
    return acc + t;
  }
  return acc;
}), 0);

/** Returns the last windowSize settled promotion outcomes as 1 (promoted) or 0 (discarded/rejected) for yield circuit-breaking, excluding live wip_checkpoint retry rotations. */
export const extractRecentPromotions = (entries: readonly LedgerEntry[], windowSize: number): readonly number[] => {
  if (windowSize <= 0) {
    return [];
  }
  const settled = (entries).filter(((e) => (e).outcome !== "wip_checkpoint"));
  const n = (settled).length;
  const w = Math.floor(windowSize);
  const start = n > w ? (n - w) : 0;
  return ((settled).slice(start, n)).map(((e) => (e).promoted ? 1 : 0));
};

/** Appends nextEntry (replacing any prior entry with identical id and dateCompact) and retains at most maxEntries most recent records. */
export const appendLedgerEntryBounded = (entries: readonly LedgerEntry[], nextEntry: LedgerEntry, maxEntries: number): readonly LedgerEntry[] => {
  if (maxEntries <= 0) {
    return [];
  }
  const nid = (nextEntry).id;
  const ndate = (nextEntry).dateCompact;
  const filtered = (entries).filter(((e) => !((((e).id === nid) && ((e).dateCompact === ndate)))));
  const combined = [...(filtered), nextEntry];
  const len = (combined).length;
  const cap = Math.floor(maxEntries);
  if (len > cap) {
    return (combined).slice((len - cap), len);
  }
  return combined;
};

/** Returns the timestamp (epoch ms) of the trailing ledger entry (preferring its recordedAtMs when positive, otherwise falling back to positive fileMtimeMs, or 0 when entries is empty or no valid timestamp exists). */
export const extractLastLedgerTimestampMs = (entries: readonly LedgerEntry[], fileMtimeMs: number): number => {
  const n = (entries).length;
  if (n <= 0) {
    return 0;
  }
  const rec = (entries).reduce(((_acc, e) => {
  const r = Object.hasOwn(e, "recordedAtMs") ? (e).recordedAtMs : 0;
  if ((typeof (r) === "number" && Number.isFinite(r)) && (r > 0)) {
    return r;
  }
  return 0;
}), 0);
  if (rec > 0) {
    return rec;
  }
  if (fileMtimeMs > 0) {
    return fileMtimeMs;
  }
  return 0;
};
