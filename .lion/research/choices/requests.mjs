import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";
import { typescript } from "../match/census.mjs";
import { cases } from "../requests/cases.mjs";
import { interpret } from "../requests/lion.mjs";
import { client } from "./client.mjs";
import { compare } from "./future.mjs";
import { expand } from "./source.mjs";

const text = JSON.stringify;
const names = [
  "binder",
  "guard",
  "grant b",
  "nested",
  "inactive",
  "right00",
  "right01",
  "right10",
  "right11",
  "left00",
  "left01",
  "left10",
  "left11",
];
const index = (c) =>
  (c.leftMask << 9) | (c.rightMask << 5) | Number(c.id.split("/").at(-1));
function count(t) {
  if (Array.isArray(t)) {
    return 1 + t.reduce((s, x) => s + count(x), 0);
  }
  if (t && typeof t === "object") {
    return 1 + Object.values(t).reduce((s, x) => s + 1 + count(x), 0);
  }
  return 1;
}
function cost(file, fixture = false) {
  let s = readFileSync(new URL(file, import.meta.url), "utf8");
  if (fixture) {
    const start = s.indexOf("const bind = ");
    const end = s.indexOf("export function* cases()");
    invariant.ok(start > 0 && end > start);
    s = s.slice(start, end);
  }
  const value = typescript({ [file]: s });
  return {
    nodes: value.raw.nodes,
    sites: value.total,
    bytes: Buffer.byteLength(s),
  };
}
function force(term) {
  try {
    return { ok: evalLionSync(term) };
  } catch (e) {
    invariant.equal(e._tag, "ArithmeticError");
    return { error: e._tag, message: e.message };
  }
}
function split(values) {
  const columns = {};
  for (const [tag, bits] of Object.entries({
    data: 0b1_1111_1110_0100,
    policy: 0b1_1011,
  })) {
    const saved = [];
    const indices = names.map((_, i) => i).filter((i) => bits & (1 << i));
    const code = (x) =>
      indices.reduce((s, i, j) => s | (((x >> i) & 1) << j), 0);
    for (let x = 0; x < values.length; x++) {
      const i = code(x);
      saved[i] ??= [];
      saved[i].push(values[x]);
    }
    columns[tag] = compare(
      indices.map((i) => names[i]),
      saved
    ).bits;
  }
  return columns;
}
const fresh = (expression) => {
  const all = new Set();
  function visit(x) {
    if (!x || typeof x !== "object") {
      return;
    }
    invariant.ok(!all.has(x));
    all.add(x);
    for (const v of Object.values(x)) {
      visit(v);
    }
  }
  visit(expression);
};

export function requests() {
  const full = [],
    rows = [],
    valid = [],
    values = [],
    extended = [],
    truth = [],
    code = [];
  const switched = new Map();
  let mixed = 0,
    rowLoss = 0,
    goalLoss = 0;
  const costOf = { literal: 0, staged: 0, literalBytes: 0, stagedBytes: 0 };
  const hash = createHash("sha256");
  let first;
  for (const c of cases()) {
    const i = index(c);
    invariant.equal(i, full.length);
    const source = client(c);
    for (const key of ["shared", "inactive", "delayed"]) {
      const alternate = client({ ...c, [key]: !c[key] });
      invariant.equal(text(source[1]), text(alternate[1]));
      const changed = source[0].filter(
        (v, index) => text(v) !== text(alternate[0][index])
      );
      invariant.equal(changed.length, 1);
      invariant.equal(
        changed[0][0],
        { shared: "#goal", delayed: "#guard", inactive: "#check" }[key]
      );
    }
    const program = expand(JSON.parse(text(source)));
    invariant.equal(text(program), text(c.program));
    fresh(program);
    const value = evalLionSync(program);
    const experimental = interpret(program);
    invariant.equal(text(experimental), text(value));
    const { preview: p } = value;
    const body = program.at(-1).preview.at(-1);
    // A bare goal returns an Atom. A record field observes its truth.
    const more = evalLionSync([
      ...program.slice(0, -1),
      { answer: ["grant", "b"] },
    ]).answer;
    const forced = force([
      ...program.slice(0, -1),
      ["cond", [false, body.valid[1][1]], body.valid[2]],
    ]);
    invariant.equal(more, c.b);
    invariant.equal("error" in forced, c.inactive);
    full.push(value);
    rows.push(p.rows);
    valid.push(p.valid);
    values.push(p.values);
    truth.push(p.truth);
    extended.push([value, more, forced]);
    code.push(text(program));
    hash.update(text([value, more, forced]));
    costOf.literal += count(program);
    costOf.staged += count(source);
    costOf.literalBytes += Buffer.byteLength(text(program));
    costOf.stagedBytes += Buffer.byteLength(text(source));
    if (c.shared) {
      const previous = switched.get(i ^ 1);
      // Change the binder for the displayed goal and rows but forget find.
      const changed = structuredClone(program);
      const oldBody = previous.at(-1).preview.at(-1);
      changed.at(-1).preview.at(-1).values = oldBody.values;
      const actual = evalLionSync(changed);
      mixed++;
      rowLoss += Number(text(actual.preview.rows) !== text(p.rows));
      if (text(actual) !== text(value)) {
        goalLoss++;
        first ??= {
          id: c.id,
          rows: p.rows,
          actual: actual.preview.values,
          required: p.values,
        };
      }
      switched.delete(i ^ 1);
    } else {
      switched.set(i, program);
    }
  }
  invariant.equal(switched.size, 0);
  const result = {};
  for (const [name, xs] of Object.entries({
    truth,
    rows,
    values,
    valid,
    full,
    extended,
    code,
  })) {
    result[name] = compare(names, xs);
  }
  return {
    total: full.length,
    digest: hash.digest("hex"),
    result,
    split: { full: split(full), extended: split(extended) },
    costs: {
      ...costOf,
      library: cost("source.mjs"),
      generator: cost("client.mjs"),
      previousGenerator: cost("../requests/cases.mjs", true),
    },
    damage: { mixed, rowLoss, goalLoss, first },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(requests()));
}
