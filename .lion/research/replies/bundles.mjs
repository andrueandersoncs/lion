import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";

const read = (s) => readFileSync(new URL(s, import.meta.url), "utf8");
const files = [
  "../rank/form.mjs",
  "../balance/balance.mjs",
  "../strategy/game.mjs",
  "signed.mjs",
];
const support = Object.fromEntries(files.map((f) => [f, read(f)]));
const whole = read("language.mjs");
const separated = whole
  .replace(
    /\/\/ A second interpretation[\s\S]*?(?=export function recover)/,
    ""
  )
  .replace("export const validated = build(rulesOf, independent);\n", "");
invariant.ok(
  !(
    separated.includes("function independent(") ||
    separated.includes("rulesOf, independent")
  )
);
const alternate = whole.replace("export const shared = build(rulesOf);\n", "");
invariant.ok(!alternate.includes("export const shared"));
function size(sources) {
  const { raw, total } = typescript(sources);
  return { nodes: raw.nodes, sites: total, bytes: raw.bytes };
}
function count(program) {
  return size({ ...support, "language.mjs": program });
}
// Execute the exact measured sources. Their public game API does not
// use the old compiler, family enumerator or either old checker.
function run(source) {
  const code = source.replaceAll(
    /from "(\.[^"]*)"/g,
    (_, s) => `from "${new URL(s, import.meta.url).href}"`
  );
  return import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
  );
}
export const routes = [
  (await run(separated)).shared,
  (await run(alternate)).validated,
];
export function costs() {
  return {
    shared: count(separated),
    validated: count(alternate),
    both: count(whole),
    included: Object.fromEntries(
      Object.entries(support).map(([k, v]) => [k, size({ [k]: v })])
    ),
    public: size({ "language.mjs": whole }),
    independent: size({
      "second.mjs": whole.slice(
        whole.indexOf("// A second interpretation"),
        whole.indexOf("export function recover")
      ),
    }),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(costs()));
}
