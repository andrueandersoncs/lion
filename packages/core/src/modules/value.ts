// Generated from specs/mod-value.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `value/*` runtime type predicates and structural equality.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { logicError, takes } from "@/errors/evaluation";
import { Delayed } from "@/evaluation/special-forms/delay";
import { allowsOnly, compareValues, containsScalarset, sameValue, ScalarsetAtom, Unknown } from "@/logic/terms";
import { Exact, isInteger, isNumber } from "@/numbers/exact";

/** A predicate on one value. */
const is = (test: (a: unknown) => boolean) =>
  takes(1, ((a: unknown) => Effect.succeed(test(a))));

export const module = { "symbol": Symbol("value"), "function?": is(((a) => (typeof a) === "function")), "number?": is(isNumber), "integer?": is(isInteger), "string?": is(((a) => (typeof a) === "string")), "boolean?": allowsOnly(is(((a) => (typeof a) === "boolean")), [false, true]), "object?": is(((a) => (((((((typeof a) === "object") && (a !== null)) && !(Array.isArray(a))) && !((a instanceof Unknown))) && !((a instanceof Delayed))) && !((a instanceof Exact))) && !((a instanceof ScalarsetAtom)))), "unknown?": is(((a) => a instanceof Unknown)), "array?": is(Array.isArray), "promise?": is(((a) => a instanceof Delayed)), "force": takes(1, ((a: unknown) => a instanceof Delayed ? a.force() : Effect.succeed(a))), "null?": allowsOnly(is(((a) => a === null)), [null]), "undefined?": is(((a) => a === undefined)), "symbol?": is(((a) => (typeof a) === "symbol")), "any?": is((() => true)), "equals?": takes(2, ((a: unknown, b: unknown) => Effect.succeed(sameValue(a, b)))), "compare": takes(2, ((a: unknown, b: unknown) => containsScalarset(a) || containsScalarset(b) ? logicError("Scalarset values support equality (=) only, not ordering.") : Effect.succeed(Math.sign(compareValues(a, b))))), "identity": takes(1, ((x: unknown) => Effect.succeed(x))) };
