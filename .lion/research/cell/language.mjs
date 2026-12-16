// A lexical value can be used again without repeating the request.
// This version requires Boolean-valued operands.
const imp = (a, b) => ["implies", a, b];
const neg = (a) => imp(a, false);
const both = (a, b) => neg(imp(a, neg(b)));
export const bind = (g, t, f) => [
  ["lambda", ["saved"], both(imp("saved", t), imp(neg("saved"), f))],
  g,
];

// Each guard governs only the next write. Only the chosen result is stored.
const write = (value) => ["begin", ["set!", "slot", value], false];
const body = (guard, yes, no) => [
  "begin",
  imp(imp(guard, write(yes)), write(no)),
  "slot",
];
export function cell(g, t, f, lift = false) {
  if (!lift) {
    return [["lambda", ["slot"], body(g, t, f)], null];
  }
  return [
    [
      "lambda",
      ["guard", "pass", "reject", "slot"],
      body(["guard"], ["pass"], ["reject"]),
    ],
    ["lambda", [], g],
    ["lambda", [], t],
    ["lambda", [], f],
    null,
  ];
}
