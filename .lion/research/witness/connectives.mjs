import { request } from "../bounds/questions.mjs";

// Fold right at a single value. Empty and singleton folds are included.
export const forms = {
  anyOf: ["not", ["and", ["not", 0], ["not", 1]]],
  allOf: ["and", 0, 1],
};
export function answer(term, read) {
  let cursor = request(term, false);
  while (typeof cursor !== "boolean") {
    cursor = read(cursor.operand) ? cursor.yes : cursor.no;
  }
  return cursor;
}

// A potential missing value can satisfy precisely the still unlisted
// predicates. For an increasing question this is the hardest case.
export const covered = (term, listed) => !answer(term, (i) => !listed(i));

function classify(call) {
  const zero = call(() => false),
    one = call(() => true);
  const p = call((i) => i === 0),
    q = call((i) => i === 1);
  if (zero || !one || p !== q) {
    throw new TypeError(
      "Expected a symmetric nonconstant increasing binary operation"
    );
  }
  return p;
}

export function slots(terms = forms) {
  const out = {};
  for (const [name, term] of Object.entries(terms)) {
    const choice = classify((read) => answer(term, read));
    const enough = classify((read) => covered(term, read));
    const label = `"schema/${name}"`;
    const quantifier = choice ? "some" : "every";
    const mode = choice ? "choice" : "shared";
    out[mode] = label;
    out[`${mode}Builder`] = `${name}: builder(${label}`;
    out[enough ? "oneSource" : "allSources"] = label;
    out[`${mode}Bound`] = `case ${label}:
      return built.args.${quantifier}((arg) => shapeInhabited(arg, alive));`;
  }
  if (Object.keys(out).length !== 8) {
    throw new TypeError("Missing projection");
  }
  return out;
}

export const link = (text, values) =>
  text.replace(
    /(?:case |\[)?\$witness\("(\w+)"\)(?:\]: builder\(""|:)?/g,
    (match, key) => {
      if (!Object.hasOwn(values, key)) {
        throw new TypeError(key);
      }
      const v = values[key];
      return match.startsWith("case ") && !key.endsWith("Bound")
        ? `case ${v}:`
        : v;
    }
  );
