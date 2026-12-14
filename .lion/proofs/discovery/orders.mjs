// Replay both simulated answers on isolated databases for all edit orders.
import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import {
  approveChange,
  createSession,
  verifyChange,
} from "../../../packages/core/dist/index.mjs";
import {
  answerIntent,
  discoverIntent,
  openIntentDatabase,
} from "../../../packages/factory/dist/index.mjs";
import base from "../../../packages/factory/src/lion/deployment.json";

const grant = {
  cost: 1,
  id: "Grant role",
  edit: ["fact", ["grants", "contractor", "deploy"]],
};
const atom = ["future_permission", "contractor", "deploy"];
const program = [
  ...base.program,
  ["fact", ["member", "bo", "contractor"]],
  ["relation", "future_permission", ["role", "action"]],
  [
    "rule",
    atom,
    [
      "assuming",
      ["fact", ["member", "new-hire", "contractor"]],
      ["can", "new-hire", "deploy"],
    ],
  ],
];
const perms = (a) =>
  a.length
    ? a.flatMap((x, i) =>
        perms(a.filter((_, j) => i !== j)).map((t) => [x, ...t])
      )
    : [[]];
const orders = perms([...base.actions, grant]);
const scope = "deployment";
const counts = {
  questions: 0,
  roleFirst: 0,
  individualFirst: 0,
  staleRejected: 0,
  individualMira: 0,
  inheritedMira: 0,
};
const session = {
  sessionId: "sample",
  sourceTool: "factory",
  startedAt: "2026-12-13T00:00:00Z",
  sourcePath: "orders.mjs",
  cwd: ".",
  gitBranch: "sample",
};
for (const actions of orders) {
  const p = { ...base, program, actions, observe: [atom] };
  const pair = await discoverIntent(await openIntentDatabase(), scope, p);
  strictEqual(pair.status, "question");
  for (const plan of [pair.first, pair.alternative]) {
    strictEqual(plan.proposal.cost, 2);
    ok(verifyChange(plan.problem, plan.proposal));
  }
  counts.questions++;
  counts[pair.question.first ? "roleFirst" : "individualFirst"]++;
  for (const holds of [false, true]) {
    const db = await openIntentDatabase();
    const answer = {
      id: pair.question.id,
      session,
      holds,
      locator: "simulation",
      excerpt: holds ? "All contractors." : "Bo only.",
    };
    await answerIntent(db, scope, p, answer);
    await rejects(answerIntent(db, scope, p, answer), /Stale/);
    counts.staleRejected++;
    const next = await discoverIntent(db, scope, {
      ...p,
      actions: actions.toReversed(),
      revision: "after-answer",
    });
    strictEqual(next.status, "settled");
    const { problem, proposal } = next.first;
    strictEqual(proposal.cost, 2);
    ok(!verifyChange(problem, pair.first.proposal));
    const snapshot = approveChange(problem, proposal, proposal.digest);
    const goal = ["can", "mira", "deploy"];
    const join = [...snapshot, ["fact", ["member", "mira", "contractor"]]];
    const view = createSession();
    view.evalSync(join);
    strictEqual(view.evalSync(["query", goal]).length > 0, holds);
    const later = await discoverIntent(db, scope, {
      ...p,
      program: join,
      revision: "mira",
      goal,
      actions: [
        grant,
        {
          id: "Assign Mira",
          cost: 1,
          edit: ["fact", ["member", "mira", "release"]],
        },
      ],
      preserve: [
        ...base.preserve,
        { atom: base.goal, holds: true },
        { atom: ["can", "mira", "publish"], holds: false },
      ],
      protect: [{ relation: "can", except: [goal] }],
    });
    strictEqual(later.status, "settled");
    strictEqual(later.first.proposal.cost, holds ? 0 : 1);
    deepStrictEqual(
      later.first.proposal.witness.steps.map((s) => s.action.id),
      holds ? [] : ["Assign Mira"]
    );
    counts[holds ? "inheritedMira" : "individualMira"]++;
  }
}
deepStrictEqual(counts, {
  questions: 24,
  roleFirst: 12,
  individualFirst: 12,
  staleRejected: 48,
  individualMira: 24,
  inheritedMira: 24,
});
console.log(JSON.stringify(counts));
