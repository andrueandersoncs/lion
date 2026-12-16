import { compileFunction } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { findEvidence } from "./ask.mjs";
import { interpret } from "./interpret.mjs";
import { layout, render } from "./print.mjs";
import { judgment } from "./relation.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("LION_RUNS");
}
const opt = { arbitrary: { runs }, timeout: 60_000 };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const names = [
  "proof",
  "claim",
  "db",
  "verifySub",
  "verifyProofValue",
  "isPlainObject",
  "isWrapper",
  "isSolverResult",
  "verifyProofAt",
  "verifyProof",
  "verifyCasesProof",
  "verifyLemmaProof",
  "verifyCurrent",
  "verifyUnkindedProofRecord",
  "KINDED_PROOF_VERIFIERS",
];
const pairs = [false, true].map((active) => {
  const plan = judgment(active);
  const emitted = compileFunction(render(plan), names);
  return [
    (scope) => interpret(plan, scope),
    (scope) => emitted(...names.map((n) => scope[n])),
  ];
});
// Trace both reads and membership. An operation may fail before it
// returns. A later read of kind can change even on the very same object.
function evaluate(execute, { choice, mask, claim, cut, unstable }) {
  const events = [],
    failure = {};
  const observe = (name) => {
    events.push(name);
    if (events.length === cut) {
      throw failure;
    }
  };
  let reads = 0;
  const value = [
    {},
    { kind: "cases" },
    { kind: "lemma" },
    { kind: "known" },
    { kind: "unknown" },
    { proof: 1, proved: true },
    { absent: true, fact: false },
    { fact: 1, proof: 1 },
    { kind: "known", vacuous: true },
    [],
    [false, true],
    [true, true],
    Object.create({ kind: "known" }),
    { fact: 1 },
  ][choice];
  const proof = new Proxy(value, {
    get(target, key, receiver) {
      observe(`read ${String(key)}`);
      if (unstable && key === "kind" && ++reads > 1) {
        return "cases";
      }
      return Reflect.get(target, key, receiver);
    },
    has(target, key) {
      observe(`has ${String(key)}`);
      return Reflect.has(target, key);
    },
  });
  const scope = { claim: claim ? "target" : undefined, proof, db: {} };
  for (const [i, name] of names.slice(3, -1).entries()) {
    scope[name] = (arg) => {
      observe(name);
      if (name === "isPlainObject") {
        return true;
      }
      if (name === "isWrapper") {
        return choice === 5;
      }
      if (name === "verifySub" || name === "verifyProofValue") {
        return arg;
      }
      return !!(mask & (1 << i));
    };
  }
  scope.KINDED_PROOF_VERIFIERS = {
    cases: scope.verifyCasesProof,
    known: scope.verifyCurrent,
  };
  try {
    return { events, answer: execute(scope) };
  } catch (e) {
    if (e !== failure) {
      throw e;
    }
    return { events, failed: true };
  }
}
it.prop(
  "both specializations preserve repeated reads, interruptions, and membership in request order",
  {
    choice: int(13),
    mask: int(2047),
    claim: Schema.Boolean,
    cut: int(17),
    unstable: Schema.Boolean,
  },
  (input) => {
    for (const [direct, specialized] of pairs) {
      expect(evaluate(direct, input)).toEqual(evaluate(specialized, input));
    }
  },
  opt
);
it.prop(
  "a supplied claim and candidate reach the same public check and stop exactly at the first answer",
  { n: int(12), win: int(13), bound: Schema.Boolean, throws: Schema.Boolean },
  ({ n, win, bound, throws }) => {
    const domain = Array.from({ length: n }, (_, i) => ({ proof: i }));
    const visited = [],
      claim = bound ? ["p", win] : undefined,
      fault = new Error("stop");
    const out = findEvidence(
      (program) => {
        const value = domain[visited.length];
        visited.push(value.proof);
        const args = ["proof/valid?", ["quote", value]];
        if (bound) {
          args.push(["quote", claim]);
        }
        expect(program).toEqual(args);
        if (value.proof === win && throws) {
          throw fault;
        }
        return value.proof === win;
      },
      domain,
      claim
    );
    expect(out.cost).toBe(Math.min(win + 1, n));
    expect(out.kind).toBe(win >= n ? "reject" : throws ? "error" : "accept");
    expect(out.witness).toBe(win < n && !throws ? domain[win] : null);
    if (win < n && throws) {
      expect(out.trace.at(-1)).toBe(fault);
    }
  },
  opt
);
it.prop(
  "whitespace data cannot contribute proof tokens",
  { depth: int(16), active: Schema.Boolean },
  ({ depth, active }) => {
    const body = render(judgment(active));
    const blank = (s) => s.replaceAll(/\s/g, "");
    expect(blank(layout(body, [[3, depth]]))).toBe(blank(body));
    expect(() =>
      layout(body, [
        [0, 0],
        [0, depth],
      ])
    ).toThrow();
    expect(() => layout(body, [[1, -1 - depth]])).toThrow();
    expect(() => layout(body, [[body.length + 1, depth]])).toThrow();
  },
  opt
);
