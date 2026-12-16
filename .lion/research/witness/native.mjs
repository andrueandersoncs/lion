// GF.WITNESS. Every read is a new public call. This file can also be run
// against an isolated build by passing its evaluator to native.
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync } from "@lionlang/core";

const either = (...parts) => ["schema/anyOf", ...parts];
const both = (...parts) => ["schema/allOf", ...parts];
const lists = (item, max) => ["schema/arrayOf", item, max];
const fits = (x, s) => ["schema/fits?", x, s];
const ask = (s) => ["query", fits("?v", s)];
const problems = (x, s) => ["schema/problems", x, s];
const includes = (s, t) => ["schema/includes?", s, t];
const rows = (xs) => xs.map((v) => ({ v }));
const issue = (found, expected) => ({ path: [], expected, found });
const reader = (evaluate) => (program) => {
  try {
    const value = evaluate(program);
    return value === undefined ? { missing: true } : value;
  } catch (e) {
    return {
      error: e?._tag ?? e?.name ?? "Thrown",
      message: e?.message ?? String(e),
    };
  }
};

// A tap leaves the extension unchanged but records every actual check.
// Its input is unrestricted. It cannot itself supply a finite listing.
function observe(run, form) {
  return run([
    "begin",
    ["define", "visits", ["array/make"]],
    [
      "define",
      "tap",
      [
        "lambda",
        ["n"],
        [
          "begin",
          ["set!", "visits", ["array/concat", "visits", ["array/make", "n"]]],
          true,
        ],
      ],
    ],
    ["array/make", form, "visits"],
  ]);
}

export function intersection(left, right, run = reader(evalLionSync)) {
  const s = both(left, right);
  const inner = both("tap", left, right);
  return {
    schema: s,
    supplied: [1, 2, 3].map((n) => run(fits(n, s))),
    query: run(ask(s)),
    inclusion: run(includes(s, 2)),
    counterexample: run(includes(s, 1)),
    visits: observe(run, includes(inner, 2)),
    reverse: observe(run, includes(both("tap", right, left), 2)),
    diagnostics: run(problems(4, s)),
  };
}
function correct(x, admitted, first, second) {
  return (
    same(x.supplied, [false, admitted, false]) &&
    same(x.query, admitted ? [{ v: 2 }] : []) &&
    x.inclusion === true &&
    x.counterexample === !admitted &&
    same(x.visits, [true, first]) &&
    same(x.reverse, [true, second]) &&
    same(
      x.diagnostics,
      x.schema.slice(1).map((s) => issue(4, s))
    )
  );
}

const limitMessage =
  "Solver limit exceeded (listed values): 100,000. Narrow the question.";
const refused = (x, text) =>
  x?.error === "LogicError" && x.message.includes(text);
const zeros = (n) => new Array(n).fill(0);
const through = (n) => Array.from({ length: n + 1 }, (_, k) => zeros(k));

// Count occurrences, including duplicates, before the final key projection.
export function repeated(choices, max, run = reader(evalLionSync)) {
  const s = lists(choices === 1 ? 0 : either(...zeros(choices)), max);
  const query = run(ask(s));
  const inclusion = run(includes(s, lists(0, max)));
  const control = run(fits(["quote", zeros(max)], s));
  const candidates = through(max);
  const occurrences = candidates.reduce(
    (sum, x) => sum + choices ** x.length,
    0
  );
  const ok =
    control === true &&
    (occurrences > 100_000
      ? refused(query, limitMessage) && refused(inclusion, limitMessage)
      : same(query, rows(candidates)) && inclusion === true);
  return {
    choices,
    max,
    occurrences,
    distinct: candidates.length,
    query,
    inclusion,
    control,
    ok,
  };
}

function boundary(extra, run) {
  // 9 copies of 1+10+100+1000+10000, then 0, 1 or 2 more occurrences.
  const b = lists(either(...zeros(10)), 4);
  const s = either(...new Array(9).fill(b), ...zeros(extra));
  const query = run(ask(s));
  const occurrences = 99_999 + extra;
  const ok =
    extra === 2
      ? refused(query, limitMessage)
      : same(query, rows(extra === 0 ? through(4) : [...through(4), 0]));
  return { occurrences, query, ok };
}

// All eight subsets of 1,2,3. A failed intersection reports each rejecting
// arm sorted by its expected list. A failed union reports the union once.
const subsets = Array.from({ length: 8 }, (_, bits) =>
  [1, 2, 3].filter((v) => bits & (1 << (v - 1)))
);
const compare = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return a.length - b.length;
};

export function* scalar(left, right, all) {
  const a = either(...left),
    b = either(...right);
  const s = all ? both(a, b) : either(a, b);
  const matches = (n) =>
    all
      ? left.includes(n) && right.includes(n)
      : left.includes(n) || right.includes(n);
  const order = [...new Set([...left, ...right])].filter(matches);
  yield [ask(s), rows(order)];
  for (const n of [0, 1, 2, 3]) {
    yield [fits(n, s), matches(n)];
    const failed = all
      ? [left, right]
          .filter((v) => !v.includes(n))
          .sort(compare)
          .map((v) => either(...v))
      : matches(n)
        ? []
        : [s];
    yield [problems(n, s), failed.map((item) => issue(n, item))];
  }
  for (const target of subsets) {
    yield [
      includes(s, either(...target)),
      [1, 2, 3].every((n) => !matches(n) || target.includes(n)),
    ];
  }
}

function corpus(run) {
  const counts = {
    tested: 0,
    matched: 0,
    unknown: 0,
    missing: 0,
    different: 0,
  };
  const first = {},
    routes = {};
  const digest = createHash("sha256");
  let schemas = 0;
  for (const left of subsets) {
    for (const right of subsets) {
      for (const all of [false, true]) {
        schemas++;
        for (const [program, expected] of scalar(left, right, all)) {
          const result = run(program);
          const route = program[0];
          routes[route] = (routes[route] ?? 0) + 1;
          digest.update(`${JSON.stringify([program, result])}\n`);
          const status = same(result, expected)
            ? "matched"
            : result?.missing
              ? "missing"
              : result?.error
                ? "unknown"
                : "different";
          counts.tested++;
          counts[status]++;
          if (status !== "matched") {
            first[route] ??= { program, result, expected };
          }
        }
      }
    }
  }
  return { schemas, ...counts, routes, first, sha256: digest.digest("hex") };
}

function contrast(run) {
  const node = "Node";
  const recursive = (definition, form) => [
    "begin",
    ["schema", node, definition],
    form,
  ];
  const loop = { next: node };
  const shape = { x: ["schema/optional", 1] };
  const open = ["schema/open", shape];
  const positive = ["lambda", ["n"], ["number/greaterThan", "n", 0]];
  const bounded = both("value/integer?", [
    "lambda",
    ["n"],
    ["and", ["number/greaterThan", "n", 0], ["number/lessThan", "n", 3]],
  ]);
  const cases = [
    ["emptyUnion", ask(either()), []],
    ["emptyIntersection", fits(2, both()), true],
    ["listed", ask(both(positive, either(0, 1, 2))), rows([1, 2])],
    ["symbolic", ask(bounded), rows([1, 2])],
    ["included", includes(bounded, either(1, 2)), true],
    ["excluded", includes(bounded, 1), false],
    ["bottom", ask(both("value/integer?", "value/string?")), []],
    ["self", recursive(node, ask(node)), []],
    ["grounded", recursive(either(0, node), ask(node)), rows([0])],
    ["cyclic", recursive(both(0, node), ask(node)), []],
    ["noBase", recursive(loop, fits({ next: 0 }, node)), false],
    ["base", recursive(either(0, loop), fits({ next: 0 }, node)), true],
    ["optional", fits({}, shape), true],
    ["closed", fits({ y: 2 }, shape), false],
    ["open", fits({ y: 2 }, open), true],
    ["named", fits({ x: 0 }, open), false],
    [
      "paths",
      problems({ y: 2, x: 0 }, shape),
      [
        { path: ["x"], expected: 1, found: 0 },
        { path: ["y"], found: 2 },
      ],
    ],
    ["capped", fits(["quote", [0]], lists(0, 0)), false],
    ["default", fits(["quote", [0]], ["schema/arrayOf", 0]), true],
    ["assert", ["schema/assert", 2, either(1, 2)], 2],
  ];
  const errors = [
    ["noSource", ask(both()), "of no schemas allows every value"],
    ["unlisted", ask(either(positive, either(0, 1, 2))), "is a predicate"],
    ["infinite", ask(either("value/integer?", 0)), "infinitely many"],
    [
      "recursive",
      recursive(either(0, loop), ask(node)),
      "names itself inside its values",
    ],
    ["negativeBound", lists(1, -1), "invalid schema spec (maxItems)"],
    ["assertion", ["schema/assert", 4, either(1, 2)], "does not fit"],
  ];
  const actual = {},
    failures = [];
  for (const [key, form, expected] of [...cases, ...errors]) {
    const value = run(form);
    actual[key] = value;
    if (
      !(typeof expected === "string"
        ? refused(value, expected)
        : same(value, expected))
    ) {
      failures.push(key);
    }
  }
  const short = observe(run, fits(2, both(1, "tap")));
  const drain = observe(run, problems(2, both(1, "tap")));
  if (!same(short, [false, []])) {
    failures.push("short");
  }
  if (!same(drain, [[issue(2, 1)], [2]])) {
    failures.push("drain");
  }
  return { actual, short, drain, expectedRefusals: errors.length, failures };
}

export function native(evaluate = evalLionSync) {
  const run = reader(evaluate);
  const overlap = intersection(either(1, 2), either(2, 3), run);
  const disjoint = intersection(1, 2, run);
  const duplicate = [
    repeated(2, 15, run),
    repeated(2, 16, run),
    repeated(1, 16, run),
  ];
  const edge = [0, 1, 2].map((extra) => boundary(extra, run));
  const finite = corpus(run);
  const controls = contrast(run);
  const metrics = {
    overlap: correct(overlap, true, [1, 2], [2, 3]),
    disjoint: correct(disjoint, false, [1], [2]),
    limit: [...duplicate, ...edge].every((x) => x.ok),
    finite:
      finite.schemas === 128 &&
      finite.tested === 2176 &&
      finite.matched === finite.tested &&
      controls.failures.length === 0,
  };
  return { metrics, overlap, disjoint, duplicate, edge, finite, controls };
}
if (import.meta.main) {
  console.log(JSON.stringify(native()));
}
