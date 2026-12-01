// Generated from specs/quantity-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified dimensional-analysis unit-exponent group algebra: canonical normalization, unit multiplication/division, integer powers, and canonical unit equality.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Unit exponent multiplication and division cancel identically for all integers ea, eb (proved: true, proof/valid?: true)
 * - [prove] Unit exponent addition is commutative with 0 identity and scaling satisfies 0-annihilation and 1-identity (proved: true, proof/valid?: true)
 * - [prove] normalizeUnit strips zero exponents and sorts keys, multiplyUnits cancels m/s * s = m, and powerUnit(u, 0) is dimensionless (proved: true, proof/valid?: true)
 */

import { ownGet } from "@/logic/terms";

export type Unit = Readonly<Record<string, number>>;

/** Combines two integer base-unit exponents under multiplication (`scale = 1`) or division (`scale = -1`). */
export const combineUnitExponent = (
  ea: number,
  eb: number,
  scale: number
): number => ea + ((scale * eb) as unknown as number);

/** Scales a base-unit exponent by an integer power. */
export const scaleUnitExponent = (exponent: number, factor: number): number =>
  exponent * factor;

/** Drops zero exponents and orders remaining base-unit keys lexicographically. */
export const normalizeUnit = (unit: Unit): Unit =>
  Object.fromEntries(
    (
      (
        [
          ...Object.keys(unit as unknown as Record<string, unknown>),
        ].sort() as unknown as readonly unknown[]
      ).filter(
        (k: unknown) => ownGet(unit, k as unknown as string, 0) !== 0
      ) as unknown as readonly unknown[]
    ).map((k: unknown) => [
      k,
      ownGet(unit, k as unknown as string, 0),
    ]) as unknown as readonly (readonly [string, unknown])[]
  ) as unknown as Unit;

/** Combines two units by adding `scale * b[k]` to `a[k]` for each base unit and normalizing. */
export const multiplyUnits = (a: Unit, b: Unit, scale: number): Unit =>
  normalizeUnit(
    Object.keys(b as unknown as Record<string, unknown>).reduce<unknown>(
      (acc: unknown, k: unknown) => ({
        ...(acc as unknown as Record<string, unknown>),
        [k as unknown as string]: combineUnitExponent(
          ownGet(acc, k as unknown as string, 0) as unknown as number,
          ownGet(b, k as unknown as string, 0) as unknown as number,
          scale
        ),
      }),
      a
    ) as unknown as Unit
  );

/** Raises a unit to an integer power by scaling every base-unit exponent and normalizing. */
export const powerUnit = (unit: Unit, exponent: number): Unit =>
  normalizeUnit(
    Object.fromEntries(
      Object.keys(unit as unknown as Record<string, unknown>).map(
        (k: unknown) => [
          k,
          scaleUnitExponent(
            ownGet(unit, k as unknown as string, 0) as unknown as number,
            exponent
          ),
        ]
      ) as unknown as readonly (readonly [string, unknown])[]
    ) as unknown as Unit
  );

/** True when two units have identical normalized base-unit exponent maps. */
export const sameUnit = (a: Unit, b: Unit): boolean =>
  JSON.stringify(normalizeUnit(a)) === JSON.stringify(normalizeUnit(b));
