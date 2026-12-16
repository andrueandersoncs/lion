import invariant from "node:assert/strict";
// Compare the same visible range for two sizes of the source relation.
export function frame(n, kind, at, mode = "record", whole = 16) {
  const series = Array.from({ length: n }, (_, i) => {
    const payload =
      mode === "record"
        ? i === at
          ? { b: 2, a: 1 }
          : { a: 1, b: 2 }
        : i === at
          ? 2
          : 1;
    return ["series", i, ["quote", [1, payload]]];
  });
  return [
    "begin",
    ["relation", "win", ["id", "lo", "hi"]],
    ["relation", "series", ["t", "v"]],
    ["fact", ["win", 0, 0, whole], ...series],
    ["relation", "result", ["id", "out"]],
    [
      "rule",
      ["result", "?id", [`aggregate/${kind}`, "?v"]],
      ["win", "?id", "?lo", "?hi"],
      ["series", "?t", "?v"],
      ["number/greaterThanOrEqualTo", "?t", "?lo"],
      ["number/lessThanOrEqualTo", "?t", "?hi"],
    ],
    ["find", "?s", ["result", 0, "?s"]],
  ];
}
export async function windows(entry, reverse) {
  const { evalLionSync: run } = await import(entry);
  const answers = [];
  for (const k of ["argMin", "argMax"]) {
    for (const n of [31, 32]) {
      const test = (at, mode, end) => run(frame(n, k, at, mode, end))[0];
      const orders = [0, 15, 16].map((at) => [
        at,
        ...[15, 16].map((end) => Object.keys(test(at, "record", end)).join("")),
      ]);
      const winning = [0, 15, 16].map((at) => test(at, "number", 16));
      invariant.deepEqual(winning, new Array(3).fill(reverse ? 2 : 1));
      invariant.deepEqual(orders, [
        [0, "ba", n === 31 ? "ba" : "ab"],
        [15, "ab", "ab"],
        [16, "ab", n === 31 ? "ab" : "ba"],
      ]);
      const program = frame(n, k, 16);
      program.push(["object/json-stringify", program.pop()]);
      const json = run(program);
      invariant.equal(json, n === 31 ? '[{"a":1,"b":2}]' : '[{"b":2,"a":1}]');
      answers.push({ n, k, orders, winning, json });
    }
  }
  return {
    merge: answers[0].orders[2][2] === answers[1].orders[2][2],
    answers,
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify(await windows(import.meta.resolve("@lionlang/core"), false))
  );
}
