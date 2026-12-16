import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compile, read } from "./clause/language.mjs";

const options = {
  arbitrary: { runs: Number(process.env.LION_RUNS ?? 100), size: 32 },
};
const key = Schema.Literals(["truthy", "falsy", "present"]);
const list = (item, min, max) =>
  Schema.Array(item).check(Schema.isMinLength(min), Schema.isMaxLength(max));

// Independent request model. A failed request has no reply, and an absent
// reply can itself be the final answer. Use Object.is even for NaN and -0.
const stops = {
  truthy: Boolean,
  falsy: (x) => !x,
  present: (x) => x !== null && x !== undefined,
};
const operator = { truthy: "||", falsy: "&&", present: "??" };
const cache = new Map();
function chain(test, length) {
  const id = test + length;
  if (!cache.has(id)) {
    const terms = Array.from({ length }, (_, i) => `get(${i})`);
    const program = `$ask(${test},${terms.join(", ")})`;
    const seen = [];
    const js = compile(program, (...entry) => seen.push(entry));
    expect(seen).toEqual([[test, length]]);
    expect(js).toBe(terms.join(` ${operator[test]} `));
    cache.set(id, runInThisContext(`(get) => ${js}`));
  }
  return cache.get(id);
}

function compare(test, values, fail = -1) {
  const run = chain(test, values.length);
  const end = values.findIndex(
    (x, i) => i === fail || stops[test](x) || i === values.length - 1
  );
  const trace = [];
  const failure = new Error("operand");
  let value;
  let threw = false;
  try {
    value = run((i) => {
      trace.push(i);
      if (i === fail) {
        throw failure;
      }
      return values[i];
    });
  } catch (error) {
    threw = true;
    value = error;
  }
  expect(trace).toEqual(Array.from({ length: end + 1 }, (_, i) => i));
  expect(threw).toBe(fail === end);
  expect(value).toBe(threw ? failure : values[end]);
}

const replies = [
  undefined,
  null,
  false,
  true,
  0,
  -0,
  Number.NaN,
  0n,
  "",
  "false",
  Symbol("reply"),
];
const index = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: replies.length })
);
it.prop(
  "requests only the exact prefix and preserves reply and exception identity",
  { test: key, tokens: list(index, 2, 32), at: Schema.Int },
  ({ test, tokens, at }) => {
    const xs = tokens.map((i) =>
      i === replies.length ? Object.freeze({}) : replies[i]
    );
    compare(test, xs);
    const fail = Math.abs(at) % xs.length;
    compare(test, xs, fail);
    // Force the error behind a whole prefix of nondecisive values as well.
    compare(
      test,
      xs.map(() => (test === "falsy" ? true : null)),
      fail
    );
  },
  options
);
it.prop(
  "an entirely missing chain preserves which missing value came last",
  { prefix: list(Schema.Boolean, 1, 31) },
  ({ prefix }) => {
    const xs = prefix.map((bit) => (bit ? null : undefined));
    compare("present", [...xs, null]);
    compare("present", [...xs, undefined]);
  },
  options
);

// Host syntax contains apparent questions inside strings, comments, regexes
// and a method call. Only the embedded expression is part of this dialect.
function embed(body) {
  return [
    'const text = "$ask(bad,x, y) && ??"; // a || b',
    "const re = /x && y/;",
    "const reader = <T>(get: (i: number) => T) =>",
    `  obj.$ask(text, /* x ?? y */ ${body});`,
  ].join("\r\n");
}
it.prop(
  "mixed syntax trees round trip with their grouping, trivia and ordered arities",
  { layers: list(Schema.Struct({ test: key, left: Schema.Boolean }), 2, 6) },
  ({ layers }) => {
    let host = "get(0)";
    let program = host;
    const expected = [];
    for (const [i, { test, left }] of layers.entries()) {
      const next = `get(${i + 1})`;
      const terms = (x) => (left ? [x, next] : [next, x]);
      host = `(${terms(host).join(` ${operator[test]}\n  `)})`;
      program = `($ask(${test},${terms(program).join(",\n  ")}))`;
      expected.unshift([test, 2]);
    }
    const seen = [];
    expect(read(embed(host))).toBe(embed(program));
    expect(compile(embed(program), (...entry) => seen.push(entry))).toBe(
      embed(host)
    );
    expect(seen).toEqual(expected);
  },
  options
);
it.prop(
  "removing required parentheses loses precedence or produces invalid JavaScript",
  { test: key, inner: key, left: Schema.Boolean },
  ({ test, inner, left }) => {
    const nested = `$ask(${inner},a, b)`;
    const combine = (x) =>
      left ? `$ask(${test},${x}, c)` : `$ask(${test},c, ${x})`;
    const body = `a ${operator[inner]} b`;
    const flat = left
      ? `${body} ${operator[test]} c`
      : `c ${operator[test]} ${body}`;
    const grouped = flat.replace(body, `(${body})`);
    expect(compile(combine(`(${nested})`))).toBe(grouped);
    // Only && nested under || retains the dialect's tree without grouping.
    if (test === "truthy" && inner === "falsy") {
      expect(compile(combine(nested))).toBe(flat);
    } else {
      expect(() => compile(combine(nested))).toThrow();
    }
    if ((test === "present") !== (inner === "present")) {
      expect(() => runInThisContext(`(a,b,c)=>${flat}`)).toThrow();
      expect(() => read(flat)).toThrow(/parentheses/);
    }
  },
  options
);
it.prop(
  "embedded malformed calls, prototype keys and escaping arrow bodies fail closed",
  {
    test: key,
    unknown: Schema.Literals([
      "toString",
      "__proto__",
      "constructor",
      "unknown",
    ]),
  },
  ({ test, unknown }) => {
    const invoke = (name, args) => embed(`$ask(${name},${args})`);
    expect(() => compile(invoke(unknown, "a, b"))).toThrow(/unknown question/);
    expect(() => compile(invoke(test, "a"))).toThrow(/empty question/);
    expect(() => compile(invoke(test, "a, (b"))).toThrow(/unreadable/);
    expect(() => compile(invoke(test, "() => a, b"))).toThrow(/grouping/);
    expect(compile(invoke(test, "(() => a), b"))).toBe(
      embed(`(() => a) ${operator[test]} b`)
    );
  },
  options
);
