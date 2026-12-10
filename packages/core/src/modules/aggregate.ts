/**
 * Lion standard library `aggregate/*` constructors for Datalog folds and custom joins.
 */

import { Effect } from "effect";
import {
  type ArithmeticError,
  type LogicError,
  logicError,
  takes,
} from "@/errors/evaluation";
import {
  AGGREGATORS,
  aggregatePlainListMsg,
  aggregator,
  registerAggregate,
} from "@/logic/aggregates";
import {
  DeferredCall,
  isForm,
  logicFunction,
  nameFunctions,
  readsOnlyArguments,
  show,
} from "@/logic/terms";

/** True for analytical aggregates that accept an optional second parameter `(list, param)` in addition to 1-arg paired/tripled tuples. */
const isParameterizedAggregate = (kind: string): boolean =>
  kind === "quantile" || kind === "binnedHistogram" || kind === "lttb";

/** Packs `(list, param)` into the canonical tuple form expected by `quantile`, `binnedHistogram`, or `lttb`. */
const packWithParam = (
  kind: string,
  list: readonly unknown[],
  param: unknown
): unknown[] =>
  kind === "lttb"
    ? list.map((item) =>
        Array.isArray(item) && item.length === 2
          ? [param, item[0], item[1]]
          : item
      )
    : list.map((item) => [param, item]);

/** Combines a list right away, as an aggregate combines a rule's matches. */
const combine =
  (kind: string) =>
  (
    list: unknown,
    param?: unknown
  ): Effect.Effect<unknown, LogicError | ArithmeticError> => {
    if (!Array.isArray(list)) {
      return logicError(aggregatePlainListMsg(kind, show(list)));
    }
    const input =
      isParameterizedAggregate(kind) && param !== undefined
        ? packWithParam(kind, list, param)
        : list;
    const { check, fold } = aggregator(kind);
    const problem = check(input);
    if (problem !== undefined) {
      return logicError(`aggregate/${kind} ${problem}.`);
    }
    return Effect.succeed(fold(input));
  };

/** An aggregate combines a list. Called on a list it combines it right away, and called on anything else it waits for the list its argument turns out to be: a find's list is what the find found. Only as a whole argument of a rule head, and not on a find, its argument stands for one value from each of the rule's matches, and it combines those. */
const aggregate = (kind: string) => {
  const onList = combine(kind);
  const name = `aggregate/${kind}`;
  nameFunctions({ [name]: onList });
  registerAggregate(kind, onList);
  readsOnlyArguments({ onList });
  const arity = isParameterizedAggregate(kind)
    ? ([1, 2] as readonly [number, number])
    : 1;
  return logicFunction(
    takes(arity, (values: unknown, param?: unknown) => {
      if (Array.isArray(values)) {
        if (param === undefined) {
          return onList(values);
        }
        return onList(values, param);
      }
      return Effect.succeed(
        param === undefined
          ? isForm(values, "find")
            ? new DeferredCall(onList, name, [values])
            : new DeferredCall(onList, name, [values], kind)
          : new DeferredCall(onList, name, [values, param])
      );
    })
  );
};

export const module = {
  symbol: Symbol("aggregate"),
  ...Object.fromEntries(
    Object.keys(AGGREGATORS).map((kind) => [kind, aggregate(kind)])
  ),
};
