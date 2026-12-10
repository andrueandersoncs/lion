import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { analyze, flattenAnalysis } from "@/analysis/analyze";
import { bundleProgramSync } from "@/analysis/bundle";
import { type LogicVar, l, type QueryRow } from "@/dsl";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { safeStdlib } from "@/modules";
import type { LionExpressionType } from "@/schemas/lion-expression";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: -1000 }))
);

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{1,8}$/))
);

describe("typed TypeScript DSL (l.*)", () => {
  it.effect.prop(
    "desugars l.let to valid Lion IIFEs and evaluates cleanly",
    { a: intArb, b: intArb },
    ({ a, b }) =>
      Effect.gen(function* () {
        const expr = l.let(
          [
            ["x", a],
            ["y", b],
          ],
          l.add("x", "y")
        );
        const out = yield* run(expr, safeStdlib);
        expect(Number(out)).toBe(a + b);

        // Empty binding edge case
        const emptyOut = yield* run(l.let([], a), safeStdlib);
        expect(Number(emptyOut)).toBe(a);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "evaluates cond, match, delay, set!, retract, in, aggregates, schemas, snapshot, and l.rel end-to-end",
    () =>
      Effect.gen(function* () {
        const stage = l.rel("stage", ["id", "status"] as const, {
          key: ["id"],
        });
        const active = l.rel("active", ["id"] as const);
        const total = l.rel("total", ["n"] as const);

        const program = l.begin(
          stage.decl,
          active.decl,
          total.decl,
          l.schema(
            "PosInt",
            l.allOf("value/integer?", l.lambda(["x"], l.gt("x", 0)))
          ),
          l.schema("Mode", l.anyOf("fast", "safe")),
          l.fact(stage("t1", "queued"), stage("t2", "running")),
          l.rule(active(l.var("id")), stage(l.var("id"), "running")),
          l.rule(total(l.count(l.var("id"))), stage(l.var("id"), l.var("_"))),
          l.define("counter", 0),
          l.set("counter", l.add("counter", 1)),
          l.define("lazyVal", l.delay(l.concat("ok-", "v1"))),
          l.retract(stage("t1", "queued")),
          {
            active: l.find(l.var("id"), active(l.var("id"))),
            branched: l.cond([l.gt("counter", 0), "positive"], l.else("zero")),
            count: l.query(total(l.var("n"))),
            forced: l.call("value/force", "lazyVal"),
            inCheck: l.in("t2", l.array("t1", "t2")),
            matched: l.match(
              { extra: 1, mode: "fast" },
              [
                l.open({ mode: "fast" }),
                l.lambda(["r"], l.call("object/get", "r", "mode")),
              ],
              l.lambda(["_"], "other")
            ),
            snap: l.snapshot(),
            sumCheck: l.sum(l.array(2, 3)),
            minCheck: l.min(l.array(2, 3)),
            maxCheck: l.max(l.array(2, 3)),
          }
        );

        const diags = flattenAnalysis(
          analyze(program as LionExpressionType, safeStdlib)
        ).filter((n) => n.diagnostic !== undefined);
        expect(diags).toEqual([]);

        const db = new LogicDatabase();
        const res = (yield* run(program, safeStdlib, { database: db })) as {
          readonly active: readonly unknown[];
          readonly branched: string;
          readonly count: readonly { readonly n: number }[];
          readonly forced: string;
          readonly inCheck: boolean;
          readonly matched: string;
          readonly snap: readonly unknown[];
          readonly sumCheck: number;
          readonly minCheck: number;
          readonly maxCheck: number;
        };

        expect(res.active).toEqual(["t2"]);
        expect(res.branched).toBe("positive");
        expect(res.count).toEqual([{ n: 1 }]);
        expect(res.forced).toBe("ok-v1");
        expect(res.inCheck).toBe(true);
        expect(res.matched).toBe("fast");
        expect(Array.isArray(res.snap)).toBe(true);
        expect(res.sumCheck).toBe(5);
        expect(res.minCheck).toBe(2);
        expect(res.maxCheck).toBe(3);
      })
  );

  it.prop(
    "builds valid import bundles with l.import and preserves compile-time relation arity and variable inference",
    { val: intArb, name: slugArb },
    ({ val, name }) => {
      const item = l.rel("item", ["name", "qty"] as const);
      const goal = item(name, l.var("qty"));
      expect(goal).toEqual(["item", name, "?qty"]);
      expectTypeOf(l.var("qty")).toEqualTypeOf<LogicVar<"qty">>();
      expectTypeOf<QueryRow<typeof goal>>().toEqualTypeOf<{
        readonly qty: unknown;
      }>();

      // Compile-time arity check (verified by tsc):
      // @ts-expect-error item requires 2 arguments
      const _wrongArity = () => item("only-one");
      expect(typeof _wrongArity).toBe("function");

      const bundled = bundleProgramSync("main.json", {
        load: (id) =>
          (id === "defs.json"
            ? item.decl
            : l.begin(
                l.import("defs.json"),
                l.fact(item(name, val))
              )) as LionExpressionType,
        resolve: (spec) => spec,
      });
      expect(bundled.program).toEqual([
        "begin",
        ["relation", "item", ["name", "qty"]],
        ["fact", ["item", name, val]],
      ]);
    },
    { arbitrary: { runs: 10 } }
  );
});
