// Run from the Lion root. Keep the reusable core and H's facts in one place.
import { deepStrictEqual as equal } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { createSession } from "../../../packages/core/src/index.ts";
import { program as instantiate } from "../../proofs/derivations/capture.mjs";
import { table } from "../../proofs/influence/programs.mjs";

const cwd = import.meta.dir;
const skill = resolve(".agents/skills/lion-research");
const env = {
  ...process.env,
  LION_CLI: "bun ../../../packages/cli/src/bin.ts",
};
const run = (file, ...args) =>
  execFileSync("bun", [resolve(skill, "scripts", file), ...args], {
    cwd,
    env,
    encoding: "utf8",
  });
const read = (file) => JSON.parse(readFileSync(resolve(cwd, file), "utf8"));
const program = (file) =>
  JSON.parse(run("lion.mjs", file, "--database", "model.json"));
execFileSync("bun", [".lion/proofs/actions/replay.mjs"], { stdio: "inherit" });
copyFileSync(
  resolve(skill, "assets/core.json"),
  resolve(cwd, "steps/00-core.json")
);
const lines = execFileSync("bun", [resolve(cwd, "factor.mjs")], {
  encoding: "utf8",
});
console.log(lines.split("\n")[0]);
console.log(run("record.mjs", "notes/02-evidence.json"));
console.log(run("record.mjs", "notes/13-literature.json"));
// Load the archived observations. Rechecking the native evaluator and Lean
// independently requires bun .lion/proofs/contexts/replay.mjs.
const receipt = read("../../proofs/contexts.lion.json");
const [example, ...rest] = read("../../proofs/contexts/example.json");
equal(example, "begin");
equal(receipt.at(-2)[1], "cert");
const cases = JSON.parse(
  readFileSync(".lion/proofs/contexts/native.jsonl", "utf8")
    .trim()
    .split("\n")[2]
).timing;
writeFileSync(
  resolve(cwd, "steps/05-contexts.json"),
  JSON.stringify([
    ...receipt.slice(0, -2),
    ...rest.slice(0, 2),
    [
      "relation",
      "preview_case",
      ["start", "action", "end", "literal", "question"],
    ],
    [
      "fact",
      ...cases.map(({ from, a, to, seen }) => [
        "preview_case",
        from,
        ["+a", "+b", "-a", "-b"][a],
        to,
        ...seen,
      ]),
    ],
  ])
);
// Reuse the checked input measurements. The separate inputs replay reruns
// the evaluator, disposable interventions and Lean before checking the project.
const inputs = read("../../proofs/inputs.lion.json");
// Protect literal arguments such as scope from names declared in the
// surrounding research model. The two receipts use only ground clauses.
function groundReceipt(program) {
  const forms = program.slice(0, -2);
  for (const form of forms.slice(1)) {
    if (form[0] === "fact" || form[0] === "rule") {
      for (const atom of form.slice(1)) {
        for (let i = 1; i < atom.length; i++) {
          if (typeof atom[i] === "string") {
            atom[i] = ["quote", atom[i]];
          }
        }
      }
    }
  }
  return forms;
}
const witness = read("../../proofs/inputs/witness.json");
const [measurement, counts] = readFileSync(
  ".lion/proofs/inputs/distribution.jsonl",
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const distribution = Object.entries(counts).map(([n, { total, changes }]) => [
  "common_witnesses",
  n,
  total,
  changes,
]);
equal(
  distribution.reduce((n, r) => n + r[2], 0),
  measurement.worlds
);
equal(
  distribution.reduce((n, r) => n + r[3], 0),
  measurement.distributionChanges
);
writeFileSync(
  resolve(cwd, "steps/07-inputs.json"),
  JSON.stringify([
    ...groundReceipt(inputs),
    ...witness.slice(1, -1),
    ["relation", "common_witnesses", ["overlap", "worlds", "changes"]],
    ["fact", ...distribution],
  ])
);
const [summary, graph] = readFileSync(
  ".lion/proofs/witnesses/graph.jsonl",
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const { truth, positive, full } = graph.cores;
equal(positive, truth);
equal(truth.length, summary.worlds);
equal(new Set(truth).size, summary.truthClasses);
equal(new Set(full).size, summary.fullClasses);
const labels = {
  pr_418: "PR",
  mig_job: "Migration",
  checkout_svc: "Checkout",
  billing_svc: "Billing",
  rel_24: "Release",
};
const links = graph.optional.map(([, a, b]) => `${labels[a]} → ${labels[b]}`);
const flag = (w, i) => (w & (1 << i) ? "Yes" : "No");
const rowFacts = truth.flatMap((keep, w) => [
  ["edge_choice", ...links.map((_, i) => flag(w, i)), w, keep !== 0],
  ...links.map((edge, i) => [
    "edge_need",
    w,
    edge,
    flag(w, i),
    flag(keep, i),
    flag(full[w], i),
  ]),
]);
writeFileSync(
  resolve(cwd, "steps/09-retain.json"),
  JSON.stringify([
    ...groundReceipt(read("../../proofs/witnesses.lion.json")),
    [
      "relation",
      "edge_choice",
      [
        "start",
        "middle",
        "end",
        "release",
        "shortcut",
        "loop",
        "number",
        "reached",
      ],
    ],
    [
      "relation",
      "edge_need",
      ["number", "edge", "present", "answer", "explanation"],
    ],
    ["fact", ...rowFacts],
  ])
);
// Distinct future behaviours, counted separately for each observer. Failure
// includes the stopped prefixes in the first table and is null in the second.
const records = (name) =>
  readFileSync(`.lion/proofs/influence/${name}.jsonl`, "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
const [, impossible] = records("never");
const [, , ...compiled] = records("compile");
const changes = {
  remove: "Remove only",
  add: "Add only",
  free: "Add or remove",
};
const countsByEdit = Object.entries(changes).flatMap(([mode, label]) =>
  impossible.map((row) => [
    "failed_question",
    label,
    row.n,
    row.states,
    row.positiveClasses,
    row[`${mode}Classes`],
  ])
);
const questions = [
  ["absorbed", ["q", "u"], "Three facts"],
  ["badge", ["access", "u"], "Badge first"],
  ["plain", ["access", "u"], "Link first"],
  ["return", ["impacts", "pr_418", "rel_24"], "Release"],
];
const positiveByEdit = Object.entries(changes).flatMap(([mode, label]) =>
  questions.map(([name, atom, title]) => {
    const entry = compiled
      .find((row) => row.name === name)
      .rows.find((row) => JSON.stringify(row.atom) === JSON.stringify(atom))
      .profile[mode];
    return [
      "edit_profile",
      label,
      title,
      ...entry.classes,
      entry.determines ? "Yes" : "No",
    ];
  })
);
writeFileSync(
  resolve(cwd, "steps/11-influence.json"),
  JSON.stringify([
    ...groundReceipt(read("../../proofs/influence.lion.json")),
    [
      "relation",
      "failed_question",
      ["edits", "inputs", "states", "answers", "explanations"],
    ],
    [
      "relation",
      "edit_profile",
      ["edits", "program", "answers", "proofs", "sufficient"],
    ],
    ["fact", ...countsByEdit, ...positiveByEdit],
  ])
);
console.log(run("replay.mjs", "--no-cache"));
console.log(run("check-quotes.mjs"));
// An available direct derivation rules out a global minimum-height
// policy if Lion selects a longer tree. Compare identical possible rows.
const height = (tree) =>
  tree.given ? 0 : 1 + Math.max(...tree.because.map(height));
const fixtures = table();
for (const [name, selected, depth] of [
  ["separate", 0, 2],
  ["joined", 1, 1],
]) {
  const input = fixtures.find((f) => f.name === name);
  const db = createSession();
  db.evalSync(instantiate(input, 7));
  const tree = db.evalSync(["why", ["q", "u"]]);
  equal(input.rules[1], ["rule", ["q", "?x"], ["a", "?x"], ["c", "?x"]]);
  for (const atom of ["a", "c"]) {
    equal(db.evalSync(["why", [atom, "u"]]), {
      fact: [atom, "u"],
      given: true,
    });
  }
  equal(tree.rule, input.rules[selected]);
  equal(height(tree), depth);
}
const a = program("checks.json");
for (const key of ["agreement", "contrast"]) {
  equal(a[key], { valid: true, vacuous: false });
}
for (const key of ["omitted", "wrongTarget"]) {
  equal(a[key], false);
}
for (const key of [
  "disputed",
  "secondhand",
  "misquoted",
  "restated",
  "unquoted",
  "ambiguous",
  "unread",
  "unused",
]) {
  equal(a[key], []);
}
equal(a.open, [{ id: "contexts" }]);
// The source inventory and the assessment of its relevance are separate.
// Check the bibliography against both and require a primary link per topic.
const papers = [
  read("notes/02-evidence.json"),
  read("notes/13-literature.json"),
];
const cited = readFileSync(resolve(cwd, "prior-art.md"), "utf8");
const ids = [];
for (const { sources, claims } of papers) {
  for (const { id, title, url } of sources.filter((s) =>
    s.url.startsWith("https://")
  )) {
    const { says, where } = claims.find((c) => c.source === id);
    equal(
      a.bibliography.filter((r) => r.id === id),
      [{ id, topic: says.topic, title, url, where }]
    );
    equal(cited.includes(`](${url})`), true, url);
    ids.push(id);
  }
}
equal(a.bibliography.length, ids.length);
equal(new Set(ids).size, ids.length);
equal(a.withoutSource, false);
equal(a.live, {
  before: true,
  preview: { grant: false, tautology: true, literal: true, question: false },
  after: true,
});
equal(
  a.closed.filter((x) => x.id === "fragment").map((x) => x.status),
  ["bounded"]
);
equal(a.previewDifferences.length, 4);
equal(a.witness, {
  shared: ["u"],
  separate: ["u", "u"],
  sharedQuery: [{ x: "u" }],
  separateQuery: [{ x: "u" }],
});
equal(
  a.closed.filter((r) => r.id === "witnesses").map((r) => r.status),
  ["bounded"]
);
equal(a.missingInput, false);
equal(
  a.closed.filter((x) => x.id === "removal").map((x) => x.status),
  ["bounded"]
);
equal(a.removedEvidence, false);
equal(a.graphCases.length, 64);
equal(a.graphRows.length, 384);
for (const { id, edge, present, answer, why } of a.graphRows) {
  const i = links.indexOf(edge);
  equal(
    [present, answer, why],
    [flag(id, i), flag(truth[id], i), flag(full[id], i)]
  );
}
equal(
  a.closed.filter((x) => x.id === "influence").map((x) => x.status),
  ["bounded"]
);
equal(a.missingOrder, false);
equal(
  a.failedQuestions,
  countsByEdit.map(([, edits, inputs, states, answers, why]) => ({
    edits,
    inputs,
    states,
    answers,
    why,
  }))
);
equal(
  a.proofProfiles,
  positiveByEdit.map(([, edits, program, answers, proofs, enough]) => ({
    edits,
    program,
    answers,
    proofs,
    enough,
  }))
);
equal(a.overlap.length, 5);
equal(a.missingContext, false);
equal(a.substitution, {
  same: true,
  left: ["a", "b"],
  right: ["b", "a"],
  substitutableHere: false,
});
equal(a.sameObjectControl.substitutableHere, true);
equal(a.firstStep, true);
equal(a.substitution, program("probes/substitution.json"));
equal(
  a.tested,
  read("notes/02-evidence.json")
    .claims.filter((c) => c.source === "test")
    .map(
      ({
        says: { name, splits, unstable, disagreements, lostWhenRefined },
      }) => ({
        interface: name,
        splits,
        unstable,
        disagreements,
        lost: lostWhenRefined,
      })
    )
);
console.log(run("build-explorer.mjs", "model.json", "--page", "page.json"));
const page = program("page-check.json");
equal(Object.values(page).at(-1), []);
console.log({
  summary: page.summary,
  open: a.open,
  closed: a.closed,
  record: a.substitution,
});
