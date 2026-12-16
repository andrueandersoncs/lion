// Public Lion only. Recording and inspecting the order uses local Lion state.
import { isDeepStrictEqual as same } from "node:util";
import { Effect } from "effect";
import { lint, evalLionSync as run } from "../../../packages/core/src/index.ts";

const lambda = (body) => ["lambda", ["v"], body];
const observe = (event, body) => [
  "begin",
  ["set!", "events", ["array/concat", "events", ["quote", [event]]]],
  body,
];

// Fresh names for these fixtures. Both expansions evaluate the subject once.
function alternatives(subject, schema, handler, fallback) {
  const branch = (test, fn) => [
    "cond",
    [
      ["schema/fits?", "s", test],
      [fn, "s"],
    ],
    ["else", [fallback, "s"]],
  ];
  return {
    match: ["match", subject, [schema, handler], fallback],
    direct: [["lambda", ["s"], branch(schema, handler)], subject],
    prebound: [
      ["lambda", ["s", "pred", "fn"], branch("pred", "fn")],
      subject,
      schema,
      handler,
    ],
  };
}

export function ordinary(n, key, checkLint = false) {
  const cases = alternatives(
    observe("subject", n),
    observe("schema", lambda(observe("test", ["=", "v", key]))),
    observe("handler", lambda(observe("body", true))),
    observe("fallback", lambda(observe("default", false)))
  );
  return Object.fromEntries(
    Object.entries(cases).map(([name, expression]) => {
      const source = [
        "begin",
        ["define", "events", ["quote", []]],
        ["define", "answer", expression],
        ["array/make", "answer", "events"],
      ];
      const [answer, events] = run(source);
      const diagnostics = checkLint ? Effect.runSync(lint(source)) : undefined;
      return [name, { answer, events, ...(checkLint ? { diagnostics } : {}) }];
    })
  );
}

function evaluate(source) {
  try {
    return run(source);
  } catch (error) {
    if (error._tag !== "LogicError") {
      throw error;
    }
    return { error: error.message };
  }
}

// The domain is unbounded. A false fallback gives a real counterexample to
// the universal check. Changing only < to <= makes the bad handler reachable.
export function symbolic(handler, reachable, fallback) {
  const op = reachable ? "number/lessThanOrEqualTo" : "number/lessThan";
  const { match, prebound } = alternatives(
    "x",
    lambda([op, "v", "v"]),
    handler,
    lambda(fallback)
  );
  const check = (body, request) =>
    evaluate(["begin", ["define", "check", ["lambda", ["x"], body]], request]);
  const fails = [
    "and",
    ["schema/fits?", "?x", "value/integer?"],
    ["not", ["check", "?x"]],
  ];
  const all = ["query", ["not", ["exists", ["?x"], fails]]];
  return {
    closed: check(match, ["check", 0]),
    query: check(match, all),
    // Evaluating a value early does not validate that it is callable.
    ...(reachable ? {} : { preboundClosed: check(prebound, ["check", 0]) }),
  };
}

export function pattern() {
  const rejected = ordinary(0, 1, true);
  const accepted = ordinary(1, 1, true);
  const skipped = symbolic(7, false, true);
  const flipped = symbolic(7, false, false);
  const reached = symbolic(7, true, true);
  const repaired = symbolic(lambda(false), true, true);
  const clean = (result) =>
    Object.values(result).every(({ diagnostics }) => !diagnostics.length);
  return {
    metrics: {
      ordinary:
        clean(rejected) &&
        clean(accepted) &&
        same(rejected.match, rejected.prebound) &&
        same(accepted.match, accepted.prebound) &&
        !rejected.match.answer &&
        !rejected.direct.answer &&
        rejected.match.events.includes("handler") &&
        !rejected.direct.events.includes("handler") &&
        accepted.match.answer &&
        accepted.direct.answer &&
        !same(accepted.match.events, accepted.direct.events),
      symbolic:
        /7 is not a function/.test(skipped.closed.error) &&
        skipped.preboundClosed === true &&
        same(skipped.query, [{}]) &&
        same(flipped.query, []) &&
        /solver cannot reason about a call of 7/.test(reached.query.error) &&
        repaired.closed === false &&
        same(repaired.query, []),
    },
    rejected,
    accepted,
    skipped,
    flipped,
    reached,
    repaired,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(pattern(), null, 2));
}
