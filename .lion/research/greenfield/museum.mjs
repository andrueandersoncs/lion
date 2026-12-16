import invariant from "node:assert/strict";
import { controls, read } from "./grant.mjs";

// Independent oracle. Generate permutations without consulting any pair.
function permutations(xs) {
  if (!xs.length) {
    return [[]];
  }
  return xs.flatMap((x) =>
    permutations(xs.filter((y) => y !== x)).map((ys) => [x, ...ys])
  );
}

export const prepareMuseum = ({ n, pairs }) => ({
  n,
  pairs: pairs.map(([i, j]) => ({ i, j })),
});

export async function museum() {
  const implementations = await controls("museum", ["n", "pairs"]);
  let subsets = 0,
    fixtures = 0,
    permutationsChecked = 0;
  function check(input, fixture = false) {
    const { n, pairs } = input;
    const choices = permutations(Array.from({ length: n }, (_, i) => i));
    if (fixture) {
      fixtures++;
    } else {
      subsets++;
      permutationsChecked += choices.length;
    }
    const models = choices.filter((ys) =>
      ys.every((y, x) => pairs.some(([i, j]) => x === i && y === j))
    );
    const feasible = !!models.length;
    const status = pairs.map(([i, j]) => {
      const k = models.filter((ys) => ys[i] === j).length;
      return k ? (k === models.length ? "forced" : "optional") : "impossible";
    });
    const data = prepareMuseum(input);
    for (const f of Object.values(implementations)) {
      invariant.deepEqual(f(data), { feasible, status });
    }
    return status;
  }
  for (let n = 0; n <= 3; n++) {
    const all = Array.from({ length: n * n }, (_, i) => [
      Math.floor(i / n),
      i % n,
    ]);
    for (let mask = 0; mask < 2 ** all.length; mask++) {
      check({ n, pairs: all.filter((_, i) => (mask >> i) & 1) });
    }
  }
  invariant.deepEqual(
    check(
      {
        n: 2,
        pairs: [
          [1, 0],
          [0, 1],
        ],
      },
      true
    ),
    ["forced", "forced"]
  );
  invariant.deepEqual(
    check(
      {
        n: 3,
        pairs: [
          [0, 0],
          [1, 0],
          [2, 1],
          [2, 2],
        ],
      },
      true
    ),
    new Array(4).fill("impossible")
  );
  invariant.deepEqual(
    check(
      {
        n: 3,
        pairs: [
          [2, 0],
          [1, 1],
          [0, 1],
          [2, 2],
          [1, 0],
          [0, 0],
        ],
      },
      true
    ),
    ["impossible", "optional", "optional", "forced", "optional", "optional"]
  );
  invariant.deepEqual(check({ n: 0, pairs: [] }, true), []);
  const status = check(await read("museum.input.json"), true);
  invariant.deepEqual(
    status,
    new Array(9).fill("optional").with(4, "impossible")
  );
  invariant.deepEqual([subsets, fixtures, permutationsChecked], [531, 5, 3107]);
  return {
    subsets,
    fixtures,
    permutationsChecked,
    mismatches: 0,
    crossing: status[4],
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await museum()));
}
