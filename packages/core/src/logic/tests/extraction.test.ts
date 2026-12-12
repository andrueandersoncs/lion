import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { vi } from "vitest";
import { makeEnvironment } from "@/evaluation/environment";
import { createSession } from "@/index";
import { analyzeCalm } from "@/logic/calm-analysis";
import { Model } from "@/logic/model";
import {
  checkPremiseSatisfiable,
  combineForm,
} from "@/logic/symbolic-obligations";
import { Atom, LogicForm } from "@/logic/terms";
import { stdlib } from "@/modules";
import { LionEnvironmentService } from "@/services/evaluation";

it.prop(
  "distinguishes a missing lattice from each uncertified merger in a mixed keyed relation",
  { reverse: Schema.Boolean },
  ({ reverse }) => {
    const bad = reverse ? "amount" : "count";
    const good = reverse ? "count" : "amount";
    const session = createSession();
    session.evalSync([
      "relation",
      "order",
      ["id", good, bad],
      {
        key: "id",
        merge: {
          [good]: "aggregate/max",
          [bad]: ["lambda", ["x", "y"], ["number/add", "x", "y"]],
        },
      },
    ]);
    const report = analyzeCalm(session.database);
    expect(report.coordinatedRelations).toEqual(["order"]);
    expect(report.points).toHaveLength(1);
    expect(report.points[0]?.kind).toBe("non-lattice-aggregate");
    expect(report.points[0]?.reason).toContain(bad);
    expect(report.points[0]?.reason).not.toContain(good);
  },
  { arbitrary: { runs: 4 } }
);
it.effect.prop(
  "keeps singleton formulas, distinguishes truth and falsehood, and preserves the connective for multiple parts",
  { n: Schema.Int },
  ({ n }) =>
    Effect.gen(function* () {
      for (const op of ["and", "or"] as const) {
        expect(combineForm(op, [n])).toBe(n);
        expect(combineForm(op, [n, false])).toEqual(
          new LogicForm(op, [n, false])
        );
      }
      const check = (premises: unknown[]) =>
        checkPremiseSatisfiable(
          new Model(new Map(), []),
          ["?x"],
          premises
        ).pipe(
          Effect.provideService(LionEnvironmentService, makeEnvironment(stdlib))
        );
      expect(yield* check([false])).toEqual({ satisfiable: false });
      expect((yield* check([true])).satisfiable).toBe(true);
    }),
  { arbitrary: { runs: 3 } }
);

it.effect.prop(
  "sends a ground relational premise unquantified and respects the model counterexample",
  { n: Schema.Int },
  ({ n }) =>
    Effect.gen(function* () {
      const s = createSession();
      s.evalSync(["relation", "witness", ["v"]]);
      const relation = s.database.relations.get("witness");
      if (!relation) {
        throw new Error("Missing relation");
      }
      const claim = new Atom(relation, [n]);
      const registry = yield* Effect.promise(() => import("@/logic/database"));
      const seen = vi.spyOn(registry, "proveWithRegisteredProver");
      try {
        const result = yield* checkPremiseSatisfiable(
          new Model(new Map(), []),
          [],
          [claim]
        ).pipe(
          Effect.provideService(LionEnvironmentService, makeEnvironment(stdlib))
        );
        expect(seen.mock.calls[0]?.[1]).toBe(claim);
        expect(result).toEqual({ satisfiable: false });
      } finally {
        seen.mockRestore();
      }
    }),
  { arbitrary: { runs: 3 } }
);
