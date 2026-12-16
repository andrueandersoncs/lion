import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { census, typescript } from "../match/census.mjs";

const key = "src/logic/database.ts";
const original = () => readFileSync(join("packages/core", key), "utf8");
const local = (name) => readFileSync(join(import.meta.dirname, name), "utf8");
export function replacement() {
  const source = original();
  const start = "/** Gives the answers of a goal's alternatives";
  const end = "/** The schema checks a goal says its answers fail";
  const a = source.indexOf(start),
    b = source.indexOf(end);
  invariant.ok(
    a > 0 &&
      b > a &&
      source.lastIndexOf(start) === a &&
      source.lastIndexOf(end) === b
  );
  return (
    source.slice(0, a) +
    local("candidate.ts.txt").trimEnd() +
    "\n\n" +
    source.slice(b)
  );
}
export function changes() {
  return { [key]: replacement() };
}
function measure(files) {
  const score = typescript(files);
  return {
    sites: score.total,
    nodes: score.raw.nodes,
    bytes: score.raw.bytes,
    controls: score.controls,
    comparisons: score.relations,
  };
}
export function cost() {
  const base = census();
  const baseline = {
    sites: base.implementation.total,
    nodes: base.raw.nodes,
    bytes: base.raw.bytes,
    controls: base.implementation.controls,
    comparisons: base.implementation.relations,
  };
  const before = measure({ [key]: original() }),
    after = measure(changes());
  const map = (f) =>
    Object.fromEntries(Object.keys(before).map((k) => [k, f(k)]));
  const delta = map((k) => after[k] - before[k]);
  const changed = map((k) => baseline[k] + delta[k]);
  const installer = measure({ "package.mjs": local("package.mjs") });
  const charged = map((k) => changed[k] + installer[k]);
  return { baseline, changed, delta, installer, charged, before, after };
}
if (import.meta.main) {
  console.log(JSON.stringify(cost()));
}
