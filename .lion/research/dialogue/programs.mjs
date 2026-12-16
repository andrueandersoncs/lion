// Ordinary JSON programs. The only input supplied by the caller is read-bit.
const bit = (i) => ["read-bit", i];
const flag = (i) => ["flag", i];
const goal = (i) => ["ok", i];
const choose = (test, yes, no) => ["cond", [test, yes], ["else", no]];
const range = (n) => Array.from({ length: n }, (_, i) => i);

// This version asks only through the first true bit. The relation-based
// chain below has to load every flag before it can return the winning proof.
export function chain(n) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError("Expected a nonnegative number of bits");
  }
  return n === 0
    ? -1
    : ["cond", ...range(n).map((i) => [bit(i), i]), ["else", -1]];
}

function setup(n) {
  return [
    ["relation", "flag", ["id"]],
    ["relation", "ok", ["id"]],
    ...range(n).map((i) => choose(bit(i), ["fact", flag(i)], false)),
  ];
}
const view = (i) => ({
  answer: ["query", goal(i)],
  proof: ["proof/prove", goal(i)],
  why: ["why", goal(i)],
});
function eager(id, n, bodies) {
  return {
    id,
    n,
    program: [
      "begin",
      ...setup(n),
      ...bodies.map((body) => ["rule", goal(1), ...body]),
      view(1),
    ],
  };
}
// Check the very response returned in the object, in its own database scope.
function checked(i) {
  const { answer, proof, why } = view(i);
  return [
    [
      "lambda",
      ["witness"],
      {
        answer,
        proof: "witness",
        why,
        valid: ["proof/valid?", "witness", ["quote", goal(i)]],
      },
    ],
    proof,
  ];
}
function preview(i, op) {
  return {
    goal: ["quote", goal(i)],
    before: checked(i),
    during: ["assuming", [op, flag(i)], checked(i)],
    after: checked(i),
  };
}

export function programs() {
  return [
    {
      id: "repeat",
      n: 4,
      program: [
        [
          "lambda",
          ["gate"],
          choose(
            "gate",
            ["and", bit(0), bit(1), bit(2)],
            ["or", bit(0), bit(2), bit(3)]
          ),
        ],
        bit(0),
      ],
    },
    eager("negative", 2, [[flag(0), ["not", flag(1)]], [flag(0)]]),
    eager("hidden", 2, [
      [flag(0), ["=", ["array/length", ["query", flag(1)]], 1]],
    ]),
    eager(
      "prefix",
      4,
      range(3).map((i) => [flag(i), flag(i + 1)])
    ),
    eager(
      "chain",
      6,
      range(6).map((i) => [flag(i)])
    ),
    {
      id: "preview",
      n: 3,
      program: [
        "begin",
        ...setup(2),
        ["rule", goal(0), flag(0)],
        ["rule", goal(1), flag(1)],
        choose(bit(2), preview(1, "retract"), preview(0, "fact")),
      ],
    },
  ];
}
