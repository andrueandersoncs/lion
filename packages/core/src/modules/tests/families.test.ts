import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  approveChange,
  type ChangeProposal,
  createSession,
  type Goal,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "@/index";
import { safeStdlib } from "@/modules";
import { checkCuts } from "../planning/check-cuts.ts";
import { Families, UnsupportedFamily } from "../planning/families.ts";
import { createPlanner } from "../planning/make-true.ts";
import { digest, runtimeFor } from "../planning/runtime.ts";

const runtime = runtimeFor(() => safeStdlib);
const { exhaustive } = createPlanner(runtime);
const atom = (i: number) => ["chosen", i] as const;
const action = (i: number) => ({
  id: String(i),
  cost: 1,
  edit: ["fact", atom(i)] as const,
});
const problem = (count: number, goal: Goal): MakeTrueProblem => ({
  revision: "base",
  program: ["begin", ["relation", "chosen", ["id"]]],
  budget: 2048,
  preserve: [],
  goal,
  actions: Array.from({ length: count }, (_, i) => action(i)),
});
const small = { arbitrary: { runs: 3 } };
const sample = { n: Schema.Int };
const oracle = (p: MakeTrueProblem) => {
  const reference = exhaustive(p);
  const actual = makeTrue(p);
  expect(reference.status).not.toBe("incomplete");
  expect(actual.coverage?.cuts).toBeDefined();
  expect(actual.status).toBe(reference.status);
  expect(actual.cost).toBe(reference.cost);
  expect(actual.witness).toEqual(reference.witness);
  expect(verifyChange(p, JSON.parse(JSON.stringify(actual)))).toBe(true);
  return actual;
};
describe("Inductive certificates over edit sets", () => {
  it.prop(
    "agrees with ordered Lion search for arbitrary truth tables and nonmonotone guards",
    { wanted: Schema.Int, banned: Schema.Int, seed: Schema.Int },
    ({ wanted, banned, seed }) => {
      const p = problem(4, ["win", 1]);
      const clauses = (name: string, bits: number) =>
        Array.from({ length: 16 }, (_, i) => i)
          .filter((i) => bits & (1 << i))
          .map((i) => [
            "rule",
            [name, 1],
            ...p.actions.map((_, j) =>
              i & (1 << j) ? atom(j) : ["not", atom(j)]
            ),
          ]);
      const input = {
        ...p,
        program: [
          ...p.program,
          ["relation", "win", ["id"]],
          ["relation", "ban", ["id"]],
          ...clauses("win", wanted),
          ...clauses("ban", banned & ~1),
        ],
        actions: p.actions.map((a, i) => ({
          ...a,
          cost: 1 + ((seed >> i) & 3),
        })),
        protect: [{ relation: "ban", except: [] }],
      };
      const q = oracle(input);
      expect(makeTrue(input)).toEqual(q);
    },
    { arbitrary: { runs: 15 } }
  );
  it.prop(
    "rejects a cheaper unreachable target and handles repeated effects, negation and real assertions",
    sample,
    ({ n }) => {
      const p = problem(5, ["or", ["and", atom(0), atom(1)], atom(3)]);
      const input = {
        ...p,
        program: [
          ...p.program,
          ["invariant", ["and", atom(0), ["not", atom(1)]], { assert: "none" }],
        ],
        preserve: [
          { atom: ["and", atom(1), ["not", atom(0)]] as const, holds: false },
        ],
        actions: [
          action(0),
          action(1),
          action(2),
          { ...action(3), cost: 4 },
          { ...action(3), id: "duplicate", cost: 3 + (n & 1) },
        ],
      };
      const q = oracle(input);
      expect(q.cost).toBe(3 + (n & 1));
      expect(q.visits.at(-1)?.path).toEqual([n & 1 ? 3 : 4]);
      expect(oracle({ ...input, goal: ["and", atom(0), atom(1)] }).status).toBe(
        "impossible"
      );
    },
    small
  );
  it.prop(
    "uses declaration order across factorized alternatives, preserves intermediates and keeps helpers private",
    { flip: Schema.Boolean },
    ({ flip }) => {
      const p = problem(32, [
        "and",
        ["or", atom(0), atom(16)],
        ...Array.from(
          { length: 15 },
          (_, i) => ["or", atom(17 + i), atom(i + 1)] as const
        ),
      ]);
      const inputs = flip ? { ...p, actions: [...p.actions].reverse() } : p;
      const q = makeTrue(inputs);
      expect(q.coverage?.cuts).toBeDefined();
      expect(q.cost).toBe(16);
      expect(q.visits.at(-1)?.path).toEqual(
        Array.from({ length: 16 }, (_, i) => i)
      );
      expect(JSON.stringify(approveChange(inputs, q, q.digest))).not.toContain(
        "make_true_observation"
      );
    },
    small
  );
  it.prop(
    "rejects recomputed digests for open cuts, extra or cyclic nodes, false prices, missing guards and wrong deltas",
    sample,
    ({ n }) => {
      const p = problem(5, ["or", atom(1), atom(0)]);
      const q = makeTrue(p);
      const cuts = q.coverage?.cuts;
      expect(cuts).toBeDefined();
      if (!cuts) {
        throw new Error("No family proof");
      }
      const bad = (change: unknown) => {
        const report = { ...q, ...(change as object) };
        const { digest: _, ...body } = report;
        const fake = { ...body, digest: digest(body) } as ChangeProposal;
        expect(verifyChange(p, fake)).toBe(false);
        expect(() => approveChange(p, fake, fake.digest)).toThrow();
      };
      for (const change of [
        { forward: 0 },
        { backward: 0 },
        { backward: 1 },
        { nodes: cuts.nodes.slice(1) },
        { nodes: [[1, 2, 0]] },
        { nodes: [[5, 0, 1]] },
        {
          nodes: [
            [0, 1, 0],
            [1, 2, 1],
          ],
        },
        { nodes: [...cuts.nodes, [0, 1, 0]] },
        { other: n },
      ]) {
        bad({ coverage: { ...q.coverage, cuts: { ...cuts, ...change } } });
      }
      bad({ visits: [q.visits[0], { ...q.visits[1], path: [1] }] });
      bad({ visits: [], witness: null, status: "impossible", cost: null });
      bad({ witness: { ...q.witness, delta: { added: [], removed: [] } } });
      bad({ cost: 0 });
      bad({ coverage: { ...q.coverage, proof: null } });
      expect(verifyChange({ ...p, revision: "next" }, q)).toBe(false);
      expect(verifyChange({ ...p, budget: 1 }, q)).toBe(false);
    },
    small
  );
  it.prop(
    "checks each cut direction and minimum separately, allowing valid overapproximations",
    sample,
    ({ n }) => {
      const d = new Families(runtime.charge);
      const x = d.branch(0, 0, 1);
      const y = d.branch(1, 0, 1);
      const goal = d.or(x, y);
      const price = 1 + (n & 7);
      const domain = { d, goal, safe: 1, bits: [0, 1], costs: [price, price] };
      const both = d.and(x, y);
      const empty = d.not(goal);
      const verify = (a: number, b: number, path: number[] | null) =>
        checkCuts(runtime, domain, d.encode(a, b), path);
      expect(verify(1, 1, [0]).cost).toBe(price);
      expect(() => verify(empty, 0, null)).toThrow("forward");
      expect(() => verify(1, goal, [0])).toThrow("backward");
      expect(() => verify(1, d.not(y), [0])).toThrow("tie");
      expect(() => verify(1, d.not(both), [1])).toThrow("Earlier");
      expect(() => verify(1, 1, [0, 1])).toThrow("optimum");
      expect(() => verify(1, 1, [0, 0])).toThrow("Invalid selected edit");
      expect(() => verify(1, 1, [])).toThrow();
      expect(() => verify(1, 1, null)).toThrow();
      expect(() => verify(1, 1, [2])).toThrow("Unknown path index");
      expect(() => verify(1, empty, [0])).toThrow("Plan outside");
      expect(() =>
        checkCuts(runtime, { ...domain, costs: [0, 1] }, d.encode(1, 1), [0])
      ).toThrow("Unpriced decision");
      expect(() => verify(0, 0, null)).toThrow();
      expect(() => d.read(1000)).toThrow();
      expect(() =>
        d.decode({ nodes: [[1, 0, 3]], forward: 1, backward: 0 }, 2)
      ).toThrow();
      expect(() =>
        new Families(() => {
          throw new UnsupportedFamily();
        }).tick()
      ).toThrow();
    }
  );
  it.prop(
    "charges budgets and preserves the ordered reference on conflicting writes and keyed relations",
    sample,
    ({ n }) => {
      const p = problem(4, ["and", atom(2), atom(3)]);
      const mixed = {
        ...p,
        actions: [
          ...p.actions,
          { id: "undo", cost: 1, edit: ["retract", atom(3)] as const },
        ],
      };
      for (const input of [
        mixed,
        { ...p, budget: n & 1 },
        {
          ...p,
          program: ["begin", ["relation", "chosen", ["id"], { key: "id" }]],
        },
      ]) {
        const q = makeTrue(input);
        expect(q).toEqual(exhaustive(input));
        expect(verifyChange(input, q)).toBe(true);
        expect(q.coverage?.cuts).toBeUndefined();
      }
      expect(() => makeTrue(problem(257, atom(n)))).toThrow();
    },
    small
  );
  it.prop(
    "preserves live views, nonempty quantified domains, invalidation and sandbox metering",
    sample,
    ({ n }) => {
      const s = createSession();
      const {
        revision: _,
        program,
        ...request
      } = problem(6, [
        "forall",
        ["?i"],
        ["implies", ["node", "?i"], ["chosen", "?i"]],
      ]);
      s.evalSync([
        ...program,
        ["relation", "node", ["id"]],
        ["fact", ["node", n & 3]],
      ]);
      const input = ["quote", request];
      const call = ["plan/make-true", input];
      const q = s.evalSync(call) as ChangeProposal;
      const check = ["plan/verify?", input, ["quote", q]];
      expect(q.cost).toBe(1);
      expect(q.coverage?.cuts).toBeDefined();
      expect(s.evalSync(check)).toBe(true);
      expect(s.evalSync(["assuming", ["fact", atom(4)], check])).toBe(false);
      expect(s.evalSync(["find", "?x", ["chosen", "?x"]])).toEqual([]);
      expect(() => s.evalSync(call, { limits: { maxSteps: 20 } })).toThrow();
      s.evalSync(["retract", ["node", n & 3]]);
      expect(s.evalSync(check)).toBe(false);
      expect((s.evalSync(call) as ChangeProposal).status).toBe("impossible");
    },
    small
  );
});

import model from "./family-model.json" with { type: "json" };

it.prop(
  "proves the additive bound, two-order refinement and fair completion, and finds a missing price",
  { flip: Schema.Boolean },
  ({ flip }) => {
    const report = runtime.evaluate(model) as Record<string, unknown>;
    expect(report).toMatchObject({
      induction: true,
      valid: true,
      root: true,
      firstPayment: true,
      lastPayment: true,
      edge: true,
      goal: true,
      bounded: true,
      live: true,
      refines: true,
      orders: [3, 4],
      worlds: 5,
      from: [0],
      to: [3, 4],
      projection: [0, 1, 2, 3, 3],
      edges: [
        [0, 0, 0],
        [0, 1, 1],
        [0, 2, 2],
        [1, 0, 1],
        [1, 2, 3],
        [2, 0, 2],
        [2, 1, 4],
        [3, 0, 3],
        [4, 0, 4],
      ],
      tooCheap: false,
      invalidSource: false,
      invalidGoal: false,
      underpaid: false,
      counterexample: {
        proved: false,
        depth: 1,
        phase: "property",
        trace: [
          { spent: 0, remaining: 1, bound: 1 },
          { spent: 0, remaining: 0, bound: 1 },
        ],
      },
    });
    const d = new Families(runtime.charge);
    const x = d.branch(0, 0, 1),
      y = d.branch(1, 0, 1);
    const allowed = flip ? d.or(d.not(x), y) : d.or(d.not(y), x);
    const both = d.and(x, y);
    expect(d.expand(both, false, true)).toBe(1);
    expect(d.expand(both, false)).toBe(d.or(x, y));
    const next = d.and(allowed, d.expand(d.not(d.or(x, y)), true));
    expect(d.contains(next, new Set([flip ? 1 : 0]))).toBe(true);
    expect(d.contains(next, new Set([flip ? 0 : 1]))).toBe(false);
    expect(d.and(both, d.expand(next, true))).toBe(both);
    expect(d.and(next, both)).toBe(0);
  },
  small
);
it.prop(
  "respects nested bindings before negation in protected relations",
  { n: Schema.Int, reverse: Schema.Boolean },
  ({ n, reverse }) => {
    const p = problem(4, atom(1));
    const x = (n % 10) + 100;
    const nest = ["and", ["node", "?x"], ["extra", "?x"]];
    const absent = ["not", ["chosen", "?x"]];
    const parts = reverse ? [nest, absent] : [absent, nest];
    const question = ["not", ["exists", ["?x"], ["and", ...parts]]];
    const program = [
      ...p.program,
      ...["node", "extra", "bad"].map((name) => ["relation", name, ["id"]]),
      ["fact", ["node", x], ["extra", x]],
      ["rule", ["bad", 1], question],
    ];
    const input = { ...p, program, protect: [{ relation: "bad", except: [] }] };
    expect(oracle(input).cost).toBe(1);
    expect(oracle({ ...input, goal: ["bad", 1] }).status).toBe("impossible");
  },
  small
);
it.prop(
  "accepts every scalar kind and rejects non-scalar source data for symbolic lifting",
  { flag: Schema.Boolean },
  ({ flag }) => {
    const p = problem(4, ["chosen", flag]);
    const actions = [
      { ...action(0), edit: ["fact", ["chosen", flag]] as const },
      { ...action(1), edit: ["fact", ["chosen", "text"]] as const },
      action(2),
      action(3),
    ];
    const program = [
      ...p.program,
      ["fact", ["chosen", "literal"], ["chosen", !flag]],
    ];
    const input = { ...p, actions, program };
    expect(oracle(input).cost).toBe(1);
    const complex = {
      ...input,
      program: [...p.program, ["fact", ["chosen", ["quote", ["nested"]]]]],
    };
    expect(makeTrue(complex).coverage?.cuts).toBeUndefined();
    const decimal = {
      ...input,
      program: [...p.program, ["fact", ["chosen", 0.5]]],
    };
    expect(makeTrue(decimal).coverage?.cuts).toBeUndefined();
  },
  small
);
it.prop(
  "charges even degenerate operations, bounds nodes and saturates at the exact work limit",
  { reverse: Schema.Boolean },
  ({ reverse }) => {
    let charged = 0;
    const d = new Families((step) => {
      charged += step;
    });
    const x = d.branch(0, 0, 1);
    for (let i = 0; i < 256; i++) {
      expect(reverse ? d.and(0, x) : d.and(x, 0)).toBe(0);
    }
    expect(charged).toBe(256);
    for (let i = 256; i < 4_000_000; i++) {
      d.tick();
    }
    expect(charged).toBe(4_000_000);
    expect(() => d.tick()).toThrow(UnsupportedFamily);
    for (let i = 1; i < 199_998; i++) {
      d.branch(i, 0, 1);
    }
    expect(() => d.branch(199_998, 0, 1)).toThrow(UnsupportedFamily);
  },
  { arbitrary: { runs: 2 } }
);
it.prop(
  "fresh goal probes cannot shadow data or declarations",
  sample,
  ({ n }) => {
    const prefix = "make_true_observation";
    const p = problem(4, ["or", ["chosen", prefix], atom(n)]);
    const program = [
      ...p.program,
      ["relation", `${prefix}_1`, ["id"]],
      ["fact", ["chosen", `${prefix}_0`], ["chosen", prefix]],
    ];
    expect(oracle({ ...p, program }).cost).toBe(0);
    expect(
      makeTrue({
        ...p,
        program: [...program, ["schema", `${prefix}_2`, "number"]],
      }).cost
    ).toBe(0);
  },
  small
);
