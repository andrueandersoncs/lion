import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checksProof } from "../../../packages/core/src/logic/certificate.ts";
import { splitCertificate, weighted } from "../signs/native.mjs";
import { read, requirements } from "./read.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const small = between(-30, 30);
const relation = Schema.Literals(["=", ">", ">="]);
const scale = between(1, 11);
const line = (sum, relation, constant) => ({ sum, relation, constant });
const make = (from, tightened = true) => ({ from, tightened });
const allow = (cert, names) => {
  const sorts = Object.fromEntries(names.map((n) => [n, "integer"]));
  function visit(node) {
    return node.kind === "split"
      ? { ...node, sorts, low: visit(node.low), high: visit(node.high) }
      : { ...node, sorts };
  }
  return checksProof(visit(cert));
};

it.prop(
  "a weighted contradiction without rounding uses no integer declarations, even with signed equations and zero factors",
  { a: small, b: small, c: small, d: small, r: relation, s: relation },
  ({ a, b, c, d, r, s }) => {
    const { cert, actual } = weighted(r, s, a, b, c, d);
    expect(read(cert)).toEqual(actual ? [] : null);
    expect(allow(cert, ["x"])).toBe(actual);
    const broken = structuredClone(cert);
    broken.steps[0].from.push([2, 0]);
    expect(read(broken)).toBeNull();
    expect(checksProof(broken)).toBe(false);
  },
  options
);

it.prop(
  "the split and the low-branch divisibility test have distinct requirements, regardless of inherited or strengthened declarations",
  { k: small, g: scale, p: small, real: Schema.Boolean },
  ({ k, g, p, real }) => {
    const cert = splitCertificate(
      k,
      g,
      p,
      real ? "real" : "integer",
      "integer"
    );
    const viable = p % g !== 0;
    expect(read(cert)).toEqual(viable ? ["x", "y"] : null);
    expect(requirements(cert)).toEqual(
      viable
        ? [
            { path: [], step: null, names: ["x"] },
            { path: ["low"], step: 0, names: ["y"] },
          ]
        : null
    );
    expect(allow(cert, ["x", "y"])).toBe(viable);
    expect(allow(cert, ["x"])).toBe(false);
    expect(allow(cert, ["y"])).toBe(false);
    expect(checksProof(cert)).toBe(viable);
    cert.low.steps.push(make([[1, 1]]));
    expect(read(cert)).toBeNull();
    expect(allow(cert, ["x", "y"])).toBe(false);
  },
  options
);

it.prop(
  "cancellation precedes tightening and the strict shift survives exact intermediate products beyond the safe input range",
  { k: small, g: scale, strict: Schema.Boolean },
  ({ k, g, strict }) => {
    const m = Number.MAX_SAFE_INTEGER;
    const r = strict ? ">" : ">=";
    const cert = {
      constraints: [
        line({ x: g, y: g }, r, -g * k),
        line({ x: g, y: -g }, r, -g * k),
        line({ x: -2 }, ">=", 2 * k + 1),
      ],
      steps: [
        make([
          [0, m],
          [1, m],
        ]),
        make(
          [
            [2, 1],
            [3, 2],
          ],
          false
        ),
      ],
    };
    expect(read(cert)).toEqual(strict ? ["x"] : null);
    expect(allow(cert, ["x"])).toBe(strict);
    expect(allow(cert, ["y"])).toBe(false);
    cert.steps[0].from[1][1]--;
    expect(read(cert)).toBeNull();
    expect(allow(cert, ["x", "y"])).toBe(false);
  },
  options
);

it.prop(
  "a nonessential but executed step still needs its nonzero variables, including names colliding with object members",
  {
    k: small,
    name: Schema.Literals(["z", "__proto__", "constructor", "toString"]),
    tight: Schema.Boolean,
  },
  ({ k, name, tight }) => {
    const cert = {
      kind: "linear",
      constraints: [line({ [name]: -1, extra: 0 }, ">=", k), line({}, ">", 0)],
      steps: [make([]), make([[0, 1]], tight), make([[1, 1]])],
    };
    const expected = tight ? [name] : [];
    expect(read(cert)).toEqual(expected);
    expect(allow(cert, [name])).toBe(true);
    expect(allow(cert, [])).toBe(!tight);
    expect(requirements(cert)).toEqual([
      { path: [], step: 0, names: [] },
      ...(tight ? [{ path: [], step: 1, names: [name] }] : []),
      { path: [], step: 2, names: [] },
    ]);
  },
  options
);

// Both split variables are required, even though an unrelated contradiction
// closes both children. Each branch must repeat every premise in order.
function nested(k, g) {
  const sub = splitCertificate(k, 2, 1, "integer");
  const expr = { q: -g, w: 2, unused: 0 };
  const low = structuredClone(sub);
  const high = structuredClone(sub);
  for (const [child, k1, sign] of [
    [low, k, -1],
    [high, -k - 1, 1],
  ]) {
    const premise = line({ w: 2 * sign, q: -g * sign }, ">=", k1);
    child.constraints.push(premise);
    for (const branch of [child.low, child.high]) {
      branch.constraints.splice(2, 0, premise);
    }
    child.high.steps[0].from[1][0] = 3;
  }
  return {
    kind: "split",
    bound: k,
    expr,
    constraints: sub.constraints,
    high,
    low,
  };
}

it.prop(
  "each nested split preserves exact branch boundaries and ordered premises, allowing zero padding",
  {
    k: small,
    g: scale,
    side: Schema.Literals(["low", "high"]),
    fault: between(0, 5),
  },
  ({ k, g, side, fault }) => {
    const cert = nested(k, g);
    const all = ["q", "w", "x", "y"];
    expect(allow(cert, all)).toBe(true);
    expect(read(cert)).toEqual(all);
    expect(requirements(cert)).toEqual([
      { path: [], step: null, names: ["q", "w"] },
      ...["low", "high"].flatMap((branch) => [
        { path: [branch], step: null, names: ["x"] },
        { path: [branch, "low"], step: 0, names: ["y"] },
      ]),
    ]);
    const broken = structuredClone(cert);
    const branch = broken[side];
    if (fault === 0) {
      branch.constraints[2].constant++;
    } else if (fault === 1) {
      branch.constraints[2].sum.w *= -1;
    } else if (fault === 2) {
      branch.low.constraints[2].relation = ">";
    } else if (fault === 3) {
      branch.high.constraints.reverse();
    } else if (fault === 4) {
      branch.expr = { x: 0 };
    } else {
      [branch.high, branch.low] = [branch.low, branch.high];
    }
    expect(read(broken)).toBeNull();
    expect(allow(broken, all)).toBe(false);
  },
  options
);

it.prop(
  "malformed premises fail and unsupported numeric encodings are distinct from arithmetic failure",
  {
    k: small,
    what: Schema.Literals(["bound", "constant", "coefficient", "factor"]),
    unsafe: Schema.Boolean,
  },
  ({ k, what, unsafe }) => {
    const cert = splitCertificate(k, 2, 1, "integer");
    const bad = unsafe ? Number.MAX_SAFE_INTEGER + 1 : k + 0.5;
    if (what === "bound") {
      cert.bound = bad;
    } else if (what === "constant") {
      cert.constraints[0].constant = bad;
    } else if (what === "coefficient") {
      cert.expr.x = bad;
    } else {
      cert.high.steps[0].from[0][1] = bad;
    }
    expect(() => read(cert)).toThrow(RangeError);
    const leaf = splitCertificate(k, 2, 1, "integer").low;
    for (const invalid of [
      { steps: [] },
      { steps: [{ from: [], tightened: null }] },
      { sorts: { x: "number" } },
      { constraints: null },
      { steps: [make([[0]])] },
    ]) {
      const broken = { ...leaf, ...invalid };
      expect(checksProof(broken)).toBe(false);
      expect(read(broken)).toBeNull();
    }
  },
  options
);
