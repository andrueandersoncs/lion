import invariant from "node:assert/strict";
import { inventory } from "../implicit/inventory.mjs";
import { census, typescript } from "../match/census.mjs";
import { read, replacement } from "../seed/boot.mjs";
import { confirm, disjoint, regions, retained } from "./regions.mjs";
import { audit, solve } from "./select.mjs";
import { regions as language, audit as verifySpecs } from "./specs.mjs";

export const levels = ["expression", "statement", "body"];
export function screen() {
  const input = inventory();
  const prior = census();
  const original = { ...input.core, ...input.tool };
  const { files, reference } = retained(original);
  const bootstrap = typescript({
    ...replacement(),
    "cold.mjs": read("cold.mjs"),
  }).total;
  const start = reference.total + prior.specs.total + bootstrap;
  invariant.equal(start, 28_234);
  const target = Math.floor((prior.implementation.total * 3) / 4),
    needed = start - target;
  const spans = disjoint(original);
  const sources = Object.keys(files).length;
  const specs = Object.keys(input.specs).length;
  const profiles = [false, true].map((strict) => {
    const ts = regions(files, strict);
    const lion = language(input.specs, strict);
    verifySpecs(input.specs, lion);
    const host = confirm(reference, ts, "ts:");
    const spec = confirm(prior.specs, lion, "lion:");
    const fixed = ts.held + lion.held + bootstrap;
    const scopes = {};
    for (const key of levels) {
      const words = ts[key].concat(lion[key]);
      const solution = solve(words, true);
      const paid = audit(words, solution);
      invariant.equal(paid + fixed, start - solution.gain / 1000);
      const { plan, ...data } = solution;
      scopes[key] = {
        groups: words.length,
        ts: reference.total - ts.held - ts[key].length,
        lion: prior.specs.total - lion.held - lion[key].length,
        unrestricted: solution.total - words.length,
        paid,
        ...data,
      };
    }
    return {
      strict,
      held: { host: ts.held, spec: lion.held, bootstrap },
      fixed,
      host,
      spec,
      scopes,
    };
  });
  return {
    sources,
    specs,
    reference: reference.total,
    language: prior.specs.total,
    start,
    target,
    needed,
    spans,
    profiles,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(screen(), null, 2));
}
