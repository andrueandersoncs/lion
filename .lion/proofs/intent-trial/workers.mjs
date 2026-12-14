// Check the delivered worker instructions with and without this worktree's changes.
// No external workers are started.
import { deepStrictEqual, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { evalLionSync } from "../../../packages/core/dist/index.mjs";
import {
  assembleStagePrompt,
  classifyChangeRisk,
  openIntentDatabase,
} from "../../../packages/factory/dist/index.mjs";
import model from "../../../packages/factory/src/lion/discovery-model.json";
import { loadDecisionLedger } from "../../../packages/metrics/src/decision-schema.ts";

const read = (f) => readFileSync(f, "utf8");
const active = loadDecisionLedger(process.cwd()).filter(
  (d) => d.status === "active"
);
const reviewed = active.filter(
  (d) => d.id.startsWith("DEC-DISCOVERY-") && d.origin === "agent_inferred"
);
const ids = reviewed.map((d) => Number(d.id.slice(-3)));
deepStrictEqual(ids, [2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
for (const d of reviewed) {
  ok(d.options.length >= 3);
  for (const a of d.anchors) {
    ok(read(a.file).includes(a.snippet));
  }
}
const intentDbPath = "factory/intent/intent-db.json";
const db = await openIntentDatabase(intentDbPath);
const intents = await db.queryIntents([
  "active_intent",
  "?id",
  "?topic",
  "?_",
  "?_",
  "?_",
  "?_",
]);
const receipts = [];
const control = mkdtempSync(join(tmpdir(), "lion-contract-"));
try {
  for (const relative of [
    "stages/spec.md",
    "stages/review.md",
    "skills/lion-intent-alignment/SKILL.md",
  ]) {
    const target = join(control, relative);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      execFileSync("git", ["show", `164f74c21:factory/${relative}`])
    );
  }
  for (const [stage, worker] of [
    ["spec", "architect"],
    ["review", "reviewer"],
  ]) {
    const ctx = {
      stage,
      worker,
      baseSha: "164f74c21",
      headSha: "trial",
      intentDbPath,
      title: "Check a decision",
      goal: "Protect the next contractor",
      taskId: "simulation",
      gitDiff: "change",
      priorOutputs: [
        { stage: "spec", worker: "architect", output: "UNSHARED-RATIONALE" },
      ],
    };
    const current = await assembleStagePrompt({
      ...ctx,
      factoryDir: "factory",
    });
    const before = await assembleStagePrompt({ ...ctx, factoryDir: control });
    ok(!before.includes("discoverIntent"));
    ok(current.includes("discoverIntent"));
    ok(current.includes("Never copy credentials or held cases into a report."));
    ok(intents.every((i) => current.includes(i.id)));
    if (stage === "review") {
      ok(!current.includes("UNSHARED-RATIONALE"));
      ok(current.includes("Keep review read-only"));
    }
    receipts.push({
      worker,
      mentionsBefore: before.includes("discoverIntent"),
      mentionsNow: current.includes("discoverIntent"),
      intents: intents.length,
    });
  }
} finally {
  rmSync(control, { recursive: true, force: true });
}
for (const f of [
  "skills/lion-reasoning/SKILL.md",
  "factory/automations/health-scout/automation.md",
]) {
  ok(read(f).includes("discoverIntent"));
}
const { safe, bounded, live, refined, bad, stale, unverified } =
  evalLionSync(model);
deepStrictEqual(
  [safe, bounded, live, refined, bad.proved, stale, unverified],
  [true, true, true, true, false, null, null]
);
const risk = [
  "specs/new-area/new-kernel.lion.json",
  "specs/another/new.lion.json",
  "notes/test.txt",
].map((name) => classifyChangeRisk([name], 1));
deepStrictEqual(risk, ["high", "high", "low"]);
const example = execFileSync("bun", ["packages/examples/discover-intent.ts"], {
  encoding: "utf8",
});
ok(
  example.includes("mapped-only 1 [ false ]") &&
    example.includes("all-specs 1 [ true ]") &&
    example.includes("Fresh plan settled")
);
console.log(
  JSON.stringify({
    ids,
    active: active.length,
    receipts,
    safe,
    bounded,
    live,
    refined,
    bypassProved: bad.proved,
    risk,
    example,
  })
);
