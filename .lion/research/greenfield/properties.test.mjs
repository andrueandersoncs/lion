import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { grantClaim, verifyGrant, verifyLog } from "./certificates.mjs";
import { chain } from "./faults.mjs";
import { evaluate, expand, library, program } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const integer = (minimum, maximum) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const bit = integer(0, 1);
const small = integer(-50, 50);
const items = Arbitrary.array(small, { maxLength: 8 });
const text = Arbitrary.schema(Schema.String.check(Schema.isMaxLength(24)));
const complete = (expr, data, config) => {
  const result = evaluate(expr, data, config);
  expect(result.status).toBe("complete");
  return result.value;
};

it.prop(
  "preserves list order and occurrences until explicit projection",
  { xs: items, a: small },
  ({ xs, a }) => {
    const values = [a, ...xs, a];
    const tagged = values.map((key, index) => ({ key, index }));
    expect(
      complete(
        {
          copied: [
            "fold",
            "$xs",
            ["list"],
            ["fn", ["acc", "x"], ["$push", "$acc", "$x"]],
          ],
          doubled: ["$bind", "$xs", ["fn", ["x"], ["list", "$x", "$x"]]],
          support: ["$distinct", "$xs"],
          sorted: ["$sort", "$tagged", ["fn", ["x"], "$x.key"]],
          indices: ["range", ["$count", "$xs"]],
          reverse: ["$reverse", "$xs"],
        },
        { xs: values, tagged }
      )
    ).toEqual({
      copied: values,
      doubled: values.flatMap((x) => [x, x]),
      support: [...new Set(values)],
      sorted: tagged.toSorted((x, y) => x.key - y.key),
      indices: values.map((_, i) => i),
      reverse: values.toReversed(),
    });
    for (const input of [values, []]) {
      expect(() => evaluate(["fold", "$input", 0, a], { input })).toThrow(
        "Expected function"
      );
    }
  },
  options
);

it.prop(
  "captures lexical variables before shadowing and forces only the selected arm",
  { a: small, b: small, test: Schema.Boolean },
  ({ a, b, test }) => {
    const sum = ["$f", "$x"];
    const fail = ["get", ["list"], 0];
    const expr = [
      "let",
      ["x", a],
      ["f", ["fn", ["n"], ["+", "$n", "$x"]]],
      ["x", a + 1],
      ["if", test, test ? sum : fail, test ? fail : sum],
    ];
    expect(complete(expr)).toBe(a + a + 1);
    const lazy = ["if", test, test ? b : "$missing", test ? "$missing" : b];
    expect(complete(lazy)).toBe(b);
    expect(() => evaluate(["if", a, b, b])).toThrow("Expected Boolean");
    expect(() => evaluate([["fn", ["x"], "$x"], a, b])).toThrow(
      "Wrong argument count"
    );
    expect(() => evaluate(["=", ["fn", ["x"], a], b])).toThrow(TypeError);
  },
  options
);

it.prop(
  "expands underscored field paths without interpreting data as code",
  { n: integer(0, 1000), value: text },
  ({ n, value }) => {
    const root = `outer_${n}`;
    const key = `inner_${n}`;
    const path = `$${root}.${key}.field_value`;
    const input = { [root]: { [key]: { field_value: `$${value}` } } };
    const explicit = ["get", ["get", `$${root}`, key], "field_value"];
    expect(expand(path)).toEqual(explicit);
    expect(evaluate(path, input)).toEqual(evaluate(explicit, input));
    expect(complete(["list", path, `$${path}`], input)).toEqual([
      `$${value}`,
      path,
    ]);
    expect(() => evaluate(`${path}.`, input)).toThrow("Invalid reference");
    expect(() => evaluate(`$${root}.constructor`, input)).toThrow(
      "Missing or invalid key"
    );
  },
  options
);

it.prop(
  "compares canonical records structurally and orders strings and numbers within type",
  { a: text, b: text, n: small, m: small },
  ({ a, b, n, m }) => {
    const first = { k: a, inner: { second: b, first: n } };
    const second = { inner: { first: n, second: b }, k: a };
    const data = { a, b, n, m, first, second };
    expect(
      complete(
        {
          keys: ["keys", "$first.inner"],
          equal: ["=", "$first", "$second"],
          different: [
            "=",
            "$first",
            { k: "$a", inner: { first: n + 1, second: "$b" } },
          ],
          strings: ["<", "$a", "$b"],
          numbers: ["<", "$n", "$m"],
          lists: ["=", ["list", "$a", "$b"], ["list", "$b", "$a"]],
        },
        data
      )
    ).toEqual({
      keys: ["first", "second"],
      equal: true,
      different: false,
      strings: a < b,
      numbers: n < m,
      lists: a === b,
    });
    expect(() => evaluate(["<", "$n", "$a"], data)).toThrow(TypeError);
  },
  options
);

it.prop(
  "checks both safe-integer boundaries on input, operands and results",
  { delta: integer(1, 1000) },
  ({ delta }) => {
    for (const sign of [1, -1]) {
      const limit = sign * Number.MAX_SAFE_INTEGER;
      const offset = sign * delta;
      expect(complete(["+", limit - offset, offset])).toBe(limit);
      expect(() => evaluate(["+", limit, offset])).toThrow(
        "Expected safe integer"
      );
      expect(() => evaluate(["+", limit + offset, -offset])).toThrow(
        "Expected safe integer"
      );
      expect(() => evaluate("$x", { x: { bad: limit + offset } })).toThrow(
        "Expected safe integer"
      );
      expect(() => evaluate(["+", delta + 0.5, sign])).toThrow(
        "Expected safe integer"
      );
    }
  },
  options
);

it.prop(
  "reports open below the exact work count and the same answer at or above it",
  { xs: items, k: integer(0, 5000) },
  ({ xs, k }) => {
    const expr = ["$map", "$xs", ["fn", ["x"], ["+", "$x", 1]]];
    const full = evaluate(expr, { xs });
    expect(full.value).toEqual(xs.map((x) => x + 1));
    const { work } = full;
    for (const budget of [0, k % work, work - 1, work, work + 1]) {
      expect(evaluate(expr, { xs }, { budget })).toEqual(
        budget < work ? { status: "open", work: budget } : full
      );
    }
    expect(() => evaluate(expr, { xs }, { budget: -k - 1 })).toThrow(
      "Invalid work allowance"
    );
  },
  options
);

// Two commands, two states, two public replies. Each stage decides from
// the last reply, or 0 at entry. Choice 2 returns all the replies so far.
const row = Arbitrary.all({ reply: bit, world: bit });
const successors = Arbitrary.array(row, { maxLength: 3 });
const table = Arbitrary.all([successors, successors]);
const decision = integer(0, 2);
const policy = Arbitrary.array(Arbitrary.all([decision, decision]), {
  maxLength: 4,
});
const plan = [
  "let",
  ["step", ["fn", ["c", "w"], ["get", ["get", "$rows", "$c"], "$w"]]],
  [
    "stages",
    [
      "$map",
      "$policy",
      [
        "fn",
        ["choice"],
        [
          "fn",
          ["h"],
          [
            "let",
            ["last", ["fold", "$h", 0, ["fn", ["prev", "r"], "$r"]]],
            ["c", ["get", "$choice", "$last"]],
            [
              "if",
              ["=", "$c", 2],
              { done: true, answer: "$h" },
              { done: false, command: "$c" },
            ],
          ],
        ],
      ],
    ],
  ],
  ["run", ["$interpret", "$step", "$stages", "$id"]],
  ["leaves", ["$run", ["list"], "$start"]],
  {
    leaves: "$leaves",
    check: [
      "$observe",
      "$leaves",
      ["fn", ["w", "a"], ["get", "$accepted", "$w"]],
    ],
  },
];

// Independent depth-first enumeration. Keep the hidden state local to
// step lookup. The policy observes exactly the public prefix.
function reference({ rows, policy, start, accepted }) {
  const leaves = [];
  function visit(w, h) {
    const c = policy[h.length]?.[h.at(-1) ?? 0];
    if (c === undefined || c === 2) {
      leaves.push({ blocked: false, world: w, answer: h });
      return;
    }
    const next = rows[c][w];
    if (next.length === 0) {
      leaves.push({ blocked: true });
    }
    for (const edge of next) {
      visit(edge.world, [...h, edge.reply]);
    }
  }
  visit(start, []);
  const pass = (leaf) => !leaf.blocked && accepted[leaf.world];
  return {
    leaves,
    check: { may: leaves.some(pass), must: leaves.every(pass) },
  };
}

it.prop(
  "matches every ordered leaf of generated public policies, including early returns",
  {
    rows: Arbitrary.all([table, table]),
    policy,
    start: bit,
    accepted: Arbitrary.all([
      Arbitrary.schema(Schema.Boolean),
      Arbitrary.schema(Schema.Boolean),
    ]),
  },
  (inputs) => {
    expect(complete(plan, inputs)).toEqual(reference(inputs));
  },
  options
);

it.prop(
  "distinguishes successful, mixed, and blocked runs even with identical replies",
  { start: bit, reply: bit, end: row },
  ({ start, reply, end }) => {
    const first = [
      { reply, world: 0 },
      { reply, world: 1 },
      { reply, world: 0 },
    ];
    const inputs = (x, y) => ({
      rows: [
        [first, first],
        [x, y],
      ],
      policy: [
        [0, 0],
        [1, 1],
      ],
      start,
      accepted: [true, true],
    });
    const mixed = inputs([end], []);
    for (const [data, may, must] of [
      [inputs([end], [end]), true, true],
      [mixed, true, false],
      [inputs([], []), false, false],
    ]) {
      const actual = complete(plan, data);
      expect(actual).toEqual(reference(data));
      expect(actual.check).toEqual({ may, must });
    }
    // Mutate a local copy. A witness of success cannot stand in for
    // all outcomes, and a set cannot stand in for the promised list.
    const any = library.find(([name]) => name === "any")[1];
    const faulty = library.map(([name, body]) => [
      name,
      name === "all" ? any : body,
    ]);
    const changed = complete(plan, mixed, { bindings: faulty });
    expect(changed.check.must).toBe(true);
    expect(changed).not.toEqual(reference(mixed));
    const lost = complete(plan, mixed);
    lost.leaves.pop();
    expect(lost).not.toEqual(reference(mixed));
  },
  options
);

it.prop(
  "rejects malformed bases even when the successful result has the right shape",
  { source: bit, missing: bit },
  ({ source, missing }) => {
    const s = source ? "A" : "B";
    const basis = (reports) => ({
      worlds: [{ source: s, allow: true, reports }],
    });
    const grant = (input) =>
      verifyGrant(input, grantClaim, {
        basis: input,
        claim: grantClaim,
        leaves: [{ blocked: false, world: null, answer: s }],
      });
    expect(grant(basis([s]))).toBe(true);
    expect(grant(basis(s))).toBe(false);
    const log = (input) =>
      verifyLog(input, "perEntry", {
        basis: input,
        claim: "perEntry",
        states: [{ c: 0, pending: 0 }],
        result: { verdict: "yes", states: 1, transitions: 0, stutters: 0 },
      });
    expect(log({ depth: 0, fault: !!source })).toBe(true);
    expect(log(missing ? { depth: 0 } : { fault: !!source })).toBe(false);
  },
  options
);

it.prop(
  "covers reachable states even when only two roots are compared",
  { size: integer(5, 9), final: bit },
  ({ size, final }) => {
    const x = chain(size);
    x.labels[`n${size - 1}`] = final;
    const r = complete(program("bisim"), x);
    expect(r.anyDepth.verdict).toBe(final ? "different" : "same");
    expect(r.groups).toEqual(final ? [["n0"], ["n1"]] : [x.roots]);
  },
  options
);
