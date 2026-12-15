import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";

export const base = ".lion/proofs/unified";
export const env = {
  ...process.env,
  PATH: `${process.env.PATH}:${resolve(".lion/contexts/toolchain/bin")}`,
};
export const read = (path) => readFileSync(path, "utf8");
export const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", env });
const revision = "081721ec48e9253b2f1f0053904eb6c1df39e9e1";
for (const path of ["packages/core/src", "bun.lock"]) {
  equal(
    run("git", "rev-parse", `${revision}:${path}`),
    run("git", "rev-parse", `HEAD:${path}`)
  );
  equal(run("git", "status", "--porcelain", "--", path), "");
}
ok(run("lean", "--version").includes("version 4.21.0,"));

export function reject(source, original, replacement, signal) {
  const mutant = source.replace(original, replacement);
  ok(source !== mutant);
  const r = spawnSync("lean", ["--stdin"], {
    input: mutant,
    env,
    encoding: "utf8",
  });
  equal(r.status, 1);
  ok(r.stdout.includes(signal), r.stdout);
  return true;
}

// Check live research records separately from the pinned experiment. The
// database contains this study and can grow without changing past receipts.
export async function verify({
  study,
  claim,
  report,
  finding,
  page,
  paths,
  file,
  chosen,
  questions,
  partitions,
  receipt,
}) {
  const { results, table, missed = {}, predictedTable = table } = receipt;
  for (const [metric, forecast] of Object.entries(missed)) {
    ok(
      Object.hasOwn(results, metric) &&
        JSON.stringify(results[metric]) !== JSON.stringify(forecast)
    );
  }
  const inputs = Object.fromEntries(
    [...paths, `${base}/audit.mjs`, "bun.lock"].map((p) => [
      p,
      createHash("sha256").update(read(p)).digest("hex"),
    ])
  );
  const log = `${JSON.stringify({ study, revision, inputs, ...receipt })}\n`;
  if (process.argv.includes("--emit")) {
    process.stdout.write(log);
    return;
  }
  equal(log, read(`${base}/${file}`));
  const database = await openProjectDatabase("factory/project.json");
  const audit = await evalLion(
    {
      missing: ["query", ["project_undefined", "?id"]],
      forecasts: ["query", ["predicts", study, "?q", "?value"]],
      answers: ["query", ["answer", "?q", "?value", claim]],
      claim: ["query", ["claim", claim, report, "?quote", "?facts"]],
      agenda: [
        "query",
        ["research_agenda", study, "?id", "?_", "?chosen", "?_", "?worst"],
      ],
      groups: ["query", ["research_partition", study, "?id", "?_", "?models"]],
      review: ["query", ["research_review", study, claim, "?learned", "?next"]],
      goal: [
        "query",
        [
          "project_link",
          ["quote", "goal"],
          "UNIFY.1",
          ["quote", "research"],
          finding,
        ],
      ],
      request: [
        "query",
        ["register_link", "S29", "traces_to", `research:${finding}`],
      ],
    },
    { database }
  );
  equal(audit.missing, []);
  equal(audit.review.length, 1);
  equal(audit.goal, [{}]);
  equal(audit.request, [{}]);
  equal(audit.claim.length, 1);
  equal(audit.claim[0].facts, results);
  ok(read(`.lion/research/behaviour/${page}`).includes(audit.claim[0].quote));
  const expected = Object.entries(results).map(([metric, value]) => ({
    q: { experiment: study, metric },
    value,
  }));
  const predictions = expected.map(({ q, value }) => ({
    q,
    value: Object.hasOwn(missed, q.metric) ? missed[q.metric] : value,
  }));
  for (const [rows, reference] of [
    [audit.forecasts, predictions],
    [audit.answers, expected],
  ]) {
    equal(rows.length, expected.length);
    equal(new Set(rows), new Set(reference));
  }
  equal(audit.agenda.length, questions);
  for (const row of audit.agenda) {
    equal(row.chosen, chosen);
  }
  for (const [id, indices] of Object.entries(partitions)) {
    const values = Object.groupBy(Object.keys(predictedTable), (k) =>
      JSON.stringify(indices.map((i) => predictedTable[k][i]))
    );
    const groups = audit.groups
      .filter((r) => r.id === id)
      .map((r) => new Set(r.models));
    equal(
      new Set(groups),
      new Set(Object.values(values).map((g) => new Set(g)))
    );
    equal(
      audit.agenda.find((row) => row.id === id).worst,
      Math.max(...groups.map((g) => g.size))
    );
  }
  console.log({ study, forecasts: expected.length, missed, results });
}
