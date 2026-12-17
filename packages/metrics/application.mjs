/** The local controller keeps forecasts outside the candidate and checks the working copy again at Stop. */
import {
  strictEqual as equal,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assess,
  challengeFor,
  challengeText,
  replayApplication,
  scenarios,
} from "../factory/src/application.ts";
import { discriminate } from "./discrimination.mjs";
import {
  indexLionDatabaseFacts,
  loadDecisionLedger,
  validateDecisionRecords,
  verifyResearchRefInIndex,
} from "./src/decision-schema.ts";
import { LOCAL_GATES } from "./src/local-gates.ts";

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
const statePath = () =>
  join(git("rev-parse", "--absolute-git-dir").trim(), "lion-application.json");
const readState = () => JSON.parse(readFileSync(statePath(), "utf8"));
const save = (row) => {
  const data = `${JSON.stringify(row)}\n`;
  appendFileSync(`${statePath()}l`, data, { mode: 0o600 });
  writeFileSync(statePath(), data, { mode: 0o600 });
};
export function snapshot() {
  const h = createHash("sha256");
  for (const file of git(
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard"
  )
    .split("\0")
    .filter(Boolean)
    .sort()) {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    const content = stat
      ? stat.isSymbolicLink()
        ? readlinkSync(file)
        : readFileSync(file)
      : null;
    h.update(
      JSON.stringify([
        file,
        stat?.mode,
        content === null
          ? null
          : createHash("sha256").update(content).digest("hex"),
      ])
    );
  }
  return h.digest("hex");
}
export function beginApplication() {
  const initial = snapshot();
  const challenge = challengeFor(initial);
  const prior = existsSync(statePath()) ? readState() : undefined;
  const head = git("rev-parse", "HEAD");
  const origin =
    prior && !prior.verified
      ? (prior.origin ?? { initial: prior.initial, head: prior.head })
      : { initial, head };
  save({ initial, head, challenge, origin: origin ?? { initial, head } });
  return (
    challengeText(challenge) +
    "\nBefore changing files run bun run knowledge --predict " +
    challenge.nonce +
    " <letters>. This also forecasts all mandatory verification gates will pass. Run bun run verify on the final files."
  );
}
export function predict(nonce, answers) {
  const row = readState();
  equal(
    row.initial,
    snapshot(),
    "Inputs changed. Start a new challenge and reassess."
  );
  ok(!row.report, "Forecast already submitted. Start a new challenge.");
  const report = assess(row.challenge, `PREDICT ${nonce} ${answers}`);
  save({ ...row, report });
  ok(
    replayApplication(report, row.initial),
    "Application forecast failed. Review the cases and use --challenge."
  );
}
export function beginVerification() {
  const row = readState();
  ok(
    replayApplication(row.report, row.initial),
    "Run bun run knowledge --challenge and submit forecasts before verification."
  );
  const { challenge, report, origin, initial, head } = row;
  const attempt = {
    challenge,
    report,
    origin,
    initial,
    head,
    start: snapshot(),
    verified: null,
  };
  save(attempt);
  return attempt;
}
export function stop() {
  const row = readState();
  const now = snapshot();
  if (
    row.origin?.initial === now &&
    row.origin.head === git("rev-parse", "HEAD")
  ) {
    return;
  }
  const required = LOCAL_GATES.map((args) => JSON.stringify(args));
  same(
    row.completed,
    required,
    "Missing mandatory verification gates. Run bun run verify."
  );
  ok(
    row.verified === now &&
      row.start === now &&
      !row.failed &&
      required.length > 0 &&
      replayApplication(row.report, row.initial),
    "Missing or stale forecasts or verification. Run bun run knowledge --challenge if needed, then --predict and bun run verify."
  );
}

function runProperties(project, ids) {
  const checks = project
    .filter((x) => x[0] === "fact")
    .flatMap((x) => (typeof x[1] === "string" ? [x.slice(1)] : x.slice(1)))
    .filter((r) => r[0] === "application_check")
    .map((r) => r.slice(1).map((x) => x[1]));
  same(
    new Set(checks.map(([rule]) => rule)),
    ids,
    "Missing application property"
  );
  const files = [...new Set(checks.map(([, path]) => path))];
  for (const file of files) {
    ok(/^packages\/[a-z-]+\/src\/tests\/[a-z-]+\.test\.ts$/u.test(file), file);
  }
  const dir = mkdtempSync(join(tmpdir(), "lion-observe-"));
  try {
    const report = join(dir, "result.json");
    const args = [
      "x",
      "vitest",
      "run",
      ...files,
      "--testNamePattern",
      checks
        .map(([, , title]) => title.replaceAll(/[.*+?^$()|[\]{}\\]/gu, "\\$&"))
        .join("|"),
    ];
    const detected = discriminate(dir, checks, args);
    execFileSync(
      "bun",
      [
        ...args,
        "--reporter=default",
        "--reporter=json",
        `--outputFile.json=${report}`,
      ],
      { stdio: ["ignore", 2, 2] }
    );
    const results = JSON.parse(readFileSync(report, "utf8"));
    ok(
      results.success && results.numFailedTests === 0,
      "Behavioral checks failed"
    );
    for (const [rule, file, title] of checks) {
      const runs = results.testResults.filter(
        (r) => realpathSync(r.name) === realpathSync(file)
      );
      equal(runs.length, 1, file);
      const matching = runs[0].assertionResults.filter(
        (a) => a.title === title
      );
      equal(matching.length, 1, title);
      equal(matching[0].status, "passed", rule);
    }
    return {
      detected,
      obligations: checks.length,
      passed: results.numPassedTests,
      checkedRules: ids.size,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function auditApplication(rules, project) {
  const ids = new Set(rules.map(([id]) => id));
  const test = challengeFor("controller");
  const cases = scenarios(test);
  same(
    new Set(cases.map((x) => x.rule)),
    ids,
    "Every rule needs a behavioral check"
  );
  const observed = assess(test, "").observations;
  for (const id of ids) {
    same(
      observed
        .filter((o) => o.rule === id)
        .map((o) => o.expected)
        .sort(),
      ["block", "pass"],
      id
    );
  }
  const index = indexLionDatabaseFacts(project);
  const bases = project
    .filter((r) => r[0] === "fact")
    .flatMap((r) => (typeof r[1] === "string" ? [r.slice(1)] : r.slice(1)))
    .filter((r) => r[0] === "application_basis")
    .map((r) => r.slice(1).map((x) => x[1]));
  const decisions = loadDecisionLedger(".").filter(
    (d) => d.status === "active"
  );
  ok(decisions.length);
  same(validateDecisionRecords(decisions), []);
  const expected = decisions.flatMap((d) =>
    d.research_refs.map((r) => [d.id, r.relation, r.id])
  );
  const keys = (rows) => rows.map((r) => JSON.stringify(r)).sort();
  same(
    keys(expected),
    keys(bases),
    "Research bindings changed. Reassess the decision against its sources."
  );
  let killed = 0;
  for (const d of decisions) {
    const chosen = d.options.filter((o) => o.id === d.chosen_option);
    equal(chosen.length, 1, d.id);
    same(validateDecisionRecords([{ ...d, options: chosen }]), [], d.id);
    for (const ref of d.research_refs) {
      equal(ref.database, "factory/project.json");
      equal(verifyResearchRefInIndex(ref, index), null, d.id);
    }
    for (const mutation of [
      {
        mechanical_verification: {
          method: "Verify the decision by checking it.",
          positive_checks: ["The decision is correct."],
          negative_checks: ["The decision is correct."],
        },
      },
      {
        expected_results: {
          positive_indicators: ["Success."],
          negative_indicators: ["SUCCESS!"],
        },
      },
      {
        mitigations: d.mitigations.map((m) => ({
          ...m,
          techniques: ["Accept this tradeoff."],
        })),
      },
      {
        search_boundary: {
          ...d.search_boundary,
          reason: "We are done because we stopped.",
        },
      },
      { options: [] },
      { options: [...chosen, { ...chosen[0], id: "duplicate" }] },
      { mitigations: d.mitigations.slice(1) },
      { search_boundary: undefined },
      { research_refs: [] },
      {
        mechanical_verification: {
          ...d.mechanical_verification,
          negative_checks: [],
        },
      },
      { expected_results: { ...d.expected_results, positive_indicators: [] } },
    ]) {
      ok(
        validateDecisionRecords([{ ...d, ...mutation }]).length,
        `${d.id} survived ${Object.keys(mutation)}`
      );
      killed++;
    }
  }
  return {
    ...runProperties(
      project,
      new Set([
        ...ids,
        ...project
          .filter((r) => r[0] === "fact")
          .flatMap((r) =>
            typeof r[1] === "string" ? [r.slice(1)] : r.slice(1)
          )
          .filter((r) => r[0] === "agent_order")
          .map((r) => r[1][1]),
      ])
    ),
    decisions: decisions.length,
    researchLinks: expected.length,
    killed,
    scenarios: observed.length,
  };
}
