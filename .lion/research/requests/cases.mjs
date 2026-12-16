// Cross the programs in .lion/proofs/{contexts/example,inputs/witness}.json.
// Keep the three observers in one record under the same retraction.
import { evalLionSync } from "@lionlang/core";

const edges = (mask) =>
  [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ].filter((_, i) => mask & (1 << i));
const bind = (goal) => ["exists", ["?y"], goal];

function program({ left, right, shared, delayed, b, nested, inactive }) {
  const claim = ["grant", "a"];
  const valid = ["proof/valid?", "old", ["quote", claim]];
  const guard = delayed
    ? ["cond", [["grant", "b"], true], ["else", true]]
    : true;
  const check = [
    "cond",
    [guard, valid],
    ["else", inactive ? ["number/divide", 1, 0] : false],
  ];
  const first = ["left", "?x", "?y"],
    second = ["right", "?x", "?y"];
  const goal = shared
    ? bind(["or", first, second])
    : ["or", bind(first), bind(second)];
  const preview = {
    grant: claim,
    guard,
    valid: check,
    truth: goal,
    rows: ["query", goal],
    values: ["find", "?x", goal],
    why: ["why", claim],
  };
  if (nested) {
    preview.inner = [
      "assuming",
      ["fact", claim],
      { grant: claim, valid: check, why: ["why", claim] },
    ];
    preview.restored = claim;
  }
  const code = [
    "begin",
    ["relation", "grant", ["who"]],
    ["relation", "left", ["x", "y"]],
    ["relation", "right", ["x", "y"]],
    [
      "fact",
      claim,
      ...(b ? [["grant", "b"]] : []),
      ...left.map((row) => ["left", ...row]),
      ...right.map((row) => ["right", ...row]),
    ],
    ["define", "old", ["proof/prove", claim]],
    {
      before: valid,
      preview: ["assuming", ["retract", claim], preview],
      after: claim,
    },
  ];
  // Each occurrence has its own identity, as for a parsed Lion document.
  return JSON.parse(JSON.stringify(code));
}

export function* cases() {
  for (let leftMask = 0; leftMask < 16; leftMask++) {
    for (let rightMask = 0; rightMask < 16; rightMask++) {
      for (let flags = 0; flags < 32; flags++) {
        const c = {
          id: [leftMask, rightMask, flags].join("/"),
          leftMask,
          rightMask,
          left: edges(leftMask),
          right: edges(rightMask),
          shared: Boolean(flags & 1),
          delayed: Boolean(flags & 2),
          b: Boolean(flags & 4),
          nested: Boolean(flags & 8),
          inactive: Boolean(flags & 16),
        };
        yield { ...c, program: program(c) };
      }
    }
  }
}

export function* observations() {
  for (const c of cases()) {
    yield { ...c, actual: evalLionSync(c.program) };
  }
}
