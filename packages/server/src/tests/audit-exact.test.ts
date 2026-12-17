import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { startLionServer } from "../server.ts";

it.effect.prop(
  "HTTP keeps adjacent exact integers distinct",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const server = await startLionServer({ port: 0 });
      try {
        const big = 9_007_199_254_740_993n + 2n * BigInt(Math.abs(n));
        const response = await fetch(`${server.url}/v1/eval`, {
          body: `{"program":["-",${big},${big - 1n}]}`,
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ value: 1 });
      } finally {
        await server.close();
      }
    }),
  { arbitrary: { runs: 4 } }
);
