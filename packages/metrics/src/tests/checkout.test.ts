import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { withCheckout } from "../checkout.ts";

it.effect.prop(
  "independent comparisons on the same commit cannot invalidate each other",
  { reverse: Schema.Boolean },
  ({ reverse }) =>
    Effect.gen(function* () {
      const scopes: string[] = [];
      yield* withCheckout("HEAD", (outer) =>
        Effect.gen(function* () {
          scopes.push(outer);
          const file = join(outer, reverse ? "AGENTS.md" : "package.json");
          expect(existsSync(file)).toBe(true);
          yield* withCheckout("HEAD", (inner) =>
            Effect.sync(() => {
              scopes.push(inner);
              expect(inner).not.toBe(outer);
              expect(existsSync(join(inner, "package.json"))).toBe(true);
            })
          );
          expect(existsSync(file)).toBe(true);
        })
      );
      expect(scopes).toHaveLength(2);
      expect(scopes.some((s) => existsSync(s))).toBe(false);
    }),
  { arbitrary: { runs: 2 } }
);
