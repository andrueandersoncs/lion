import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  approveRealization,
  createSession,
  type MakeTrueProblem,
  type Requirement,
  realizeChange,
  verifyRealization,
} from "@/index";
import { digest } from "../planning/runtime.ts";

const model = JSON.parse(
  readFileSync(new URL("./realize-model.json", import.meta.url), "utf8")
) as unknown[];

function problem(n: number): MakeTrueProblem {
  const actions = Array.from({ length: n }, (_, i) => ({
    id: String(i),
    cost: i + 1,
    edit: ["fact", ["set", i]] as const,
  }));
  return {
    program: ["begin", ["relation", "set", ["x"]]],
    revision: "r",
    budget: 256,
    goal: ["set", 0],
    preserve: [],
    actions,
    observe: actions.map((a) => a.edit[1]),
  };
}
const need = (i: number): Requirement => ({
  name: `require${i}`,
  version: "one",
  inspect: (read) => ({
    verdict: read(i) ? "pass" : "fail",
    evidence: { required: i },
  }),
});
describe("concrete minimum", () => {
  it.effect.prop(
    "eliminates every completion of a failed observation and rechecks the decision on approval",
    { i: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 })) },
    ({ i }) =>
      Effect.promise(async () => {
        const p = problem(32);
        const rules = [need(i)];
        const r = await realizeChange(p, rules);
        expect(r.cost).toBe(i + 2);
        expect(r.refinement.previous).toHaveLength(1);
        expect(r.refinement.previous[0]?.checks[0]?.reads).toEqual([
          [i, false],
        ]);
        expect(await verifyRealization(p, rules, r)).toBe(true);
        expect(
          await verifyRealization(p, rules, {
            ...r,
            refinement: { ...r.refinement, previous: [] },
          })
        ).toBe(false);
        expect(
          await verifyRealization({ ...p, goal: ["set", 1] }, rules, r)
        ).toBe(false);
        expect(await verifyRealization(p, [need(0)], r)).toBe(false);
        expect(
          await approveRealization(p, rules, r, "other").catch(
            (e: unknown) => e
          )
        ).toBeInstanceOf(Error);
        const s = createSession();
        s.evalSync(await approveRealization(p, rules, r, r.digest));
        expect(s.evalSync(["query", ["set", i]])).toEqual([{}]);
      }),
    { arbitrary: { runs: 3 } }
  );
  it.prop(
    "supports live, scoped, independently invalidated concrete proposals",
    { negative: Schema.Boolean },
    ({ negative }) => {
      const s = createSession();
      const { program, revision: _, ...input } = problem(5);
      s.evalSync(program);
      const request = [
        "quote",
        {
          ...input,
          requirements: [
            {
              name: "confirmed",
              uses: [2],
              predicate: ["lambda", ["x"], negative ? ["not", "x"] : "x"],
              counterexample: [negative],
            },
          ],
        },
      ];
      const plan = ["plan/make-true", request];
      const q = s.evalSync(plan) as { cost: number; digest: string };
      expect(q.cost).toBe(negative ? 1 : 4);
      const check = ["plan/verify?", request, ["quote", q]];
      expect(s.evalSync(check)).toBe(true);
      expect(s.evalSync(["assuming", ["fact", ["set", 1]], check])).toBe(false);
      const next = createSession();
      next.evalSync(
        s.evalSync(["plan/replay", request, ["quote", q], q.digest])
      );
      expect(next.evalSync(["query", ["set", 2]])).toEqual(
        negative ? [] : [{}]
      );
      expect(s.evalSync(["query", ["set", 0]])).toEqual([]);
    },
    { arbitrary: { runs: 4 } }
  );
});
it.prop(
  "proves the refinement protocol and exposes elimination of a feasible assignment",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })) },
  ({ n }) => {
    const report = createSession().evalSync(model);
    expect(report).toMatchObject({
      inductive: true,
      bounded: true,
      fair: true,
      refinement: true,
      counterexample: {
        proved: false,
        depth: 1,
        trace: [
          { remaining: 1, valid: 1 },
          { remaining: 0, valid: 1 },
        ],
      },
      witness: true,
      removedValid: false,
      erased: false,
      approved: 4,
      early: null,
      afterUnknown: null,
      afterChange: null,
      worlds: 6,
      min: 0,
      max: 2047,
      boundsValid: true,
    });
    const s = createSession();
    expect(
      s.evalSync([
        ...model.slice(0, 4),
        ["learn", { remaining: n + 5, valid: n }, { remaining: n, valid: n }],
      ])
    ).toBe(true);
    expect(
      s.evalSync([
        ...model.slice(0, 4),
        [
          "learn",
          { remaining: n + 5, valid: n },
          { remaining: n - 1, valid: n },
        ],
      ])
    ).toBe(false);
  },
  { arbitrary: { runs: 3 } }
);
it.effect.prop(
  "fails closed for unknown, unchecked incumbents, missing evidence and empty acceptance criteria",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 3 })) },
  ({ n }) =>
    Effect.promise(async () => {
      const p = problem(n);
      const unknown: Requirement = {
        ...need(0),
        inspect: () => ({
          verdict: "unknown",
          evidence: { reason: "timeout" },
        }),
      };
      const q = await realizeChange(p, [unknown]);
      expect(q.status).toBe("incomplete");
      expect(q.cost).toBeNull();
      expect(q.refinement.previous[0]?.checks[0]?.verdict).toBe("unknown");
      expect(await verifyRealization(p, [unknown], q)).toBe(true);
      await expect(
        approveRealization(p, [unknown], q, q.digest)
      ).rejects.toThrow();
      await expect(realizeChange(p, [])).rejects.toThrow();
      for (const invalid of ["", "   "]) {
        await expect(
          realizeChange(p, [{ ...need(0), name: invalid }])
        ).rejects.toThrow();
        await expect(
          realizeChange(p, [{ ...need(0), version: invalid }])
        ).rejects.toThrow();
      }
      await expect(realizeChange(p, [need(0), need(0)])).rejects.toThrow();
      await expect(realizeChange(p, [need(n)])).rejects.toThrow();
      for (const evidence of [{}, { x: 1 }]) {
        await expect(
          realizeChange(p, [
            { ...unknown, inspect: () => ({ verdict: "pass", evidence }) },
          ])
        ).rejects.toThrow();
      }
      const no: Requirement = {
        ...need(0),
        inspect: (r) => ({
          verdict: r(0) ? "fail" : "pass",
          evidence: { why: "contradiction" },
        }),
      };
      const rejected = await realizeChange(p, [no]);
      expect(rejected.status).toBe("impossible");
      expect(await verifyRealization(p, [no], rejected)).toBe(true);
      const s = createSession();
      s.evalSync(p.program);
      const { program: _, revision: __, ...fields } = p;
      expect(() =>
        s.evalSync([
          "plan/make-true",
          [
            "quote",
            {
              ...fields,
              requirements: [
                {
                  name: "vacuous",
                  uses: [0],
                  predicate: ["lambda", ["x"], true],
                  counterexample: [false],
                },
              ],
            },
          ],
        ])
      ).toThrow();
    }),
  { arbitrary: { runs: 2 } }
);
it.effect.prop(
  "reuses positive evidence only on equal reads and checks raw traces after digest forgery",
  { x: Schema.Boolean },
  ({ x }) =>
    Effect.promise(async () => {
      const p = problem(5);
      let calls = 0;
      const first: Requirement = {
        name: "stable",
        version: "a",
        inspect: (r) => {
          calls++;
          return { verdict: r(0) ? "pass" : "fail", evidence: { stable: x } };
        },
      };
      const rules = [first, need(2)];
      const proposal = await realizeChange(p, rules);
      expect(calls).toBe(1);
      expect(await verifyRealization(p, rules, proposal)).toBe(true);
      expect(calls).toBe(3);
      const refinement = structuredClone(proposal.refinement);
      Reflect.set(refinement.previous[0]?.checks[1] ?? {}, "reads", [
        [1, false],
      ]);
      const forged = {
        ...proposal,
        refinement,
        digest: digest([refinement.abstractDigest, refinement]),
      };
      expect(await verifyRealization(p, rules, forged)).toBe(false);
      expect(
        await verifyRealization(
          p,
          [first, { ...need(2), version: "two" }],
          proposal
        )
      ).toBe(false);
      const changed = { ...p };
      const pending = approveRealization(
        changed,
        rules,
        proposal,
        proposal.digest
      );
      changed.revision = "changed";
      await expect(pending).rejects.toThrow();
    }),
  { arbitrary: { runs: 2 } }
);

it.effect.prop(
  "reports each signed observation like a fresh query on every prefix",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })) },
  ({ n }) =>
    Effect.promise(async () => {
      const p = problem(n + 1);
      const input = { ...p, goal: ["and", ["set", 0], ["set", n]] as const };
      const q = await realizeChange(input, [need(n)]);
      const session = createSession();
      session.evalSync(p.program);
      const observed = () =>
        p.observe?.map(
          (a) => (session.evalSync(["query", a]) as unknown[]).length > 0
        );
      expect(q.witness?.initial).toEqual(observed());
      expect(q.witness?.steps).toHaveLength(2);
      for (const step of q.witness?.steps ?? []) {
        session.evalSync(step.action.edit);
        expect(step.observed).toEqual(observed());
      }
    }),
  { arbitrary: { runs: 4 } }
);

it.effect.prop(
  "rechecks the revision after the last inspection promise settles",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })) },
  ({ n }) =>
    Effect.promise(async () => {
      const input = problem(n);
      const rules = [need(0)];
      const q = await realizeChange(input, rules);
      const current = { ...input };
      const approval = approveRealization(current, rules, q, q.digest);
      const verification = verifyRealization(current, rules, q);
      const search = realizeChange(current, rules);
      queueMicrotask(() => {
        current.revision = "stale";
      });
      const [a, v, s] = await Promise.allSettled([
        approval,
        verification,
        search,
      ]);
      expect(a.status).toBe("rejected");
      expect(v).toEqual({ status: "fulfilled", value: false });
      expect(s.status).toBe("rejected");
    }),
  { arbitrary: { runs: 3 } }
);
