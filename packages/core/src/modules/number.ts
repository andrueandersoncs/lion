// Generated from specs/mod-number.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `number/*` exact arithmetic, rounding, comparison, and parsing.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] number/add is commutative for all integers (proved: true, proof/valid?: true)
 */

import { Effect, Schema } from "effect";
import { ArithmeticError, atLeast, type Count } from "@/errors/evaluation";
import { readNumber } from "@/modules/lib/numerals";
import { combining, over } from "@/modules/lib/shared";
import {
  absolute,
  ceilingOf,
  compareNumbers,
  DIGITS,
  difference,
  floorOf,
  type LionNumber,
  numberText,
  power,
  product,
  quotient,
  remainder,
  roundTo,
  sum,
} from "@/numbers/exact";
import { NumberSchema } from "@/schemas/number";

const compare = (test: (order: number) => boolean) =>
  over([NumberSchema, NumberSchema], (a, b) => test(compareNumbers(a, b)));

/** Arithmetic on two numbers, or on as many as `count` says, taken from left to right. Every number is exact, so every result is: a sum, difference, product, or quotient of numbers is the exact one, as Scheme's exact numbers give, and 0.1 + 0.2 is 0.3. `operate` gives undefined where there is no result, as for dividing by zero, and the call fails. */
const arithmetic = (
  name: string,
  operator: string,
  operate: (a: LionNumber, b: LionNumber) => LionNumber | undefined,
  count: Count = 2,
  why = "has no finite result",
  none?: LionNumber
) =>
  combining(
    NumberSchema,
    (values) => {
      let result: LionNumber | undefined = values[0] as LionNumber;
      for (let at = 1; at < values.length && result !== undefined; at += 1) {
        result = operate(result, values[at] as LionNumber);
      }
      return result === undefined
        ? Effect.fail(
            new ArithmeticError({
              message: `number/${name}: ${(values.map(numberText)).join(` ${operator} `)} ${why}.`,
            })
          )
        : Effect.succeed(result);
    },
    count,
    none
  );

/** Arithmetic on one number. */
const rounding = (operate: (a: LionNumber) => LionNumber) =>
  over([NumberSchema], operate);

const least = (a: LionNumber, b: LionNumber) =>
  compareNumbers(b, a) < 0 ? b : a;

const most = (a: LionNumber, b: LionNumber) =>
  compareNumbers(b, a) > 0 ? b : a;

/** One or more numbers, combined as the function of two combines a pair. */
const SOME = atLeast(1);

/** Any number of numbers: none gives what combining nothing gives. */
const ANY = atLeast(0);

/** The digits of a number's whole part: the first run of digits in its text. */
const WHOLE = /\d+/;

/** Each digit with a multiple of three digits after it, up to the end. */
const GROUPS = /\d(?=(\d{3})+$)/g;

export const module = {
  symbol: Symbol("number"),
  "equals?": compare((order) => order === 0),
  lessThan: compare((order) => order < 0),
  greaterThan: compare((order) => order > 0),
  lessThanOrEqualTo: compare((order) => order <= 0),
  greaterThanOrEqualTo: compare((order) => order >= 0),
  add: arithmetic("add", "+", sum, ANY, undefined, 0),
  subtract: arithmetic("subtract", "-", difference),
  multiply: arithmetic("multiply", "×", product, ANY, undefined, 1),
  divide: arithmetic("divide", "÷", quotient),
  remainder: arithmetic("remainder", "mod", remainder),
  power: arithmetic(
    "power",
    "to the power of",
    power,
    2,
    `has no finite result, or would have more than ${DIGITS} digits`
  ),
  min: arithmetic("min", "and", least, SOME),
  max: arithmetic("max", "and", most, SOME),
  absolute: rounding(absolute),
  floor: rounding(floorOf),
  ceiling: rounding(ceilingOf),
  round: over([NumberSchema, Schema.Int], roundTo, 1),
  toString: over(
    [NumberSchema, Schema.String],
    (n, between = "") =>
      numberText(n).replace(WHOLE, (digits) =>
        digits.replace(GROUPS, (digit) => digit + between)
      ),
    1
  ),
  fromString: over([Schema.String, Schema.String], readNumber, 1),
};
