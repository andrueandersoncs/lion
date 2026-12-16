import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const base = "../replies/language.mjs";
const old = read(base).replace("export const shared = build(rulesOf);\n", "");
const imports = 'import {prices} from "./language.mjs";\n';
const exact = (source, needle, replacement) => {
  invariant.equal(source.split(needle).length, 2, needle);
  return source.replace(needle, replacement);
};
// Keep the public certificate, independent rule reader, signed checker,
// indexing, validation and replay of GF.REPLIES. Replace the price producer.
const candidate =
  imports +
  exact(
    exact(
      exact(old, "check, solve", "check"),
      "claim === undefined ? solve(clauses) : recover(claim.rows, atoms.length)",
      "recover(claim.rows,atoms.length)"
    ),
    "const { rows, evidence, bounded } = interpret(inspect(game));",
    "const atoms=inspect(game); const {rows,evidence,bounded}=interpret(atoms,{rows:prices(game,atoms)});"
  );
invariant.ok(!candidate.includes("solve("));
const shared = Object.fromEntries(
  [
    "../rank/form.mjs",
    "../balance/balance.mjs",
    "../strategy/game.mjs",
    "../replies/signed.mjs",
  ].map((name) => [name, read(name)])
);
function size(sources) {
  const { raw, total } = typescript(sources);
  return { nodes: raw.nodes, sites: total, bytes: raw.bytes };
}
export const cost = {
  previous: size({ ...shared, [base]: old }),
  next: size({
    ...shared,
    [base]: candidate,
    "language.mjs": read("language.mjs"),
  }),
  engine: size({ "language.mjs": read("language.mjs") }),
  adapter: size({ "backend.mjs": read("backend.mjs") }),
};
const code = candidate.replaceAll(
  /from "(\.[^"]*)"/g,
  (_, name) => `from "${new URL(name, import.meta.url).href}"`
);
export const route = (
  await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
  )
).validated;
if (import.meta.main) {
  console.log(JSON.stringify(cost));
}
