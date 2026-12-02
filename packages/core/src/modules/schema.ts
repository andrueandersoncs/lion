// Generated from specs/mod-schema.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `schema/*` constructors, assertions, and JSON Schema export.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { logicError, takes } from "@/errors/evaluation";
import { checkContractsWith } from "@/evaluation/special-forms/lambda";
import { builders, checking, elimValue, fitsValue, misfit, problemsOf, wrapFnContract } from "@/logic/fit";
import { includes } from "@/logic/inclusion";

const assertSchema = (value: unknown, schema: unknown) =>
  Effect.flatMap(misfit(schema, value), ((message) => message === undefined ? Effect.succeed(wrapFnContract(value, schema, assertValue)) : logicError(message)));

const assertValue: unknown = checking(assertSchema);

/** Schemas: what a value must be. Anything is a schema. A function is a predicate, a record or list fits part by part, and any other value fits a value equal to it. These functions check values and build schemas out of others; `["schema", name, shape]` gives one a name. */
export const module = { "symbol": Symbol("schema"), "fits?": fitsValue, "problems": checking(((value, schema) => problemsOf(schema, value))), "assert": assertValue, "includes?": takes(2, includes, "a schema and a schema"), ...(builders), "elim": elimValue };

checkContractsWith(module.assert);
