import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { evalLionSync as lion } from "@lionlang/core";
import { compile, pair } from "./circuit.mjs";
import { evaluate, fields, targets } from "./worlds.mjs";

const load = (p) =>
  JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const refine = load("refine.lion.json"),
  minimal = load("../sufficiency/minimal.lion.json"),
  valid = load("valid.lion.json");
const q = (x) => ["quote", x];
export const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const verify = (result, cnf) => lion([valid, q(result), q(cnf)]);
export const solve = (clauses, options = {}) =>
  lion(["proof/prove", q({ ...options, mode: "sat", clauses })]);
export function readWorld(circuit, bits) {
  const observed = evaluate(circuit.size, bits, circuit.routes);
  for (const name of circuit.labels.slice(fields.length)) {
    observed.features.push(
      observed.answers[0].includes(name.slice("edge:".length))
    );
  }
  deepStrictEqual(circuit.interpret(bits), observed);
  return observed;
}
export function decode(cnf, model, n) {
  for (const clause of cnf) {
    for (const x of clause) {
      strictEqual(typeof model[Math.abs(x)], "boolean");
    }
    ok(clause.some((x) => model[Math.abs(x)] === x > 0));
  }
  // Unused inputs outside the slice do not constrain the pair. Fill them with false.
  return [0, n].map((offset) =>
    Array.from({ length: n }, (_, i) =>
      model[offset + i + 1] ? "1" : "0"
    ).join("")
  );
}
export function check(circuit, key, t, read, options = {}) {
  const cnf = pair(circuit, key, t);
  const result = solve(cnf, options);
  if (result.unknown) {
    return { status: "unknown", reason: result.reason };
  }
  if (!result.satisfiable) {
    ok(verify(result, cnf));
    return {
      status: "sufficient",
      problem: hash(cnf),
      certificate: hash(result.proof),
    };
  }
  const bits = decode(cnf, result.model, circuit.size);
  const [left, right] = bits.map(read);
  const differences = circuit.labels.flatMap((_, i) =>
    equal(left.features[i], right.features[i]) ? [] : [i]
  );
  ok(key.every((i) => !differences.includes(i)));
  ok(!equal(left.answers[t], right.answers[t]));
  return {
    status: "insufficient",
    bits,
    differences,
    answers: [left.answers[t], right.answers[t]],
  };
}
export function discover(size, t, augmented = false, options = {}) {
  const { rules, routes, ...limits } = options;
  const c = compile(size, augmented, rules, routes);
  if (!c) {
    return { status: "unknown", reason: "unsupported-rule", minima: null };
  }
  const known = [],
    steps = [],
    seen = new Map();
  function read(bits) {
    if (!seen.has(bits)) {
      seen.set(bits, readWorld(c, bits));
    }
    return seen.get(bits);
  }
  let frontier = [[]];
  for (;;) {
    const key = frontier.find((f) => !known.some((k) => equal(k, f)));
    const complete = key === undefined;
    const last = steps.at(-1);
    if (complete || last?.status === "unknown") {
      if (complete) {
        strictEqual(known.length, frontier.length);
      }
      return {
        size,
        ...(routes ? { routes } : {}),
        target: targets[t],
        augmented,
        labels: c.labels,
        status: complete ? "complete" : "unknown",
        queries: steps.length,
        worlds: [...seen.keys()],
        minima: complete ? known : null,
        steps,
      };
    }
    const decision = check(c, key, t, read, limits);
    steps.push({ key, ...decision });
    if (decision.status === "sufficient") {
      known.push(key);
    }
    if (decision.status === "insufficient") {
      frontier = lion([refine, q(frontier), q(decision.differences), minimal]);
      ok(!frontier.some((k) => equal(k, key)));
      ok(known.every((k) => frontier.some((f) => equal(f, k))));
    }
  }
}
if (import.meta.main) {
  for (const size of [5, 6, 7, 40]) {
    for (const t of [0, 1]) {
      console.log(JSON.stringify(discover(size, t)));
    }
  }
  console.log(JSON.stringify(discover(7, 0, true)));
  for (const n of [10, 40]) {
    for (const t of [0, 1]) {
      console.log(JSON.stringify(discover(n, t, false, { routes: true })));
    }
  }
}
