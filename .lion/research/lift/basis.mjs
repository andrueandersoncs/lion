const a = ["number/greaterThan", "x", 0],
  b = ["number/lessThan", "x", 2];
export const basis = {
  "boolean/and": ["boolean/and", a, b],
  "boolean/equals?": ["boolean/equals?", a, b],
  "boolean/nand": ["boolean/nand", a, b],
  "boolean/nor": ["boolean/nor", a, b],
  "boolean/not": ["boolean/not", a],
  "boolean/or": ["boolean/or", a, b],
  "boolean/xor": ["boolean/xor", a, b],
  "func/partial": [["func/partial", "number/add", "x"], 2],
  "value/compare": ["value/compare", "x", 1],
  "value/equals?": ["value/equals?", "x", 1],
  "value/identity": ["value/identity", "x"],
  ...Object.fromEntries(
    [
      "any",
      "array",
      "boolean",
      "function",
      "integer",
      "null",
      "number",
      "object",
      "promise",
      "string",
      "symbol",
      "undefined",
      "unknown",
    ].map((p) => {
      const name = `value/${p}?`;
      return [name, [name, "x"]];
    })
  ),
};
