// One-time translation from the committed-exit candidate. The generator
// distributed with the new sources never reads this file or the old forms.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compiler } from "../branch/language.mjs";
import { expand } from "../commit/compile.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { forms, projector } from "./project.mjs";

const roles = {
  "modules/number": ["Numeric"],
  "logic/symbolic": ["Symbolic"],
  "logic/smt": ["Opposite", "Canonical", "NegateSquare"],
  "logic/solver": ["Solver", "Eliminate", "Shift"],
  "logic/symbols": ["Symbol"],
  "logic/polynomial": ["Polynomial"],
  "logic/certificate": ["Close"],
  "polynomial-ops": ["Reverse", "Compare"],
  "certificate-kernel": ["FalseLine", "Legal", "Combine", "Adjust"],
  "dpll-t-kernel": ["FalseWire"],
};
const current = {
  NegateSquare: '$askAnySameSame(op, ">", op, ">=")',
  Eliminate:
    '$askChooseAnySameSame3(l.relation, ">", u.relation, ">", ">", ">=")',
  Shift: '$askChooseSame(c.relation, ">", value - 1n, value)',
  Close: '$askChooseSame(line.relation, ">", ">=", line.relation)',
  Symbol:
    '$endReturnEqual(op, "<", atom({ linear: times(sym.linear, negate(ONE)), relation: ">" }), op, "<=", atom({ linear: times(sym.linear, negate(ONE)), relation: ">=" }));',
  Polynomial:
    '$endReturnEqual(op, "<", { linear: minus(c, v), relation: ">" }, op, "<=", { linear: minus(c, v), relation: ">=" });',
};
function replace(text, needle, token) {
  const parts = text.split(needle);
  invariant.equal(parts.length, 2, needle);
  return parts.join(token);
}
export function migrate(base) {
  const project = projector();
  const { specs, core } = inventory();
  const input = {},
    previous = {},
    slots = {};
  const compile = compiler(base.library);
  const lower = (text) => compile(expand(text, base.definitions));
  for (const [unit, names] of Object.entries(roles)) {
    const ts = unit.includes("/");
    const file = ts
      ? `packages/core/src/${unit}.ts`
      : `specs/${unit}.lion.json`;
    const old = ts ? base.programs[file] : specs[file];
    invariant.ok(!old.includes("$signOf"));
    let text = old;
    for (const name of names) {
      const hole = `$signOf${name}`;
      const spelling = ts ? hole : JSON.stringify(hole);
      let body = current[name];
      if (!body) {
        const options = new Set();
        for (let i = 0; i <= 24; i += 2) {
          const snippet = project(" ".repeat(i) + spelling).slice(i);
          if (text.includes(snippet)) {
            options.add(snippet);
          }
        }
        invariant.equal(options.size, 1, name);
        body = [...options][0];
      }
      text = replace(text, body, spelling);
      slots[name] = file;
    }
    const actual = ts ? lower(project(text)) : project(text);
    const expected = ts ? core[file] : old;
    if (actual !== expected) {
      let j = 0;
      while (actual[j] === expected[j]) {
        j++;
      }
      throw new Error(
        JSON.stringify({
          file,
          j,
          left: actual.slice(j, j + 96),
          right: expected.slice(j, j + 96),
        })
      );
    }
    previous[file] = old;
    input[file] = text;
  }
  invariant.deepEqual(Object.keys(slots).sort(), Object.keys(forms()).sort());
  return { input, previous, slots };
}
const read = (f) => readFileSync(join(import.meta.dirname, f), "utf8");
export function language(base) {
  const src = base.all["generate.mjs"];
  const a = replace(
    src,
    "const compile =",
    `import {projector} from "./project.mjs";
const project=projector();
const compile =`
  );
  const b = replace(
    a,
    'if (!name.endsWith(".ts")) {',
    `if (name.endsWith(".lion.json")) {
    writeFileSync(join(target,name),project(readFileSync(join(src,name),"utf8")));
  }
  if (!name.endsWith(".ts")) {`
  );
  return {
    ...base.all,
    "law-signs.mjs": read("law.mjs"),
    "project.mjs": replace(read("project.mjs"), "./law.mjs", "./law-signs.mjs"),
    "generate.mjs": replace(
      b,
      "expand(text,rules)",
      "expand(project(text),rules)"
    ),
  };
}
