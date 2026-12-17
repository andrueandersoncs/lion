/** Negative controls alter inputs or observed outputs, never expected values.
 * Each entry belongs to a specific property. Shared obligations reuse its run. */
import {
  strictEqual as equal,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { heldAssertion } from "../factory/src/acceptance.ts";

const controls = new Map([
  [
    "AG.1",
    ["expect(rows).toContainEqual", "expect(rows.slice(0,0)).toContainEqual"],
  ],
  ["AG.2", ["result.candidates.at(-1)", "result.candidates.at(0)"]],
  ["AG.3", ["md.split(", "(md+md).split("]],
  [
    "AG.4",
    [
      "completeEvidence(intentRequirements, partial)",
      "completeEvidence(intentRequirements, rows)",
    ],
  ],
  ["AG.5", ["check({ ...t, ...change }).admitted", "check(t).admitted"]],
  [
    "AG.6",
    [
      "result.ready).toContain(id)",
      "result.ready.filter(x=>x!==id)).toContain(id)",
    ],
  ],
  ["AG.7", ["queryDb(db, decisions)", "queryDb(db, decisions).slice(1)"]],
  ["AG.9", ["workerBrief(line).intentBrief", "'accepted'"]],
  ["AG.10", ["check(t).compared", "[...check(t).compared,1]"]],
  ["AG.11", ["evalLionSync(proofs, { database })"]],
  ["AG.12", ["methodRevision(task, path)", "methodRevision(task, file)"]],
  ["AG.13", ['result.includes("AG.11 ")', '!result.includes("AG.11 ")']],
  [
    "AG.14",
    [
      "expect(result).toContain(`control-",
      "expect(result.replaceAll('control-', '')).toContain(`control-",
    ],
  ],
  ["AG.15", ['choose(initial, "property").state', '"verified"']],
  [
    "AG.16",
    ["replayApplication(report, String(n))", "replayApplication(report, n)"],
  ],
  [
    "AG.17",
    [
      "researchProblems(plan)",
      "researchProblems([...agenda, belief, forecast])",
    ],
  ],
  [
    "AG.18",
    [
      "researchProblems([...candidates, choice, basis])",
      "researchProblems([...candidates, basis, choice])",
    ],
  ],
  [
    "K.recall",
    [
      'prompt.includes("AUTHOR_REASONING")',
      '(prompt+"AUTHOR_REASONING").includes("AUTHOR_REASONING")',
    ],
  ],
  [
    "K.search",
    [
      "validateDecisionRecords([base])",
      "validateDecisionRecords([{...base,options:[]}])",
    ],
  ],
  [
    "K.evidence",
    [
      "verifyAssessments([source], [], rows.slice(1))",
      "verifyAssessments([source], [], rows)",
    ],
  ],
  ["K.priority", ["expect(values)"]],
  [
    "changing the governing facts reverses the same proposal and missing evidence stays unknown",
    [").toEqual(["],
  ],
  [
    "calibration distinguishes a held assertion from a crash or unrelated failure",
    ["heldAssertion([crash], file)", "heldAssertion([failure], file)"],
  ],
]);

function copyInputs(root) {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 }
  )
    .split("\0")
    .filter(Boolean);
  const deps = new Set(["node_modules"]);
  for (const file of files) {
    if (!existsSync(file)) {
      continue;
    }
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    if (lstatSync(file).isSymbolicLink()) {
      symlinkSync(readlinkSync(file), path);
      continue;
    }
    copyFileSync(file, path);
    if (file.endsWith("/package.json")) {
      deps.add(join(dirname(file), "node_modules"));
    }
  }
  for (const dep of deps) {
    if (existsSync(dep)) {
      symlinkSync(resolve(dep), join(root, dep), "dir");
    }
  }
}

function inject(root, checks) {
  const bound = new Map();
  const used = new Set();
  for (const [id, file, title] of checks) {
    const control = controls.has(title) ? title : id;
    if (!controls.has(control)) {
      continue;
    }
    ok(!used.has(control), control);
    used.add(control);
    const key = JSON.stringify([file, title]);
    ok(!bound.has(key), title);
    const source = readFileSync(join(root, file), "utf8");
    const [from, to] = controls.get(control);
    const path = join(root, file);

    const start = source.indexOf(title);
    const pos = source.indexOf(from, start);
    const end = source
      .slice(start + title.length)
      .search(/\bit\.(?:effect\.)?prop\(/u);
    ok(
      start >= 0 &&
        pos > start &&
        (end < 0 || pos < start + title.length + end),
      `${id} control needs review`
    );
    bound.set(key, source.slice(0, pos).split("\n").length);
    // Both independent priority assertions observe the same production fault.
    if (id === "K.priority") {
      const policyPath = join(
        root,
        "packages/factory/src/lion/application.json"
      );
      const program = JSON.parse(readFileSync(policyPath, "utf8"));
      const rules = program.filter(
        (x) =>
          Array.isArray(x) &&
          x[0] === "rule" &&
          Array.isArray(x[3]) &&
          Array.isArray(x[3][2]) &&
          x[3][2][1] === id
      );
      equal(rules.length, 1, id);
      const goal = rules[0];
      const whenClause = goal.at(-1);
      same(whenClause[0], "when");
      goal[goal.length - 1] = [
        "when",
        ["or", whenClause[1], ["=", ["get", "?x", ["quote", "agentHours"]], 0]],
      ];
      writeFileSync(policyPath, JSON.stringify(program));
    }
    if (id === "AG.11") {
      const proof = join(
        root,
        "packages/factory/src/lion/engineering-proofs.json"
      );
      const program = JSON.parse(readFileSync(proof, "utf8"));
      const letForm = program.at(-1);
      const result = letForm[2];
      same(result.vacuous, "covVacuous");
      result.vacuous = true;
      writeFileSync(proof, JSON.stringify(program));
    }
    if (to === undefined) {
      continue;
    }
    ok(from !== to, id);
    writeFileSync(
      path,
      source.slice(0, pos) + to + source.slice(pos + from.length)
    );
  }
  same(used, new Set(controls.keys()));
  same(
    new Set(bound.keys()),
    new Set(checks.map(([, file, title]) => JSON.stringify([file, title])))
  );
  return bound;
}

export function discriminate(dir, checks, args) {
  const root = join(dir, "candidate");
  copyInputs(root);
  const locations = inject(root, checks);
  const report = join(dir, "controls.json");
  const result = spawnSync(
    "bun",
    [...args, "--reporter=json", `--outputFile=${report}`],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 240_000,
      maxBuffer: 32 * 1024 * 1024,
    }
  );
  if (result.error) {
    throw result.error;
  }
  equal(
    result.status,
    1,
    "Negative controls did not produce test failures " +
      result.stderr.slice(-500)
  );
  const data = JSON.parse(readFileSync(report, "utf8"));
  for (const [rule, file, title] of checks) {
    const matches = data.testResults
      .filter((r) => realpathSync(r.name) === realpathSync(join(root, file)))
      .flatMap((r) => r.assertionResults.filter((a) => a.title === title));
    equal(matches.length, 1, rule);
    const [a] = matches;
    equal(a.status, "failed", `${rule} survived its negative control`);
    const line = locations.get(JSON.stringify([file, title]));
    ok(
      heldAssertion(a.failureMessages, file, line) &&
        /Failure: AssertionError: expected/iu.test(a.failureMessages[0]),
      `${rule} unknown failure ${a.failureMessages[0]?.slice(0, 400)}`
    );
  }
  equal(data.numFailedTests, controls.size);
  equal(data.numPassedTests, 0);
  return controls.size;
}
