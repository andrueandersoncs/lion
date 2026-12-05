// Generated from specs/examples/schemas.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/examples/schemas.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import program from "./schemas.json";

const result = await Effect.runPromise(run(program, stdlib));

console.log(JSON.stringify(result, null, 2));
