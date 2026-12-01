// Generated from specs/mod-console.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `console/*` logging primitives.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] console logging arity count is non-negative (proved: true, proof/valid?: true)
 */

import { Console, Effect } from "effect";
import { takes } from "@/errors/evaluation";
import { writeJson } from "@/evaluation/reading";

export const module = {
  log: takes(1, (message: string) =>
    Console.log(message).pipe(Effect.map(() => message))
  ),
  "log-json": takes(1, (message: unknown) =>
    Effect.flatMap(writeJson(message, 2), (text) =>
      Console.log(text).pipe(Effect.map(() => text))
    )
  ),
};
