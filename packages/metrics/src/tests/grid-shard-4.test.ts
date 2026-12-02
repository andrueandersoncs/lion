/**
 * Parallel Vitest worker file for interop grid shard 4/4.
 */
import { describe, it } from "@effect/vitest";
import {
  assertGridShard,
  EXPRESSION_SHARDS,
  SHARD_OPTIONS,
  world,
} from "./grid-shared.ts";

describe("the interop grid (shard 4/4)", () => {
  it.effect.prop(
    `gives in every place what plain code gives, or is a documented exception (shard 4/${EXPRESSION_SHARDS.length})`,
    { facts: world },
    ({ facts }) => assertGridShard(3, facts),
    SHARD_OPTIONS
  );
});
