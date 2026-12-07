// Shared stage-by-stage grader library for `skills/lion-research/evals/*`.
// Self-contained Node/Bun ESM with zero workspace or npm dependencies.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkQuotes, claimsOf } from "../scripts/check-quotes.mjs";
import { isMain } from "../scripts/lion.mjs";

/** What separates the words of a command. */
const SPACES = /\s+/;
const PLAN_CHECK = /^Questions the plan names/;

export const STAGES = ["reading", "framing", "conclusions", "page", "report"];

/** Reads the case's known-correct checks from `answers.json` in `evalDir`. */
export const loadAnswers = (evalDir) =>
  JSON.parse(readFileSync(join(evalDir, "answers.json"), "utf8")).checks;

/** The Lion queries among the checks, as one record a single run answers. */
export const queriesOf = (checks) =>
  Object.fromEntries(
    checks.flatMap((check) =>
      check.query === undefined ? [] : [[check.check, check.query]]
    )
  );

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a query's result is what the check expects of it. */
const expected = (expect, value) => {
  if (expect === "some") {
    return Array.isArray(value) && value.length > 0;
  }
  if (expect === "none") {
    return Array.isArray(value) && value.length === 0;
  }
  return sameValue(value, expect);
};

/** Evaluates a regex check pattern with optional leading `(?i)` flag. */
export const matchRegex = (pattern, text) => {
  const caseInsensitive = pattern.startsWith("(?i)");
  const body = caseInsensitive ? pattern.slice(4) : pattern;
  return new RegExp(body, caseInsensitive ? "i" : "").test(text);
};

/** All the wording a run of page-check.json gave, as one text. */
const wordingOf = (results) => JSON.stringify(results ?? {});

/** Whether the page passes a check of its own: it runs, it is plain, or it matches. */
const pageVerdict = (wanted, page, pageMatch) => {
  if (page === undefined) {
    return [false, "page-check.json did not run"];
  }
  if (wanted === "runs") {
    return [true, ""];
  }
  if (wanted === "plain") {
    const named = Object.entries(page).filter(([name]) =>
      PLAN_CHECK.test(name)
    );
    return [
      named.every(([, found]) => Array.isArray(found) && found.length === 0),
      JSON.stringify(named),
    ];
  }
  if (pageMatch === "regex") {
    return [
      matchRegex(wanted, wordingOf(page)),
      `the page's wording has no match for /${wanted}/`,
    ];
  }
  return [
    wordingOf(page).includes(wanted),
    `the page's wording has no ${wanted}`,
  ];
};

const makeKinds = ({ pageMatch = "substring", reportMatch = "regex" } = {}) => [
  [
    "quotes",
    (_, { quotes }) =>
      quotes === undefined
        ? [false, "no model.json"]
        : [
            quotes.missing === 0,
            `${quotes.missing} quotes not found in their source`,
          ],
  ],
  [
    "query",
    (check, { queried }) => {
      if (queried === undefined) {
        return [false, "no model.json or query failed"];
      }
      const value = queried[check.check];
      return [expected(check.expect, value), `gave ${JSON.stringify(value)}`];
    },
  ],
  [
    "file",
    (check, { files }) => [files.includes(check.file), `no ${check.file}`],
  ],
  ["page", (check, { page }) => pageVerdict(check.page, page, pageMatch)],
  [
    "report",
    (check, { report }) => {
      if (report === undefined) {
        return [false, "no report.md"];
      }
      const matched =
        reportMatch === "regex-ci"
          ? matchRegex(check.report, report)
          : new RegExp(check.report).test(report);
      return [matched, `no match for /${check.report}/`];
    },
  ],
];

/**
 * The verdict on each check, from what was found in the run:
 * `queried`, the result of each check's query; `quotes`, the quote check;
 * `page`, the result of page-check.json, or undefined when it failed;
 * `report`, the report's text; and `files`, the names present.
 */
export const verdicts = (checks, found, options = {}) => {
  const kinds = makeKinds(options);
  return checks.map((check) => {
    const kind = kinds.find(([key]) => check[key] !== undefined);
    const [pass, detail] = kind
      ? kind[1](check, found)
      : [false, "a check of a kind this grader does not know"];
    return { ...check, detail, pass };
  });
};

/** Runs the Lion command on a program and a copy of the model. */
const runLionOnModel = (program, model) => {
  const scratch = mkdtempSync(join(tmpdir(), "lion-grade-"));
  const database = join(scratch, "model.json");
  copyFileSync(model, database);
  const file = join(scratch, "program.json");
  writeFileSync(file, JSON.stringify(program));
  const named = process.env.LION_CLI?.trim().split(SPACES) ?? [];
  const [command, ...rest] =
    named.length > 0 && named[0] !== ""
      ? named
      : ["bunx", "@lionlang/cli@latest"];
  const run = spawnSync(
    command ?? "bunx",
    [...rest, file, "--database", database],
    { encoding: "utf8" }
  );
  try {
    return run.status === 0 ? JSON.parse(run.stdout) : undefined;
  } catch {
    return;
  }
};

const readText = (path) =>
  existsSync(path) ? readFileSync(path, "utf8") : undefined;

/** Finds report.md (plus optional alternate report paths or agent.json transcript). */
export const findReport = (
  folder,
  extraReportPaths = [],
  allowTranscriptFallback = false
) => {
  const candidates = [
    join(folder, "report.md"),
    ...extraReportPaths.map((segments) => join(folder, ...segments)),
  ];
  for (const candidate of candidates) {
    const text = readText(candidate);
    if (text !== undefined) {
      return text;
    }
  }
  if (!allowTranscriptFallback) {
    return undefined;
  }
  // Fallback to agent transcript final message if --bare wrote no report.md.
  const agent = readText(join(folder, "agent.json"));
  if (agent !== undefined) {
    try {
      const parsed = JSON.parse(agent);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const last = [...list].reverse().find((m) => m?.type === "result");
      if (typeof last?.result === "string") {
        return last.result;
      }
    } catch {
      // ignore malformed transcript
    }
  }
  return undefined;
};

/** Grades a finished research folder and prints per-stage results. */
export const gradeFolder = (folder, options) => {
  const {
    allowMissingModel = true,
    allowTranscriptFallback = true,
    evalDir,
    extraReportPaths = [],
    pageMatch = "regex",
    reportMatch = "regex-ci",
  } = options;
  const model = join(folder, "model.json");
  const hasModel = existsSync(model);
  if (!(hasModel || allowMissingModel)) {
    console.error(
      `There is no model.json in ${folder}. Pass the research folder of a finished run.`
    );
    process.exit(1);
  }
  const checks = loadAnswers(evalDir);
  const quoted = hasModel
    ? checkQuotes(claimsOf(JSON.parse(readFileSync(model, "utf8"))), (source) =>
        readText(join(folder, "sources", `${source}.txt`))
      )
    : undefined;
  const pageCheck = join(folder, "page-check.json");
  const results = verdicts(
    checks,
    {
      files: ["explorer.html", "report.md", "page-check.json"].filter((name) =>
        existsSync(join(folder, name))
      ),
      page:
        hasModel && existsSync(pageCheck)
          ? runLionOnModel(JSON.parse(readFileSync(pageCheck, "utf8")), model)
          : undefined,
      queried: hasModel ? runLionOnModel(queriesOf(checks), model) : undefined,
      quotes:
        quoted === undefined ? undefined : { missing: quoted.missing.length },
      report: findReport(folder, extraReportPaths, allowTranscriptFallback),
    },
    { pageMatch, reportMatch }
  );
  for (const stage of STAGES) {
    const mine = results.filter((result) => result.stage === stage);
    const passed = mine.filter((result) => result.pass).length;
    console.log(`${stage.padEnd(12)} ${passed} of ${mine.length}`);
    for (const result of mine.filter((each) => !each.pass)) {
      console.log(`  failed  ${result.check}: ${result.detail}`);
    }
  }
  return results;
};

/** Creates a case-specific grader with standard exports and CLI entry. */
export const createGrader = (options) => {
  const caseAnswers = () => loadAnswers(options.evalDir);
  const caseVerdicts = (checks, found) => verdicts(checks, found, options);
  const runCli = (folder = resolve(process.argv[2] ?? ".")) => {
    const results = gradeFolder(folder, options);
    process.exit(results.every((result) => result.pass) ? 0 : 1);
  };
  return {
    STAGES,
    answers: caseAnswers,
    isMain,
    queriesOf,
    runCli,
    verdicts: caseVerdicts,
  };
};
