// Generated from specs/mod-quantity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `quantity/*` dimensioned physical units and SI conversions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] quantity conversion scales linearly with zero fixed point (proved: true, proof/valid?: true)
 */

import { Effect, Schema } from "effect";
import { ArithmeticError, atLeast } from "@/errors/evaluation";
import { combining, overEffect } from "@/modules/lib/shared";
import { module as number } from "@/modules/number";
import {
  multiplyUnits,
  normalizeUnit,
  powerUnit,
  sameUnit,
  type Unit,
} from "@/modules/quantity-kernel";
import { isNumber, type LionNumber, numberText } from "@/numbers/exact";
import { NumberSchema } from "@/schemas/number";

interface Quantity {
  readonly unit: Unit;
  readonly value: LionNumber;
}

const QuantitySchema = Schema.Union([
  NumberSchema,
  Schema.Struct({
    value: NumberSchema,
    unit: Schema.Record(Schema.String, Schema.Int),
  }),
]);

const UnitSchema = Schema.Record(Schema.String, Schema.Int);

/** A quantity of a number or a quantity record, its unit without 0s. */
const quantityOf = (given: LionNumber | Quantity): Quantity =>
  isNumber(given)
    ? { value: given, unit: {} }
    : { value: given.value, unit: normalizeUnit(given.unit) };

/** A quantity as the value it gives: a plain number when no unit is left. */
const given = (value: LionNumber, unit: Unit): LionNumber | Quantity =>
  Object.keys(unit).length === 0 ? value : { value, unit };

/** How a quantity reads in a message: its value and its unit. */
const said = (quantity: Quantity) =>
  Object.keys(quantity.unit).length === 0
    ? numberText(quantity.value)
    : `${numberText(quantity.value)} ${(JSON).stringify(quantity.unit)}`;

/** Failure when two quantities added or subtracted have different units. */
export const differentUnitsError = (name: string, a: string, b: string) =>
  new ArithmeticError({
    message: `quantity/${name}: ${a} and ${b} have different units.`,
  });

/** Failure when `quantity/in` asks for a unit the quantity does not have. */
export const wrongUnitError = (have: string, want: string) =>
  new ArithmeticError({ message: `quantity/in: ${have} is not in ${want}.` });

/** Runs a number function on values, as the number module checks them. */
const numbers = (
  fn: (...args: unknown[]) => unknown,
  values: readonly LionNumber[]
) => fn(...values) as Effect.Effect<LionNumber, unknown>;

/** Adding or subtracting quantities: they must have one unit, and the result has it, as Pint refuses to add a length to a time. */
const sameUnits = (name: string, fn: (...args: unknown[]) => unknown) =>
  combining(
    QuantitySchema,
    (items) => {
      const quantities = items.map(quantityOf);
      const [first] = quantities as [Quantity, ...Quantity[]];
      const other = quantities.find((each) => !sameUnit(each.unit, first.unit));
      return other === undefined
        ? Effect.map(
            numbers(
              fn,
              quantities.map((each) => each.value)
            ),
            (value) => given(value, first.unit)
          )
        : Effect.fail(differentUnitsError(name, said(first), said(other)));
    },
    name === "add" ? atLeast(0) : 2,
    name === "add" ? 0 : undefined
  );

export const module = {
  symbol: Symbol("quantity"),
  add: sameUnits("add", number.add),
  subtract: sameUnits("subtract", number.subtract),
  multiply: combining(
    QuantitySchema,
    (items) => {
      const quantities = items.map(quantityOf);
      const unit = quantities.reduce(
        (all: Unit, each) => multiplyUnits(all, each.unit, 1),
        {}
      );
      return Effect.map(
        numbers(
          number.multiply,
          quantities.map((each) => each.value)
        ),
        (value) => given(value, unit)
      );
    },
    atLeast(0),
    1
  ),
  divide: overEffect([QuantitySchema, QuantitySchema], (a, b) => {
    const [top, bottom] = [quantityOf(a), quantityOf(b)];
    return Effect.map(
      numbers(number.divide, [top.value, bottom.value]),
      (value) => given(value, multiplyUnits(top.unit, bottom.unit, -1))
    );
  }),
  power: overEffect([QuantitySchema, Schema.Int], (a, exponent) => {
    const base = quantityOf(a);
    return Effect.map(numbers(number.power, [base.value, exponent]), (value) =>
      given(value, powerUnit(base.unit, exponent))
    );
  }),
  in: overEffect([QuantitySchema, UnitSchema], (a, unit) => {
    const quantity = quantityOf(a);
    return sameUnit(quantity.unit, unit)
      ? Effect.succeed(quantity.value)
      : Effect.fail(
          wrongUnitError(said(quantity), JSON.stringify(normalizeUnit(unit)))
        );
  }),
};
