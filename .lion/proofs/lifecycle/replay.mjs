// Isolated Factory acceptance exercise. One task, one review policy, simulated humans and worker.
import {
  strictEqual as eq,
  ok,
  rejects,
  deepStrictEqual as same,
} from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evalLion, openJournal, safeStdlib } from "@lionlang/core";
import { ObjectStoreJournalStore } from "@lionlang/core/logic";
import { FsObjectStore } from "@lionlang/store";
import { Effect } from "effect";
import {
  classifyChangeRisk,
  createMockHarness,
  openFactoryRuntime,
} from "../../../packages/factory/src/index.ts";
import {
  quoteFactTuple,
  readPolicies,
} from "../../../packages/factory/src/ofs-loader.ts";
import { digest } from "../../../packages/factory/src/plan-world.ts";
import {
  machineRevision,
  policyTuple,
} from "../../../packages/factory/src/runtime-trace.ts";

const root = mkdtempSync(join(tmpdir(), "factory-lifecycle-"));
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const model = (name) => read(join(import.meta.dirname, `${name}.lion.json`));
const factory = (name) => read(`packages/factory/src/lion/${name}.json`);
const run = Effect.runPromise;
const task = "research";
const head = "abc123";
const seed = {
  deliveryId: task,
  headSha: head,
  maxRetries: 3,
  sourceKind: "local",
  stage: "triage",
  taskId: task,
  worker: "triage",
};
const facts = (...tuples) => ["fact", ...tuples.map(quoteFactTuple)];
const stages = [];
const harness = createMockHarness((req) => {
  stages.push(req.stage);
  return {};
});
const start = (storeDir) => openFactoryRuntime({ storeDir, harness });
const approve = (rt) =>
  rt.approveGate(task, rt.gateFor("spec"), head, "approved");
const evalAt = (db, expr) => evalLion(expr, { database: db });
const storeDir = join(root, "guarded");

// Bootstrap a separate journal. Keep every Factory constraint and turn its output
// into candidates. Only the extra Lion program can produce a deliverable act.
async function install() {
  const machine = { maxRetries: 3, policies: readPolicies() };
  const rules = factory("reconcile-rules").slice(1);
  for (const [op, head] of rules) {
    if (op === "rule" && head[0] === "want_act") {
      head[0] = "candidate_act";
    }
  }
  const declaration = rules.find(
    ([op, name]) => op === "relation" && name === "want_act"
  );
  declaration[1] = "candidate_act";
  const journal = await run(
    openJournal(new ObjectStoreJournalStore(new FsObjectStore(storeDir)), {
      ...safeStdlib,
    })
  );
  await run(
    journal.commit([
      "begin",
      ...rules,
      ...factory("intent-rules").slice(1),
      ...model("../awareness/coverage").slice(1),
      ...model("guard").slice(1),
      facts(
        ["trace_policy", machineRevision(machine), JSON.stringify(machine)],
        ...machine.policies.map(policyTuple),
        ["subject", task, head]
      ),
    ])
  );
}
const observe = (count, protectedPath) => {
  const files = Array.from({ length: count }, (_, i) =>
    i === 0 && protectedPath
      ? "specs/new-area/new-kernel.lion.json"
      : `notes/${i}.txt`
  );
  const result = classifyChangeRisk(files, 12);
  ok(result === "high" || result === "low");
  return [
    "observed_risk",
    Number(count > 12).toString() + Number(protectedPath),
    result === "high" ? "1" : "0",
    digest(files),
  ];
};
const intent = (id, polarity) => {
  const statement =
    polarity === "must"
      ? "Adopt the observed rule"
      : "Reject the observed rule";
  return [
    [
      "intent_record",
      id,
      "simulated",
      "adopt-0111",
      "review",
      polarity,
      statement,
      "user_explicit",
      10_000,
      "simulated",
      false,
    ],
    ["intent_evidence", id, "simulated", id, statement],
  ];
};
const append = (rt, ...rows) => {
  const v = rt.journal.revision;
  return run(
    rt.journal.commit(facts(["knowledge", v + 1], ...rows), {
      expectedRevision: v,
    })
  );
};
const find = (rt, name) =>
  evalAt(rt.journal.database, ["find", "?x", [name, "?x"]]);
const evidence = (rt) =>
  evalAt(rt.journal.database, ["find", "?i", ["supported", "?_", "?i"]]);
const choices = [];
async function choice(rt, expected) {
  const count = (await find(rt, "needs_choice")).length;
  eq(count, expected);
  choices.push(count);
}
async function branch(name) {
  const path = join(root, name);
  cpSync(storeDir, path, { recursive: true });
  return await start(path);
}
const allowed = async (rt) => (await rt.previewNextActs()).map((a) => a.kind);
const blockedBranches = [];
const blocked = async (rt, reason) => {
  same(await allowed(rt), []);
  const before = stages.length;
  eq((await rt.step()).executedCount, 0);
  eq(stages.length, before);
  if (reason) {
    blockedBranches.push(reason);
  }
};
async function prepare(rt) {
  const { journal } = rt;
  const { revision, database } = journal;
  const rows = await evalAt(database, [
    "find",
    { action: "?a", version: "?v", intent: "?i" },
    ["eligible", task, head, "?a", "?v", "?i"],
  ]);
  eq(rows.length, 1);
  const { action, version, intent } = rows[0];
  const args = [task, head, action, version, intent];
  const check = await evalAt(database, [
    "begin",
    ["define", "p", ["proof/prove", quoteFactTuple(["eligible", ...args])]],
    {
      proved: ["object/get", "p", "proved"],
      valid: ["proof/valid?", ["object/get", "p", "proof"]],
      vacuous: ["object/get", "p", "vacuous", false],
      proof: ["object/get", "p", "proof"],
    },
  ]);
  ok(check.proved && check.valid && !check.vacuous);
  return () =>
    run(
      journal.commit(facts(["checked", ...args, digest(check.proof)]), {
        expectedRevision: revision,
      })
    );
}
try {
  const baseline = await start(join(root, "baseline"));
  await baseline.enqueueTask(seed);
  await baseline.step();
  await baseline.step();
  await approve(baseline);
  await baseline.step();
  same(stages, ["triage", "spec"]);
  const control = stages.splice(0);
  await install();
  let rt = await start(storeDir);
  await rt.enqueueTask(seed);
  await rt.step();
  same(stages, ["triage"]);
  await blocked(rt);
  const scope = await evalAt(
    rt.journal.database,
    model("../awareness/universe").policy
  );
  eq(scope.length, 16);
  const both = observe(13, true);
  await append(
    rt,
    ...scope.slice(1).map((id) => ["risk_scope", id]),
    observe(1, false),
    observe(1, true),
    observe(13, false)
  );
  await choice(rt, 0);
  same(await find(rt, "researched"), []);
  await append(rt, both);
  await choice(rt, 0);
  eq((await find(rt, "researched")).length, 1);
  same(await find(rt, "current_risk"), []);
  await append(rt, ["risk_scope", scope[0]]);
  await choice(rt, 1);
  same(await find(rt, "current_risk"), ["0111"]);
  await blocked(rt);
  await append(rt, ...intent("first", "must"));
  await choice(rt, 0);
  same(await evidence(rt), ["first"]);
  await blocked(rt);
  const stale = await prepare(rt);
  await append(rt, ["challenge", "both", "11"]);
  await rejects(stale, /revision/i);
  await blocked(rt);
  await append(rt, ["investigation", "both", observe(1, false)[3]]);
  same(await evidence(rt), []);
  await blocked(rt);
  await append(rt, ["investigation", "both", both[3]]);
  same(await evidence(rt), ["first"]);
  await (await prepare(rt))();
  same(await allowed(rt), ["open_gate"]);
  await rt.step();
  await blocked(rt);
  // The existing direct approval method records a response outside want_act.
  // Check the containment separately from this known gap in the command path.
  const late = await branch("late");
  await append(late, ["challenge", "before-signoff", "11"]);
  await approve(late);
  const lateApprovalRecorded = late.trace().at(-1)?.state.gateApproved;
  eq(lateApprovalRecorded, true);
  await blocked(late, "staleDirectApproval");
  await approve(rt);
  await blocked(rt);
  await (await prepare(rt))();
  same(await allowed(rt), ["dispatch_stage"]);
  const ready = rt.journal.revision;
  const unchanged = await branch("unchanged");
  await unchanged.step();
  same(stages, ["triage", "spec"]);
  const guarded = stages.splice(0);
  const challenge = await branch("challenge");
  same(await allowed(challenge), ["dispatch_stage"]);
  await append(challenge, ["challenge", "reopen", "11"]);
  same(await evidence(challenge), []);
  await blocked(challenge, "challenge");
  await append(challenge, ["investigation", "reopen", both[3]]);
  same(await evidence(challenge), ["first"]);
  await blocked(challenge, "resolvedWithPriorSignoff");
  // A new proof cannot silently reuse the old gate once its basis changed.
  same(
    await evalAt(challenge.journal.database, [
      "find",
      "?a",
      ["eligible", task, head, "?a", "?_", "?_"],
    ]),
    []
  );
  const conflict = await branch("conflict");
  await append(conflict, ...intent("contradiction", "must_not"));
  same(await evidence(conflict), []);
  await blocked(conflict, "conflict");
  const growth = await branch("growth");
  await append(growth, ["risk_scope", "new_dimension"]);
  same(await evidence(growth), []);
  await blocked(growth, "growth");
  same(await allowed(rt), ["dispatch_stage"]);
  await append(rt, ...intent("second", "must_not"), [
    "intent_supersedes",
    "second",
    "first",
    "Changed preference",
  ]);
  rt = await start(storeDir);
  same(await evidence(rt), []);
  await blocked(rt, "preference");
  const prior = await run(rt.journal.checkout(ready));
  const active = [
    "find",
    "?i",
    ["active_intent", "?i", "?_", "?_", "?_", "?_", "?_"],
  ];
  const historical = await evalAt(prior, active);
  const current = await evalAt(rt.journal.database, active);
  same(historical, ["first"]);
  same(current, ["second"]);
  const retained = await evalAt(rt.journal.database, [
    "find",
    "?i",
    [
      "intent_record",
      "?i",
      "?_",
      "?_",
      "?_",
      "?_",
      "?_",
      "?_",
      "?_",
      "?_",
      "?_",
    ],
  ]);
  same(retained.sort(), ["first", "second"]);
  same(stages, []);
  console.log(
    JSON.stringify({
      control,
      guarded,
      scope: scope.length,
      choices,
      ready,
      reopened: rt.journal.revision,
      historical,
      current,
      retained,
      staleWriteRejected: true,
      lateApprovalRecorded,
      blockedBranches,
      unexpectedDispatches: stages.length,
    })
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
