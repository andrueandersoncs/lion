// GF.LIFT. Each expression is the body of a one-argument Lion lambda.
// A list or record carries x even for projections that ignore its value.
const list = (...items) => ["array/make", ...items];
const key = ["quote", "a"];
const positive = ["lambda", ["v"], ["number/greaterThan", "v", 0]];
const pairs = list(list("x", 10), list(1, 20));
const values = list("x", 1);
const record = { a: "x", b: 3 };

export const collections = {
  "aggregate/argMax": ["aggregate/argMax", pairs],
  "aggregate/argMin": ["aggregate/argMin", pairs],
  "aggregate/collect": ["aggregate/collect", values],
  "aggregate/count": ["aggregate/count", values],
  "aggregate/countUnique": ["aggregate/countUnique", values],
  "aggregate/max": ["aggregate/max", values],
  "aggregate/mean": ["aggregate/mean", list("x", ["number/add", "x", 2])],
  "aggregate/median": ["aggregate/median", list(1, "x", 3)],
  "aggregate/min": ["aggregate/min", values],
  "aggregate/sum": ["aggregate/sum", values],
  "aggregate/union": ["aggregate/union", list(list("x"), list(1))],
  "aggregate/unique": ["aggregate/unique", values],
  "array/at": ["array/at", list(4, 5), "x", 6],
  "array/concat": ["array/concat", list("x"), list(1)],
  "array/every?": ["array/every?", values, positive],
  "array/filter": ["array/filter", values, positive],
  "array/find": ["array/find", list("x"), positive, -1],
  "array/flat-map": ["array/flat-map", values, ["lambda", ["v"], list("v", 3)]],
  "array/head": ["array/head", values],
  "array/includes?": ["array/includes?", list(0, 2), "x"],
  "array/indexOf": ["array/indexOf", list(0, 2), "x"],
  "array/length": ["array/length", values],
  "array/make": values,
  "array/map": ["array/map", values, ["lambda", ["v"], ["number/add", "v", 1]]],
  "array/range": ["array/range", 0, "x"],
  "array/reduce": ["array/reduce", values, 0, "number/add"],
  "array/reductions": ["array/reductions", values, 0, "number/add"],
  "array/reverse": ["array/reverse", values],
  "array/slice": ["array/slice", list(0, "x", 3), 1, 2],
  "array/some?": ["array/some?", list(0, "x"), positive],
  "array/sort": ["array/sort", values],
  "array/tail": ["array/tail", list(1, "x")],
  "array/zip": ["array/zip", values, list(3, 4)],
  "object/entries": ["object/entries", record],
  "object/fromEntries": ["object/fromEntries", list(list(key, "x"))],
  "object/get": ["object/get", record, key],
  "object/get-path": [
    "object/get-path",
    { child: record },
    ["quote", "child.a"],
  ],
  "object/has?": ["object/has?", record, key],
  "object/keys": ["object/keys", record],
  "object/merge": ["object/merge", { a: 3 }, { a: "x" }],
  "object/remove": ["object/remove", record, ["quote", "b"]],
  "object/set": ["object/set", { a: 3 }, key, "x"],
  "object/values": ["object/values", record],
};
