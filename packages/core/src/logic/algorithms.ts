// Generated from specs/algorithms.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Host algorithms that compute relations from other relations (such as Dijkstra or PageRank) as first-class Datalog goals.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] signature joins declared input names followed by output column names with commas (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { expectsFor, logicError, takes } from "@/errors/evaluation";
import {
  Atom,
  isGroundValue,
  isWaiting,
  logicFunction,
  type RelationInfo,
  relationOf,
} from "@/logic/terms";

export interface AlgorithmInput {
  /** A relation, or a value such as a start node. */
  readonly kind: "relation" | "value";
  /** The input's name in error messages and docs. */
  readonly name: string;
}

export interface Algorithm {
  /** Output column names; a call passes one term for each, after the inputs. */
  readonly columns: readonly string[];
  readonly inputs: readonly AlgorithmInput[];
  /** The name the function is bound to, such as `"graph/pageRank"`. */
  readonly name: string;
  /**
   * Computes the output rows. A relation input arrives as its tuples and a
   * value input as itself. Return a string to report a problem instead.
   */
  readonly run: (
    inputs: readonly unknown[]
  ) => readonly (readonly unknown[])[] | string;
}

/** Formats an algorithm's parameter signature from its inputs and output columns. */
const signature = (algorithm: Algorithm): string =>
  [...algorithm.inputs.map((input) => input.name), ...algorithm.columns].join(
    ", "
  );

/** The inputs in declared order, each taken from the list for its kind. */
const arrange = (
  algorithm: Algorithm,
  relations: readonly unknown[],
  values: readonly unknown[]
): readonly unknown[] => {
  let relIdx = 0;
  let valIdx = 0;
  return algorithm.inputs.map((input) => {
    if (input.kind === "relation") {
      const v = relations[relIdx];
      relIdx += 1;
      return v;
    }
    const v = values[valIdx];
    valIdx += 1;
    return v;
  });
};

/** Turns an algorithm into a Lion function. Put it in the environment under `algorithm.name` to use it in rules and queries. */
export const defineAlgorithm = (
  algorithm: Algorithm
): ReturnType<typeof logicFunction> =>
  logicFunction(
    takes(
      algorithm.inputs.length + algorithm.columns.length,
      (...args: unknown[]) =>
        Effect.gen(function* () {
          const relations: string[] = [];
          const values: unknown[] = [];
          for (let idx = 0; idx < algorithm.inputs.length; idx += 1) {
            const inp = algorithm.inputs[idx] as AlgorithmInput;
            const arg = args[idx];
            const rel = relationOf(arg)?.name;
            if (inp.kind === "relation" && rel !== undefined) {
              relations.push(rel);
            } else if (
              inp.kind === "value" &&
              (isWaiting(arg) || isGroundValue(arg))
            ) {
              values.push(arg);
            } else {
              return yield* logicError(
                expectsFor(algorithm.name, inp.kind, inp.name, arg)
              );
            }
          }
          const relation: RelationInfo = {
            columns: [
              ...algorithm.inputs.flatMap((inp) =>
                inp.kind === "value" ? [inp.name] : []
              ),
              ...algorithm.columns,
            ],
            computed: {
              callee: algorithm.name,
              compute: (tuples, given) =>
                algorithm.run(arrange(algorithm, relations.map(tuples), given)),
              dependencies: relations,
              form: (written) => [
                algorithm.name,
                ...arrange(algorithm, relations, written),
                ...written.slice(values.length),
              ],
              inputs: values.length,
            },
            name: `${algorithm.name}(${(relations).join(", ")})`,
          };
          return new Atom(relation, [
            ...values,
            ...args.slice(algorithm.inputs.length),
          ]);
        }),
      signature(algorithm)
    )
  );
