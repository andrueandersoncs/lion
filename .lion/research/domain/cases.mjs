// GF.DOMAIN. Specify proof obligations directly, independently of either
// algorithm that infers them. Each row is a standalone JSON certificate.
import invariant from "node:assert/strict";
import { createSession } from "@lionlang/core";
import { checksProof } from "../../../packages/core/src/logic/certificate.ts";
import { solve } from "../../../packages/core/src/logic/solver.ts";

const line = (sum, relation, constant) => ({ sum, relation, constant });
const step = (from, tightened = false) => ({ from, tightened });
const cut = (index) => step([[index, 1]], true);
const leaf = (constraints, steps, sorts) => ({
  kind: "linear",
  constraints,
  steps,
  ...(sorts ? { sorts } : {}),
});

export function cases(k = 0, g = 2, residue = 1) {
  invariant.ok([k, g, residue].every(Number.isSafeInteger));
  invariant.ok(residue > 0 && residue < g);
  const p = k * g + residue;
  invariant.ok(Number.isSafeInteger(p));
  const fractional = (name) => line({ [name]: g }, "=", -p);
  const fixed = (name) => line({ [name]: 1 }, "=", 0 - k);
  const root = { x: "integer", y: "real" };
  const both = { x: "integer", y: "integer" };
  const divide = (constraints, sorts, name, below, above) => ({
    kind: "split",
    bound: k,
    expr: { [name]: 1 },
    sorts,
    constraints,
    low: below([...constraints, line({ [name]: -1 }, ">=", k)]),
    high: above([...constraints, line({ [name]: 1 }, ">=", -k - 1)]),
  });
  // At x=k the high branch x>=k+1 closes with -1>=0. Only the low
  // branch silently treats y as integral, reproducing GF.SIGNS exactly.
  const upper = (sorts, index) => (xs) =>
    leaf(
      xs,
      [
        step([
          [index, -1],
          [xs.length - 1, 1],
        ]),
      ],
      sorts
    );
  const base = [fractional("y"), fixed("x")];
  const signs = divide(
    base,
    root,
    "x",
    (xs) => leaf(xs, [cut(0)], both),
    upper(root, 1)
  );

  // g*v=p puts v strictly between k and k+1. Once the split is granted,
  // ordinary linear combinations suffice in each branch, even over reals.
  const between = (xs, name, sorts, lowSorts, highSorts) =>
    divide(
      xs,
      sorts,
      name,
      (ys) =>
        leaf(
          ys,
          [
            step([
              [0, 1],
              [xs.length, g],
            ]),
          ],
          lowSorts
        ),
      (ys) =>
        leaf(
          ys,
          [
            step([
              [0, -1],
              [xs.length, g],
            ]),
          ],
          highSorts
        )
    );
  const harmless = [fractional("x"), line({ y: 1 }, ">=", 0)];
  const extra = between(harmless, "x", root, both, root);
  const omitted = between(harmless, "x", root);
  const innerSplit = divide(
    base,
    root,
    "x",
    (xs) => between(xs, "y", both, root, root),
    upper(root, 1)
  );

  // The immediate child agrees with the root. Only the second low branch
  // strengthens y before rounding. Keep an honest all-integer twin.
  const nested = (y) => {
    const sorts = { x: "integer", y, z: "integer" };
    return divide(
      [...base, fixed("z")],
      sorts,
      "x",
      (xs) =>
        divide(
          xs,
          sorts,
          "z",
          (ys) => leaf(ys, [cut(0)], { ...sorts, y: "integer" }),
          upper(sorts, 2)
        ),
      upper(sorts, 1)
    );
  };

  // The real y vanishes before tightening. The second example cancels
  // everything, so the tightening requires no integer variables at all.
  const add = step(
    [
      [0, 1],
      [1, 1],
    ],
    true
  );
  const cancel = leaf(
    [
      line({ x: 1, y: 1 }, ">", 0 - k),
      line({ x: 1, y: -1 }, ">", 0 - k),
      line({ x: -2 }, ">=", 2 * k + 1),
    ],
    [
      add,
      step([
        [3, 2],
        [2, 1],
      ]),
    ],
    root
  );
  const empty = leaf(
    [line({ y: 1 }, ">", 0 - k), line({ y: -1 }, ">=", k)],
    [add],
    { y: "real" }
  );
  const impossible = leaf([fixed("x")], [cut(0)], { x: "integer" });

  // A proof may use either incompatible integer equation independently.
  const pair = [fractional("x"), fractional("y")];
  const row = (id, cert, needs) => ({
    id,
    cert: JSON.parse(JSON.stringify(cert)),
    needs,
  });
  return [
    row("signs", signs, ["x", "y"]),
    row("extra", extra, ["x"]),
    row("omitted", omitted, ["x"]),
    row("cancel", cancel, ["x"]),
    row("empty", empty, []),
    row("impossible", impossible, null),
    row("byX", leaf(pair, [cut(0)], both), ["x"]),
    row("byY", leaf(pair, [cut(1)], both), ["y"]),
    row("innerSplit", innerSplit, ["x", "y"]),
    row("grandchild", nested("real"), ["x", "y", "z"]),
    row("nestedValid", nested("integer"), ["x", "y", "z"]),
  ];
}

// Compare the actual public operation with the source checker. A successful
// replay under stronger assumptions answers a different question.
export function uniform(cert, sorts) {
  const next = { ...cert, sorts: { ...sorts } };
  if (cert.kind === "split") {
    next.low = uniform(cert.low, sorts);
    next.high = uniform(cert.high, sorts);
  }
  return next;
}
function accepted(cert) {
  const publicVerdict = createSession().evalSync([
    "proof/valid?",
    ["quote", cert],
  ]);
  invariant.equal(publicVerdict, checksProof(cert));
  return publicVerdict;
}

const rational = (n) => ({ n: BigInt(n), d: 1n });
function solution({ constraints, sorts }) {
  const rows = constraints.map(({ sum, relation, constant }) => ({
    relation,
    linear: {
      constant: rational(constant),
      coefficients: new Map(
        Object.entries(sum).map(([name, a]) => [name, rational(a)])
      ),
    },
  }));
  const witness = solve(rows, new Map(Object.entries(sorts)));
  if (!witness) {
    return null;
  }
  return Object.fromEntries(
    [...witness].map(([name, v]) => [name, [Number(v.n), Number(v.d)]])
  );
}

export function observations() {
  return cases().map(({ id, cert, needs }) => {
    const current = accepted(cert);
    const root = accepted(uniform(cert, cert.sorts));
    const sorts = Object.fromEntries(
      Object.keys(cert.sorts).map((x) => [
        x,
        needs === null || needs.includes(x) ? "integer" : "real",
      ])
    );
    const projected = uniform(cert, sorts);
    const repaired = accepted(projected);
    const witness = solution(cert);
    const falseAcceptance = ["signs", "innerSplit", "grandchild"].includes(id);
    invariant.equal(current, id !== "impossible");
    invariant.equal(root, current && !falseAcceptance);
    invariant.equal(repaired, needs !== null);
    invariant.equal(witness === null, root);
    invariant.equal(solution(projected) === null, repaired);
    return { id, current, root, repaired, witness };
  });
}

if (import.meta.main) {
  console.log(JSON.stringify({ cases: cases(), observations: observations() }));
}
