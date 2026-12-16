import { evalLionSync } from "@lionlang/core";

// Each prefix uses the first k integers of a gap for its k distinct values.
// A new argument can tie an existing value or insert a rank, shifting only
// that gap's suffix. Deleting the last argument and closing its rank if empty
// recovers exactly one parent. No permutations of tied values are generated.
export function representatives(types, constants) {
  const shape = [...types];
  const given = [...constants];
  if (
    shape.some((t) => t !== "number" && t !== "boolean") ||
    given.some((c) => !Number.isSafeInteger(c) || Object.is(c, -0))
  ) {
    throw new TypeError(
      "Expected Boolean and number inputs with safe integer constants excluding -0"
    );
  }
  const fixed = [...new Set(given)].sort((x, y) => {
    if (x === y) {
      return 0;
    }
    return x < y ? -1 : 1;
  });
  const width = shape.filter((t) => t === "number").length;
  const gaps = [];
  let next = BigInt(Number.MIN_SAFE_INTEGER);
  for (const upper of [
    ...fixed.map(BigInt),
    BigInt(Number.MAX_SAFE_INTEGER) + 1n,
  ]) {
    const values = [];
    while (next < upper && values.length < width) {
      values.push(Number(next));
      next++;
    }
    if (values.length) {
      gaps.push({ values, used: 0 });
    }
    next = upper + 1n;
  }
  function* visit(xs) {
    if (xs.length === shape.length) {
      yield xs;
      return;
    }
    if (shape[xs.length] === "boolean") {
      yield* visit([...xs, false]);
      yield* visit([...xs, true]);
      return;
    }
    for (const c of fixed) {
      yield* visit([...xs, c]);
    }
    for (const gap of gaps) {
      const { values, used } = gap;
      for (let j = 0; j < used; j++) {
        yield* visit([...xs, values[j]]);
      }
      if (used === values.length) {
        continue;
      }
      const end = values[used];
      gap.used++;
      for (let j = 0; j <= used; j++) {
        const rank = values[j];
        // A shifted value is strictly below end, which is already safe.
        const shifted = xs.map((x) =>
          typeof x === "number" && x >= rank && x < end ? x + 1 : x
        );
        yield* visit([...shifted, rank]);
      }
      gap.used--;
    }
  }
  return visit([]);
}

// The order-only allocation is independently stated as a Lion function.
// Refrigerated stock has a smaller per-order cap. Negative stock or an
// invalid request can never result in a negative allocation.
export const allot = [
  "lambda",
  ["frozen", "request", "stock"],
  [
    "number/max",
    0,
    [
      "number/min",
      "request",
      ["number/min", "stock", ["cond", ["frozen", 2], ["else", 4]]],
    ],
  ],
];
export function allocation(frozen, request, stock) {
  if (request <= 0 || stock <= 0) {
    return 0;
  }
  const available = request < stock ? request : stock;
  if (frozen && available > 2) {
    return 2;
  }
  return available > 4 ? 4 : available;
}

export function controls() {
  const number = "number";
  const triples = [...representatives([number, number, number], [])];
  const binary = [0, 1].flatMap((a) =>
    [0, 1].flatMap((b) => [0, 1].map((c) => [a, b, c]))
  );
  const strict = ([a, b, c]) => a < b && b < c;
  const onlyTie = ([a, b, c]) => a === b && b < c;
  const omitted = triples.find(onlyTie);
  const retained = triples.filter((row) => row !== omitted);
  const omittedChain = triples.filter(strict);
  const before = [...representatives([number], [0])];
  const after = [...representatives([number], [7, 0, 7])];
  const differs = ([x]) => (x === 0) !== (x === 0 || x === 7);
  const arithmetic = ([x]) => x === x - x;
  const unseen = [...representatives([number], [])];
  const rows = [...representatives(["boolean", number, number], [0, 2, 4])];
  const misses = [];
  const wrong = [];
  for (const args of rows) {
    const answer = evalLionSync([allot, ...args]);
    if (answer !== allocation(...args)) {
      misses.push(args);
    }
    if (answer !== allocation(false, args[1], args[2])) {
      wrong.push(args);
    }
  }
  return {
    omission: triples.length === 13 && !!omitted && !retained.some(onlyTie),
    chain:
      binary.length === 8 && !binary.some(strict) && omittedChain.length === 1,
    constant:
      !before.some(differs) &&
      after.some(differs) &&
      !unseen.some(arithmetic) &&
      arithmetic([0]),
    held: rows.length > 0 && misses.length === 0 && wrong.length > 0,
    orders: {
      total: triples.length,
      omitted,
      retained: retained.length,
      strict: omittedChain[0],
      binary: binary.length,
    },
    constants: {
      before,
      after,
      extra: after.find(differs),
      arithmetic: { seen: unseen, missed: [0] },
    },
    stock: {
      total: rows.length,
      misses,
      changed: wrong.length,
      witness: wrong[0],
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
