// Adapt the shifted grey-shadow example in logic/tests/proof.test.ts.
// Require certificates actually emitted by Lion. A conditional split
// assertion alone would allow this check to pass with linear trees only.
import invariant from "node:assert/strict";
import {
  checksProof,
  refuteWithSplits,
} from "../../../packages/core/src/logic/certificate.ts";
import { read } from "./read.mjs";

const rat = (n) => ({ n: BigInt(n), d: 1n });
function build(rows, vars) {
  const constraints = rows.map(([a, b, c, relation = ">="]) => ({
    relation,
    linear: {
      constant: rat(c),
      coefficients: new Map(
        [
          ["x", a],
          ["y", b],
        ]
          .filter(([, k]) => k)
          .map(([name, k]) => [name, rat(k)])
      ),
    },
  }));
  const sorts = new Map(Object.entries(vars));
  const cert = refuteWithSplits(constraints, sorts);
  invariant.ok(cert && checksProof(cert));
  const data = JSON.parse(JSON.stringify(cert));
  invariant.ok(checksProof(data));
  const needs = read(data);
  invariant.ok(needs?.every((name) => sorts.get(name) === "integer"));
  return data;
}
export function generated() {
  const both = { x: "integer", y: "integer" };
  const samples = [];
  for (let k = -5; k <= 5; k++) {
    const shadow = [
      [3, -2, -k - 1],
      [-3, 2, k + 2],
      [2, -3, k - 1],
      [-2, 3, 2 - k],
    ];
    samples.push(build(shadow, both));
    samples.push(build([[2, 0, -2 * k - 1, "="]], { x: "integer" }));
    samples.push(
      build(
        [
          [0, 1, -k],
          [0, -1, k - 1],
        ],
        { y: "real" }
      )
    );
  }
  return samples;
}
if (import.meta.main) {
  const data = generated();
  console.log(
    data.map((c) => c.kind ?? "linear").join(" "),
    JSON.stringify(data[0]).slice(0, 500)
  );
}
