import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createSession, evalLionSync } from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { chooseFinding } from "../improvement.ts";
import {
  approveChange,
  type ChangeProposal,
  lionImportProblem,
  type MakeTrueProblem,
  makeTrue,
  planHole,
  startFactoryStudioServer,
  verifyChange,
} from "../index.ts";

const read = (path: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, path), "utf8"));
const deploy = read("../lion/deployment.json") as MakeTrueProblem;
const price = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
);
const flags = { a: Schema.Boolean, b: Schema.Boolean };
const small = { arbitrary: { runs: 4 } };
const solve = (p: MakeTrueProblem) => {
  const q = makeTrue(p);
  expect(verifyChange(p, JSON.parse(JSON.stringify(q)))).toBe(true);
  return q;
};
describe("Bounded change synthesis", () => {
  it.prop(
    "selects the cheapest valid order against an exhaustive permutation oracle",
    { direct: price, x: price, y: price, ...flags },
    ({ direct, x, y, a, b }) => {
      const actions = [
        { id: "skip", cost: direct, edit: ["fact", ["done", 1]] as const },
        { id: "key", cost: x, edit: ["fact", ["key", 1]] as const },
        { id: "open", cost: y, edit: ["fact", ["open", 1]] as const },
      ];
      if (a) {
        actions.reverse();
      }
      if (b) {
        actions.splice(
          actions.findIndex((c) => c.id === "skip"),
          1
        );
      }
      const p: MakeTrueProblem = {
        program: [
          "begin",
          ...["done", "open", "key", "unsafe", "goal"].map((n) => [
            "relation",
            n,
            ["id"],
          ]),
          ["rule", ["unsafe", 1], ["open", 1], ["not", ["key", 1]]],
          ["rule", ["goal", 1], ["done", 1]],
          ["rule", ["goal", 1], ["open", 1]],
        ],
        revision: "one",
        actions,
        goal: ["goal", 1],
        preserve: [{ atom: ["unsafe", 1], holds: false }],
        budget: 30,
      };
      const valid: { ids: string[]; cost: number }[] = [];
      const visit = (ids: string[], cost: number) => {
        if (ids.includes("open") && !ids.includes("key")) {
          return;
        }
        if (ids.includes("skip") || ids.includes("open")) {
          valid.push({ ids, cost });
          return;
        }
        for (const c of actions) {
          if (!ids.includes(c.id)) {
            visit([...ids, c.id], cost + c.cost);
          }
        }
      };
      visit([], 0);
      const best = valid.sort((l, r) => l.cost - r.cost)[0];
      const q = solve(p);
      expect(q.status).toBe("optimal");
      expect(q.cost).toBe(best?.cost);
      expect(q.witness?.steps.map((s) => s.action.id)).toEqual(best?.ids);
      expect(q.coverage?.valid).toBe(true);
      expect(q.coverage?.obligations).toBeGreaterThan(0);
      expect(q).toEqual(makeTrue(p));
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "requires every intermediate state to preserve access and returns only a new isolated snapshot",
    { x: price, y: price },
    ({ x, y }) => {
      const db = createSession();
      db.evalSync(deploy.program);
      const program = db.snapshot() as unknown[];
      const p = {
        ...deploy,
        program,
        actions: deploy.actions.map((c, i) => ({
          ...c,
          cost: i === 0 ? x : y,
        })),
      };
      const q = solve(p);
      expect(q.cost).toBe(x + y);
      expect(q.witness?.steps.map((s) => s.action.id)).toEqual([
        "Assign release role",
        "Lift suspension",
      ]);
      expect(q.witness?.initialProofs).toHaveLength(3);
      expect(q.witness?.steps[0]?.invariants).toHaveLength(3);
      expect(q.witness?.steps[0]?.observed).toEqual([
        true,
        true,
        false,
        false,
        true,
        true,
      ]);
      expect(q.witness?.steps[1]?.observed).toEqual([
        false,
        true,
        true,
        false,
        true,
        true,
      ]);
      expect(q.visits).toContainEqual({
        path: [0],
        state: "blocked",
        failed: 0,
      });
      const after = approveChange(p, q, q.digest) as unknown[];
      expect(evalLionSync([...after, ["query", deploy.goal]])).toEqual([{}]);
      expect(
        evalLionSync([...after, ["query", ["can", "bo", "publish"]]])
      ).toEqual([]);
      expect(db.snapshot()).toEqual(program);
      expect(JSON.stringify(after)).not.toContain("make_true_observation");
      db.evalSync(["retract", ["suspended", "bo"]]);
      expect(
        verifyChange({ ...p, program: db.snapshot() as unknown[] }, q)
      ).toBe(false);
    },
    small
  );

  it.prop(
    "distinguishes exhaustion, contradiction and an already true goal",
    flags,
    ({ a, b }) => {
      const p = { ...deploy, budget: a ? 4 : 0 };
      const q = solve(p);
      expect(q.status).toBe("incomplete");
      expect(q.cost).toBe(a ? 2 : null);
      expect(q.visits).toHaveLength(p.budget);
      expect(q.coverage).toBeNull();
      expect(() => approveChange(p, q, q.digest)).toThrow();
      const impossible = {
        ...deploy,
        actions: deploy.actions.slice(0, b ? 1 : 0),
      };
      const f = solve(impossible);
      expect(f.status).toBe("impossible");
      expect(f.witness).toBeNull();
      expect(f.coverage?.obligations).toBe(b ? 2 : 1);
      expect(() => approveChange(impossible, f, f.digest)).toThrow();
      const initial = solve({
        ...deploy,
        budget: 1,
        goal: ["can", "ana", "publish"],
      });
      expect(initial.cost).toBe(0);
      expect(initial.visits).toHaveLength(1);
      expect(initial.witness?.steps).toEqual([]);
    },
    small
  );

  it.prop(
    "rejects reordered, incomplete, stale or falsely priced evidence and unknown options",
    flags,
    ({ a, b }) => {
      const q = solve(deploy);
      for (const forged of [
        { ...q, visits: q.visits.slice(0, -1) },
        { ...q, visits: [...q.visits].reverse() },
        { ...q, cost: a ? 1 : 0 },
        { ...q, coverage: null },
        { ...q, witness: null },
        { ...q, digest: "new" },
        { ...q, ignore: true },
      ]) {
        expect(verifyChange(deploy, forged)).toBe(false);
        expect(() => approveChange(deploy, forged, forged.digest)).toThrow();
      }
      for (const current of [
        { ...deploy, revision: b ? "filtered" : "merged" },
        { ...deploy, actions: deploy.actions.slice(1) },
        { ...deploy, budget: 35 },
        { ...deploy, observe: [] },
        {
          ...deploy,
          program: [...deploy.program, ["fact", ["suspended", "new"]]],
        },
      ]) {
        expect(verifyChange(current, q)).toBe(false);
        expect(() => approveChange(current, q, q.digest)).toThrow();
      }
      expect(() => approveChange(deploy, q, "wrong")).toThrow();
    },
    small
  );
  it.prop(
    "fails closed on illegal actions, costs, fields and initial states",
    flags,
    ({ a, b }) => {
      const c = deploy.actions[0];
      if (!c) {
        throw new Error("No action");
      }
      for (const params of [
        { actions: [{ ...c, cost: a ? 0 : -1 }] },
        { actions: [{ ...c, cost: b ? 1.5 : Number.MAX_SAFE_INTEGER + 1 }] },
        { actions: [c, c] },
        { actions: [{ ...c, edit: ["rule", ["can", "a", "b"]] }] },
        { actions: [{ ...c, edit: ["fact", ["suspended", "?u"]] }] },
        { budget: 2049 },
        { budget: -1 },
        { mode: "relaxed" },
        {
          program: [
            ...deploy.program,
            ["rule", ["make_true_observation", 0], ["suspended", "bo"]],
          ],
        },
        { preserve: [{ atom: deploy.goal, holds: true }] },
      ]) {
        expect(() =>
          makeTrue({ ...deploy, ...params } as MakeTrueProblem)
        ).toThrow();
      }
      expect(verifyChange(deploy, {} as ChangeProposal)).toBe(false);
    },
    small
  );

  it.prop(
    "substitutes typed literals and executes all examples before offering a program",
    { x: price },
    ({ x }) => {
      const problem = {
        expression: [
          "lambda",
          ["n"],
          ["number/add", "n", ["func/hole", "offset", "number"]],
        ],
        candidates: [
          { value: x + 1, cost: 1 },
          { value: x, cost: 2 },
        ],
        cases: [
          { args: [1], expected: 1 + x },
          { args: [-x], expected: 0 },
        ],
        budget: 3,
      };
      const q = planHole(problem);
      expect(q.proposal.cost).toBe(2);
      expect(evalLionSync([q.filled, 42])).toBe(42 + x);
      expect(
        planHole({
          ...problem,
          cases: [...problem.cases, { args: [0], expected: -1 }],
        }).filled
      ).toBeNull();
      expect(planHole({ ...problem, budget: 1 }).filled).toBeNull();
      expect(() => planHole({ ...problem, cases: [] })).toThrow();
      expect(() =>
        planHole({ ...problem, candidates: [{ value: "1", cost: 1 }] })
      ).toThrow();
    },
    small
  );

  it.prop(
    "breaks a Lion core component cycle only while preserving required reachability",
    flags,
    ({ a, b }) => {
      const f = (dir: string, n: number) => `packages/core/src/${dir}/${n}.ts`;
      const edges = [
        [f("errors", 1), f("logic", 1)],
        [f("logic", 1), f("errors", 1)],
        [f("logic", 2), f("errors", 1)],
      ] as const;
      const cut = ["errors", "logic"] as const;
      const keep = ["logic", "errors"] as const;
      const input = {
        edges,
        components: ["logic", "errors"],
        removable: a ? [keep, cut] : [cut, keep],
        retain: b ? [keep] : [cut],
        budget: 5,
      };
      const p = lionImportProblem(input);
      const q = solve(p);
      expect(q.cost).toBe(b ? 1 : 2);
      expect(q.witness?.steps[0]?.action.edit[1]).toEqual([
        "imports",
        ...(b ? cut : keep),
      ]);
      expect(
        solve(lionImportProblem({ ...input, retain: [keep, cut] })).status
      ).toBe("impossible");
    },
    small
  );

  it.effect.prop(
    "a lower-cost reservation in a later batch wins without dropping any eligible finding",
    { last: Schema.Boolean },
    ({ last }) =>
      Effect.promise(async () => {
        const rows = Array.from({ length: 49 }, (_, i) => ({
          priority: last && i === 48 ? 0 : 1,
          findingKey: String(i),
          blocked: false,
          dependencies: [],
        }));
        const winner = await chooseFinding(rows, 0, 1);
        expect(winner?.id).toBe(last ? 48 : 0);
        expect(winner?.plan.eligible).toBe(49);
        expect(winner?.plan.batches).toHaveLength(2);
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "checks safety, bounded traces, fair completion, refinement and an injected approval bypass",
    flags,
    ({ a }) => {
      const model = read("../lion/plan-model.json");
      const result = evalLionSync(model);
      expect(result).toMatchObject({
        invariant: true,
        bounded: true,
        boundedValid: true,
        fairProgress: true,
        refines: true,
        liveValid: true,
        refinementValid: true,
        safetyValid: true,
        bug: {
          proved: false,
          depth: 2,
          trace: [
            { phase: 0, verified: 0 },
            { phase: 1, verified: 0 },
            { phase: 4, verified: 0 },
          ],
        },
      });
      const changed = { ...deploy, budget: a ? 0 : 4 };
      const q = makeTrue(changed);
      expect(() => approveChange(changed, q, q.digest)).toThrow();
    },
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "Studio binds approval to the exact preview and accepts no code from the browser",
    flags,
    ({ a }) =>
      Effect.promise(async () => {
        const runtimeDir = mkdtempSync(join(tmpdir(), "lion-plan-"));
        const server = await startFactoryStudioServer({
          factoryDir: join(import.meta.dirname, "../../../../factory"),
          port: 0,
          autoResume: false,
          enableScheduler: false,
          autonomyMode: "manual",
          runtimeDir,
        });
        try {
          const url = `${server.url}/plan/`;
          const html = await (await fetch(url)).text();
          const hash = html.match(/data-digest="([a-f0-9]{64})"/)?.[1];
          expect(hash).toBe(makeTrue(deploy).digest);
          const post = (query: string, approval: string) =>
            fetch(url + query, {
              method: "POST",
              headers: { "X-Lion-Approval": approval, "X-Lion-Ops": "1" },
            });
          expect((await post("", hash ?? "")).status).toBe(200);
          expect(
            (await post(a ? "?budget=4" : "?cost0=2", hash ?? "")).status
          ).toBe(409);
          expect((await post("", "unknown")).status).toBe(409);
          expect((await fetch(`${url}?program=invalid`)).status).toBe(400);
          expect((await fetch(`${url}?budget=3&budget=4`)).status).toBe(400);
          expect(await (await fetch(`${url}?budget=4`)).text()).not.toContain(
            'id="approve"'
          );
        } finally {
          await server.close();
          rmSync(runtimeDir, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
