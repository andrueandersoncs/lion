import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { choice, emit, lowerPrices } from "./rule.mjs";

export const optimizer = "src/modules/planning/optimize.ts",
  checker = "src/modules/planning/check-cuts.ts";
export const lowFirst = {
  ...choice,
  combine: (a, b) =>
    `((p: number, q: number) => p === Number.POSITIVE_INFINITY ? q : p)(${a}, ${b})`,
};

export function erase(text, keep) {
  const terms = emit(keep);
  const label = keep ? "family" : "cost";
  let source = text;
  for (const [field, body] of Object.entries(terms)) {
    const target =
      keep && text.includes("$askChooseSame(cost, low.cost")
        ? body
            .replace(
              "cost === low.cost ? low.root : 0",
              "$askChooseSame(cost, low.cost, low.root, 0)"
            )
            .replace(
              "cost === high.cost + price ? high.root : 0",
              "$askChooseSame(cost, high.cost + price, high.root, 0)"
            )
        : body;
    invariant.equal(source.split(target).length, 2, label + field);
    const use = `$price("${label}", "${field}")`;
    source = source.replace(target, () =>
      field === "entries" ? `...${use},` : `${use};`
    );
  }
  return source;
}
export function variants() {
  const original = {},
    altered = {};
  for (const path of [optimizer, checker]) {
    const text = readFileSync(`packages/core/${path}`, "utf8");
    const source = erase(text, path === optimizer);
    original[path] = lowerPrices(source);
    invariant.ok(original[path] === text, path);
    altered[path] = lowerPrices(source, lowFirst);
    invariant.ok(altered[path] !== text, path);
  }
  return {
    original,
    optimizer: { ...original, [optimizer]: altered[optimizer] },
    checker: { ...original, [checker]: altered[checker] },
    both: altered,
  };
}
