import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { base, env, read, reject, run, verify } from "./audit.mjs";

const model = `${base}/profiles.lion.json`;
const paths = [
  "answers/Answers",
  "learning/Step",
  "choice/Preserve",
  "selection/Selection",
  "unified/Core",
  "unified/Structure",
  "unified/Outcomes",
  "unified/Examples",
  "unified/Bridges",
].map((p) => `.lion/proofs/${p}.lean`);

function formal() {
  const checked = {};
  const directory = mkdtempSync(join(tmpdir(), "lion-basis-"));
  env.LEAN_PATH = directory;
  const law = (name) => read(`${base}/${name}.lean`);
  try {
    for (const path of paths) {
      const name = basename(path, ".lean");
      const output = run(
        "lean",
        "-R",
        dirname(path),
        "-o",
        join(directory, `${name}.olean`),
        path
      );
      const lines = output.trim().split("\n");
      for (const l of lines) {
        ok(
          /^'[^']+' (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/.test(
            l
          ),
          l
        );
      }
      checked[name] = lines;
    }
    const proved = (name, ...ids) =>
      ids.every((id) =>
        checked[name].some((l) => l.startsWith(`'Lion.${id}' `))
      );
    const bridge = (...ids) =>
      proved("Bridges", ...ids.map((id) => `Bridge.${id}`));
    const example = (id) => proved("Examples", `Example.${id}`);
    const controlsRejected = [
      reject(
        law("Outcomes"),
        "| none => False",
        "| none => True",
        "accepts Q none"
      ),
      reject(
        law("Examples"),
        "| none => read = true",
        "| none => True",
        "case call.none"
      ),
      reject(
        law("Bridges"),
        "guaranteed (single T)",
        "possible (single T)",
        "Step.Before"
      ),
      reject(
        law("Bridges"),
        "| none, _ => True",
        "| none, _ => False",
        "h none () trivial"
      ),
    ].every(Boolean);
    return {
      checked,
      results: {
        privateWithoutRead: example("private_write"),
        privateWithRead: !example("readable_write"),
        badEvidenceRejected: example("unsound"),
        staleEvidenceRejected: example("stale"),
        reverseFails: example("one_way"),
        pairwiseOnly: example("pairwise"),
        cartesian: proved("Structure", "forget", "cartesian"),
        leaves: proved(
          "Outcomes",
          "Outcome.serial",
          "Outcome.leaf_bind",
          "Outcome.may_iff",
          "Outcome.must_iff",
          "Outcome.leaf_iff"
        ),
        congruence: proved(
          "Structure",
          "same_equivalence",
          "substitute",
          "terminal",
          "coarsest"
        ),
        determination: bridge(
          "translation_iff",
          "determination_iff",
          "exact_iff"
        ),
        step: bridge("step_iff", "policy_iff", "read_iff"),
        least: bridge("least_iff"),
        selection: bridge("selection_iff", "selection_determines"),
        evidence: example("erase_iff"),
        controlsRejected,
      },
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// Exhaust the powerset on two successful values and one blocked outcome.
// No test accepts the blocked marker. Every concrete tree has a leaf.
function profiles() {
  const tests = [0, 1, 2, 3];
  const rows = Array.from({ length: 7 }, (_, i) => {
    const mask = i + 1;
    const may = tests.map((q) => (q & mask) !== 0);
    const must = tests.map((q) => (q & mask) === mask);
    const observed = [
      String(may[3]),
      may.join(),
      must.join(),
      may.concat(must).join(),
    ];
    return { mask, may, must, observed };
  });
  const keys = ["exists", "may", "must", "both"];
  const same = (m, n) =>
    rows[m - 1].observed.map((view, i) => view === rows[n - 1].observed[i]);
  const classes = keys.map(
    (_, i) => new Set(rows.map((r) => r.observed[i])).size
  );
  const lost = same(1, 5);
  const changed = same(5, 6);
  const table = Object.fromEntries(
    keys.map((k, i) => [k, [lost[i], changed[i]]])
  );
  const signatures = new Set(Object.values(table).map(String)).size;
  const answer = evalLionSync(JSON.parse(read(model)));
  equal(
    [answer.verified, answer.vacuous, answer.wrongClaim, answer.withoutBlock],
    [true, false, false, []]
  );
  for (const [field, key] of [
    ["possible", "may"],
    ["certain", "must"],
  ]) {
    const expected = [];
    for (const [c, m] of [
      ["clean", 1],
      ["mixed", 5],
      ["other", 6],
    ]) {
      for (const [q, t] of [
        ["zero", 1],
        ["one", 2],
        ["any", 3],
      ]) {
        if (rows[m - 1][key][t]) {
          expected.push({ c, q });
        }
      }
    }
    equal(new Set(answer[field]), new Set(expected));
  }
  return {
    table,
    answer,
    results: { profiles: rows.length, classes, lost, changed, signatures },
  };
}

const { checked, results: proofs } = formal();
const { table, answer, results: measurements } = profiles();
await verify({
  study: "UNIFY.U",
  claim: "unify_u_result",
  report: "unify_u_report",
  finding: "UNIFY.basis",
  page: "unified.md",
  paths: [...paths, model, `${base}/basis.mjs`],
  file: "basis.jsonl",
  chosen: "basis",
  questions: 6,
  partitions: { lost: [0], changed: [1], basis: [0, 1] },
  receipt: { results: { ...measurements, ...proofs }, table, answer, checked },
});
