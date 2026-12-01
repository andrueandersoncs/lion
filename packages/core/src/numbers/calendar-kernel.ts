// Generated from specs/calendar-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified proleptic Gregorian calendar arithmetic (Howard Hinnant algorithm) shared by time stdlib and symbolic reasoning.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isLeapYear obeys the Gregorian 4 / 100 / 400 rule across leap, century, and quadricentennial years (proved: true, proof/valid?: true)
 * - [prove] daysFromCivilBig and civilFromDaysBig form an exact bijection across epoch, leap day, century, and pre-1970 dates (proved: true, proof/valid?: true)
 * - [prove] 400-year Gregorian era shifts daysFromCivilBig by exactly 146097 days for all integer years y (proved: true, proof/valid?: true)
 * - [prove] floorMod is 7-periodic for all integers a (proved: true, proof/valid?: true)
 */

import { floorDiv } from "@/numbers/exact-math";

export interface CivilDate {
  readonly day: number;
  readonly dayOfWeek: number;
  readonly month: number;
  readonly year: bigint;
}

/** Non-negative Euclidean remainder `a mod b` for `b > 0`. */
export const floorMod = (a: bigint, b: bigint): bigint =>
  a - (floorDiv(a, b) * b);

/** Whether a proleptic Gregorian year is a leap year (divisible by 4, except centuries not divisible by 400). */
export const isLeapYear = (year: bigint): boolean =>
  (((year % 4n) === 0n) && ((year % 100n) !== 0n)) || ((year % 400n) === 0n);

/** Number of days in month 1..12 of a proleptic Gregorian year (0 for out-of-range months). */
export const daysInMonth = (year: bigint, month: number): number => {
  if (month === 2) {
    if (isLeapYear(year)) {
      return 29;
    }
    return 28;
  }
  if ((month === 4) || (month === 6) || (month === 9) || (month === 11)) {
    return 30;
  }
  if ((month === 1) || (month === 3) || (month === 5) || (month === 7) || (month === 8) || (month === 10) || (month === 12)) {
    return 31;
  }
  return 0;
};

/** Whether `(year, month, day)` is a valid proleptic Gregorian calendar date. */
export const validCivilDate = (year: bigint, month: number, day: number): boolean =>
  (month >= 1) && (month <= 12) && (day >= 1) && (day <= daysInMonth(year, month));

/** Days since 1970-01-01 from bigint `(year, month, day)` using Howard Hinnant's proleptic Gregorian formula. */
export const daysFromCivilBig = (year: bigint, month: bigint, day: bigint): bigint => {
  const y = month <= 2n ? (year - 1n) : year;
  const era = floorDiv(y, 400n);
  const yoe = y - (era * 400n);
  const mShift = month > 2n ? (month - 3n) : (month + 9n);
  const doy = (floorDiv(((153n * mShift) + 2n), 5n) + day) - 1n;
  const doe = (((yoe * 365n) + floorDiv(yoe, 4n)) - floorDiv(yoe, 100n)) + doy;
  return ((era * 146097n) + doe) - 719468n;
};

/** Inverse of daysFromCivilBig: returns `{ year, month, day, dayOfWeek }` as bigints. */
const civilFromDaysBig = (days: bigint): { readonly day: bigint; readonly dayOfWeek: bigint; readonly month: bigint; readonly year: bigint } => {
  const z = days + 719468n;
  const era = floorDiv(z, 146097n);
  const doe = z - (era * 146097n);
  const yoe = floorDiv((((doe - floorDiv(doe, 1460n)) + floorDiv(doe, 36524n)) - floorDiv(doe, 146096n)), 365n);
  const y = yoe + (era * 400n);
  const doy = doe - (((365n * yoe) + floorDiv(yoe, 4n)) - floorDiv(yoe, 100n));
  const mp = floorDiv(((5n * doy) + 2n), 153n);
  const d = (doy - floorDiv(((153n * mp) + 2n), 5n)) + 1n;
  const m = mp < 10n ? (mp + 3n) : (mp - 9n);
  const yr = m <= 2n ? (y + 1n) : y;
  const dow = floorMod((days + 4n), 7n);
  return { "day": d, "dayOfWeek": dow, "month": m, "year": yr };
};

/** Converts a small bigint calendar component to JS number. */
const toNum = (n: bigint): number =>
  Number(n);

/** Civil UTC date from days since 1970-01-01 (Sunday=0 .. Saturday=6). */
export const civilFromDays = (days: bigint): CivilDate => {
  const c = civilFromDaysBig(days);
  return { "day": toNum((c).day), "dayOfWeek": toNum((c).dayOfWeek), "month": toNum((c).month), "year": (c).year };
};
