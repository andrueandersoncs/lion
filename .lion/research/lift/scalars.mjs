// GF.LIFT. Each expression runs with an integer x. The half-step cases
// ask for rounding before the result is compared with JSON integer data.
const half = ["number/divide", "x", 2];
const shifted = ["number/subtract", "x", 1];
const metres = (value) => ({ unit: { m: 1 }, value });
const inMetres = (q) => ["quantity/in", q, { m: 1 }];

export const scalars = {
  "number/absolute": ["number/absolute", shifted],
  "number/add": ["number/add", "x", 3],
  "number/ceiling": ["number/ceiling", half],
  "number/divide": ["number/divide", ["number/multiply", "x", 6], 3],
  "number/equals?": ["number/equals?", "x", 1],
  "number/floor": ["number/floor", half],
  "number/greaterThan": ["number/greaterThan", "x", 1],
  "number/greaterThanOrEqualTo": ["number/greaterThanOrEqualTo", "x", 1],
  "number/lessThan": ["number/lessThan", "x", 1],
  "number/lessThanOrEqualTo": ["number/lessThanOrEqualTo", "x", 1],
  "number/max": ["number/max", "x", 1],
  "number/min": ["number/min", "x", 1],
  "number/multiply": ["number/multiply", "x", 3],
  "number/power": ["number/power", "x", 2],
  "number/remainder": ["number/remainder", shifted, 2],
  "number/round": ["number/round", half],
  "number/subtract": shifted,
  "quantity/add": inMetres(["quantity/add", metres("x"), metres(2)]),
  "quantity/divide": [
    "quantity/divide",
    metres(["number/multiply", "x", 4]),
    metres(2),
  ],
  "quantity/in": inMetres(metres("x")),
  "quantity/multiply": inMetres(["quantity/multiply", metres("x"), 3]),
  "quantity/power": [
    "quantity/in",
    ["quantity/power", metres("x"), 2],
    { m: 2 },
  ],
  "quantity/subtract": inMetres(["quantity/subtract", metres("x"), metres(1)]),
  "schema/assert": ["schema/assert", "x", "value/integer?"],
  "schema/fits?": ["schema/fits?", "x", "value/integer?"],
  "time/add": ["time/add", 10, "x", "seconds"],
  "time/diff": ["time/diff", "x", 1, "ms"],
  "time/fromParts": ["time/fromParts", 1970, 1, 1, 0, 0, "x"],
};
