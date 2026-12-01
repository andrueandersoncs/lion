// Generated from specs/mod-schema.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `schema/*` constructors, assertions, and JSON Schema export.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] schema predicate negation is an involution (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { logicError, takes } from "@/errors/evaluation";
import { checkContractsWith } from "@/evaluation/special-forms/lambda";
import { builders, checking, fitsValue, misfit, problemsOf } from "@/logic/fit";
import { includes } from "@/logic/inclusion";

/** Schemas: what a value must be. Anything is a schema. A function is a predicate, a record or list fits part by part, and any other value fits a value equal to it. These functions check values and build schemas out of others; `["schema", name, shape]` gives one a name. */
export const module = {
  symbol: Symbol("schema"),
  "fits?": fitsValue,
  problems: checking((value, schema) => problemsOf(schema, value)),
  assert: checking((value, schema) =>
    Effect.flatMap(misfit(schema, value), (message) =>
      message === undefined ? Effect.succeed(value) : logicError(message)
    )
  ),
  "includes?": takes(2, includes, "a schema and a schema"),
  ...builders,
};

checkContractsWith(module.assert);
