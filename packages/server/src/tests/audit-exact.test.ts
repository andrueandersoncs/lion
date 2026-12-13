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
        const big = 9007199254740993n + 2n * BigInt(Math.abs(n));
        const response = await fetch(`${server.url}/v1/eval`, {
          method: "POST",
          body: `{"program":["number/subtract",${big},${big - 1n}]}`,
          headers: { "Content-Type": "application/json" },
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ value: 1 });
      } finally {
        await server.close();
      }
    }),
  { arbitrary: { runs: 4 } }
);
