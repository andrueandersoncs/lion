#!/usr/bin/env node
// Host probe of Lion CLI, static checker, docs, and runtime internals for the Strata research run.
// Usage: node research/probes/strata-cli/run.mjs > research/sources/lion-host-st-2026-12-02.txt
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join("packages", "cli", "dist", "bin.mjs");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const cliVer = JSON.parse(
  readFileSync("packages/cli/package.json", "utf8")
).version;
const coreVer = JSON.parse(
  readFileSync("packages/core/package.json", "utf8")
).version;
const day = new Date().toISOString().slice(0, 10);

const runCli = (args) => {
  try {
    const out = execFileSync("node", [cli, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { exit: 0, out: out.trim() };
  } catch (e) {
    return {
      exit: e.status ?? 1,
      out: `${e.stdout ?? ""}${e.stderr ?? ""}`.trim(),
    };
  }
};

console.log(
  `Lion CLI & host capabilities probed for Strata research with @lionlang/cli ${cliVer} (core ${coreVer}) at commit ${commit}, ${day}.`
);
console.log("");

// 1. CLI subcommand inventory
const help = runCli(["--help"]);
const subcommands = [];
let inSub = false;
for (const line of help.out.split("\n")) {
  if (line.trim() === "SUBCOMMANDS") {
    inSub = true;
    continue;
  }
  if (inSub && /^\s{2}[a-z][a-z-]*\s+/.test(line)) {
    subcommands.push(line.trim().split(/\s+/)[0]);
  }
}
console.log("== CLI subcommands");
console.log(`shipped_subcommands: ${subcommands.join(", ")}`);
for (const cmd of [
  "view",
  "holes",
  "edit",
  "find",
  "refs",
  "doc",
  "skill",
  "rename",
  "move",
  "check-certificate",
  "merge-file",
]) {
  const present = subcommands.includes(cmd);
  console.log(`subcommand_${cmd}: ${present}`);
}
console.log("");

// 2. lion check on typed hole, prose claim, and leaky handle
const tmp = (name, obj) => {
  const p = join(tmpdir(), `lion-st-probe-${name}.json`);
  writeFileSync(p, JSON.stringify(obj, null, 2));
  return p;
};

const holePath = tmp("hole", [
  "begin",
  [
    "schema",
    "Cents",
    [
      "schema/allOf",
      "value/integer?",
      ["lambda", ["n"], ["number/greaterThanOrEqualTo", "n", 0]],
    ],
  ],
  [
    "define",
    "refund",
    [
      "lambda",
      [["amount", "Cents"]],
      ["hole", "refund_policy", "Cents"],
      "Cents",
    ],
  ],
  ["refund", 10],
]);
const holeCheck = runCli(["check", holePath]);
unlinkSync(holePath);
console.log("== lion check on typed hole");
console.log(`exit=${holeCheck.exit}`);
console.log(holeCheck.out);
console.log("");

const prosePath = tmp("prose", [
  "begin",
  [
    "relation",
    "account",
    ["id", "balance"],
    {
      key: "id",
      description:
        "Balance is always non-negative and never fails for every caller.",
    },
  ],
  ["fact", ["account", "a1", -50]],
  ["query", ["account", "?id", "?balance"]],
]);
const proseCheck = runCli(["check", prosePath]);
unlinkSync(prosePath);
console.log("== lion check on prose claim in relation description");
console.log(`exit=${proseCheck.exit}`);
console.log(proseCheck.out);
console.log("");

const leakPath = tmp("leak", [
  "begin",
  [
    "define",
    "openHandle",
    ["lambda", ["name"], { handle: "name", closed: false }],
  ],
  [
    "define",
    "closeHandle",
    ["lambda", ["h"], ["object/set", "h", "closed", true]],
  ],
  [
    "define",
    "leakyBranch",
    [
      "lambda",
      ["flag"],
      [
        "begin",
        ["define", "h", ["openHandle", "db"]],
        ["cond", ["flag", ["closeHandle", "h"]], ["else", "forgot-close"]],
      ],
    ],
  ],
  ["leakyBranch", false],
]);
const leakCheck = runCli(["check", leakPath]);
unlinkSync(leakPath);
console.log("== lion check on unclosed branch resource");
console.log(`exit=${leakCheck.exit}`);
console.log(leakCheck.out);
console.log("");

// 3. Static contract-check elision check in sf-lambda / eval-compiled
const sfLambda = readFileSync("specs/sf-lambda.lion.json", "utf8");
const hasElision = /elid|unchecked|proven.*contract/i.test(sfLambda);
console.log("== Lambda contract check elision");
console.log(`sf_lambda_has_proven_contract_elision: ${hasElision}`);
console.log("");

// 4. Incremental content-addressed proof cache & unsat-core replay check
const proofFiles = [
  "packages/core/src/logic/proof.ts",
  "packages/core/src/logic/smt.ts",
  "packages/core/src/logic/solver.ts",
]
  .map((p) => readFileSync(p, "utf8"))
  .join("\n");
const hasUnsatCoreCache =
  /unsat.?core.?replay|proof.?cache|interface_hash/i.test(proofFiles);
const hasRlimit = /rlimit/i.test(proofFiles);
const hasHashCons = /hashCons|hash_cons/i.test(proofFiles);
console.log(
  "== Proof caching, unsat-core replay, rlimit, hash-consing in core"
);
console.log(`core_has_unsat_core_proof_cache: ${hasUnsatCoreCache}`);
console.log(`core_has_deterministic_rlimit: ${hasRlimit}`);
console.log(`core_has_hash_consed_smt_terms: ${hasHashCons}`);
console.log("");

// 5. Docs onboarding & Big-O cost clauses
const llmsTxt = readFileSync("docs/llms.txt", "utf8");
const llmsFull = readFileSync("docs/llms-full.txt", "utf8");
const costMatches = (llmsFull.match(/Cost:\s*O\(/g) || []).length;
const hasLearnInY =
  existsSync("docs/learn-lion.json") ||
  existsSync("examples/learn-lion.json") ||
  /learn lion in y minutes/i.test(llmsTxt);
console.log("== Agent onboarding & measured stdlib Cost annotations");
console.log(`llms_txt_bytes: ${Buffer.byteLength(llmsTxt, "utf8")}`);
console.log(`llms_full_txt_bytes: ${Buffer.byteLength(llmsFull, "utf8")}`);
console.log(`stdlib_cost_big_o_clauses_in_llms_full: ${costMatches}`);
console.log(`single_file_executable_learn_lion_exists: ${hasLearnInY}`);
console.log("");

// 6. Verify --live hot-swap in serve/repl
const serveHelp = runCli(["serve", "--help"]);
const hasLiveSwap = /--live|--verify-alongside/i.test(serveHelp.out);
console.log("== Live verified hot-swap in CLI");
console.log(`serve_has_live_verified_hotswap: ${hasLiveSwap}`);
