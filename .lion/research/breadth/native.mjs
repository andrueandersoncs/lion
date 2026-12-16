// Public checks on fresh databases. A named proof claim attaches the
// relation, so test the schema on the actual result independently as well.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const integer = "value/integer?";
const relation = (name) => ["relation", name, ["x"], { schema: "Input" }];
const get = (r, k) => ["object/get", r, ["quote", k]];
const judgments = {
  proof: "p",
  valid: ["proof/valid?", "p"],
  bound: ["proof/valid?", "p", ["quote", "best"]],
  wrong: ["proof/valid?", "p", ["quote", "a"]],
};
const prove = ["define", "p", ["proof/prove", "best", "Claim"]];
function live(columns) {
  const row = ["array/head", "rows"];
  return [
    ["define", "rows", ["query", ["best", ...columns.map((k) => `?${k}`)]]],
    {
      ...judgments,
      rows: "rows",
      fits: ["schema/fits?", row, "Claim"],
      why: ["why", ["best", ...columns.map((k) => get(row, k))]],
    },
  ];
}

export function extrema(mode, x, y, op = "=") {
  const head = ["best", ["aggregate/min", "?x"], ["aggregate/max", "?x"]];
  const a = ["a", "?x"],
    b = ["b", "?x"];
  const rule = ["rule", head, a];
  const same = ["fact", ["a", x], ["a", y]];
  const separate = ["fact", ["a", x], ["b", y]];
  const other = relation("b");
  const forms = {
    one: [rule, same],
    two: [other, rule, ["rule", head, b], separate],
    inherited: [other, rule, ["rule", ["best", "?x", "?x"], b], separate],
    given: [rule, ["fact", ["a", x], ["best", y, y]]],
    join: [
      other,
      ["rule", head, a, b],
      ["fact", ...same.slice(1), ["a", Math.max(x, y) + 1], ["b", x], ["b", y]],
    ],
    filter: [
      ["rule", head, a, ["number/lessThan", "?x", Math.max(x, y) + 1]],
      [...same, ["a", Math.max(x, y) + 1]],
    ],
  };
  return [
    "begin",
    ["schema", "Input", { x: integer }],
    [
      "schema",
      "Claim",
      ["lambda", ["r"], [op, get("r", "lo"), get("r", "hi")]],
    ],
    relation("a"),
    ["relation", "best", ["lo", "hi"]],
    ...forms[mode],
    prove,
    ...live(["lo", "hi"]),
  ];
}

export function collection(kind, values, limit) {
  const shape = [
    "schema/arrayOf",
    integer,
    ...(limit === undefined ? [] : [limit]),
  ];
  return [
    "begin",
    ["schema", "Input", { x: integer, id: integer }],
    ["schema", "Claim", { answer: shape }],
    ["relation", "a", ["x", "id"], { schema: "Input" }],
    ["relation", "best", ["answer"]],
    ["rule", ["best", [`aggregate/${kind}`, "?x"]], ["a", "?x", "?id"]],
    ["fact", ...values.map((x, i) => ["a", x, i])],
    prove,
    ...live(["answer"]),
  ];
}

const read = (path) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
function declaration(module, name) {
  const text = read(`packages/core/src/logic/${module}.ts`);
  const tree = ts.createSourceFile(
    `${module}.ts`,
    text,
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(tree.parseDiagnostics.length, 0);
  const declarations = tree.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => [...s.declarationList.declarations])
    .filter((d) => d.name.text === name);
  invariant.equal(declarations.length, 1);
  return declarations[0].initializer;
}

function inventory() {
  const spec = JSON.parse(read("specs/aggregate-kernel.lion.json"));
  const names = spec.constants.find((c) => c.name === "BUILTIN_AGGREGATE_KINDS")
    .value[1];
  const history = JSON.parse(read(".lion/kernel-audit/rows.json"))
    .filter((r) => r.area === "Library" && r.name.startsWith("aggregate/"))
    .map((r) => r.name.split("/")[1]);
  const registry = declaration("aggregates", "AGGREGATORS");
  invariant.ok(ts.isObjectLiteralExpression(registry));
  const actual = registry.properties.map((p) => p.name.text);
  const gate = declaration("proof", "SUPPORTED_RULE_AGGREGATES");
  invariant.ok(
    ts.isNewExpression(gate) && ts.isArrayLiteralExpression(gate.arguments[0])
  );
  const enabled = gate.arguments[0].elements.map((x) => x.text);
  invariant.equal(new Set(names).size, 21);
  invariant.equal(names.length, 21);
  invariant.deepEqual(actual.toSorted(), names.toSorted());
  invariant.deepEqual(history.toSorted(), names.toSorted());
  invariant.deepEqual(
    names.filter((k) => enabled.includes(k)).sort(),
    enabled.toSorted()
  );
  return { names, enabled };
}

// Each argument is a single deferred rule-head term, including parameterized
// aggregates. Obtain the row even when the rule proof itself is refused.
const terms = {
  quantile: [1, "?x"],
  binnedHistogram: [2, "?x"],
  lttb: [3, "?x", "?x"],
  argMin: ["?x", "?x"],
  argMax: ["?x", "?x"],
  covar: ["?x", "?x"],
  covarSample: ["?x", "?x"],
  shortest: ["?x"],
  union: ["?x"],
};
const arrayKinds = [
  "collect",
  "unique",
  "shortest",
  "union",
  "histogram",
  "binnedHistogram",
  "lttb",
];
function verdict({ proof, valid, bound, wrong }) {
  invariant.equal(typeof valid, "boolean");
  invariant.equal(wrong, false);
  invariant.equal(valid, proof.proved);
  invariant.equal(bound, valid);
  if (valid) {
    invariant.equal(proof.basis, "rules");
    invariant.equal(proof.target, "best");
    invariant.ok(
      proof.cases.length > 0 &&
        proof.cases.every((c) => c.certificates?.length > 0)
    );
    return "accepted";
  }
  invariant.ok(proof.counterexample && !proof.vacuous);
  return "rejected";
}

function gateCase(run, kind, negative) {
  const arg = terms[kind] ? ["array/make", ...terms[kind]] : "?x";
  const shape = arrayKinds.includes(kind) ? "value/array?" : "value/number?";
  const rule = ["rule", ["best", [`aggregate/${kind}`, arg]], ["a", "?x"]];
  const pre = [
    "begin",
    ["schema", "Input", { x: integer }],
    ["schema", "Claim", { answer: negative ? "value/null?" : shape }],
    relation("a"),
    ["relation", "best", ["answer"]],
    rule,
    ["fact", ["a", 1], ["a", 3]],
  ];
  const { rows, fits } = run([
    ...pre,
    ["define", "rows", ["query", ["best", "?answer"]]],
    { rows: "rows", fits: ["schema/fits?", ["array/head", "rows"], "Claim"] },
  ]);
  invariant.equal(rows.length, 1);
  let result;
  try {
    result = verdict(run([...pre, prove, judgments]));
  } catch (e) {
    if (
      e._tag !== "LogicError" ||
      e.message !==
        `proof/rules verification failed (head): ${JSON.stringify(rule)}.`
    ) {
      throw e;
    }
    result = "unsupported";
  }
  return { answer: rows[0].answer, fits, result };
}

function probe(run, test, make) {
  const liveResult = run(make(test));
  const { proof, rows, fits, why } = liveResult;
  invariant.equal(rows.length, 1);
  invariant.deepEqual(why.fact, ["best", ...Object.values(rows[0])]);
  const induction = verdict(liveResult);
  return {
    test,
    row: rows[0],
    fits,
    induction,
    valid: liveResult.valid,
    cases: proof.cases?.length ?? 0,
    wrongAcceptance: induction === "accepted" && fits === false,
    matches: why.matches.map((parts) => parts.map((p) => p.fact ?? p.check)),
  };
}

export function native(evalLionSync) {
  const { names, enabled } = inventory();
  const errors = [];
  function record(name, fn) {
    try {
      return fn();
    } catch (error) {
      errors.push({
        name,
        tag: error._tag ?? error.name,
        message: error.message,
      });
      return null;
    }
  }
  const coverage = {};
  for (const k of names) {
    coverage[k] = record(k, () => {
      const a = gateCase(evalLionSync, k, false),
        b = gateCase(evalLionSync, k, true);
      invariant.deepEqual(a.answer, b.answer);
      invariant.equal(a.fits, true);
      invariant.equal(b.fits, false);
      return {
        answer: a.answer,
        gate: enabled.includes(k),
        positive: a.result,
        negative: b.result,
      };
    });
  }
  const pairs = {},
    lists = {};
  const modes = ["one", "two", "join", "filter", "inherited", "given"];
  for (const mode of modes) {
    pairs[mode] = record(mode, () =>
      probe(evalLionSync, "=", (op) => extrema(mode, 1, 2, op))
    );
  }
  const controls = record("controls", () => [
    probe(evalLionSync, "number/lessThanOrEqualTo", (op) =>
      extrema("one", 1, 2, op)
    ),
    probe(evalLionSync, "number/greaterThan", (op) => extrema("one", 1, 2, op)),
    probe(evalLionSync, "=", (op) => extrema("one", 1, 1, op)),
  ]);
  for (const k of ["collect", "unique"]) {
    lists[k] = record(k, () =>
      probe(evalLionSync, 1, (n) => collection(k, [1, 3, 1], n))
    );
  }
  const unsupported =
    names.length > enabled.length &&
    names
      .filter((k) => !enabled.includes(k))
      .every(
        (k) =>
          coverage[k]?.positive === "unsupported" &&
          coverage[k]?.negative === "unsupported"
      );
  const all =
    unsupported &&
    enabled.length > 0 &&
    enabled.every(
      (k) =>
        coverage[k]?.positive === "accepted" &&
        coverage[k]?.negative === "rejected"
    );
  return {
    mixed:
      modes.every((mode) => pairs[mode]?.wrongAcceptance) &&
      !!controls?.every((x) => x.valid === x.fits),
    collect:
      lists.collect?.wrongAcceptance === true &&
      lists.unique?.wrongAcceptance === true,
    unsupported,
    all,
    coverage,
    pairs,
    lists,
    controls,
    errors,
  };
}
if (import.meta.main) {
  const { evalLionSync } = await import("@lionlang/core");
  console.log(JSON.stringify(native(evalLionSync)));
}
