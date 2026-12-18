import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { chooseFinding } from "../improvement.ts";
import {
  lionImportProblem,
  planHole,
  startFactoryStudioServer,
} from "../index.ts";
import {
  approveChange,
  type ChangeProposal,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "../lion-planner.ts";
import {
  createFactorySession,
  evalLionSync,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
} from "../lion-runtime.ts";
import { checkDispatch, reservation } from "../plan-dispatch.ts";
import { digest } from "../plan-world.ts";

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
    "each missing or unexpected prefix independently defeats exact coverage",
    { n: price },
    ({ n }) => {
      const claims = Array.from({ length: n }, (_, i) => `root,${i}`);
      const coverage = [
        "begin",
        ["rel", "required", ["quote", ["str"]]],
        ["rel", "visited", ["quote", ["str"]]],
        ["rel", "missing", ["quote", ["str"]]],
        [
          "rule",
          "r_miss",
          ["missing", "?p"],
          ["required", "?p"],
          ["not", ["visited", "?p"]],
        ],
        [
          "rule",
          "r_extra",
          ["missing", "?p"],
          ["visited", "?p"],
          ["not", ["required", "?p"]],
        ],
      ];
      const missing = (seen: string[]) => {
        const db = loadFactoryDb([
          ...coverage,
          ...claims.map((x) => quoteFactExpr(["required", x])),
          ...seen.map((x) => quoteFactExpr(["visited", x])),
        ]);
        return queryDb(db, ["missing", "?p"]).map((r) => r.p);
      };
      expect(missing(claims)).toEqual([]);
      for (const x of claims) {
        expect(missing(claims.filter((c) => c !== x))).toEqual([x]);
      }
      expect(missing([...claims, "unexpected"])).toEqual(["unexpected"]);
    },
    small
  );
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
            "rel",
            n,
            ["quote", ["any"]],
          ]),
          ["rule", "r_unsafe", ["unsafe", 1], ["open", 1], ["not", ["key", 1]]],
          ["rule", "r_goal1", ["goal", 1], ["done", 1]],
          ["rule", "r_goal2", ["goal", 1], ["open", 1]],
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
      const db = createFactorySession();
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
      expect(
        queryDb(loadFactoryDb(after), [
          "can",
          ["quote", "bo"],
          ["quote", "deploy"],
        ])
      ).toEqual([{}]);
      expect(
        queryDb(loadFactoryDb(after), [
          "can",
          ["quote", "bo"],
          ["quote", "publish"],
        ])
      ).toEqual([]);
      expect(db.snapshot()).toEqual(program);
      expect(JSON.stringify(after)).not.toContain("make_true_observation");
      db.evalSync(["retract", "suspended", ["quote", "bo"]]);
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
      const { digest: _, ...report } = q;
      const bad = {
        ...report,
        visits: { ...q.visits, length: q.visits.length, ignore: true },
      };
      expect(
        verifyChange(p, { ...bad, digest: digest(bad) } as ChangeProposal)
      ).toBe(false);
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
          program: [...deploy.program, ["fact", "suspended", ["quote", "new"]]],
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
        { budget: 0, program: [...deploy.program, ["rule"]] },
        { budget: 0, preserve: [{ atom: deploy.goal, holds: true }] },
        { budget: 2049 },
        { budget: -1 },
        { mode: "relaxed" },
        {
          program: [
            ...deploy.program,
            [
              "rule",
              "r_obs",
              ["make_true_observation", 0],
              ["suspended", ["quote", "bo"]],
            ],
          ],
        },
        { preserve: [{ atom: deploy.goal, holds: true }] },
      ]) {
        expect(() =>
          makeTrue({ ...deploy, ...params } as MakeTrueProblem)
        ).toThrow();
      }
      expect(verifyChange(deploy, {} as ChangeProposal)).toBe(false);
      expect(
        makeTrue({
          ...deploy,
          program: [
            ...deploy.program,
            [
              "fact",
              "suspended",
              ["quote", "before_make_true_observation_after"],
            ],
          ],
        }).cost
      ).toBe(2);
    },
    small
  );

  it.prop(
    "substitutes typed literals and executes all examples before offering a program",
    { x: price },
    ({ x }) => {
      const problem = {
        expression: ["fn", ["n"], ["+", "n", ["hole", "offset:number"]]],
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
      for (const invalid of [
        { ...problem, mode: "proof" },
        {
          ...problem,
          candidates: [],
          expression: ["fn", ["n"], ["hole", "x:unknown"]],
        },
        { ...problem, candidates: [{ value: x, cost: 1, enabled: false }] },
        { ...problem, cases: [{ args: [1], expected: x + 1, optional: true }] },
      ]) {
        expect(() => planHole(invalid)).toThrow();
      }
      Object.defineProperty(problem.cases, "every", { value: () => true });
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
      for (const bad of [
        {
          edges: [
            ...edges,
            [f("errors", 1), "packages/core/src/logic/../errors/x.ts"],
          ],
        },
        { mode: "proof" },
        { components: ["logic", "logic", "errors"] },
        { components: ["logic"] },
        { removable: [["logic", "errors", false]] },
        { retain: [["logic"]] },
        { edges: [["a", "b", 0]] },
        { retain: [["a", 0]] },
        { retain: [["a", ""]] },
        { retain: ["ab"] },
        { retain: "ab" },
        { edges: [["a", "b", "c"]] },
      ]) {
        expect(() =>
          lionImportProblem({ ...input, ...bad } as typeof input)
        ).toThrow();
      }
      const noCycle = lionImportProblem({
        ...input,
        edges: [
          [f("errors", 1), f("errors", 2)],
          [f("logic", 1), f("logic", 2)],
        ],
        retain: [],
        removable: [],
      });
      expect(solve(noCycle).cost).toBe(0);
      Object.defineProperty(input.removable, "map", { value: () => [] });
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

  it.prop(
    "binds approval to a reconstructed path even when the submitted steps shadow array methods",
    { x: price },
    ({ x }) => {
      const p: MakeTrueProblem = {
        revision: "method",
        budget: 4,
        program: [
          "begin",
          ["rel", "done", ["quote", ["any"]]],
          ["rel", "extra", ["quote", ["any"]]],
        ],
        goal: ["done", x],
        preserve: [],
        actions: [
          { id: "allowed", cost: 1, edit: ["fact", ["done", x]] },
          { id: "extra", cost: 2, edit: ["fact", ["extra", x]] },
        ],
      };
      const q = solve(p);
      Object.defineProperty(q.witness?.steps, "map", {
        value: () => [1, 0],
        enumerable: false,
      });
      const db = createFactorySession();
      db.evalSync(approveChange(p, q, q.digest));
      expect(queryDb(db.database, ["extra", x])).toEqual([]);
      expect(queryDb(db.database, ["done", x])).toEqual([{}]);
    },
    small
  );
  it.prop(
    "independent dispatch rejects missing, extraneous, unfinished or forged choices",
    { id: price },
    ({ id }) => {
      checkDispatch(undefined, []);
      checkDispatch(id, [id]);
      expect(() => checkDispatch(undefined, [id])).toThrow();
      for (const selected of [[], [id + 1], [id, id]]) {
        expect(() => checkDispatch(id, selected)).toThrow();
      }
      const p: MakeTrueProblem = {
        revision: "dispatch",
        budget: 2,
        program: ["begin", ["rel", "reserve", ["quote", ["any"]]]],
        goal: ["reserve", id],
        preserve: [],
        actions: [
          { id: "candidate", cost: 1, edit: ["fact", ["reserve", id]] },
        ],
      };
      const q = solve(p);
      expect(reservation(p, q)).toEqual({ id, cost: 1 });
      expect(() => reservation(p, { ...q, cost: 2 })).toThrow();
      const unfinished = { ...p, budget: 1 };
      expect(() => reservation(unfinished, makeTrue(unfinished))).toThrow();
      expect(() => reservation(deploy, makeTrue(deploy))).toThrow();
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
        expect(
          (await chooseFinding(rows.slice(0, 48), 0, 1))?.plan.batches
        ).toHaveLength(1);
      }),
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

  it.prop(
    "memoizes DFS states by (DB state, used action set) so a cheaper bridge consuming a needed action cannot prune a solvable suffix",
    {
      baseCost: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
      ),
    },
    ({ baseCost }) => {
      const p: MakeTrueProblem = {
        program: [
          "begin",
          ...["a", "b", "y", "z", "w", "done", "unsafe", "goal"].map((n) => [
            "rel",
            n,
            ["quote", ["any"]],
          ]),
          [
            "rule",
            "r_u_y",
            ["unsafe", 1],
            ["y", 1],
            ["not", ["z", 1]],
            ["not", ["a", 1]],
            ["not", ["b", 1]],
          ],
          [
            "rule",
            "r_u_z",
            ["unsafe", 1],
            ["z", 1],
            ["not", ["y", 1]],
            ["not", ["a", 1]],
            ["not", ["b", 1]],
          ],
          ["rule", "r_u_wy", ["unsafe", 1], ["w", 1], ["not", ["y", 1]]],
          ["rule", "r_u_wz", ["unsafe", 1], ["w", 1], ["not", ["z", 1]]],
          [
            "rule",
            "r_u_wa",
            ["unsafe", 1],
            ["w", 1],
            ["a", 1],
            ["not", ["done", 1]],
          ],
          ["rule", "r_u_wb", ["unsafe", 1], ["w", 1], ["b", 1]],
          ["rule", "r_u_dw", ["unsafe", 1], ["done", 1], ["not", ["w", 1]]],
          ["rule", "r_goal", ["goal", 1], ["done", 1], ["a", 1]],
        ],
        revision: "memo-used-set",
        actions: [
          { id: "fact_a", cost: baseCost, edit: ["fact", ["a", 1]] },
          { id: "fact_y", cost: baseCost, edit: ["fact", ["y", 1]] },
          { id: "fact_z", cost: baseCost, edit: ["fact", ["z", 1]] },
          { id: "retract_a", cost: baseCost, edit: ["retract", ["a", 1]] },
          { id: "fact_b", cost: baseCost * 2, edit: ["fact", ["b", 1]] },
          { id: "retract_b", cost: baseCost * 2, edit: ["retract", ["b", 1]] },
          { id: "fact_w", cost: baseCost, edit: ["fact", ["w", 1]] },
          { id: "fact_done", cost: baseCost, edit: ["fact", ["done", 1]] },
        ],
        goal: ["goal", 1],
        preserve: [{ atom: ["unsafe", 1], holds: false }],
        budget: 2000,
      };
      const q = solve(p);
      expect(q.status).toBe("optimal");
      expect(q.cost).toBe(baseCost * 9);
      const stepIds = q.witness?.steps.map((s) => s.action.id) ?? [];
      expect(stepIds[0]).toBe("fact_b");
      expect(stepIds.slice(-3)).toEqual(["fact_w", "fact_done", "fact_a"]);

      // Independent witness replay in verifyChange rejects tampered witness steps even with recomputed digest
      if (q.witness !== null) {
        const { digest: _, ...rest } = q;
        const forged = {
          ...rest,
          witness: { ...q.witness, steps: q.witness.steps.slice(0, 1) },
        };
        expect(
          verifyChange(p, {
            ...forged,
            digest: digest(forged),
          } as ChangeProposal)
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "lionImportProblem resolves flat v2 core files and FactoryDatabase.snapshot preserves exact rationals",
    {
      num: price,
      den: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 19 }))
      ),
    },
    ({ num, den }) => {
      const importProb = lionImportProblem({
        budget: 20,
        components: ["rational", "value", "eval"],
        edges: [
          ["packages/core/src/rational.ts", "packages/core/src/eval.ts"],
          ["packages/core/src/value.ts", "packages/core/src/rational.ts"],
          ["packages/core/src/eval.ts", "packages/core/src/value.ts"],
        ],
        removable: [["rational", "eval"]],
        retain: [["value", "rational"]],
      });
      expect(importProb.actions.length).toBe(1);
      const importSol = solve(importProb);
      expect(importSol.status).toBe("optimal");

      const db = createFactorySession();
      db.evalSync([
        "begin",
        ["rel", "ratio", ["quote", ["str", "rat"]]],
        ["fact", "ratio", ["quote", "r"], ["rat", num, den]],
      ]);
      const snap = db.snapshot();
      const reloaded = loadFactoryDb(snap);
      const exactEq = evalLionSync(
        [
          "=",
          [
            "get",
            ["nth", ["query", ["ratio", ["quote", "r"], "?v"]], 0],
            ["quote", "?v"],
          ],
          ["rat", num, den],
        ],
        { database: reloaded }
      );
      expect(exactEq).toBe(true);
    },
    small
  );
});
