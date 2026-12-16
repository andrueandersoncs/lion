import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { evalLionSync } from "@lionlang/core";

// Ask for all integer counterexamples to a claim made only at x=n.
function claim(expr, n, expected, same) {
  const eq = ["=", expr, expected];
  const body = ["or", ["!=", "x", n], same ? eq : ["not", eq]];
  return [
    "begin",
    ["define", "check", ["lambda", ["x"], body]],
    [
      "query",
      [
        "and",
        ["schema/fits?", "?x", "value/integer?"],
        ["not", ["check", "?x"]],
      ],
    ],
  ];
}

function outcome(evaluate, program) {
  try {
    return { ok: evaluate(program) };
  } catch (error) {
    return { error: error._tag ?? error.name, message: error.message };
  }
}

const fn = (body) => ["lambda", ["v"], body];
const ge = (a, b) => ["number/greaterThanOrEqualTo", a, b];
const sub = (a, b) => ["number/subtract", a, b];
const find = (items) => [
  "array/find",
  ["array/make", ...items],
  fn(ge("v", 0)),
  -1,
];
export const sites = ["cond", "match", "find", "indexOf"];

// x is symbolic in both queries. A closed call at n and an independent
// integer comparison predict the answer. The foil must have a witness.
export function trial(site, items, n) {
  const at = items.findIndex((a) => (site === "indexOf" ? n === a : n >= a));
  const answer = site === "find" && at >= 0 ? n - items[at] : at;
  const expr = {
    cond: ["cond", ...items.map((a, i) => [ge("x", a), i]), ["else", -1]],
    match: [
      "match",
      "x",
      ...items.map((a, i) => [fn(ge("v", a)), fn(i)]),
      fn(-1),
    ],
    find: find(items.map((a) => sub("x", a))),
    indexOf: ["array/indexOf", ["array/make", ...items], "x"],
  }[site];
  return { expr, answer, n };
}

export function check({ expr, answer, n }) {
  const closed = outcome(evalLionSync, [["lambda", ["x"], expr], n]);
  const positive = outcome(evalLionSync, claim(expr, n, answer, true));
  const negative = outcome(evalLionSync, claim(expr, n, answer, false));
  return { closed, positive, negative };
}

// x>=0 and 1-x>=0 overlap and cover all integers, but proving that
// their joint complement is empty requires more than a syntactic clash.
function probes() {
  const out = {};
  for (const site of sites) {
    for (const [name, n] of [
      ["overlap", 1],
      ["second", 0],
      ["absent", -1],
    ]) {
      const { expr, answer } = trial(site, [1, 0, 1], n);
      out[`${site}.${name}`] = claim(expr, n, answer, false);
      if (name === "overlap") {
        const later = site === "indexOf" ? 2 : 1;
        out[`${site}.later`] = claim(expr, n, later, false);
      }
    }
  }
  const guards = (x) => [x, sub(1, x), "bad"].map((a) => ge(a, 0));
  out["cond.tail"] = claim(
    ["cond", ...guards("x").map((g, i) => [g, i]), ["else", -1]],
    1,
    0,
    true
  );
  out["match.tail"] = claim(
    ["match", "x", ...guards("v").map((g, i) => [fn(g), fn(i)]), fn(-1)],
    1,
    0,
    true
  );
  out["find.tail"] = claim(find(["x", sub(1, "x"), "bad"]), 1, 1, true);
  out["find.reversed"] = claim(find(["x", "bad", sub(1, "x")]), 1, 1, true);
  out["indexOf.covered"] = claim(
    ["array/indexOf", ["array/make", "x", 1, 2], "x"],
    1,
    0,
    true
  );
  return out;
}

const locations = [
  [
    "cond",
    "const conditional =",
    "const internEufApp =",
    "const [test, result] = clause",
    "holds",
  ],
  [
    "match",
    "const matchSubject =",
    "const matchExpr =",
    "const schemaCases = yield* expressionAt(schemaExpr, where);",
    "fits",
  ],
  [
    "find",
    '"array/find": effOp',
    '"array/flat-map": listFnEffOp',
    "const holds = yield* Effect.flatMap(",
    "holds",
  ],
  [
    "indexOf",
    '"array/indexOf": syncOp',
    '"array/length": syncOp',
    "const eq = equalSymSync(",
    "eq",
  ],
];

// Locate the four update statements in production source independently of
// the generator. Only the child process loads instrumented TypeScript.
function transform(original, mode) {
  let text = original;
  for (const [name, start, end, read, predicate] of locations) {
    const from = text.indexOf(start),
      to = text.indexOf(end, from);
    invariant.ok(
      from >= 0 && to > from && text.lastIndexOf(start) === from,
      name
    );
    let part = text.slice(from, to);
    const patch = (needle, replacement) => {
      invariant.equal(part.split(needle).length, 2, needle);
      part = part.replace(needle, () => replacement);
    };
    const array = name === "find" || name === "indexOf";
    const rest = array ? "notYet" : "before";
    const visible = array ? "hit" : "reachable";
    const context = array ? "ctx" : "where.context";
    const step = `and(${rest}, not(${predicate}))`;
    const prune = `pruneFormula(${step}, ${context})`;
    const previous = array ? prune : step;
    const next = { standard: previous, omit: rest, prune, raw: step }[mode];
    const event = (key, x) =>
      `globalThis.observeFirst("${name}","${key}",${x});`;
    patch(read, event("read", rest) + read);
    const hit = `if (${visible}.length > 0) {`;
    patch(hit, event("guard", visible) + hit);
    patch(`${rest} = ${previous};`, `${rest} = ${next};${event("rest", rest)}`);
    text = text.slice(0, from) + part + text.slice(to);
  }
  return text;
}

async function source(mode) {
  const trace = [];
  const ratio = ({ n, d }) => `${n}/${d}`;
  const key = ({ linear, relation }) => [
    relation,
    ratio(linear.constant),
    ...[...linear.coefficients].map(([name, r]) => [name, ratio(r)]),
  ];
  globalThis.observeFirst = (name, event, formula) =>
    trace.push([name, event, formula.map((xs) => xs.map(key))]);
  let loaded = 0;
  Bun.plugin({
    name: "observe-first",
    setup(build) {
      build.onLoad(
        { filter: /\/core\/src\/logic\/symbolic\.ts$/ },
        ({ path }) => {
          loaded++;
          return {
            loader: "ts",
            contents: transform(readFileSync(path, "utf8"), mode),
          };
        }
      );
    },
  });
  const { evalLionSync: evaluate } = await import(
    "../../../packages/core/src/index.ts"
  );
  invariant.equal(loaded, 1);
  return Object.fromEntries(
    Object.entries(probes()).map(([id, program]) => {
      trace.length = 0;
      const result = outcome(evaluate, program);
      return [id, { result, trace: trace.slice() }];
    })
  );
}
async function child(mode) {
  const { stdout } = await promisify(execFile)("bun", [
    fileURLToPath(import.meta.url),
    mode,
  ]);
  return JSON.parse(stdout);
}

export async function live() {
  const programs = probes();
  const [standard, omit, prune, raw] = await Promise.all(
    ["standard", "omit", "prune", "raw"].map(child)
  );
  const coverage = Object.fromEntries(sites.map((site) => [site, 0]));
  for (const [id, program] of Object.entries(programs)) {
    const { result, trace } = standard[id];
    invariant.deepEqual(result, outcome(evalLionSync, program), id);
    const site = id.split(".")[0];
    invariant.ok(trace.length && trace.every(([name]) => name === site), id);
    coverage[site]++;
  }
  const witnesses = {};
  for (const name of sites) {
    for (const [key, x] of [
      ["overlap", 1],
      ["second", 0],
      ["absent", -1],
    ]) {
      invariant.deepEqual(
        standard[`${name}.${key}`].result,
        { ok: [{ x }] },
        name
      );
    }
    const id = `${name}.later`;
    const original = standard[id].result,
      changed = omit[id].result;
    invariant.deepEqual(original, { ok: [] }, id);
    invariant.deepEqual(changed, { ok: [{ x: 1 }] }, id);
    witnesses[name] = { program: programs[id], original, changed };
  }
  // The schedule controls modify only the assignment to the remainder.
  // Per-site the unchanged schedule must also reproduce the entire trace.
  const reads = ({ trace }) => trace.filter(([, key]) => key === "read").length;
  const schedules = {};
  for (const name of ["cond", "match", "find"]) {
    const id = `${name}.tail`;
    const expected = name === "find" ? prune : raw;
    invariant.deepEqual(standard[id], expected[id], id);
    invariant.deepEqual(prune[id].result, { ok: [] });
    invariant.equal(reads(prune[id]), 2);
    invariant.equal(raw[id].result.error, "LogicError");
    invariant.match(raw[id].result.message, /infinitely many/);
    invariant.equal(reads(raw[id]), 3);
    invariant.deepEqual(raw[id].trace.slice(0, 5), prune[id].trace.slice(0, 5));
    invariant.deepEqual(prune[id].trace.at(-1), [name, "rest", []]);
    schedules[name] = {
      program: programs[id],
      usesPruning: name === "find",
      raw: raw[id],
      pruned: prune[id],
    };
  }
  const reversed = standard["find.reversed"];
  invariant.equal(reads(reversed), 2);
  invariant.equal(reversed.result.error, "LogicError");
  const covered = standard["indexOf.covered"],
    eager = omit["indexOf.covered"];
  invariant.deepEqual(covered.result, { ok: [] });
  invariant.deepEqual(covered.result, eager.result);
  invariant.equal(reads(covered), 1);
  invariant.equal(reads(eager), 3);
  return {
    coverage,
    comparisons: Object.keys(programs).length,
    schedule: true,
    exclusion: true,
    witnesses,
    schedules,
    reversed,
    covered,
    eager,
  };
}

if (import.meta.main) {
  const mode = process.argv[2];
  console.log(JSON.stringify(mode ? await source(mode) : await live()));
}
