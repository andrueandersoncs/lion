// GF.TERM. The observer is a Lion expression. It only sees the proof result.
// Every relation is initially empty. No source reader or internal hook is used.
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync } from "@lionlang/core";

const a = "p",
  b = "q";
const branch = (yes, no) => ["cond", [a, yes], ["else", no]];
const forms = {
  not: [["not", a], ["implies", a, false], branch(false, true)],
  was: [["was", a], a, branch(true, false)],
  and: [["and", a, b], ["not", ["implies", a, ["not", b]]], branch(b, false)],
  or: [["or", a, b], ["implies", ["not", a], b], branch(true, b)],
  implies: [["implies", a, b], ["or", ["not", a], b], branch(b, true)],
};
export const heads = Object.keys(forms);
const apply = (body, x, y) => [["lambda", [a, b], body], x, y];
const json = (v) => JSON.parse(JSON.stringify(v));

// For these existential witnesses the claim is either proof.check or
// reason.absent. A constant conditional can leave no structured claim.
export function reader(goal) {
  const field = (section, key) => [
    "object/get",
    ["object/get", "res", section, {}],
    key,
    null,
  ];
  const claim = [
    "cond",
    [["object/get", "res", "proved"], field("proof", "check")],
    ["else", field("reason", "absent")],
  ];
  const head = [
    "cond",
    [["=", "claim", null], null],
    ["else", ["array/at", ["array/at", "claim", 2], 0]],
  ];
  return [
    ["lambda", ["res"], [["lambda", ["claim"], head], claim]],
    ["proof/prove", goal],
  ];
}

export function probe(
  name,
  variable = "?x",
  left = "r",
  right = "s",
  run = evalLionSync
) {
  const program = (expr) => [
    "begin",
    ["relation", left, ["key"]],
    ["relation", right, ["key"]],
    expr,
  ];
  const read = (expr) => run(program(expr));
  const x = [left, variable],
    y = [right, variable];
  const exists = (term) => ["exists", [variable], term];
  function inspect(body) {
    const term = apply(body, x, y);
    const goal = exists(term);
    return {
      body,
      value: json(read(term)),
      query: read(["query", goal]),
      head: read(reader(goal)),
      truth: [false, true].flatMap((u) =>
        [false, true].map((v) => run(apply(body, u, v)))
      ),
    };
  }
  const [native, rewrite, conditional] = forms[name].map(inspect);
  const expected = [name, x, ...(native.body.length === 3 ? [y] : [])];
  // An array with exactly the same spelling is data and fails the goal check.
  let quoted;
  try {
    quoted = { head: read(reader(exists(["quote", expected]))) };
  } catch (error) {
    if (error._tag !== "LogicError") {
      throw error;
    }
    quoted = { error: error._tag, message: error.message };
  }
  const peers = [rewrite, conditional];
  return {
    native,
    rewrite,
    conditional,
    quoted,
    truthSame: peers.every((t) => same(t.truth, native.truth)),
    querySame: peers.every((t) => same(t.query, native.query)),
    observed:
      same(native.value, expected) &&
      native.head === name &&
      peers.every((t) => t.head !== name && !same(t.value, native.value)),
    dataRejected:
      quoted.error === "LogicError" &&
      quoted.message ===
        `exists expects goals or booleans, but found ${JSON.stringify(expected)}.`,
  };
}

export function disequality(n, run = evalLionSync) {
  const inspect = (body) => {
    const term = apply(body, "?x", n);
    const domain = ["in", "?x", ["quote", [n - 1, n, n + 1]]];
    return {
      syntax: run(["quote", term]),
      observed: {
        goal: json(run(term)),
        proof: run(["proof/prove", term]),
        query: run(["query", ["and", domain, term]]),
      },
    };
  };
  const native = inspect(["!=", a, b]);
  const expansion = inspect(["not", ["=", a, b]]);
  const changed = inspect(["=", a, b]);
  return {
    native,
    expansion,
    changed,
    sameObservation: same(native.observed, expansion.observed),
    distinctSyntax: !same(native.syntax, expansion.syntax),
    detectsFault: Object.keys(native.observed).every(
      (k) => !same(native.observed[k], changed.observed[k])
    ),
  };
}

export function evidence(run = evalLionSync) {
  const cases = Object.fromEntries(
    heads.map((h) => [h, probe(h, "?x", "r", "s", run)])
  );
  const rows = Object.values(cases);
  const positive = disequality(4, run);
  const observed = rows.filter((t) => t.observed).length;
  const totals = {
    observed,
    truthComparisons: rows.length * 2 * 4,
    queryComparisons: rows.length * 2,
    proofComparisons: rows.length * 2,
    quotedDataRefusals: rows.filter((t) => t.dataRejected).length,
  };
  const ok =
    observed === 5 &&
    rows.every((t) => t.truthSame && t.querySame && t.dataRejected) &&
    positive.sameObservation &&
    positive.distinctSyntax &&
    positive.detectsFault;
  return {
    metrics: { heads: ok },
    totals,
    cases,
    positive,
    scope:
      "Five lambda bodies over two open relations in one empty database. Truth rows are FF, FT, TF, TT. The Lion observer reads the computed existential proof, never the syntax. A term without a way to produce or recover the required head cannot preserve this context. This does not rule out derived implementations that reconstruct it, or prove any rewrite in all contexts.",
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(evidence()));
}
