import { isDeepStrictEqual as same } from "node:util";

// A carrier needs both a quoted price and a capacity report.
const facts = [
  ["rate", "Arrow", 10],
  ["slots", "Arrow", 5],
  ["rate", "Bay", 15],
  ["slots", "Bay", 10],
  ["rate", "Cove", 25],
  ["slots", "Cove", 3],
  ["rate", "Dune", 30],
  ["slots", "Dune", 1],
];
const offer = ["offer", "?carrier", "?fee", "?capacity"];
const result = ["choice", "?cheap", "?large"];
const split = ["!=", "?cheap", "?large"];
const missing = ["and", facts[0], ["not", facts[4]]];
const variants = {
  positive: [],
  // Arrow's tariff must be accompanied by a comparison quote from Cove.
  constrained: [["invariant", missing, { assert: "none" }]],
  // Alternatively, the missing quote opens a dominant reserve offer.
  negative: [["rule", ["offer", "Reserve", 0, 20], missing]],
};
const reads = {
  carriers: ["find", "?carrier", offer],
  choice: ["query", result],
  // Counterexamples to "the cheapest also has the most slots" and to
  // "if they differ then Arrow is cheapest and Bay has the most slots".
  bad: ["query", ["and", result, split]],
  good: [
    "query",
    [
      "and",
      result,
      split,
      ["or", ["!=", "?cheap", "Arrow"], ["!=", "?large", "Bay"]],
    ],
  ],
};
const subset = (mask) => facts.filter((_, i) => mask & (1 << i));
export function observe(run, mask, mode, reverse = false) {
  const rows = subset(mask);
  if (reverse) {
    rows.reverse();
  }
  try {
    return run([
      "begin",
      ["relation", "rate", ["carrier", "fee"]],
      ["relation", "slots", ["carrier", "capacity"]],
      ["relation", "offer", ["carrier", "fee", "capacity"]],
      ["relation", "choice", ["cheap", "large"]],
      [
        "rule",
        offer,
        ["rate", "?carrier", "?fee"],
        ["slots", "?carrier", "?capacity"],
      ],
      [
        "rule",
        [
          "choice",
          ["aggregate/argMin", ["array/make", "?fee", "?carrier"]],
          ["aggregate/argMax", ["array/make", "?capacity", "?carrier"]],
        ],
        offer,
      ],
      ...variants[mode],
      ...(rows.length ? [["fact", ...rows]] : []),
      reads,
    ]);
  } catch (e) {
    if (
      mode === "constrained" &&
      e._tag === "LogicError" &&
      e.message.includes("breaks an invariant")
    ) {
      return null;
    }
    throw e;
  }
}

// Independent price order A,B,C,D and capacity order B,A,C,D.
// The two orders disagree only when both A and B are eligible.
export function expected(mask, mode) {
  const needsQuote = Boolean(mask & 1) && !(mask & 16);
  if (mode === "constrained" && needsQuote) {
    return null;
  }
  const carriers = ["Arrow", "Bay", "Cove", "Dune"].filter(
    (_, i) => ((mask >> (2 * i)) & 3) === 3
  );
  const reserve = mode === "negative" && needsQuote;
  if (reserve) {
    carriers.push("Reserve");
  }
  const cheap = reserve ? "Reserve" : carriers[0];
  const large = !reserve && carriers.includes("Bay") ? "Bay" : cheap;
  const choice = carriers.length ? [{ cheap, large }] : [];
  return { carriers, choice, bad: cheap === large ? [] : choice, good: [] };
}

function check(run, mode) {
  const failures = new Array(facts.length + 1).fill(0);
  const states = [];
  let mismatches = 0,
    legal = 0,
    nonempty = 0,
    goodFailures = 0;
  for (let mask = 0; mask < 1 << facts.length; mask++) {
    const observed = observe(run, mask, mode);
    states.push(observed);
    if (!same(observed, expected(mask, mode))) {
      mismatches++;
    }
    if (observed === null) {
      continue;
    }
    legal++;
    nonempty += Number(observed.choice.length > 0);
    goodFailures += Number(observed.good.length > 0);
    if (observed.bad.length) {
      failures[subset(mask).length]++;
    }
  }
  return {
    subsets: states.length,
    legal,
    nonempty,
    goodFailures,
    mismatches,
    failures,
    minimum: failures.findIndex((n) => n > 0),
    four: states[15],
    five: states[31],
    full: states.at(-1),
  };
}

export function held(evalLionSync) {
  const positive = check(evalLionSync, "positive");
  const constrained = check(evalLionSync, "constrained");
  const negative = check(evalLionSync, "negative");
  const independent = [positive, constrained, negative].every(
    (s) =>
      s.subsets === 256 &&
      s.mismatches === 0 &&
      s.nonempty > 0 &&
      s.goodFailures === 0
  );
  const join =
    positive.minimum === 4 &&
    positive.legal === 256 &&
    same(positive.failures, [0, 0, 0, 0, 1, 4, 6, 4, 1]) &&
    positive.full.carriers.length === 4 &&
    same(positive.full.choice, positive.four.choice) &&
    positive.four.bad.length === 1;
  const exclusions =
    constrained.minimum === 5 &&
    negative.minimum === 5 &&
    constrained.four === null &&
    negative.four.bad.length === 0 &&
    same(negative.five.bad, positive.four.bad) &&
    same(constrained.five.bad, positive.four.bad);
  return {
    join,
    independent,
    exclusions,
    witness: subset(15),
    positive,
    constrained,
    negative,
  };
}
