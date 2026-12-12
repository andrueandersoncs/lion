import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import {
  approveChange,
  type ChangeProposal,
  createSession,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "@/index";
import { openDistributedStore } from "@/logic/distributed";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import { MemoryObjectStore } from "@/logic/object-store";
import { safeStdlib } from "@/modules";

const small = { arbitrary: { runs: 4 } };
const base = (n: number): MakeTrueProblem => ({
  revision: "fixture",
  budget: 3,
  preserve: [],
  program: [
    "begin",
    ["relation", "node", ["n"]],
    ["relation", "active", ["n"]],
    ["relation", "access", ["n", "right"]],
    ["fact", ["node", n]],
    ["rule", ["access", "?x", "primary"], ["active", "?x"]],
    ["rule", ["access", "?x", "surprise"], ["active", "?x"]],
  ],
  goal: ["access", n, "primary"],
  actions: [{ id: "activate", cost: 1, edit: ["fact", ["active", n]] }],
});
describe("active database change synthesis", () => {
  it.prop(
    "binds to the live view, defers reads in assumptions and never mutates the source",
    { n: Schema.Int },
    ({ n }) => {
      const { revision: _, program, ...req } = base(n);
      const db = createSession();
      db.evalSync(program);
      const request = ["quote", req];
      const plan = ["plan/make-true", request];
      const q = db.evalSync(plan) as ChangeProposal;
      const verify = ["plan/verify?", request, ["quote", q]];
      const replay = ["plan/replay", request, ["quote", q], q.digest];
      const add = ["fact", ["active", n]];
      expect(q.cost).toBe(1);
      expect(db.evalSync(verify)).toBe(true);
      expect(db.evalSync(["db/as-of", 1, ["lambda", [], verify]])).toBe(false);
      expect(
        db.evalSync([
          "db/filter",
          ["lambda", ["d"], true],
          ["lambda", [], verify],
        ])
      ).toBe(false);
      expect(db.evalSync(["assuming", add, verify])).toBe(false);
      expect(db.evalSync(["assuming", add, ["object/get", plan, "cost"]])).toBe(
        0
      );
      expect(
        db.evalSync(["find", ["object/get", plan, "cost"], ["node", "?x"]])
      ).toEqual([1]);
      const isolated = createSession();
      isolated.evalSync(db.evalSync(replay));
      expect(isolated.evalSync(["query", req.goal])).toEqual([{}]);
      expect(db.evalSync(["query", req.goal])).toEqual([]);
      db.evalSync(add);
      db.evalSync(["retract", ["active", n]]);
      expect(db.evalSync(verify)).toBe(false);
      expect(() => db.evalSync(replay)).toThrow();
    },
    small
  );
  it.prop(
    "reports every derived side effect, rejects its omission and prevents unlisted changes",
    { n: Schema.Int },
    ({ n }) => {
      const p = base(n);
      const q = makeTrue(p);
      const normalized = n === 0 ? 0 : n;
      expect(q.witness?.delta.added).toEqual([
        ["access", normalized, "primary"],
        ["access", normalized, "surprise"],
        ["active", normalized],
      ]);
      expect(q.witness?.consequences.valid).toBe(true);
      const forged = JSON.parse(JSON.stringify(q));
      forged.witness.delta.added.splice(1, 1);
      expect(verifyChange(p, forged)).toBe(false);
      const locked = {
        ...p,
        protect: [
          { relation: "access", except: [["access", n, "primary"] as const] },
        ],
      };
      const no = makeTrue(locked);
      expect(no.status).toBe("impossible");
      expect(no.visits.at(-1)?.conflict).toEqual([
        "access",
        normalized,
        "surprise",
      ]);
      expect(() => approveChange(locked, q, q.digest)).toThrow();
    },
    small
  );
  it.prop(
    "nonempty finite universal, conjunctive, existential and negative goals share the same checker",
    { n: Schema.Int },
    ({ n }) => {
      const input = base(n);
      const all = [
        "forall",
        ["?x"],
        ["implies", ["node", "?x"], ["active", "?x"]],
      ] as const;
      const p: MakeTrueProblem = {
        ...input,
        goal: [
          "and",
          all,
          ["exists", ["?y"], ["active", "?y"]],
          ["not", ["access", n, "other"]],
        ],
      };
      expect(makeTrue(p).cost).toBe(1);
      expect(
        makeTrue({
          ...p,
          goal: all,
          program: p.program.filter(
            (f) => !Array.isArray(f) || f[0] !== "fact"
          ),
        }).status
      ).toBe("impossible");
      expect(() =>
        makeTrue({ ...p, goal: ["exists", ["?x"], ["not", ["active", "?x"]]] })
      ).toThrow();
      expect(() => makeTrue({ ...p, goal: ["active", "?x"] })).toThrow();
      const invariant = [
        ...input.program,
        ["invariant", ["active", n], { assert: "none" }],
      ];
      const blocked = makeTrue({ ...input, program: invariant });
      expect(blocked.status).toBe("impossible");
      expect(blocked.visits.at(-1)?.rejection).toBeTruthy();
    },
    small
  );
});

it.effect.prop(
  "complete Merkle roots and excision journals invalidate stale proposals even for unrelated edits",
  { n: Schema.Int },
  ({ n }) =>
    Effect.gen(function* () {
      const { revision: _, program, ...req } = base(n);
      const plan = ["plan/make-true", ["quote", req]];
      const check = (q: unknown) => [
        "plan/verify?",
        ["quote", req],
        ["quote", q],
      ];
      const dis = openDistributedStore(new MemoryObjectStore());
      const db = createSession();
      db.evalSync(program);
      yield* dis.commit(db.database, { branch: "main" });
      const original = yield* dis.openSnapshot("main");
      expect(
        Exit.isFailure(yield* Effect.exit(original.eval(plan, ["node"])))
      ).toBe(true);
      const q = yield* original.eval(plan);
      expect(yield* original.eval(check(q))).toBe(true);
      yield* dis.branch("main", "feature");
      const changed = yield* dis.branchAsDb("feature");
      createSession({ database: changed }).evalSync([
        "fact",
        ["node", "extra"],
      ]);
      yield* dis.commit(changed, { branch: "feature" });
      yield* dis.mergeBranch("feature", "main");
      const merged = yield* dis.openSnapshot("main");
      expect(yield* merged.eval(check(q))).toBe(false);
      const journal = yield* openJournal(new MemoryJournalStore(), safeStdlib);
      yield* journal.commit(program);
      const live = createSession({ database: journal.database });
      const old = live.evalSync(plan);
      expect(live.evalSync(check(old))).toBe(true);
      yield* journal.excise((d) => d.relation === "node", "erase");
      expect(
        createSession({ database: journal.database }).evalSync(check(old))
      ).toBe(false);
    }),
  small
);

import { copyOf } from "@/logic/database";
import {
  assertionFailure,
  invariantRejected,
} from "@/logic/invariant-rejection";
import { inventory } from "../planning/consequences.ts";
import { certifySet } from "../planning/coverage.ts";
import { runtimeFor } from "../planning/runtime.ts";

it.prop(
  "preserves current assertions on clones and omitted assertions in nested hypotheses",
  { n: Schema.Int },
  ({ n }) => {
    const { program, revision: _, ...request } = base(n);
    const live = createSession();
    live.evalSync([
      ...program,
      ["invariant", ["active", "unrelated"], { assert: "none" }],
    ]);
    const cloned = createSession({
      database: copyOf(live.database, [], "clone"),
    });
    const guard = ["invariant", ["active", n], { assert: "none" }];
    const plan = ["plan/make-true", ["quote", request]];
    const prior = cloned.evalSync(plan) as ChangeProposal;
    expect(prior.cost).toBe(1);
    cloned.evalSync(guard);
    expect(() => cloned.evalSync(["fact", ["active", n]])).toThrow();
    expect((cloned.evalSync(plan) as ChangeProposal).status).toBe("impossible");
    expect(
      (
        cloned.evalSync([
          "assuming",
          ["fact", ["node", "a"]],
          ["assuming", ["fact", ["node", "b"]], plan],
        ]) as ChangeProposal
      ).status
    ).toBe("impossible");
    expect(() =>
      cloned.evalSync([
        "plan/replay",
        ["quote", request],
        ["quote", prior],
        prior.digest,
      ])
    ).toThrow();
    expect(invariantRejected(assertionFailure(String(n), "invariant"))).toBe(
      true
    );
    expect(invariantRejected(assertionFailure(String(n), "query"))).toBe(false);
  },
  small
);

it.prop(
  "separates planner input relations from consumer rules with explainable query results",
  { n: Schema.Int },
  ({ n }) => {
    const db = createSession();
    const request = {
      goal: ["item", n],
      budget: 2,
      preserve: [],
      actions: [{ id: "choose", edit: ["fact", ["item", n]], cost: 1 }],
      relations: ["item"],
    };
    const price = [
      "object/get",
      ["plan/make-true", ["quote", request]],
      "cost",
    ];
    db.evalSync([
      "begin",
      ["relation", "item", ["id"]],
      ["relation", "seed", ["x"]],
      ["relation", "price", ["v"]],
      ["fact", ["seed", 1]],
      ["rule", ["price", price], ["seed", "?x"]],
    ]);
    expect(db.evalSync(["query", ["price", "?p"]])).toEqual([{ p: 1 }]);
    expect(db.evalSync(["why", ["price", 1]])).toHaveProperty("fact");
    expect(db.evalSync(["proof/prove", ["price", 1]])).toHaveProperty(
      "proved",
      true
    );
    expect(db.evalSync(price)).toBe(1);
    db.evalSync(["fact", ["item", n]]);
    expect(db.evalSync(["query", ["price", "?p"]])).toEqual([{ p: 0 }]);
    db.evalSync(["retract", ["item", n]]);
    expect(db.evalSync(["query", ["price", "?p"]])).toEqual([{ p: 1 }]);
    for (const relations of [
      [],
      ["missing"],
      ["item", "item"],
      ["price", "item"],
    ]) {
      expect(() =>
        db.evalSync(["plan/make-true", ["quote", { ...request, relations }]])
      ).toThrow();
    }
  },
  small
);

it.prop(
  "the two read paths are separate, read-only and bounded at the inventory limit",
  { swap: Schema.Boolean },
  ({ swap }) => {
    const runtime = runtimeFor(() => safeStdlib);
    const s = runtime.session();
    s.evalSync(["relation", "r", ["i"]]);
    const modes: string[] = [];
    const spy = {
      ...s,
      evalSync: (p: unknown, permissions?: { readonly readOnly?: boolean }) => {
        if (!Array.isArray(p) || permissions?.readOnly !== true) {
          throw new Error("Expected a read-only query");
        }
        modes.push(p[0]);
        return s.evalSync(p, permissions);
      },
    };
    inventory(spy, ["r"]);
    inventory(spy, ["r"], true);
    expect(modes).toEqual(["find", "query"]);
    const tuples = Array.from({ length: 50_000 }, (_, i) => [swap ? -i : i]);
    const table = { ...s, evalSync: () => tuples };
    expect(inventory(table, ["r"]).size).toBe(50_000);
    tuples.push([50_001]);
    expect(() => inventory(table, ["r"])).toThrow(/inventory/);
  },
  { arbitrary: { runs: 2 } }
);

it.prop(
  "exact set coverage needs a root, a valid proof and a counterfactual gap",
  { label: Schema.Boolean },
  ({ label }) => {
    const runtime = runtimeFor(() => safeStdlib);
    const k = label ? "a" : "b";
    expect(certifySet(runtime, ["root", k], [k, "root"]).valid).toBe(true);
    expect(() => certifySet(runtime, [k], [k])).toThrow();
    expect(() => certifySet(runtime, ["root"], [])).toThrow();
    for (const evidence of [
      { proved: true, valid: false, removed: ["root"] },
      { proved: false, valid: true, removed: ["root"] },
      { proved: true, valid: true, removed: [] },
    ]) {
      expect(() =>
        certifySet({ ...runtime, evaluate: () => evidence }, ["root"], ["root"])
      ).toThrow();
    }
  },
  small
);
