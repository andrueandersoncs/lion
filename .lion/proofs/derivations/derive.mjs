// Only static templates and a rule number + value vector per application
// cross the boundary. No database, original match objects, or chosen proofs.
import { ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";
import { expand, key, present } from "./capture.mjs";

const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const select = read("select.lion.json"),
  fold = read("../interpretations/fold.lion.json");
const quote = (x) => ["quote", x];
export function decode({ optional, fixed }, { groups, templates, instances }) {
  const atoms = [...optional, ...fixed],
    ids = new Map(atoms.map((a, i) => [key(a), i]));
  function intern(a) {
    if (!ids.has(key(a))) {
      ids.set(key(a), atoms.length);
      atoms.push(a);
    }
    return ids.get(key(a));
  }
  const apps = instances.map(([r, values]) => {
    const { source, pattern } = templates[r];
    const [head, ...body] = expand(pattern, values).map(intern);
    return { head, source, body };
  });
  const group = atoms.map((a) => groups[a[0]] ?? a[0]);
  const count = atoms.length;
  // Prepend an always-present seed identifying the application. The rest of
  // the body is in compiled order. Choice keeps the first tie, so iterate
  // in source rule order then Lion binding order. Facts come first.
  function evaluate(mask, keep, bound = count + 1) {
    const rules = Array.from({ length: count + apps.length }, () => []);
    const seeds = atoms.map((_, i) => {
      const active =
        i < optional.length
          ? present(mask, i)
          : i < optional.length + fixed.length;
      return active ? [group[i], 0, -1] : false;
    });
    for (const [i, { head, body }] of apps.entries()) {
      if (!keep || keep.has(i)) {
        rules[head].push([seeds.length, ...body]);
      }
      seeds.push([group[head], 0, i]);
    }
    const result = evalLionSync([
      select,
      fold,
      quote(seeds),
      quote(rules),
      bound,
    ]);
    if (result.status !== "complete") {
      return result;
    }
    const selected = result.values
      .slice(0, count)
      .map((x) => (x ? x[2] : null));
    const explain = (j, depth = 0) => {
      ok(depth <= count);
      const i = selected[j],
        fact = atoms[j];
      if (i === null) {
        return null;
      }
      if (i < 0) {
        return { fact, given: true };
      }
      const { head, source, body } = apps[i];
      strictEqual(j, head);
      return {
        fact,
        rule: source,
        because: body.map((k) => explain(k, depth + 1)),
      };
    };
    return { selected, why: atoms.map((_, j) => explain(j)) };
  }
  return { atoms, apps, evaluate };
}
