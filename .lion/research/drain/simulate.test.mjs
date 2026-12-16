import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compare, leaves, limit, simulate } from "./simulate.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const leaf = Schema.Literals(leaves);
const same = (mode, tree, params) => {
  const { original, replacement } = compare(mode, tree, params);
  expect(replacement).toStrictEqual(original);
  return original;
};
it.prop(
  "ordered descent preserves effects, steps, failures, result and state on nested listings",
  {
    a: leaf,
    b: leaf,
    c: leaf,
    d: leaf,
    depth: int(0, 4),
    width: int(0, 3),
    keeps: Schema.Boolean,
    checked: Schema.Literals([0, limit - 1, limit, limit + 1]),
    incomplete: Schema.Boolean,
  },
  ({ a, b, c, d, depth, width, ...params }) => {
    let tree = [a, b, c].slice(0, width);
    for (let i = 0; i < depth; i++) {
      tree = i % 2 ? [d, tree] : [tree, d, []];
    }
    for (const m of ["first", "all", "certificate", "exhaustion"]) {
      same(m, tree, params);
    }
  },
  options
);

it.prop(
  "a suffix failure is suppressed only where the mode allows it",
  {
    prefix: int(0, 4),
    levels: int(0, 4),
    fault: Schema.Literals(["fail", "logic", "die"]),
  },
  ({ prefix, levels, fault }) => {
    const siblings = Array.from({ length: prefix }, () => "none");
    let tree = [...siblings, "one", `${fault}:listedTyping`];
    for (let i = 0; i < levels; i++) {
      tree = [tree];
    }
    const path = `r${".0".repeat(levels)}.`;
    const first = same("first", tree);
    expect(first.result.value).toEqual([`directSolve@${path}${prefix}`]);
    const later = path + (prefix + 1);
    expect(first.trace.some((r) => r[1] === later)).toBe(false);
    const all = same("all", tree);
    const kind = fault === "die" ? ["Die", "string"] : ["Fail", "LogicError"];
    expect(all.result.errors).toEqual([[...kind, `listedTyping@${later}`]]);
    const cert = same("certificate", tree);
    expect(cert.result).toStrictEqual({ value: undefined });
    expect(cert.trace.some((r) => r[1] === later)).toBe(prefix === 0);
    const exhaust = same("exhaustion", tree);
    expect(exhaust.result.errors[0][0]).toBe(fault === "fail" ? "Fail" : "Die");
    expect(exhaust.state).toMatchObject({
      checkedCases: prefix + 1,
      sawGround: prefix > 0,
      certs: [`certificateOfUnlisted@${path}${prefix}`],
    });
  },
  options
);

it.prop(
  "the exhaustion cap is tested on entry and missing proof evidence can count a box",
  {
    checked: int(limit - 3, limit + 1),
    box: Schema.Boolean,
    tail: Schema.Boolean,
  },
  ({ checked, box, tail }) => {
    const tree = [box ? "box" : "one"];
    if (tail) {
      tree.push([]);
    }
    const { state } = same("exhaustion", tree, { checked });
    const visited = checked <= limit;
    const count = checked + (visited ? (box ? 3 : 1) : 0);
    expect(state).toMatchObject({
      checkedCases: count,
      sawBox: visited && box,
      incomplete: !visited || (tail && count > limit),
      emptyDomain: tail && count <= limit,
    });
  },
  options
);

const summary = simulate();
it.prop(
  "each fault in the actual replacement changes observable behavior",
  {
    fault: Schema.Literals(["eager", "dropEmpty", "stale", "bound"]),
  },
  ({ fault }) => {
    expect(summary.mismatches).toBe(0);
    expect(summary.skippedFaults).toEqual([]);
    expect(summary.injectedFaults).toBe(24);
    expect(summary.mutations[fault]).toBeGreaterThan(0);
    expect(summary.byMode.first.failures).toBeGreaterThan(0);
    expect(summary.byMode.certificate.missing).toBeGreaterThan(0);
  },
  options
);
