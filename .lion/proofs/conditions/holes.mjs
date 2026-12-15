import {
  strictEqual as eq,
  deepStrictEqual as equal,
} from "node:assert/strict";
import { Effect } from "effect";

const base = ["a", "b", "c"];
const inputs = ["first", "second"];
const fields = [...base, ...inputs];
const members = ["find", "?id", ["member", "?id"]];
const prove = (list) => ["proof/prove", ["=", ["array/length", list], 1]];
const program = (given, inserts) => [
  "begin",
  ["relation", "member", ["id"]],
  ["fact", ...[...given, ...inserts].map((x) => ["member", x])],
  ["define", "ids", members],
  {
    preview: "ids",
    count: ["array/length", "ids"],
    hasA: ["query", ["member", "a"]],
    inline: prove(members),
    named: prove("ids"),
  },
];
const given = (bits) => base.filter((_, i) => bits[i]);

// Each completed insert adds either a or b. Only this finite family has
// the guarantee of at least one of them. Duplicate inserts collapse.
const hasA = (get) => get("a") || get("first") || get("second");
const hasB = (get) => get("b") || !get("first") || !get("second");
const readers = {
  count: (get) => Number(hasA(get)) + Number(hasB(get)) + Number(get("c")),
  single: (get) => !(get("c") || (hasA(get) && hasB(get))),
  hasA,
};
function evaluateWorld(evalLionSync, bits, inserts) {
  const value = evalLionSync(program(given(bits), inserts));
  const expected = [...new Set([...given(bits), ...inserts])].sort();
  equal([...value.preview].sort(), expected);
  eq(value.count, expected.length);
  eq(value.inline.proved, expected.length === 1);
  eq(value.named.proved, value.inline.proved);
  eq(value.hasA.length === 1, expected.includes("a"));
  return {
    count: value.count,
    single: value.inline.proved,
    hasA: value.hasA.length === 1,
  };
}

export async function holes() {
  const { evalLionSync } = await import("../../../packages/core/src/index.ts");
  function evaluate(bits, first, second) {
    eq(bits.length, base.length);
    eq(
      bits.every((b) => typeof b === "boolean"),
      true
    );
    eq(base.includes(first) && base.includes(second), true);
    return evaluateWorld(evalLionSync, bits, [first, second]);
  }
  function native(bits) {
    eq(bits.length, fields.length);
    eq(
      bits.every((b) => typeof b === "boolean"),
      true
    );
    return evaluate(bits.slice(0, 3), bits[3] ? "a" : "b", bits[4] ? "a" : "b");
  }
  return { fields, readers, native, evaluate };
}

// Observe the evaluator before assigning any completion semantics. A blocked
// inline proof has proved=false and verdict=incomplete, even if the proof
// using the named preview succeeds.
export async function partials() {
  const { safeStdlib } = await import("../../../packages/core/src/index.ts");
  const { runIncomplete } = await import(
    "../../../packages/core/src/effect.ts"
  );
  return Array.from({ length: 2 ** base.length }, (_, mask) => {
    const known = [...base.map((_, i) => Boolean(mask & (1 << i))), null, null];
    const expr = program(
      given(known),
      inputs.map((label) => ["func/hole", label])
    );
    const report = Effect.runSync(runIncomplete(expr, safeStdlib));
    const explicit = report.holes.filter((h) => h.kind !== "propagated");
    const labels = explicit.map((h) => h.label);
    equal(labels, inputs);
    eq(new Set(explicit.map((h) => h.id)).size, 2);
    const {
      preview,
      count,
      hasA: matches,
      inline,
      named,
    } = report.partialResult;
    return {
      known,
      preview,
      count,
      hasA: matches.length === 1,
      complete: report.complete,
      inline: inline.proved,
      named: named.proved,
      inlineVerdict: inline.verdict ?? null,
      holes: labels,
      propagated: report.holes.length - explicit.length,
    };
  });
}
