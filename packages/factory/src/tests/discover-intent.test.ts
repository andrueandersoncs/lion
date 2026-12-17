import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  answerIntent,
  assembleStagePrompt,
  discoverIntent,
  openIntentDatabase,
} from "../index.ts";
import deployment from "../lion/deployment.json";
import model from "../lion/discovery-model.json";
import {
  type Atom,
  approveChange,
  type MakeTrueProblem,
  verifyChange,
} from "../lion-planner.ts";
import {
  assumeOnDb,
  createFactorySession,
  evalLionSync,
  queryDb,
} from "../lion-runtime.ts";

const small = { arbitrary: { runs: 4 } };
const price = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }))
);
const base = deployment as unknown as MakeTrueProblem;
const future: Atom = ["future_permission", "contractor", "deploy"];
const scope = "deployment";
const person = "new-hire";
const event = ["fact", "member", ["quote", person], ["quote", "contractor"]];
const permission = ["can", ["quote", person], ["quote", "deploy"]];
const session = {
  sessionId: "review",
  sourceTool: "codex",
  startedAt: "2026-12-13T00:00:00Z",
  cwd: ".",
  gitBranch: "main",
  sourcePath: "test.jsonl",
} as const;
const reply = (id: string, holds: boolean) => ({
  id,
  holds,
  session,
  locator: "turn-2",
  excerpt: holds ? "Grant the role." : "Just this person.",
});
const scenario = (reverse: boolean, cost = 1): MakeTrueProblem => {
  const actions = [
    ...base.actions,
    {
      id: "Grant role",
      cost,
      edit: ["fact", ["grants", "contractor", "deploy"]] as const,
    },
  ];
  return {
    ...base,
    program: [
      ...base.program,
      ["fact", "member", ["quote", "bo"], ["quote", "contractor"]],
      ["rel", "future_permission", ["quote", ["any", "any"]]],
      [
        "rule",
        "r_future_perm",
        ["future_permission", ["quote", "contractor"], ["quote", "deploy"]],
        ["grants", ["quote", "contractor"], ["quote", "deploy"]],
      ],
    ],
    observe: [["can", "bo", "deploy"], future, ["member", "bo", "release"]],
    actions: reverse ? actions.reverse() : actions,
  };
};
describe("Intent discovery", () => {
  it.effect.prop(
    "the first distinct outcome has two independently verified witnesses and survives both choices across sessions",
    { reverse: Schema.Boolean, holds: Schema.Boolean },
    ({ reverse, holds }) =>
      Effect.promise(async () => {
        const db = await openIntentDatabase();
        const p = scenario(reverse);
        const r = await discoverIntent(db, scope, p);
        if (r.status !== "question") {
          throw new Error(r.status);
        }
        expect(r.question.atom).toEqual(future);
        expect(r.question.first).toBe(reverse);
        expect(r.question.alternative).toBe(!reverse);
        for (const [plan, expected] of [
          [r.first, reverse],
          [r.alternative, !reverse],
        ] as const) {
          const { problem, proposal } = plan;
          expect(problem.actions).toEqual(p.actions);
          expect(proposal.cost).toBe(2);
          expect(verifyChange(problem, proposal)).toBe(true);
          const view = createFactorySession();
          view.evalSync(approveChange(problem, proposal, proposal.digest));
          expect(
            assumeOnDb(view.database, [event], ["query", permission])
          ).toEqual(expected ? [{}] : []);
          expect(
            queryDb(view.database, ["member", ["quote", person], "?role"])
          ).toEqual([]);
        }
        const id = await answerIntent(
          db,
          scope,
          p,
          reply(r.question.id, holds)
        );
        expect((await db.verify()).ok).toBe(true);
        const dir = mkdtempSync(join(tmpdir(), "lion-intent-"));
        try {
          const path = join(dir, "intent.json");
          db.saveToFile(path);
          const fresh = await openIntentDatabase(path);
          const next = {
            ...scenario(!holds),
            revision: "next",
            observe: [["can", "bo", "deploy"]] as const,
          };
          const result = await discoverIntent(fresh, scope, next);
          expect(result.status).toBe("settled");
          const { problem, proposal } = result.first;
          expect(verifyChange(problem, proposal)).toBe(true);
          expect(verifyChange(next, proposal)).toBe(false);
          expect(proposal.witness?.steps.map((s) => s.action.id)).toContain(
            holds ? "Grant role" : "Assign release role"
          );
          expect((await discoverIntent(fresh, "unrelated", p)).status).toBe(
            "question"
          );
          await fresh.disableIntent(id);
          const again = await discoverIntent(fresh, scope, p);
          if (again.status !== "question") {
            throw new Error(again.status);
          }
          expect(again.question.id).not.toBe(r.question.id);
          await expect(
            answerIntent(fresh, scope, p, reply(r.question.id, holds))
          ).rejects.toThrow();
          const newId = await answerIntent(
            fresh,
            scope,
            p,
            reply(again.question.id, holds)
          );
          expect(newId).not.toBe(id);
          expect((await discoverIntent(fresh, scope, p)).status).toBe(
            "settled"
          );
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    small
  );
  it.effect.prop(
    "matches a two-choice oracle for cost, incomplete search, infeasibility and observational equivalence",
    { a: price, b: price },
    ({ a, b }) =>
      Effect.promise(async () => {
        const db = await openIntentDatabase();
        const p: MakeTrueProblem = {
          revision: "r",
          program: [
            "begin",
            ["rel", "pick", ["quote", ["any"]]],
            ["rel", "done", ["quote", ["any"]]],
            ["rule", "r_done", ["done", 1], ["pick", "?_"]],
          ],
          goal: ["done", 1],
          preserve: [],
          budget: 5,
          observe: [["pick", 0]],
          actions: [a, b].map((cost, i) => ({
            cost,
            id: String(i),
            edit: ["fact", ["pick", i]] as const,
          })),
        };
        const run = (change: Partial<MakeTrueProblem>) =>
          discoverIntent(db, scope, { ...p, ...change });
        expect((await run({})).status).toBe(a === b ? "question" : "settled");
        expect((await run({ observe: [["done", 1]] })).status).toBe("settled");
        expect((await run({ actions: [] })).status).toBe("impossible");
        expect((await run({ budget: 0 })).status).toBe("incomplete");
        const cut = await run({
          budget: 2,
          actions: p.actions.map((x) => ({ ...x, cost: a })),
        });
        expect(cut.first.proposal.status).toBe("optimal");
        expect(cut.status).toBe("incomplete");
        await expect(run({ observe: [] })).rejects.toThrow();
      }),
    { arbitrary: { runs: 12 } }
  );
  it.effect.prop(
    "rejects answers after the basis changes, before an explicit choice, or with unsafe evidence",
    { reverse: Schema.Boolean },
    ({ reverse }) =>
      Effect.promise(async () => {
        const db = await openIntentDatabase();
        const p = scenario(reverse);
        const r = await discoverIntent(db, scope, p);
        if (r.status !== "question") {
          throw new Error(r.status);
        }
        const answer = reply(r.question.id, false);
        const rev = db.database.revision;
        await expect(
          answerIntent(db, scope, { ...p, revision: "other" }, answer)
        ).rejects.toThrow();
        await expect(
          answerIntent(db, "elsewhere", p, answer)
        ).rejects.toThrow();
        await expect(
          answerIntent(db, scope, p, { ...answer, excerpt: " " })
        ).rejects.toThrow();
        await expect(
          answerIntent(db, scope, p, { ...answer, excerpt: "Bearer test" })
        ).rejects.toThrow();
        await expect(
          answerIntent(db, scope, p, {
            ...answer,
            holds: "false" as unknown as boolean,
          })
        ).rejects.toThrow();
        expect(db.database.revision).toBe(rev);
        await answerIntent(db, scope, p, answer);
        await expect(answerIntent(db, scope, p, answer)).rejects.toThrow();
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "refines independently observable choices one answer at a time",
    { x: Schema.Boolean, y: Schema.Boolean },
    ({ x, y }) =>
      Effect.promise(async () => {
        const db = await openIntentDatabase();
        const observed: Atom[] = [
          ["flag", "x"],
          ["flag", "y"],
        ];
        const p: MakeTrueProblem = {
          revision: "multi",
          budget: 65,
          preserve: [],
          goal: ["done", 1],
          observe: observed,
          program: [
            "begin",
            ["rel", "pick", ["quote", ["any", "any"]]],
            ["rel", "done", ["quote", ["any"]]],
            ["rel", "flag", ["quote", ["any"]]],
            ["rule", "r_done", ["done", 1], ["pick", "?_", "?_"]],
            ["rule", "r_fx", ["flag", ["quote", "x"]], ["pick", true, "?_"]],
            ["rule", "r_fy", ["flag", ["quote", "y"]], ["pick", "?_", true]],
          ],
          actions: [0, 1, 2, 3].map((n) => ({
            id: String(n),
            cost: 1,
            edit: ["fact", ["pick", n % 2 === 1, n >= 2]],
          })),
        };
        for (const [i, holds] of [x, y].entries()) {
          const q = await discoverIntent(db, scope, p);
          if (q.status !== "question") {
            throw new Error(q.status);
          }
          expect(q.question.atom).toEqual(observed[i]);
          await answerIntent(db, scope, p, reply(q.question.id, holds));
        }
        const settled = await discoverIntent(db, scope, p);
        expect(settled.status).toBe("settled");
        expect(settled.first.proposal.witness?.steps.at(-1)?.observed).toEqual([
          x,
          y,
        ]);
      }),
    small
  );
  it.effect.prop(
    "gives the architect and clean reviewer the agent entry point",
    { review: Schema.Boolean },
    ({ review }) =>
      Effect.promise(async () => {
        const prompt = await assembleStagePrompt({
          baseSha: "aaa",
          headSha: "bbb",
          gitDiff: "diff",
          goal: "align",
          taskId: "a",
          title: "x",
          factoryDir: resolve(import.meta.dirname, "../../../../factory"),
          stage: review ? "review" : "spec",
          worker: review ? "reviewer" : "architect",
          priorOutputs: [
            { stage: "spec", worker: "architect", output: "PRIVATE-ARGUMENT" },
          ],
        });
        expect(prompt).toContain("discoverIntent");
        expect(prompt).toContain(
          "Never copy credentials or held cases into a report."
        );
        if (review) {
          expect(prompt).not.toContain("PRIVATE-ARGUMENT");
        }
      }),
    small
  );
  it.prop(
    "proves progress and blocks invalid question or answer transitions",
    { stale: Schema.Boolean },
    ({ stale }) => {
      const r = evalLionSync(model) as {
        safe: boolean;
        bounded: boolean;
        live: boolean;
        refined: boolean;
        bad: { proved: boolean };
        stale: unknown;
        unverified: unknown;
      };
      expect(r).toMatchObject({
        safe: true,
        bounded: true,
        live: true,
        refined: true,
        bad: { proved: false },
      });
      expect(stale ? r.stale : r.unverified).toBeNull();
    },
    small
  );
});
