import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compile, read } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs, size: 24 } };
const operators = { all: "&&", any: "||", present: "??" };
const policy = Schema.Literals(Object.keys(operators));
const list = (item, min, max) =>
  Schema.Array(item).check(Schema.isMinLength(min), Schema.isMaxLength(max));
const replies = [
  null,
  undefined,
  0,
  -0,
  Number.NaN,
  0n,
  false,
  true,
  "",
  "0",
  Symbol("answer"),
];
const token = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: replies.length })
);
const subgroup = Schema.Struct({ op: policy, items: list(token, 2, 5) });

// An operand occurrence has its own identity, even for duplicate replies.
function numberLeaves(tree, values) {
  if (typeof tree === "number") {
    const value = tree === replies.length ? Object.freeze({}) : replies[tree];
    return values.push(value) - 1;
  }
  return {
    op: tree.op,
    items: tree.items.map((item) => numberLeaves(item, values)),
  };
}
function render(node, explicit) {
  if (typeof node === "number") {
    return `take(${node})`;
  }
  const parts = node.items.map((item) => render(item, explicit));
  return explicit
    ? `($${node.op}(${parts.join(", ")}))`
    : `(${parts.join(` ${operators[node.op]} `)})`;
}
// Independent tree interpreter. Each inner result becomes one reply to
// its parent. Only the parent decides whether to request the next child.
const stop = {
  all: (x) => !x,
  any: Boolean,
  present: (x) => x !== null && x !== undefined,
};
function interpret(node, take) {
  if (typeof node === "number") {
    return take(node);
  }
  let value;
  for (const item of node.items) {
    value = interpret(item, take);
    if (stop[node.op](value)) {
      break;
    }
  }
  return value;
}
function observe(run, values, at, error) {
  const trace = [];
  const take = (index) => {
    trace.push(index);
    if (index === at) {
      throw error;
    }
    return values[index];
  };
  try {
    return { trace, value: run(take), threw: false };
  } catch (value) {
    return { trace, value, threw: true };
  }
}
function compare(tree, run, values, at) {
  const error = new Error("read");
  const expected = observe((take) => interpret(tree, take), values, at, error);
  const actual = observe(run, values, at, error);
  expect(actual.trace).toStrictEqual(expected.trace);
  expect(actual.threw).toBe(expected.threw);
  expect(actual.value).toBe(expected.value);
  return expected.trace;
}

it.prop(
  "nested questions preserve requested effects, last values and abrupt completion",
  { op: policy, items: list(subgroup, 2, 4), fault: Schema.Int },
  ({ op, items, fault }) => {
    const values = [];
    const tree = numberLeaves({ op, items }, values);
    const raw = render(tree, false);
    const recovered = compile(read(raw));
    expect(recovered).toBe(raw);
    expect(compile(render(tree, true))).toBe(raw);
    const run = runInThisContext(`(take)=>${recovered}`);
    const path = compare(tree, run, values, -1);
    compare(tree, run, values, Math.abs(fault) % values.length);
    compare(tree, run, values, path.at(-1));
  },
  options
);

it.prop(
  "a fully missing prefix returns the last missing reply unchanged",
  { prefix: list(Schema.Boolean, 1, 24) },
  ({ prefix }) => {
    const values = prefix.map((x) => (x ? null : undefined));
    const tree = {
      op: "present",
      items: Array.from({ length: values.length + 1 }, (_, i) => i),
    };
    const run = runInThisContext(
      `(take)=>${compile(read(render(tree, false)))}`
    );
    for (const last of [null, undefined]) {
      compare(tree, run, [...values, last], -1);
    }
  },
  options
);

function embed(body) {
  return [
    'const msg = "$q(a) && ??"; // $all(x) || y',
    "const pattern = /x && y/;",
    "const reader = <T>(a: T, b: T) =>",
    `  obj.accept(msg, /* $any(x) ?? */ ${body});`,
  ].join("\r\n");
}
it.prop(
  "the same operands in the same position have one implicit policy and two explicit exceptions",
  {
    inputs: list(
      Schema.Literals([
        "a",
        "b",
        "!a",
        "a === b",
        "isReady(a)",
        "0",
        "new Map()",
      ]),
      2,
      5
    ),
    line: Schema.Boolean,
  },
  ({ inputs, line }) => {
    const gap = line ? "\n    " : " ";
    const args = inputs.join(`,${gap}`);
    const implicit = embed(`$q(${args})`);
    let inferred = 0;
    for (const [op, token] of Object.entries(operators)) {
      const raw = embed(inputs.join(` ${token}${gap}`));
      const source = read(raw);
      if (source === implicit) {
        inferred++;
      } else {
        expect(source).toBe(embed(`$${op}(${args})`));
      }
      expect(compile(source)).toBe(raw);
    }
    expect(inferred).toBe(1);
  },
  options
);

it.prop(
  "inner policy overrides stay invisible when inferring the outer comparison",
  {
    first: policy,
    second: policy,
    equal: Schema.Boolean,
    reverse: Schema.Boolean,
  },
  ({ first, second, equal, reverse }) => {
    const operands = reverse ? "b, a" : "a, b";
    const test = equal ? "===" : "!==";
    const inner = (name, i) => `($${name}(${operands})) ${test} ${i}`;
    const outer = `$q(${inner(first, 0)}, ${inner(second, 1)})`;
    const raw = (name, i) =>
      `(${operands.replace(",", ` ${operators[name]}`)}) ${test} ${i}`;
    const expected = [raw(first, 0), raw(second, 1)].join(
      equal ? " || " : " && "
    );
    expect(compile(outer)).toBe(expected);
    expect(read(expected).startsWith("$q(")).toBe(true);
    expect(compile(read(expected))).toBe(expected);
  },
  options
);

it.prop(
  "Boolean and nullish policies require grouping in both directions",
  {
    boolean: Schema.Literals(["all", "any"]),
    innerNull: Schema.Boolean,
    left: Schema.Boolean,
  },
  ({ boolean, innerNull, left }) => {
    const outer = innerNull ? boolean : "present";
    const inner = innerNull ? "present" : boolean;
    const pair = (item) => (left ? [item, "c"] : ["c", item]);
    const host = (x) => pair(x).join(` ${operators[outer]} `);
    const nested = `a ${operators[inner]} b`;
    const bad = host(nested);
    const good = host(`(${nested})`);
    const macro = (x) => `$${outer}(${pair(x).join(", ")})`;
    const inside = `$${inner}(a, b)`;
    expect(() => runInThisContext(`(a,b,c)=>${bad}`)).toThrow();
    expect(() => read(bad)).toThrow();
    expect(() => compile(macro(inside))).toThrow();
    expect(compile(macro(`(${inside})`))).toBe(good);
    expect(compile(read(good))).toBe(good);
  },
  options
);

it.prop(
  "embedded inferred and explicit calls require at least two operands",
  {
    op: Schema.Literals(["q", "all", "any", "present"]),
    one: Schema.Literals(["a", "take(0)", "(a, b)", "() => a"]),
  },
  ({ op, one }) => {
    const invoke = (args) => embed(`$${op}(${args})`);
    expect(() => read(invoke("a, b"))).toThrow();
    expect(() => compile(invoke(""))).toThrow();
    expect(() => compile(invoke(one))).toThrow();
    expect(() => compile(invoke("a, (b"))).toThrow();
    expect(() => compile(invoke("() => a, b"))).toThrow();
    const repaired = invoke("(() => a), b");
    expect(compile(read(compile(repaired)))).toBe(compile(repaired));
  },
  options
);
