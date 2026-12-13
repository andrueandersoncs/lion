import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { diffContracts } from "../index.ts";

it.effect.prop(
  "compares HTTP method and path and preserves numeric schema boundaries",
  { n: Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 500 })) },
  ({ n }) =>
    Effect.gen(function* () {
      const paths = {
        "/orders": { get: { responses: { 200: { description: "ok" } } } },
      };
      const doc = (field: object) => ({
        openapi: "3.1.0",
        info: { title: "orders", version: "1" },
        paths,
        components: {
          schemas: {
            Order: {
              type: "object",
              properties: { id: { type: "integer", ...field } },
              required: ["id"],
            },
          },
        },
      });
      const initial = doc({});
      for (const after of [
        { ...initial, paths: {} },
        { ...initial, paths: { "/orders": { post: paths["/orders"].get } } },
        doc({ minimum: n }),
      ]) {
        const diff = yield* diffContracts(initial, after, { strategy: "FULL" });
        expect(diff.ok).toBe(false);
        expect(diff.breakingCount).toBeGreaterThan(0);
        expect(diff.impacts.length).toBeGreaterThan(0);
      }
      const unresolved = yield* diffContracts(
        initial,
        doc({ $ref: `#/components/schemas/Missing${n}` })
      );
      expect(unresolved.ok).toBe(false);
      expect(unresolved.findings.length).toBeGreaterThan(0);
      const accepted = (v: number, min: number) => v >= min;
      for (const v of [n - 1, n, n + 1]) {
        if (accepted(v, n)) {
          expect(accepted(v, n - 1)).toBe(true);
        }
      }
      expect(
        (yield* diffContracts(doc({ minimum: n }), doc({ minimum: n - 1 }), {
          strategy: "BACKWARD",
        })).ok
      ).toBe(true);
      for (const after of [
        doc({ multipleOf: 2 }),
        {
          ...initial,
          paths: {
            "/orders": { get: { responses: { 200: { content: {} } } } },
          },
        },
      ]) {
        const result = yield* diffContracts(initial, after, {
          strategy: "FULL",
        });
        expect(result.ok).toBe(false);
        expect(result.unknownSchemaCount).toBeGreaterThan(0);
      }
      expect(
        (yield* diffContracts(initial, initial, { strategy: "FULL" })).ok
      ).toBe(true);
    }),
  { arbitrary: { runs: 5 } }
);
