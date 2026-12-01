// Generated from specs/mod-array.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `array/*` sequence operations, folds, sorting, and slicing.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] array/length of empty array is 0 and concat with empty preserves length (proved: true, proof/valid?: true)
 */

import { Array as Arr, Effect, Schema } from "effect";
import { atLeast, logicError } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";
import { compareValues, listMaker, sameValue, show } from "@/logic/terms";
import { combining, over, overEffect, slicing } from "@/modules/lib/shared";
import { IndexOutOfBoundsError } from "@/modules/object";

const MAX_RANGE = 1_000_000;

const List = Schema.Array(Schema.Any);

/** A list with an item in it, as Scheme's car and cdr take. */
const Filled = List.check(
  Schema.isMinLength(1, { expected: "a value that is not empty" })
);

const booleanResult = (name: string, input: string, value: unknown) =>
  typeof value === "boolean"
    ? Effect.succeed(value)
    : logicError(
        `${name} needs its function to give true or false, but for ${input} it gives ${show(value)}.`
      );

const findMatching = (
  name: string,
  list: readonly unknown[],
  fn: unknown,
  want: boolean
) =>
  Effect.gen(function* () {
    for (const item of list) {
      if (
        (yield* booleanResult(name, show(item), yield* call(fn, item))) === want
      ) {
        return { found: true as const, item };
      }
    }
    return { found: false as const };
  });

/** Whether the function gives `stop` for some item, asked item by item and stopping at the first that does, as Racket's ormap and andmap do. The function gives true or false, as a condition does. */
const asking = (name: string, stop: boolean) =>
  overEffect([List, Schema.Any], (list, fn) =>
    Effect.map(findMatching(name, list, fn, stop), ({ found }) =>
      found ? stop : !stop
    )
  );

/** Stable merge sort with an Effect-returning strict boolean `before` comparator. */
const mergeSort = (
  items: readonly unknown[],
  before: unknown
): Effect.Effect<unknown[], unknown> =>
  items.length < 2
    ? Effect.succeed([...items])
    : Effect.gen(function* () {
        const mid = Math.floor(items.length / 2);
        const left = yield* mergeSort(items.slice(0, mid), before);
        const right = yield* mergeSort(items.slice(mid), before);
        const out: unknown[] = [];
        let i = 0;
        let j = 0;
        while (i < left.length && j < right.length) {
          const rightFirst = yield* booleanResult(
            "array/sort",
            `${show(right[j])}, ${show(left[i])}`,
            yield* call(before, right[j], left[i])
          );
          if (rightFirst) {
            out.push(right[j]);
            j += 1;
          } else {
            out.push(left[i]);
            i += 1;
          }
        }
        out.push(...left.slice(i), ...right.slice(j));
        return out;
      });

/** The function's result for each item of a list, in order. */
const mapItems = overEffect([List, Schema.Any], (list, fn) =>
  Effect.all(list.map((item) => call(fn, item)))
);

export const module = {
  symbol: Symbol("array"),
  make: listMaker((...args: unknown[]) => Effect.succeed(args)),
  head: over([Filled], (list) => list[0]),
  tail: over([Filled], (list): unknown[] => list.slice(1)),
  slice: slicing(List),
  at: overEffect(
    [List, Schema.Int, Schema.Any],
    (...args) => {
      const [list, index, fallback] = args;
      const resolved = index < 0 ? list.length + index : index;
      if (resolved >= 0 && resolved < list.length) {
        return Effect.succeed(list[resolved]);
      }
      return (args as readonly unknown[]).length >= 3
        ? Effect.succeed(fallback)
        : Effect.fail(
            new IndexOutOfBoundsError({ index, length: list.length })
          );
    },
    2
  ),
  length: over([List], Arr.length),
  concat: combining(
    List,
    (lists) => Effect.succeed(Arr.flatten(lists)),
    atLeast(0),
    []
  ),
  zip: combining(List, (lists) =>
    Effect.succeed(
      Array.from(
        { length: Math.min(...lists.map((list) => list.length)) },
        (_, at) => lists.map((list) => list[at])
      )
    )
  ),
  "includes?": over([List, Schema.Any], (list, item) =>
    list.some((each) => sameValue(each, item))
  ),
  indexOf: over([List, Schema.Any], (list, item) =>
    list.findIndex((each) => sameValue(each, item))
  ),
  find: overEffect(
    [List, Schema.Any, Schema.Any],
    (...args) => {
      const [list, fn, fallback] = args;
      const hasFallback = (args as readonly unknown[]).length >= 3;
      return Effect.flatMap(
        findMatching("array/find", list, fn, true),
        (match) => {
          if (match.found) {
            return Effect.succeed(match.item);
          }
          return hasFallback
            ? Effect.succeed(fallback)
            : logicError("array/find found no matching item.");
        }
      );
    },
    2
  ),
  map: mapItems,
  "flat-map": overEffect([List, Schema.Any], (list, fn) =>
    Effect.map(mapItems(list, fn), (lists) => lists.flat())
  ),
  reduce: overEffect([List, Schema.Any, Schema.Any], (list, initial, fn) =>
    Effect.reduce(
      list,
      (): unknown => initial,
      (total, item) => call(fn, total, item)
    )
  ),
  reductions: overEffect([List, Schema.Any, Schema.Any], (list, initial, fn) =>
    Effect.reduce(
      list,
      (): unknown[] => [initial],
      (states, item) =>
        Effect.map(call(fn, states.at(-1), item), (next) => {
          states.push(next);
          return states;
        })
    )
  ),
  "some?": asking("array/some?", true),
  "every?": asking("array/every?", false),
  filter: overEffect([List, Schema.Any], (list, fn) =>
    Effect.gen(function* () {
      const kept: unknown[] = [];
      for (const item of list) {
        if (
          yield* booleanResult(
            "array/filter",
            show(item),
            yield* call(fn, item)
          )
        ) {
          kept.push(item);
        }
      }
      return kept;
    })
  ),
  reverse: over([List], (list): unknown[] => [...list].reverse()),
  sort: overEffect(
    [List, Schema.Any],
    (list, before) =>
      before === undefined
        ? Effect.succeed([...list].sort(compareValues))
        : mergeSort(list, before),
    1
  ),
  range: overEffect([Schema.Int, Schema.Int], (start, end) =>
    end - start > MAX_RANGE
      ? logicError(
          `array/range can make at most ${MAX_RANGE} numbers, but was asked for ${end - start}.`
        )
      : Effect.succeed(
          Array.from(
            { length: Math.max(0, end - start) },
            (_, index) => start + index
          )
        )
  ),
};
