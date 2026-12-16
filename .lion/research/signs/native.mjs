// Independent controls for GF.SIGNS. Use production source for the arithmetic
// kernels and the installed package for public Lion expressions.
import invariant from "node:assert/strict";
import { createSession } from "@lionlang/core";
import {
  checksProof,
  combine,
  refuteWithSplits,
  tighten,
} from "../../../packages/core/src/logic/certificate.ts";
import { satisfiable, solve } from "../../../packages/core/src/logic/solver.ts";

const quote = (v) => ["quote", v];
const valid = (cert) => ["proof/valid?", quote(cert)];
const evaluate = (expr) => createSession().evalSync(expr);
const line = (sum, relation, constant = 0) => ({ sum, relation, constant });
const step = (from, tightened = false) => ({ from, tightened });
const linear = (constraints, steps, sorts = {}) => ({
  kind: "linear",
  constraints,
  steps,
  sorts,
});
const rational = (v) => ({ n: BigInt(v), d: 1n });
const coeffs = (sum, convert) =>
  new Map(
    Object.entries(sum)
      .filter(([, v]) => v !== 0)
      .map(([k, v]) => [k, convert(v)])
  );
const whole = ({ sum, relation, constant }) => ({
  coefficients: coeffs(sum, BigInt),
  relation,
  constant: BigInt(constant),
});
const constraint = ({ sum, relation, constant }) => ({
  linear: { coefficients: coeffs(sum, rational), constant: rational(constant) },
  relation,
});
const accepted = (cert) => {
  const checked = checksProof(cert);
  invariant.equal(evaluate(valid(cert)), checked);
  return checked;
};

const operators = {
  "=": ["number/equals?", (a, b) => a === b],
  "!=": ["!=", (a, b) => a !== b],
  ">=": ["number/greaterThanOrEqualTo", (a, b) => a >= b],
  "<=": ["number/lessThanOrEqualTo", (a, b) => a <= b],
  ">": ["number/greaterThan", (a, b) => a > b],
  "<": ["number/lessThan", (a, b) => a < b],
};
const holds = (r, n) => operators[r][1](n, 0);
const relations = ["=", ">=", ">"];
const signs = [-1, 0, 1];

// Scale b*x+c by a and -a*x+d by b so the variable cancels exactly.
// Enumerate possible individual nonnegative values directly. For deciding
// whether zero is possible only zero and one need to be tried per term.
export function weighted(r, s, a, b, c, d) {
  const constraints = [line({ x: b }, r, c), line({ x: -a }, s, d)];
  const cert = linear(constraints, [
    step([
      [0, a],
      [1, b],
    ]),
  ]);
  const actual = checksProof(cert);
  const terms = (op, k) => [0, 1].filter((x) => holds(op, x)).map((x) => k * x);
  const left = terms(r, a),
    right = terms(s, b);
  const allowed = [...left, ...right].every((x) => x >= 0);
  const sum = a * c + b * d;
  if (!allowed) {
    invariant.equal(actual, false);
    return { cert, actual, allowed };
  }
  const values = left.flatMap((x) => right.map((y) => x + y));
  const relation = values.every((x) => x === 0)
    ? "="
    : values.includes(0)
      ? ">="
      : ">";
  const row = combine(constraints.map(whole), [
    [0, BigInt(a)],
    [1, BigInt(b)],
  ]);
  invariant.deepEqual(row, whole(line({}, relation, sum)));
  invariant.equal(actual, !holds(relation, sum));
  return { cert, actual, allowed, relation, sum };
}

function combinations() {
  let trials = 0,
    rejectedWeights = 0,
    contradictions = 0;
  const weights = [-2, -1, 0, 1, 2];
  for (const r of relations) {
    for (const s of relations) {
      for (const a of weights) {
        for (const b of weights) {
          for (const c of signs) {
            for (const d of signs) {
              const v = weighted(r, s, a, b, c, d);
              trials++;
              rejectedWeights += Number(!v.allowed);
              contradictions += Number(v.actual);
            }
          }
        }
      }
    }
  }
  const examples = {
    zero: weighted(">", ">=", 0, 1, 0, 0),
    strict: weighted(">", ">=", 1, 1, 0, 0),
    equation: weighted("=", ">", -1, 1, 0, 0),
    negative: weighted(">=", ">", -1, 1, 0, 0),
    constant: weighted(">=", "=", 1, 0, -1, 0),
  };
  const results = Object.fromEntries(
    Object.entries(examples).map(([k, v]) => [k, accepted(v.cert)])
  );
  invariant.deepEqual(results, {
    zero: false,
    strict: true,
    equation: true,
    negative: false,
    constant: true,
  });
  return { trials, rejectedWeights, contradictions, results };
}

// 2x - 3y attains every integer z (choose x=y=-z). Evaluate the original
// line at the same integer points as the reduced one, including either
// side of negative constants and the nondivisible equation case.
export function reduced(r, g, c) {
  const source = whole(line({ x: 2 * g, y: -3 * g }, r, c));
  const out = tighten(source);
  if (r === "=" && c % g !== 0) {
    invariant.equal(out, undefined);
    return null;
  }
  const next = line(
    { x: 2, y: -3 },
    r === "=" ? "=" : ">=",
    Math.floor((c - Number(r === ">")) / g)
  );
  invariant.deepEqual(out, whole(next));
  return next;
}
function integers() {
  let trials = 0,
    impossible = 0,
    points = 0;
  for (const r of relations) {
    for (let g = 1; g <= 6; g++) {
      for (let c = -9; c <= 9; c++) {
        const result = reduced(r, g, c);
        trials++;
        impossible += Number(result === null);
        for (let z = -12; z <= 12; z++) {
          invariant.equal(
            result !== null && holds(result.relation, z + result.constant),
            holds(r, g * z + c)
          );
          points++;
        }
      }
    }
  }
  return { trials, impossible, points };
}

// x+y>k and x-y>k together imply x>k. The upper bound is k+1/2.
// Cancelling y permits tightening the sum iff x is integer. A direct
// witness for every real-x case is (k+1/2,0), even if y must be integral.
export function mixed(x, y, k) {
  const rows = [
    line({ x: 1, y: 1 }, ">", -k),
    line({ x: 1, y: -1 }, ">", -k),
    line({ x: -2 }, ">=", 2 * k + 1),
  ];
  const sorts = new Map(Object.entries({ x, y }));
  const inputs = rows.map(constraint);
  const expected = x === "real";
  invariant.equal(satisfiable(inputs, sorts), expected);
  const solution = solve(inputs, sorts);
  invariant.equal(solution !== undefined, expected);
  if (solution) {
    const a = solution.get("x"),
      b = solution.get("y");
    const delta = (a.n - BigInt(k) * a.d) * b.d;
    invariant.ok(
      delta > b.n * a.d && delta > -b.n * a.d && 2n * delta <= a.d * b.d
    );
    invariant.ok(y === "real" || b.d === 1n);
  }
  const generated = refuteWithSplits(inputs, sorts);
  invariant.equal(generated === undefined, expected);
  if (generated) {
    invariant.equal(accepted(generated), true);
  }
  const cert = linear(
    rows,
    [
      step(
        [
          [0, 1],
          [1, 1],
        ],
        true
      ),
      step([
        [3, 2],
        [2, 1],
      ]),
    ],
    { x, y }
  );
  const verified = accepted(cert);
  invariant.equal(verified, !expected);
  const weaker = structuredClone(cert);
  weaker.steps[0].tightened = false;
  weaker.steps[1].from[0][1] = 1;
  // Without the integer cut the cancellation instead leaves 1 > 0.
  invariant.equal(accepted(weaker), false);
  return {
    x,
    y,
    k,
    satisfiable: expected,
    verified,
    generated: generated?.kind ?? null,
  };
}

export function ordinary(op, a, b) {
  const [name, test] = operators[op];
  const q = ["ok", a];
  const compare = (term) => [name, ["number/subtract", term, b], 0];
  const answer = evaluate([
    "begin",
    ["relation", "input", ["x"]],
    ["relation", "ok", ["x"]],
    ["fact", ["input", a]],
    ["rule", ["ok", "?x"], ["input", "?x"], compare("?x")],
    ["define", "p", ["proof/prove", q]],
    {
      direct: compare(a),
      rows: ["query", q],
      proved: ["object/get", "p", quote("proved")],
      valid: ["proof/valid?", "p", quote(q)],
      wrong: ["proof/valid?", "p", quote(["ok", a + 1])],
    },
  ]);
  const truth = test(a, b);
  invariant.deepEqual(answer, {
    direct: truth,
    rows: truth ? [{}] : [],
    proved: truth,
    valid: truth,
    wrong: false,
  });
  return truth;
}

const gap = (schema, k) => [
  "not",
  [
    "exists",
    ["?x"],
    [
      "and",
      ["schema/fits?", "?x", schema],
      ["number/greaterThan", "?x", k],
      ["number/lessThan", "?x", k + 1],
    ],
  ],
];
export function interval(k) {
  const integer = gap("value/integer?", k),
    real = gap("value/number?", k);
  const p = JSON.parse(JSON.stringify(evaluate(["proof/prove", integer])));
  const q = evaluate(["proof/prove", real]);
  invariant.equal(p.proved, true);
  invariant.equal(q.proved, false);
  const witness = q.counterexample["?x"];
  invariant.ok(witness > k && witness < k + 1);
  const check = (proof, claim) => evaluate([...valid(proof), quote(claim)]);
  invariant.equal(check(p, integer), true);
  invariant.equal(check(p, real), false);
  invariant.equal(
    check({ ...p, proof: { ...p.proof, absent: real[1] } }, real),
    false
  );
  const [cert] = p.proof.certificate;
  invariant.equal(accepted(cert), true);
  const changed = structuredClone(p);
  changed.proof.certificate[0].steps.at(-1).from = [];
  invariant.equal(accepted(changed.proof.certificate[0]), false);
  invariant.equal(check(changed, integer), false);
  return { k, witness, steps: cert.steps.length };
}

// Separate post-discovery control. A proof branch inherits its parent's
// constraints. Does it also inherit the domain of each quantified variable?
export function splitCertificate(
  k = 0,
  g = 2,
  p = 1,
  root = "real",
  low = root
) {
  const constraints = [line({ y: g }, "=", -p), line({ x: 1 }, "=", -k || 0)];
  const sorts = { x: "integer", y: root };
  return {
    kind: "split",
    bound: k,
    expr: { x: 1 },
    sorts,
    constraints,
    low: linear(
      [...constraints, line({ x: -1 }, ">=", k)],
      [step([[0, 1]], true)],
      { ...sorts, y: low }
    ),
    high: linear(
      [...constraints, line({ x: 1 }, ">=", -k - 1)],
      [
        step([
          [1, -1],
          [2, 1],
        ]),
      ],
      sorts
    ),
  };
}
export function split(k = 0, g = 2, p = 1) {
  const faithful = splitCertificate(k, g, p);
  const altered = splitCertificate(k, g, p, "real", "integer");
  const integral = splitCertificate(k, g, p, "integer");
  const witness = solve(
    faithful.constraints.map(constraint),
    new Map(Object.entries(faithful.sorts))
  );
  invariant.deepEqual(witness.get("x"), rational(k));
  const y = witness.get("y");
  invariant.equal(BigInt(g) * y.n, BigInt(p) * y.d);
  const mismatch = accepted(altered);
  const same = accepted(faithful);
  const integer = accepted(integral);
  invariant.equal(same, false);
  invariant.equal(integer, p % g !== 0);
  invariant.equal(mismatch, p % g !== 0);
  invariant.equal(accepted({ ...altered, bound: k + 1 }), false);
  return {
    witness: { x: k, y: [Number(y.n), Number(y.d)] },
    same,
    integer,
    mismatch,
  };
}

export function native() {
  const solver = [];
  for (const x of ["integer", "real"]) {
    for (const y of ["integer", "real"]) {
      for (const k of [-3, 0, 4]) {
        solver.push(mixed(x, y, k));
      }
    }
  }
  let rules = 0,
    positive = 0;
  for (const op of Object.keys(operators)) {
    for (const a of signs) {
      for (const b of signs) {
        positive += Number(ordinary(op, a, b));
        rules++;
      }
    }
  }
  const intervals = [-4, -1, 0, 1, 5].map(interval);
  const sums = combinations(),
    reductions = integers();
  // Restrict the forecast to arithmetic on a fixed assignment of sorts.
  // The additional split witness below changes a sort within the proof.
  const controls =
    sums.trials === 3 ** 2 * 5 ** 2 * 3 ** 2 &&
    sums.rejectedWeights > 0 &&
    sums.contradictions > 0 &&
    reductions.points === 3 * 6 * 19 * 25 &&
    reductions.impossible > 0 &&
    solver.length === 12 &&
    solver.every((r) => r.verified === (r.x === "integer")) &&
    rules === 54 &&
    positive === 27 &&
    intervals.every((r) => r.steps > 0);
  return {
    controls,
    combinations: sums,
    integers: reductions,
    solver,
    public: { rules, positive, intervals },
    split: {
      observed: split(),
      divisible: split(0, 2, 2),
      certificate: splitCertificate(0, 2, 1, "real", "integer"),
    },
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify(
      process.argv.includes("--split")
        ? valid(splitCertificate(0, 2, 1, "real", "integer"))
        : native()
    )
  );
}
