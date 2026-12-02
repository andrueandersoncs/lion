/**
 * Parallel Vitest worker file for interop grid shard 3/4.
 */
import { describe, it } from "@effect/vitest";
import {
  assertGridShard,
  EXPRESSION_SHARDS,
  SHARD_OPTIONS,
  world,
} from "./grid-shared.ts";

describe("the interop grid (shard 3/4)", () => {
  it.effect.prop(
    `gives in every place what plain code gives, or is a documented exception (shard 3/${EXPRESSION_SHARDS.length})`,
    { facts: world },
    ({ facts }) => assertGridShard(2, facts),
    SHARD_OPTIONS
  );
});
