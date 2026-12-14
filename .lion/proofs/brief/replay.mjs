// Run with Bun from a built checkout. All turn events and responses are simulated.
import {
  strictEqual as eq,
  match,
  deepStrictEqual as same,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildSanitizedGitEnv,
  classifyChangeRisk,
  openIntentDatabase,
} from "../../../packages/factory/dist/index.mjs";
import { prepareCodexBrief } from "../../../packages/factory/src/codex-intent.ts";

const targets = ["notes/example.txt", "specs/new-area/new-kernel.lion.json"];
const tiers = targets.map((t) => classifyChangeRisk([t], 1));
same(tiers, ["low", "high"]);
const brief = {
  domain: "simulated-extra-review",
  context: "A small change can affect the whole runtime.",
  current:
    "Factory checks both protected paths and the number of changed files.",
  question: "Which property should trigger additional review?",
  options: [
    {
      name: "Only file count",
      benefit: "Simple cutoff",
      tradeoff: "Misses single-file semantic changes",
    },
    {
      name: "Only protected paths",
      benefit: "Recognizes small kernel changes",
      tradeoff: "Misses large edits outside those paths",
    },
    {
      name: "Either signal",
      benefit: "Covers both cases",
      tradeoff: "More reviews for large low-risk changes",
    },
  ],
  evidence: targets.map((t, i) => `${t} → ${tiers[i]}`).join(", "),
  recommendation: "Either signal",
  rationale: "Retain coverage for the two different failure modes.",
  reversibility:
    "Disable the requirement, rerun discovery, then review any code change separately.",
};
const session = "simulated-thread";
const root = mkdtempSync(join(tmpdir(), "lion-brief-command-"));
const path = "factory/intent/intent-db.json";
const original = readFileSync(path);
const db = join(root, path);
const env = buildSanitizedGitEnv();
const git = (...args) =>
  execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
try {
  mkdirSync(join(root, "factory/intent"), { recursive: true });
  copyFileSync(path, db);
  git("init", "-q");
  git("add", path);
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@local",
    "commit",
    "-qm",
    "fixture"
  );
  git("checkout", "--detach", "-q");
  symlinkSync(resolve(".codex"), join(root, ".codex"));
  const config = JSON.parse(readFileSync(".codex/hooks.json", "utf8"));
  const { command } = config.hooks.UserPromptSubmit[0].hooks[0];
  const send = (prompt) =>
    execFileSync("sh", ["-c", command], {
      cwd: root,
      env,
      encoding: "utf8",
      input: JSON.stringify({
        prompt,
        session_id: session,
        turn_id: "turn",
        cwd: root,
        hook_event_name: "UserPromptSubmit",
      }),
    });
  const ask = await prepareCodexBrief(brief, root, session);
  console.log(ask.paragraphs.join("\n"));
  eq(ask.replies.length, 3);
  for (const [i, r] of ask.replies.entries()) {
    console.log(brief.options[i].name, r);
  }
  eq(send("What if file count is the wrong metric?"), "");
  same(readFileSync(db), original);
  writeFileSync(`${db}.lock`, "another writer");
  match(send(ask.replies[2]), /could not save/);
  same(readFileSync(db), original);
  eq(readFileSync(`${db}.lock`, "utf8"), "another writer");
  rmSync(`${db}.lock`);
  match(send(ask.replies[2]), /Factory saved/);
  const snapshot = readFileSync(db);
  match(send(ask.replies[2]), /could not save/);
  same(readFileSync(db), snapshot);
  const later = await prepareCodexBrief(brief, root, "another-thread");
  eq(later.selected, "Either signal");
  same(later.replies, []);
  const data = await openIntentDatabase(db);
  eq((await data.verify()).ok, true);
  const evidence = await data.queryIntents([
    "and",
    ["intent_applies_to", "?id", ["quote", "policy/simulated-extra-review"]],
    ["intent_evidence", "?id", "?file", "?loc", "?excerpt"],
  ]);
  eq(evidence.length, 1);
  eq(evidence[0].loc, `turn:turn@${git("rev-parse", "HEAD")}`);
  same(readFileSync(path), original);
  console.log(
    JSON.stringify({
      tiers,
      options: ask.replies.length,
      selected: later.selected,
      reasked: later.replies.length,
      records: evidence.length,
      proseWrites: 0,
      replayWrites: 0,
      lockPreserved: true,
      liveUnchanged: true,
    })
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
