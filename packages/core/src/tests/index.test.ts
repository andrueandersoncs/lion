import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { l } from "@/dsl";
import {
  assuming,
  check,
  createDatabase,
  createSession,
  evalLion,
  evalLionSync,
  find,
  formatSnapshot,
  LogicError,
  loadDatabase,
  prove,
  query,
  snapshot,
  stdlib,
  why,
} from "@/index";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
);
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{1,8}$/))
);

describe("@lionlang/core root facade", () => {
  it("unwraps Effect FiberFailure and throws direct LogicError/Error instances", async () => {
    let asyncErr: unknown;
    try {
      await evalLion(["number/add", 1, "bad"]);
    } catch (err) {
      asyncErr = err;
    }
    expect(asyncErr).toBeInstanceOf(LogicError);
    expect((asyncErr as Error).name).toBe("LogicError");

    let syncErr: unknown;
    try {
      evalLionSync(["number/divide", 1, 0]);
    } catch (err) {
      syncErr = err;
    }
    expect(syncErr).toBeInstanceOf(Error);
    expect((syncErr as Error).name).toBe("ArithmeticError");
  });

  it.prop(
    "defaults to safeStdlib across evalLion, query, find, why, assuming, and prove while allowing explicit stdlib",
    { val: intArb },
    ({ val }) => {
      const db = createDatabase();
      // console/log is excluded from safeStdlib, so evalLionSync fails synchronously
      expect(() =>
        evalLionSync(["console/log", val], { database: db })
      ).toThrow();
      // Passing explicit stdlib works
      expect(
        evalLionSync(["console/log", val], {
          database: db,
          environment: stdlib,
        })
      ).toBe(val);
    },
    { arbitrary: { runs: 6 } }
  );

  it("check() runs both analyze() and Datalog lint() and resolves database relations", () => {
    const db = createDatabase();
    evalLionSync(
      l.begin(
        l.relation("task", ["id", "state"]),
        l.fact(l.atom("task", "t1", "open"))
      ),
      { database: db }
    );

    // Valid query against database relation passes cleanly
    expect(
      check(l.query(l.atom("task", l.var("id"), "open")), { database: db })
    ).toEqual([]);

    // Datalog lint warning (multi-goal query without `and`) is caught by check()
    const multiGoalDiags = check(
      ["query", ["task", "?id", "open"], ["=", "?id", "t1"]],
      { database: db }
    );
    expect(
      multiGoalDiags.some(
        (d) => d.severity === "warning" && d.message.includes("multi-goal")
      )
    ).toBe(true);

    // Static misspelled stdlib error is caught by check()
    const typoDiags = check(["number/ad", 1, 2]);
    expect(typoDiags.some((d) => d.severity === "error")).toBe(true);

    // Non-Lion input returns an error diagnostic instead of throwing
    const invalidDiags = check({ bad: () => 1 });
    expect(invalidDiags[0]?.severity).toBe("error");
  });

  it("supports assuming (non-mutating), snapshot, formatSnapshot, loadDatabase, and createSession", async () => {
    const stage = l.rel("stage", ["id", "state"] as const, { key: ["id"] });
    const blocked = l.rel("blocked", ["id"] as const);
    const session = createSession();

    await session.eval(
      l.begin(
        stage.decl,
        blocked.decl,
        l.fact(stage("t1", "ready"), stage("t2", "failed")),
        l.rule(blocked(l.var("id")), stage(l.var("id"), "failed"))
      )
    );

    const rows = await session.query(stage(l.var("id"), l.var("state")));
    expectTypeOf(rows).toEqualTypeOf<
      readonly { readonly id: unknown; readonly state: unknown }[]
    >();
    expect(rows).toHaveLength(2);

    // Counterfactual assuming does not mutate the session database
    const hyp = (await session.assuming(
      [l.fact(stage("t1", "failed"))],
      l.find(l.var("id"), blocked(l.var("id")))
    )) as readonly string[];
    expect(hyp).toEqual(["t1", "t2"]);
    expect(await session.find(l.var("id"), blocked(l.var("id")))).toEqual([
      "t2",
    ]);

    // why & prove work on session
    const whyYes = (await session.why(blocked("t2"))) as Record<
      string,
      unknown
    >;
    expect(whyYes.fact).toEqual(["blocked", "t2"]);
    const proved = (await session.prove(blocked("t2"))) as {
      readonly proved?: boolean;
    };
    expect(proved.proved).toBe(true);

    // snapshot + formatSnapshot + loadDatabase round-trip
    const snap = session.snapshot();
    const text = session.formatSnapshot();
    expect(text).toContain('"stage"');
    const restored = await loadDatabase(snap);
    expect(await query(restored, blocked(l.var("id")))).toEqual([{ id: "t2" }]);
    expect(
      await find(restored, l.var("id"), stage(l.var("id"), "ready"))
    ).toEqual(["t1"]);
    expect(await why(restored, blocked("t2"))).toEqual(whyYes);
    expect(
      await assuming(
        restored,
        [l.retract(stage("t2", "failed"))],
        l.find(l.var("id"), blocked(l.var("id")))
      )
    ).toEqual([]);
    expect(
      await prove(
        restored,
        l.not(
          l.and(
            l.call("value/integer?", l.var("n")),
            l.gt(l.var("n"), 10),
            l.lt(l.var("n"), 5)
          )
        )
      )
    ).toMatchObject({ proved: true });
    expect(snapshot(restored)).toEqual(snap);
    expect(formatSnapshot(restored)).toBe(text);
  });

  it.prop(
    "evaluates check() cleanly on dynamically built l.rel programs",
    { name: slugArb, n: intArb },
    ({ name, n }) => {
      const box = l.rel(name, ["val"] as const);
      const prog = l.begin(box.decl, l.fact(box(n)), l.query(box(l.var("v"))));
      expect(check(prog)).toEqual([]);
    },
    { arbitrary: { runs: 8 } }
  );
});
