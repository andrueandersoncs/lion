// From the Lion root. Bun 1.4.3, Lean 4.21.0.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const dir = ".lion/proofs/basis";
const read = (file) => readFileSync(file, "utf8");
const log = `${dir}/transcript.jsonl`;
const pin = JSON.parse(read(log));
const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", env });
for (const revision of [pin.revision, "HEAD"]) {
  equal(
    run("git", "rev-parse", `${revision}:packages/core/src`).trim(),
    pin.core
  );
}
equal(
  run("git", "status", "--porcelain", "--", "packages/core/src", "bun.lock"),
  ""
);
equal(Bun.version, pin.bun);
ok(run("lean", "--version").includes("version 4.21.0,"));
const law = `${dir}/Observation.lean`;
const checked = run("lean", law);
equal(checked, read(`${dir}/law.txt`));
ok(!checked.includes("sorryAx"));
const mutant = read(law).replace(
  "profile step other t := by",
  "profile step other s := by"
);
ok(mutant !== read(law));
const failure = spawnSync("lean", ["--stdin"], {
  env,
  input: mutant,
  encoding: "utf8",
});
equal(failure.status, 1);
ok(failure.stdout.includes("error:"));
run("bun", `${dir}/run.mjs`);
const result = JSON.parse(read(pin.result));
const rows = [39, 47].map((i) => {
  const start = result.rows[i],
    end = result.rows[i - 4];
  equal(start.facts, ["a", "b", "c"]);
  equal(end.facts, ["a", "b"]);
  equal(start.order, end.order);
  return [
    "remove_c",
    i,
    start.polynomial.join("+"),
    start.selection,
    end.polynomial.join("+"),
    end.selection,
  ];
});
const receipt = JSON.parse(read(`${dir}.lion.json`));
const digest = createHash("sha256").update(read(log)).digest("hex");
equal(
  receipt.find((r) => r[0] === "fact"),
  ["fact", ["checked_inputs", pin.revision, log, digest], ...rows]
);
equal(evalLionSync(receipt), {
  verified: true,
  vacuous: false,
  wrongClaim: false,
  omitted: false,
  sameWinner: false,
  stale: false,
});
const database = await openProjectDatabase("factory/project.json");
const audit = await evalLion(
  {
    missing: ["query", ["project_undefined", "?id"]],
    predictions: ["query", ["predicts", result.study, "?q", "?v"]],
    observations: ["query", ["answer", "?q", "?v", "basis_test"]],
    claim: [
      "query",
      ["claim", "basis_test", "basis_report", "?quote", "?data"],
    ],
    sources: [
      "query",
      [
        "and",
        ["research_basis", result.study, "?id", "?_", "?_", "?_", "?_", "?_"],
        ["source", "?id", "?url", "?_", "?_", "?_", "?_"],
      ],
    ],
  },
  { database }
);
const report = read(".lion/research/behaviour/foundation.md");
equal(audit.missing, []);
equal(audit.claim.length, 1);
ok(report.includes(audit.claim[0].quote));
equal(audit.claim[0].data, result.outcomes);
equal(audit.sources.length, 6);
for (const { url } of audit.sources) {
  ok(report.includes(url), url);
}
const compare = (actual, values) => {
  const expected = Object.entries(values).map(([metric, v]) => ({
    q: { experiment: result.study, metric },
    v,
  }));
  equal(actual.length, expected.length);
  equal(new Set(actual), new Set(expected));
};
compare(audit.predictions, result.predictions);
compare(audit.observations, result.outcomes);
console.log({
  theorems: checked.trim().split("\n").length,
  sources: audit.sources.length,
  forecasts: audit.predictions.length,
  misses: result.misses,
  receipt: true,
  ...result.outcomes,
});
