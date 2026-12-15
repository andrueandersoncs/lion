import { deepStrictEqual as equal } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, env, read, reject, run, verify } from "./audit.mjs";

const modules = ["Core", "Outcomes", "Progress"];
const file = (name) => `${base}/${name}.lean`;
const directory = mkdtempSync(join(tmpdir(), "lion-progress-"));
env.LEAN_PATH = directory;
let checked;
let mutationRejected;
try {
  for (const name of modules) {
    const log = run(
      "lean",
      "-R",
      base,
      "-o",
      join(directory, `${name}.olean`),
      file(name)
    );
    equal(/warning:|sorryAx|error:/.test(log), false);
    if (name === "Progress") {
      checked = log.trim().split("\n");
    }
  }
  mutationRejected = reject(
    read(file("Progress")),
    "↔ t.may (fun _ _ => True) w ∧ agrees",
    "↔ True ∧ agrees",
    ".mp success"
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}

// Independent bit-set oracle. A test can accept any subset of successful
// pairs, and never the extra bit marking a blocked branch.
function compare(mask, pairs) {
  const stop = 2 ** pairs;
  let agree = true;
  for (let test = 0; test < stop; test++) {
    const hit = mask & test;
    if ((hit !== 0) !== (hit === mask)) {
      agree = false;
    }
  }
  const some = (mask & (stop - 1)) !== 0;
  const total = (mask & stop) === 0;
  const single = total && (mask & (mask - 1)) === 0;
  equal(agree, single || mask === stop);
  return { agree, some, total, corrected: agree && some, single };
}
const table = Object.fromEntries(
  ["agree", "some", "total", "corrected"].map((k) => [
    k,
    [4, 5, 3].map((mask) => compare(mask, 2)[k]),
  ])
);
for (const key of Object.keys(table)) {
  equal(compare(1, 2)[key], true);
}
const answers = Object.fromEntries(
  Object.entries(table).map(([k, v]) => [k, v.map(Number).join("")])
);
const signatures = new Set(Object.values(answers)).size;
let originalCases = 0;
let originalErrors = 0;
let correctedErrors = 0;
for (let m = 1; m < 32; m++) {
  for (let n = 1; n < 32; n++) {
    const cases = [compare(m, 4), compare(n, 4)];
    const all = (k) => cases.every((row) => row[k]);
    originalCases++;
    if (all("agree") !== all("single")) {
      originalErrors++;
    }
    if (all("corrected") !== all("single")) {
      correctedErrors++;
    }
  }
}
let largerRows = 0;
let largerErrors = 0;
let largerSingle = 0;
for (let m = 1; m < 1024; m++) {
  const row = compare(m, 9);
  largerRows++;
  if (row.single) {
    largerSingle++;
  }
  if (row.corrected !== row.single) {
    largerErrors++;
  }
}
const theorem = ["corrected", "classify"].every((k) =>
  checked.some((l) => l.startsWith(`'Lion.Progress.${k}' `))
);
const results = {
  signatures,
  ...answers,
  originalCases,
  originalErrors,
  correctedErrors,
  largerRows,
  largerErrors,
  largerSingle,
  theorem,
  mutationRejected,
};
await verify({
  study: "UNIFY.R",
  claim: "unify_r_result",
  report: "unify_u_report",
  finding: "UNIFY.progress",
  page: "unified.md",
  paths: [...modules.map(file), `${base}/progress.mjs`],
  file: "progress.jsonl",
  chosen: "repair",
  questions: 4,
  partitions: { stop: [0], mixed: [1], many: [2], repair: [0, 1, 2] },
  receipt: { results, table, checked },
});
