// The source is a pinned Git object. Never write to either working copy.
import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyChange } from "../../../packages/core/dist/index.mjs";
import {
  answerIntent,
  discoverIntent,
  extractIntentsFromJsonl,
  openIntentDatabase,
} from "../../../packages/factory/dist/index.mjs";

const pin = "6981499b34a90f967e8a13509b6a7f534853d2d2";
const temp = mkdtempSync(join(tmpdir(), "lion-trial-"));
const snapshot = join(temp, "intent.json");
const gitFile = (path) => execFileSync("git", ["show", `${pin}:${path}`]);
writeFileSync(snapshot, gitFile("factory/intent/intent-db.json"));
const snapshotDb = await openIntentDatabase(snapshot);
rmSync(temp, { recursive: true, force: true });
const active = await snapshotDb.queryIntents([
  "active_intent",
  "?_",
  "?topic",
  "?_",
  "?_",
  "?_",
  "?_",
]);
ok(active.some((r) => r.topic === "factory-acp-providers"));
const sessions = await snapshotDb.queryIntents([
  "agent_session",
  "?sessionId",
  "?sourceTool",
  "?startedAt",
  "?cwd",
  "?gitBranch",
  "?sourcePath",
]);
const blank = sessions.filter((s) => s.gitBranch === "");
strictEqual(blank.length, 1);
strictEqual(blank[0].sourceTool, "codex");
const time = "2026-12-13T00:00:00Z";
const { session } = extractIntentsFromJsonl(
  "codex",
  "simulation",
  "trial.jsonl",
  JSON.stringify({
    type: "session_meta",
    payload: { timestamp: time, cwd: "lion" },
  })
);
strictEqual(session.gitBranch, blank[0].gitBranch);
const domain = "intent-discovery/evidence";
const condition = ["accept", "no-branch"];
// One policy edit per candidate. The question concerns attribution, not
// implementation effort. Both models require current, attributable answers.
// Even the candidate allowing no branch must reject ungrounded replies.
const policy = {
  revision: pin,
  program: [
    "begin",
    ["relation", "policy", ["name"]],
    ["relation", "grounded", ["reply"]],
    ["relation", "branch", ["reply"]],
    ["relation", "accept", ["reply"]],
    [
      "fact",
      ["grounded", "named"],
      ["grounded", "no-branch"],
      ["branch", "named"],
      ["branch", "stale"],
    ],
    [
      "rule",
      ["accept", "?r"],
      ["policy", "require-branch"],
      ["grounded", "?r"],
      ["branch", "?r"],
    ],
    [
      "rule",
      ["accept", "?r"],
      ["policy", "branch-optional"],
      ["grounded", "?r"],
    ],
  ],
  actions: ["require-branch", "branch-optional"].map((id) => ({
    id,
    cost: 1,
    edit: ["fact", ["policy", id]],
  })),
  goal: ["accept", "named"],
  preserve: [{ atom: ["accept", "stale"], holds: false }],
  observe: [condition],
  budget: 5,
};
const pair = await discoverIntent(snapshotDb, domain, policy);
strictEqual(pair.status, "question");
deepStrictEqual(pair.question.atom, condition);
for (const { problem, proposal } of [pair.first, pair.alternative]) {
  ok(verifyChange(problem, proposal));
  strictEqual(proposal.cost, 1);
}
const revision = snapshotDb.database.revision;
const sample = {
  id: pair.question.id,
  holds: true,
  locator: "simulation",
  excerpt: "Explicit sample for isolated validation",
  session,
};
const named = { ...sample, session: { ...session, gitBranch: "trial" } };
for (const invalid of [
  { ...named, locator: "" },
  { ...named, id: "stale" },
  { ...named, excerpt: "Bearer test" },
  { ...named, excerpt: "" },
  { ...named, session: { ...session, gitBranch: "   " } },
]) {
  await rejects(answerIntent(snapshotDb, domain, policy, invalid));
  strictEqual(snapshotDb.database.revision, revision);
}
await rejects(
  answerIntent(snapshotDb, domain, policy, sample),
  /Expected explicit answer evidence/
);
strictEqual(snapshotDb.database.revision, revision);
const id = await answerIntent(snapshotDb, domain, policy, named);
ok(id.length > 0);
strictEqual(
  (await discoverIntent(snapshotDb, domain, policy)).status,
  "settled"
);
console.log(
  JSON.stringify({
    pin,
    active: active.length,
    sessions: sessions.length,
    branchless: blank.length,
    importedBranch: session.gitBranch,
    acceptedWithoutBranch: false,
    acceptedWithBranch: true,
    invalidRejected: 5,
    question: pair.question,
    policyEdits: [pair.first, pair.alternative].map(({ proposal }) => ({
      action: proposal.witness.steps[0].action.id,
      cost: proposal.cost,
      digest: proposal.digest,
    })),
  })
);
