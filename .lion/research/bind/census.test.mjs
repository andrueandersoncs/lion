import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { inspect } from "./census.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const missing = Schema.Literals(["undefined", "null"]);
const result = Schema.Literals([
  "void",
  "null",
  "undefined",
  "true",
  "false",
  "0",
  "1",
  "-1",
  '""',
  "''",
  "[]",
  "{}",
]);
const kinds = ["parameter", "bind", "loop"];
const placement = Schema.Literals(kinds);
const name = Schema.Literals(["v", "value", "$item", "_next"]);
function context(kind, binding, body) {
  if (kind === "parameter") {
    return `function f(first,${binding}){${body}}`;
  }
  if (kind === "bind") {
    return `function f(){const first=get(), ${binding}=get(); /* gap */ ${body}}`;
  }
  return `function f(){outer:for(const ${binding} of entries){${body}}}`;
}
const check = (text) => inspect({ "sample.ts": text });
const tally = (direct, fixed, propagated) => ({ direct, fixed, propagated });

it.prop(
  "both orders, nested patterns and parentheses classify each guarded binding exactly once",
  {
    kind: placement,
    id: name,
    nil: missing,
    left: Schema.Boolean,
    block: Schema.Boolean,
    pattern: Schema.Boolean,
    out: result,
  },
  ({ kind, id, nil, left, block, pattern, out }) => {
    const binding = pattern ? `{key:[,${id}]}` : id;
    const condition = (left ? [id, nil] : [nil, id])
      .map((x) => `((${x}))`)
      .join(" === ");
    const statement = out === "void" ? "return;" : `return ((${out}));`;
    const raw = context(
      kind,
      binding,
      `if ((${condition})) ${block ? `{${statement}}` : statement}`
    );
    const row = check(raw);
    const propagated = Number(out === nil);
    const one = tally(1, 1, propagated);
    expect(row).toMatchObject({
      ...one,
      files: 1,
      outcomes: { [out]: 1 },
      conflicts: 0,
    });
    expect(row.other).toEqual({});
    for (const [keys, chosen] of [
      [row.kind, kind],
      [row.absent, nil],
    ]) {
      for (const [k, v] of Object.entries(keys)) {
        expect(v).toEqual(k === chosen ? one : tally(0, 0, 0));
      }
      expect(keys[chosen]).toEqual(one);
    }
  },
  options
);

it.prop(
  "distractors do not turn unbound or nonadjacent comparisons into direct guards",
  { kind: placement, id: name, nil: missing, at: Schema.Boolean },
  ({ kind, id, nil, at }) => {
    const guard = (condition) => `if (${condition}) return ${nil};`;
    const raw = [
      `before(); ${guard(`${id} === ${nil}`)}`,
      guard(`another === ${nil}`),
      guard(`${id}.field === ${nil}`),
      guard(`${id} !== ${nil}`),
      guard(`${id} == ${nil}`),
      guard(`${id} === ${nil} || ready()`),
      guard(`${id} === false`),
      guard(`get(${id}) === ${nil}`),
    ].map((body) => context(kind, id, body));
    raw.push(`function f(){let ${id}; ${guard(`${id} === ${nil}`)}}`);
    const clean = context(kind, id, guard(`${id} === ${nil}`));
    const files = (sources) =>
      Object.fromEntries(sources.map((text, i) => [`f${i}.ts`, text]));
    expect(inspect(files(raw))).toMatchObject(tally(0, 0, 0));
    const combined = at ? [clean, ...raw] : [...raw, clean];
    expect(inspect(files(combined))).toMatchObject({
      ...tally(1, 1, 1),
      files: combined.length,
    });
  },
  options
);

it.prop(
  "an else arm, additional actions, named exits and computed responses stay visible as other",
  { id: name, nil: missing, reverse: Schema.Boolean },
  ({ id, nil, reverse }) => {
    const guard = reverse ? `${nil} === ${id}` : `${id} === ${nil}`;
    const actions = {
      else: `return ${nil}; else return false;`,
      complex: `{side();return ${nil};}`,
      namedBreak: "break outer;",
      namedContinue: "continue outer;",
      throw: "throw problem;",
      returnExpr: `return f(${id});`,
      continue: "continue;",
      break: "break;",
    };
    const files = Object.fromEntries(
      Object.entries(actions).map(([tag, body]) => [
        `${tag}.ts`,
        context("loop", id, `if(${guard}) ${body}`),
      ])
    );
    const row = inspect(files);
    expect(row).toMatchObject({ ...tally(8, 2, 0), conflicts: 1 });
    expect(row.kind.loop).toEqual(tally(8, 2, 0));
    expect(row.outcomes).toEqual({ continue: 1, break: 1 });
    expect(row.other).toEqual({
      else: 1,
      complex: 1,
      namedBreak: 1,
      namedContinue: 1,
      throw: 1,
      returnExpr: 1,
    });
  },
  options
);

it.prop(
  "matching loop declarations count even across files and conflicts require genuinely different replies",
  { id: name, nil: missing, changed: Schema.Boolean },
  ({ id, nil, changed }) => {
    const prefix = `function f(){for(let ${id}`;
    const file = (clause, value) =>
      `${prefix} ${clause}){if(${id} === ${nil})return ${value};}}`;
    const first = {
      "a.ts": file("in entries", "''"),
      "b.ts": file("= start(); test(); step()", '""'),
    };
    const second = {
      ...first,
      "b.ts": file("= start(); test(); step()", changed ? nil : '""'),
    };
    const row = inspect(second);
    expect(row.kind.loop).toEqual(tally(2, 2, Number(changed)));
    expect(row.conflicts).toBe(Number(changed));
    expect(row.conditions).toBe(1);
    expect(row.digest === inspect(first).digest).toBe(!changed);
    expect(inspect({ "b.ts": second["b.ts"], "a.ts": second["a.ts"] })).toEqual(
      row
    );
  },
  options
);

it.prop(
  "nested scopes keep their own origins even when an assignment reuses the name",
  {
    id: name,
    nil: missing,
    head: Schema.Literals(["of items", "in record", "= get(); test(); step()"]),
  },
  ({ id, nil, head }) => {
    const other = nil === "null" ? "undefined" : "null";
    const source = `
      const run=(${id})=>{
        if(${id} === ${nil})return ${nil};
        function nested() {
          const ${id}=get();
          if(${id} === ${other})return [];
        }
        for(${id} ${head}){
          if(${id} === ${nil})continue;
          if(${id} === ${other})break;
        }
      }
    `;
    const row = check(source);
    expect(row).toMatchObject({ ...tally(3, 3, 1), conflicts: 1 });
    expect(row.kind).toEqual({
      parameter: tally(1, 1, 1),
      bind: tally(1, 1, 0),
      loop: tally(1, 1, 0),
    });
    expect(row.responses).toEqual({
      [nil]: { [nil]: 1, continue: 1 },
      [other]: { "[]": 1 },
    });
    expect(() => check(`${source}}`)).toThrow();
  },
  options
);

// Run actual JS for all three policies. The read in finally belongs to the
// enclosing caller and must happen even when the inner continuation fails.
const cache = new Map();
function observer(nil, policy) {
  const key = nil + policy;
  if (!cache.has(key)) {
    const guard =
      policy === "omit" ? "" : `if (v === ${nil}) return ${policy};`;
    const source = `(read) => {
      const work=()=>{const v=read("first"); ${guard} return read("then");};
      try {return work();} finally {read("after");}
    }`;
    const expected = Number(policy !== "omit");
    expect(check(source)).toMatchObject(
      tally(expected, expected, Number(nil === policy))
    );
    cache.set(key, runInThisContext(source));
  }
  return cache.get(key);
}
it.prop(
  "propagating absence, recovering with an empty list and deleting the branch have different effects",
  {
    nil: missing,
    fail: Schema.Boolean,
    input: Schema.Literals(["false", "zero", "opposite", "object"]),
  },
  ({ nil, fail, input }) => {
    const empty = nil === "null" ? null : undefined;
    const available = {
      false: false,
      zero: 0,
      opposite: nil === "null" ? undefined : null,
      object: {},
    }[input];
    const answer = Object.freeze({});
    const error = new Error("late");
    for (const policy of [nil, "[]", "omit"]) {
      const run = observer(nil, policy);
      for (const value of [empty, available]) {
        const trace = [];
        const take = (label) => {
          trace.push(label);
          if (label === "first") {
            return value;
          }
          if (label === "then" && fail) {
            throw error;
          }
          return answer;
        };
        const skip = value === empty && policy !== "omit";
        let reply,
          threw = false;
        try {
          reply = run(take);
        } catch (e) {
          threw = true;
          reply = e;
        }
        expect(trace).toEqual(
          skip ? ["first", "after"] : ["first", "then", "after"]
        );
        expect(threw).toBe(!skip && fail);
        if (skip && policy === "[]") {
          expect(reply).toStrictEqual([]);
          expect(run((label) => (label === "first" ? value : answer))).not.toBe(
            reply
          );
        } else {
          expect(reply).toBe(skip ? empty : fail ? error : answer);
        }
      }
    }
  },
  options
);
