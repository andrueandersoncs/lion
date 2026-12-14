// Replay with a different observation withheld each time. Search receipts are
// synthetic. The classifier, model, rule evaluation and proof checks are real.
import {
  strictEqual as eq,
  ok,
  deepStrictEqual as same,
} from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion, loadDatabase } from "@lionlang/core";
import {
  classifyChangeRisk,
  isProtectedPath,
} from "../../../packages/factory/src/factory-exec.ts";
import { quoteFactTuple } from "../../../packages/factory/src/ofs-loader.ts";
import { digest } from "../../../packages/factory/src/plan-world.ts";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const model = (name) => read(join(import.meta.dirname, `${name}.lion.json`));
const research = ".lion/research/scale/model.json";
const initial = digest(read(research));
const revision = digest(
  ["factory-exec", "runtime-kernel"].map((name) =>
    readFileSync(`packages/factory/src/${name}.ts`, "utf8")
  )
);
const topic = "identify-risk";
const limit = 12;
const inputs = ["00", "01", "10", "11"];
const rows = (...tuples) => ["fact", ...tuples.map(quoteFactTuple)];
const lookup = (id, collection, status) => [
  ["source", id, `simulated://${id}`, id, collection, "secondary", null],
  ["search_receipt", collection, id, status],
];
const run = async (hidden) => {
  const database = await loadDatabase(read(research));
  const evaluate = (expr) => evalLion(expr, { database });
  const check = (goal) =>
    evaluate([
      "begin",
      ["define", "p", ["proof/prove", goal]],
      [
        "and",
        ["object/get", "p", "proved"],
        ["not", ["object/get", "p", "vacuous", false]],
        ["proof/valid?", ["object/get", "p", "proof"]],
      ],
    ]);
  const write = (...tuples) => evaluate(rows(...tuples));
  const suggestions = () => evaluate(["find", "?x", ["testable", "?x"]]);
  const runnable = () =>
    evaluate(["find", "?x", ["run_probe", "?x", revision]]);
  const open = () =>
    evaluate([
      "find",
      "?q",
      ["and", ["open_obligation", "?q"], ["=", "?q", topic]],
    ]);
  const universe = await evaluate(model("../awareness/universe").policy);
  eq(universe.length, 16);
  await evaluate([
    "begin",
    ...model("../awareness/coverage").slice(1),
    ...model("experiment").slice(1),
    rows(
      ...universe.map((i) => ["risk_scope", i]),
      [
        "obligation",
        topic,
        "Which review model explains the four measured inputs?",
      ],
      ["lead", topic, "Look up the classifier for this revision", 2],
      ["pursues", topic, { revision }],
      ["requires_search", topic, "corpus"],
      ["requires_search", topic, "prior-runs"],
      ...lookup("index", "corpus", "complete"),
      ...lookup("archive", "prior-runs", "timeout"),
      ...lookup("other", "corpus", "complete"),
      ["read_for", "index", topic, 1],
      ["read_for", "index", topic, 2]
    ),
  ]);
  const measure = (x) => {
    const paths = Array.from(
      { length: x[0] === "1" ? limit + 1 : 1 },
      (_, i) =>
        x[1] === "1" && i === 0
          ? "specs/new-area/new-kernel.lion.json"
          : `notes/${i}.txt`
    );
    eq(paths.some(isProtectedPath), x[1] === "1");
    const result = classifyChangeRisk(paths, limit);
    ok(result === "high" || result === "low");
    const value = result === "high" ? "1" : "0";
    const id = digest([revision, paths, limit, result]);
    return {
      value,
      result,
      paths,
      source: id,
      verified: ["verified_measurement", revision, x, id, value],
      record: [
        [
          "source",
          id,
          `urn:sha256:${id}`,
          "Factory risk measurement",
          "Factory",
          "primary",
          null,
        ],
        ["claim", id, id, result, { revision, input: x, value }],
        ["answer", { revision, input: x }, value, id],
      ],
    };
  };
  for (const x of inputs.filter((x) => x !== hidden)) {
    const prior = measure(x);
    await write(...prior.record, prior.verified);
  }
  const exhausted = () =>
    evaluate(["find", "?q", ["and", ["exhausted", "?q"], ["=", "?q", topic]]]);
  same(await exhausted(), []);
  await write(["read_for", "other", topic, 3]);
  same(await exhausted(), [topic]);
  same(await suggestions(), []);
  same(await open(), [topic]);
  await write(...lookup("retry", "prior-runs", "complete"), [
    "read_for",
    "retry",
    topic,
    4,
  ]);
  const candidates = await suggestions();
  same(candidates, [hidden]);
  const [x] = candidates;
  same(await runnable(), []);
  const predictions = await evaluate([
    "find",
    { model: "?m", value: "?v" },
    ["and", ["survives", "?m"], ["forecast", "?m", x, "?v"]],
  ]);
  same(predictions.map((p) => p.value).sort(), ["0", "1"]);
  const plan = predictions.map((p) => [
    "prediction",
    x,
    revision,
    p.model,
    p.value,
  ]);
  await write(["permit_probe", x, revision], plan[0]);
  same(await runnable(), []);
  await write(plan[1]);
  same(await runnable(), [x]);
  const invalid = [
    "prediction",
    x,
    revision,
    predictions[0].model,
    predictions[1].value,
  ];
  same(
    await evaluate([
      "assuming",
      rows(invalid),
      ["find", "?x", ["run_probe", "?x", revision]],
    ]),
    []
  );
  eq(await check(["run_probe", x, revision]), true);
  const outcome = measure(x);
  const stale = JSON.parse(
    JSON.stringify([...outcome.record, outcome.verified]).replaceAll(
      revision,
      "old-revision"
    )
  );
  same(
    await evaluate([
      "assuming",
      rows(...stale),
      ["find", "?m", ["current_risk", "?m"]],
    ]),
    []
  );
  await write(...outcome.record);
  same(await open(), [topic]);
  await write(outcome.verified);
  same(await open(), []);
  same(await runnable(), []);
  const survivor = predictions.find((p) => p.value === outcome.value).model;
  eq(await check(["closed_obligation", topic, "bounded", survivor]), true);
  const reopened = await evaluate([
    "assuming",
    ["retract", quoteFactTuple(outcome.verified)],
    ["find", "?q", ["and", ["open_obligation", "?q"], ["=", "?q", topic]]],
  ]);
  same(reopened, [topic]);
  return {
    hidden,
    selected: x,
    predictions,
    observation: outcome.result,
    files: outcome.paths.length,
    source: outcome.source,
    survivor,
    reopened,
  };
};
const trials = [];
for (const hidden of inputs) {
  trials.push(await run(hidden));
}
eq(initial, digest(read(research)));
console.log(JSON.stringify({ revision, initial, trials }));
