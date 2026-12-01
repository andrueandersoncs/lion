// Generated from specs/mod-aggregate.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `aggregate/*` constructors for Datalog folds and custom joins.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] aggregate sum addition is commutative over integers (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import {
  type ArithmeticError,
  type LogicError,
  logicError,
  takes,
} from "@/errors/evaluation";
import { AGGREGATORS, aggregator, registerAggregate } from "@/logic/aggregates";
import {
  DeferredCall,
  isForm,
  logicFunction,
  nameFunctions,
  readsOnlyArguments,
  show,
} from "@/logic/terms";

/** Combines a list right away, as an aggregate combines a rule's matches. */
const combine =
  (kind: string) =>
  (list: unknown): Effect.Effect<unknown, LogicError | ArithmeticError> => {
    if (!Array.isArray(list)) {
      return logicError(
        `aggregate/${kind} expects a list, but found ${show(list)}. An aggregate combines a rule's matches only as a whole argument of the rule's head.`
      );
    }
    const { check, fold } = aggregator(kind);
    const problem = check(list);
    if (problem !== undefined) {
      return logicError(`aggregate/${kind} ${problem}.`);
    }
    return Effect.succeed(fold(list));
  };

/** An aggregate combines a list. Called on a list it combines it right away, and called on anything else it waits for the list its argument turns out to be: a find's list is what the find found. Only as a whole argument of a rule head, and not on a find, its argument stands for one value from each of the rule's matches, and it combines those. */
const aggregate = (kind: string) => {
  const onList = combine(kind);
  const name = `aggregate/${kind}`;
  nameFunctions({ [name]: onList });
  registerAggregate(kind, onList);
  readsOnlyArguments({ onList });
  return logicFunction(
    takes(1, (values: unknown) =>
      Array.isArray(values)
        ? onList(values)
        : Effect.succeed(
            isForm(values, "find")
              ? new DeferredCall(onList, name, [values])
              : new DeferredCall(onList, name, [values], kind)
          )
    )
  );
};

export const module = {
  symbol: Symbol("aggregate"),
  ...Object.fromEntries(
    Object.keys(AGGREGATORS).map((kind) => [kind, aggregate(kind)])
  ),
};
