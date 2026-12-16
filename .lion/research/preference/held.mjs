import { isDeepStrictEqual as same } from "node:util";

const list = (...args) => ["array/make", ...args];
const integers = (body) => [
  "begin",
  ["define", "agrees", ["lambda", ["x"], body]],
  [
    "query",
    [
      "and",
      ["schema/fits?", "?x", "value/integer?"],
      ["not", ["agrees", "?x"]],
    ],
  ],
];

// Vendor 240 competes on price (least) or capacity (greatest).
// At price 12 its rival is 410. At capacity 18 its rival is 90.
// Vendor 730 wins outright until it withdraws its offer.
export function bids(run, greatest, shift = 0) {
  const op = greatest ? "aggregate/argMax" : "aggregate/argMin";
  const low = 12 + shift,
    high = 18 + shift;
  const edge = greatest ? high : low;
  const better = greatest ? high + 1 : low - 1;
  const contenders = [
    [low, 410],
    [edge, 240],
    [high, 90],
  ];
  const offers = (lot) =>
    contenders.map(([score, id]) => ["bid", lot, score, id]);
  const leader = ["bid", "pending", better, 730];
  const read = (lot) => ["find", "?id", ["awarded", lot, "?id"]];
  const answers = run([
    "begin",
    ["relation", "bid", ["lot", "score", "vendor"]],
    ["relation", "awarded", ["lot", "vendor"]],
    ["fact", ...offers("settled"), ...offers("pending"), leader],
    [
      "rule",
      ["awarded", "?lot", [op, list("?score", "?id")]],
      ["bid", "?lot", "?score", "?id"],
    ],
    {
      direct: [op, ["quote", contenders]],
      grouped: read("settled"),
      before: read("pending"),
      withdrawn: ["assuming", ["retract", leader], read("pending")],
      restored: read("pending"),
    },
  ]);

  // Ask for every counterexample over the integers, not a sample of keys.
  // The wrong inequality has exactly one counterexample, the tie itself.
  const choose = (key, payload) => [
    op,
    list(list(low, 410), list(key, payload), list(high, 90)),
  ];
  const wins = ["=", choose("x", 240), 240];
  const compare = greatest ? "number/greaterThan" : "number/lessThan";
  const strict = run(integers(["=", wins, [compare, "x", edge]]));
  const weak = run(integers(["=", wins, [`${compare}OrEqualTo`, "x", edge]]));
  // The candidate wins by its key for every possible integer payload.
  // Lion still refuses to solve this identity for an unknown payload.
  const concrete = run(choose(better, 240));
  let payload;
  try {
    payload = run(integers(["=", choose(better, "x"), "x"]));
  } catch (e) {
    payload = {
      error: e._tag,
      unbounded: e.message.includes("infinitely many values"),
      operation: e.message.includes(op),
    };
  }
  return { ...answers, strict, weak, concrete, payload };
}

export async function held(entry, reverse) {
  const { evalLionSync } = await import(entry);
  const least = bids(evalLionSync, false),
    greatest = bids(evalLionSync, true);
  const choices = [
    [least, reverse ? 410 : 240, 12],
    [greatest, reverse ? 240 : 90, 18],
  ];
  return {
    scan: choices.every(([b, id]) => b.direct === id && same(b.grouped, [id])),
    guard: choices.every(
      ([b, id, x]) =>
        same(b.strict, id === 240 ? [{ x }] : []) &&
        same(b.weak, id === 240 ? [] : [{ x }])
    ),
    withdraw: choices.every(
      ([b, id]) =>
        same(b.before, [730]) &&
        same(b.withdrawn, [id]) &&
        same(b.restored, [730])
    ),
    refusal: choices.every(
      ([b]) =>
        b.concrete === 240 &&
        same(b.payload, {
          error: "LogicError",
          unbounded: true,
          operation: true,
        })
    ),
    least,
    greatest,
  };
}
