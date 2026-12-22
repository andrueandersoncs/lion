/** Shared verification uses only pinned public evidence. Local replay also reads private archives. */
import {
  strictEqual as equal,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (path) => readFileSync(path, "utf8");
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
const digest = (x) => createHash("sha256").update(x).digest("hex");
const project = "factory/project.json";
const root = ".lion/proofs/knowledge";
const receipt = `${root}.lion.json`;
const sourceText = read(project);
const rawFacts = JSON.parse(sourceText)
  .filter((f) => f[0] === "fact")
  .flatMap((f) => (typeof f[1] === "string" ? [f.slice(1)] : f.slice(1)));
// Decode for display while retaining the original Lion expressions for verification.
const facts = rawFacts.map(([k, ...args]) => [
  k,
  ...args.map((a) => (a?.[0] === "quote" ? a[1] : a)),
]);
const rows = facts.filter((f) => f[0].startsWith("knowledge_"));
const table = (name) =>
  rows.filter((r) => r[0] === `knowledge_${name}`).map((r) => r.slice(1));
const sessions = table("session"),
  messages = table("message"),
  notes = table("annotation"),
  trees = table("tree"),
  rules = table("rule"),
  controls = table("control");
const traces = table("trace");
const archives = table("archive");
const routes = new Map(
  traces.map(([id, sequence, related, inherited]) => [
    id,
    { sequence, related, inherited },
  ])
);
const entries = new Map(messages.map((row) => [row[0], row]));
const researchInstructions = ["AG.18", "AG.17"].map((rule) => {
  const spec = facts.find(
    ([kind, id]) => kind === "specification" && id === rule
  );
  ok(spec, `Missing ${rule} research procedure`);
  return `${rule} ${spec[5]}`;
});
// Follow goal → same-ID finding → source before workspace packages are built.
const researchGuides = facts.flatMap(([kind, id, , origin]) => {
  if (kind !== "goal" || origin !== "research") {
    return [];
  }
  const finding = facts.find(([k, key]) => k === "finding" && key === id);
  const source = facts.find(
    ([k, key]) => k === "source" && key === finding?.[4]
  );
  const path = source?.[2];
  return path?.startsWith(".lion/")
    ? [`Research ${id} · ${finding[2]} · ${path}`]
    : [];
});
const context = [
  ...rules.map(([id, source, body]) => `${id} (${source}) ${body}`),
  ...researchInstructions,
  ...researchGuides,
].join("\n");
const [command, key] = process.argv.slice(2);
const local = () =>
  join(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
    "lion-integration"
  );
function unique(table) {
  ok(
    table.length > 0 &&
      new Set(table.map((row) => row[0])).size === table.length,
    "Empty or duplicate inventory"
  );
}
const inventory = () =>
  messages
    .map(([id, s, t, hash, n]) => {
      const annotations = notes
        .filter((a) => a[1] === id)
        .sort((a, b) => a[2] - b[2]);
      equal(annotations.length, n, id);
      for (const [i, a] of annotations.entries()) {
        equal(a[2], i + 1, id);
      }
      return [s, id, t, hash, annotations.map((a) => a[3])];
    })
    .sort((a, b) => (a[1] < b[1] ? -1 : 1));
function traceCoverage() {
  unique(traces);
  unique(archives);
  same(new Set(routes.keys()), new Set(entries.keys()), "Trace coverage");
  const references = new Set([
    ...rules.map((r) => r[0]),
    ...facts.filter((f) => f[0] === "decision").map((f) => f[1]),
    ...facts.filter((f) => f[0] === "agent_order").map((f) => f[1]),
  ]);
  for (const [id, sequence, target, parent] of traces) {
    ok(Number.isSafeInteger(sequence) && sequence > 0, id);
    ok(
      references.has(target) ||
        target === "external/intent-llm" ||
        (/^(packages|factory)\//u.test(target) && existsSync(target)),
      target
    );
    if (parent) {
      ok(
        entries.has(parent) &&
          !routes.get(parent)?.inherited &&
          entries.get(parent)[1] !== entries.get(id)[1],
        id
      );
    }
  }
  for (const [s] of sessions) {
    const sequence = messages
      .filter((m) => m[1] === s)
      .map((m) => routes.get(m[0]).sequence)
      .sort((a, b) => a - b);
    same(
      sequence,
      sequence.map((_, i) => i + 1),
      s
    );
  }
}
function archiveEvidence(name, verify) {
  const ref = archives.find((a) => a[0] === name);
  ok(ref, "No local archive for checkout");
  const load = (hash) => {
    ok(/^[a-f0-9]{64}$/u.test(hash));
    const bytes = readFileSync(join(local(), "evidence", hash));
    equal(digest(bytes), hash);
    return bytes;
  };
  const manifest = JSON.parse(load(ref[1]).toString("utf8"));
  equal(Object.keys(manifest).length, ref[2]);
  if (verify) {
    for (const hash of Object.values(manifest)) {
      load(hash);
    }
  } else {
    for (const [file, hash] of Object.entries(manifest)) {
      console.log(file, join(local(), "evidence", hash));
    }
  }
}
function verifyRows() {
  traceCoverage();
  for (const list of [sessions, messages, notes, trees, rules, controls]) {
    unique(list);
  }
  equal(
    notes.length,
    messages.reduce((n, m) => n + m[4], 0)
  );
  same(new Set(sessions.map((s) => s[0])), new Set(messages.map((m) => m[1])));
  for (const [, scope, , basis] of sessions) {
    ok(["discussion", "probe"].includes(scope));
    ok(existsSync(basis), basis);
  }
  same(new Set(controls.map((c) => c[0])), new Set(rules.map((r) => r[0])));
  for (const [id, source] of rules) {
    const msg = entries.get(source);
    ok(
      sessions.some(([s, scope]) => s === msg?.[1] && scope === "discussion"),
      id
    );
  }
  for (const [id, path, witness] of controls) {
    ok(witness && read(path).includes(witness), id);
  }
}
async function delivery() {
  const { assembleStagePrompt } = await import(
    "../factory/src/factory-prompts.ts"
  );
  const prompt = await assembleStagePrompt({
    stage: "review",
    worker: "reviewer",
    taskId: "knowledge-replay",
    title: "Verify project evidence",
    goal: "Verify the project.",
    baseSha: "base",
    headSha: "head",
    factoryDir: "factory",
    projectDbPath: project,
    priorOutputs: [],
    gitDiff: "",
  });
  const lines = prompt.split("\n");
  for (const instruction of researchInstructions) {
    equal(lines.filter((l) => l === `- ${instruction}`).length, 1);
  }
  for (const [id, , body] of rules) {
    equal(lines.filter((l) => l === `- ${id} ${body}`).length, 1, id);
  }
}
const fingerprints = () =>
  [
    ...rows,
    ...rawFacts
      .filter((r) => r[0] === "decision" && r[3][1].status === "active")
      .map((r) => [
        "decision",
        Array.isArray(r[1]) && r[1][0] === "quote" ? r[1][1] : r[1],
        digest(JSON.stringify(r)),
      ]),
    ...[
      ...new Set([
        "packages/metrics/discrimination.mjs",
        "packages/metrics/knowledge.mjs",
        "packages/metrics/knowledge-sources.ts",
        "packages/metrics/src/tests/knowledge.test.ts",
        "packages/metrics/src/decision-schema.ts",
        "packages/metrics/src/decision-validators.ts",
        "packages/metrics/src/policy/decision-protocol.ts",
        "packages/metrics/src/policy/research-basis.ts",
        "packages/factory/src/acceptance.ts",
        "packages/factory/src/lion/engineering-proofs.json",
        "packages/metrics/application.mjs",
        "packages/factory/src/application.ts",
        "packages/factory/src/lion/application.json",
        ...rawFacts
          .filter((r) => r[0] === "application_check")
          .map((r) => r[2][1]),
      ]),
    ].map((file) => {
      ok(
        /^packages\/[a-z-]+\/(?:[a-z-]+\/)*[a-z-]+(?:\.test)?\.(?:ts|mjs|json)$/u.test(
          file
        ),
        file
      );
      return ["application_input", file, digest(read(file))];
    }),
    ...rawFacts
      .filter((r) => ["application_check", "application_basis"].includes(r[0]))
      .map((r) => [r[0], JSON.stringify(r.slice(1).map((x) => x[1]))]),
  ]
    .map((row) => [`${row[0]}/${row[1]}`, digest(JSON.stringify(row))])
    .sort(([a], [b]) => a.localeCompare(b, "en"));
async function replaySources() {
  const { rawDiffCount } = await import("./src/git-env.ts");
  const actual = JSON.parse(
    execFileSync("bun", ["run", "packages/metrics/knowledge-sources.ts"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
  );
  const expected = inventory();
  const byId = new Map(actual.map((row) => [row[1], row]));
  for (const row of expected) {
    same(byId.get(row[1]), row, `Missing or changed message ${row[1]}`);
  }
  const additions = actual.filter((row) => !entries.has(row[1]));
  writeFileSync(join(local(), "pending.json"), JSON.stringify(additions), {
    mode: 0o600,
  });
  if (command === "--capture") {
    const proposed = [];
    const cursor = new Map(
      sessions.map(([s]) => [s, messages.filter((m) => m[1] === s).length])
    );
    for (const [session, id, turn, hash, annotations] of additions) {
      if (
        !(
          sessions.some(([s]) => s === session) ||
          proposed.some((row) => row[1] === session)
        )
      ) {
        proposed.push(["knowledge_session", session, "pending", "", ""]);
      }
      proposed.push([
        "knowledge_message",
        id,
        session,
        turn,
        hash,
        annotations.length,
      ]);
      const sequence = (cursor.get(session) ?? 0) + 1;
      cursor.set(session, sequence);
      proposed.push(["knowledge_trace", id, sequence, "pending", ""]);
      for (const [index, sha] of annotations.entries()) {
        const note = JSON.parse(read(join(local(), "messages", sha)));
        proposed.push([
          "knowledge_annotation",
          note.id ?? `${id}#${index + 1}`,
          id,
          index + 1,
          sha,
        ]);
      }
    }
    const facts = proposed.map(([name, ...args]) => [
      "fact",
      name,
      ...args.map((value) => ["quote", value]),
    ]);
    writeFileSync(
      join(local(), "pending.lion.json"),
      JSON.stringify(["begin", ...facts]),
      { mode: 0o600 }
    );
    console.log(
      `${additions.length} new messages. Review ${join(local(), "pending.lion.json")} before adding facts.`
    );
    return;
  }
  equal(
    additions.length,
    0,
    "Review new messages in the private pending.lion.json before sealing"
  );
  for (const [name] of archives) {
    archiveEvidence(name, true);
  }
  const current = git("worktree", "list", "--porcelain")
    .split("\n\n")
    .map((block) => block.split("\n")[0].slice(9));
  const main = git(
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  ).replace(/\/\.git$/u, "");
  const names = current.map((w) =>
    w === main
      ? "main"
      : w.endsWith("/lion")
        ? w.split("/").at(-2)
        : w.split("/").at(-1)
  );
  const locations = new Map(names.map((name, i) => [name, current[i]]));
  same(names.sort(), trees.map((r) => r[0]).sort(), "Worktree inventory drift");
  if (command === "--landed") {
    equal(
      git("rev-parse", "HEAD"),
      git("rev-parse", "main"),
      "Run from the landed revision"
    );
    equal(git("-C", main, "status", "--porcelain"), "", "Dirty main checkout");
  }
  for (const [name, head, delta, n, status, tip] of trees) {
    const at = (...args) => git("-C", locations.get(name), ...args);
    const currentHead = at("rev-parse", "HEAD");
    if (name === "main" || name === "c29d") {
      git("merge-base", "--is-ancestor", head, currentHead);
      if (command === "--landed") {
        git("merge-base", "--is-ancestor", currentHead, "main");
        equal(at("status", "--porcelain"), "", name);
      }
    } else {
      equal(currentHead, head, name);
      if (status === "merged") {
        equal(at("diff", "--name-only", tip), "", name);
        equal(at("ls-files", "--others", "--exclude-standard"), "", name);
      } else {
        const changes = at("diff", "--binary", "HEAD");
        const extra = at("ls-files", "--others", "--exclude-standard")
          .split("\n")
          .filter(Boolean);
        const untracked = extra
          .map(
            (path) =>
              path + digest(readFileSync(join(locations.get(name), path)))
          )
          .join("");
        equal(digest(changes + untracked), delta, name);
      }
    }
    if (tip) {
      git(
        "merge-base",
        "--is-ancestor",
        tip,
        command === "--landed" ? "main" : "HEAD"
      );
    }
    if (status === "merged") {
      const diff = git("diff", "--raw", "--no-abbrev", head, tip);
      equal(digest(diff), delta);
      equal(rawDiffCount(diff), n);
    }
  }
}
async function prove() {
  const { createKernel, encodeWire } = await import("@lionlang/core");
  const pinned = JSON.parse(
    read(`${root}/transcript.jsonl`).trim().split("\n").at(-1)
  );
  const quote = (x) => ["quote", x];
  const pairFacts = (kind, rows) =>
    rows.map(([id, hash]) => ["fact", kind, quote(id), quote(hash)]);
  const firstPinned = pinned.inventory[0];
  const proof = [
    "begin",
    ["rel", "receipt_source", ["quote", ["str", "str", "str"]]],
    [
      "fact",
      "receipt_source",
      quote(pinned.revision),
      quote(`${root}/transcript.jsonl`),
      quote(pinned.log),
    ],
    ["rel", "required", ["quote", ["str", "str"]]],
    ["rel", "observed", ["quote", ["str", "str"]]],
    ["rel", "gap", ["quote", ["str"]]],
    ...pairFacts("required", pinned.inventory),
    ...pairFacts("observed", fingerprints()),
    [
      "rule",
      "gap_missing_observed",
      ["gap", "?id"],
      ["required", "?id", "?d"],
      ["not", ["observed", "?id", "?d"]],
    ],
    [
      "rule",
      "gap_extra_observed",
      ["gap", "?id"],
      ["observed", "?id", "?d"],
      ["not", ["required", "?id", "?d"]],
    ],
    ["query", ["gap", "?id"]],
  ];
  const kernel = createKernel({ fuelBudget: 1_000_000 });
  const res = kernel.eval(proof);
  ok(res.tag === "ok", "Coverage proof evaluation failed");
  const gaps = encodeWire(res.value);
  const checkOmission = () => {
    const forked = kernel.state.db.clone();
    forked.retractFact("observed", [
      { tag: "str", value: firstPinned[0] },
      { tag: "str", value: firstPinned[1] },
    ]);
    const snap = forked.evaluateWFS();
    return forked.query(
      { rel: "gap", args: [{ tag: "var", name: "?id" }] },
      snap
    );
  };
  const omission = checkOmission();
  ok(
    Array.isArray(gaps) && gaps.length === 0 && omission.length === 1,
    "Coverage proof rejected"
  );
  const bytes = `${JSON.stringify(proof)}\n`;
  if (command === "--seal" || command === "--seal-app") {
    writeFileSync(receipt, bytes);
  } else {
    equal(digest(read(receipt)), digest(bytes), "Stale receipt");
  }
}
function source(id) {
  const hash = entries.get(id)?.[3] ?? notes.find((n) => n[0] === id)?.[3];
  ok(hash && /^[a-f0-9]{64}$/u.test(hash), "Unknown source ID");
  const bytes = read(join(local(), "messages", hash));
  equal(digest(bytes), hash);
  const parent = entries.has(id) ? id : notes.find((n) => n[0] === id)[1];
  console.log(
    JSON.stringify({ trace: routes.get(parent), source: JSON.parse(bytes) })
  );
}
if (command === "--challenge") {
  const { beginApplication } = await import("./application.mjs");
  console.log(`${context}\n${beginApplication()}`);
} else if (command === "--predict") {
  const { predict } = await import("./application.mjs");
  predict(key, process.argv[4]);
} else if (command === "--stop") {
  const { stop } = await import("./application.mjs");
  try {
    stop();
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
} else if (command === "--archive") {
  archiveEvidence(key, false);
} else if (command === "--capture") {
  await replaySources();
} else if (command === "--session") {
  const selected = messages
    .filter(([, s]) => s === key)
    .sort((a, b) => routes.get(a[0]).sequence - routes.get(b[0]).sequence);
  ok(selected.length, "Unknown session");
  for (const [id] of selected) {
    source(id);
  }
} else if (command === "--source") {
  source(key);
} else if (command === "--hook") {
  const { beginApplication } = await import("./application.mjs");
  verifyRows();
  await prove();
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: `${context}\n${beginApplication()}`,
      },
    })
  );
} else if (command) {
  ok(
    ["--check", "--seal", "--seal-app", "--local", "--landed"].includes(
      command
    ),
    "Unknown knowledge command"
  );
  const sealing = command === "--seal" || command === "--seal-app";
  const replayingSources = command !== "--check" && command !== "--seal-app";
  verifyRows();
  inventory();
  await delivery();
  if (replayingSources) {
    await replaySources();
  }
  const inputs = fingerprints();
  const transcriptPath = `${root}/transcript.jsonl`;
  if (sealing && existsSync(transcriptPath)) {
    const old = JSON.parse(read(transcriptPath).trim().split("\n").at(-1));
    const next = new Map(inputs);
    const prev = new Map(old.inventory);
    const localSourcePrefix =
      /^knowledge_(?:session|message|annotation|tree|trace|archive)\//u;
    for (const [id, hash] of old.inventory) {
      if (/^knowledge_(?:message|annotation)\//u.test(id)) {
        equal(next.get(id), hash, id);
      }
      if (command === "--seal-app" && localSourcePrefix.test(id)) {
        equal(next.get(id), hash, `--seal-app cannot alter ${id}`);
      }
    }
    if (command === "--seal-app") {
      for (const [id] of inputs) {
        if (localSourcePrefix.test(id)) {
          ok(prev.has(id), `--seal-app cannot add ${id} without --seal`);
        }
      }
    }
  }
  const { auditApplication } = await import("./application.mjs");
  const application = auditApplication(rules, JSON.parse(sourceText));
  equal(read(project), sourceText, "Project changed during verification");
  same(
    fingerprints(),
    inputs,
    "Application inputs changed during verification"
  );
  if (sealing) {
    mkdirSync(root, { recursive: true });
    const line = {
      revision: git("rev-parse", "HEAD"),
      log: `${root}/evidence.log`,
      inventory: inputs,
    };
    writeFileSync(transcriptPath, `${JSON.stringify(line)}\n`, { flag: "a" });
  }
  await prove();
  const report = {
    sessions: sessions.length,
    messages: messages.length,
    annotations: notes.length,
    inherited: traces.filter((t) => t[3]).length,
    probes: sessions.filter((s) => s[1] === "probe").length,
    archivedFiles: archives.reduce((n, r) => n + r[2], 0),
    checkouts: trees.length,
    delivered: rules.length,
    application,
    open: trees.filter((t) => t[4] === "historical-open").map((t) => t[0]),
    sourceReplay: replayingSources,
  };
  if (sealing) {
    writeFileSync(`${root}/evidence.log`, `${JSON.stringify(report)}\n`, {
      flag: "a",
    });
  }
  if (command === "--landed") {
    const landed = {
      ...report,
      commit: git("rev-parse", "main"),
      receipt: digest(read(receipt)),
    };
    writeFileSync(
      join(local(), "landings.jsonl"),
      `${JSON.stringify(landed)}\n`,
      { flag: "a", mode: 0o600 }
    );
  }
  console.log(JSON.stringify(report));
} else {
  console.log(context);
  for (const [id, scope, subject, basis] of sessions) {
    if (scope === "discussion") {
      console.log(id, subject, basis);
    }
  }
}
