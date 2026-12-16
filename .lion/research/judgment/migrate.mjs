import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { layout, render } from "./print.mjs";
import { judgment } from "./relation.mjs";
export const path = "packages/core/src/logic/proof.ts";
export const read = (n) => readFileSync(join(import.meta.dirname, n), "utf8");
const fields = ["local", "current"];
export function change(source, replacement) {
  let text = source;
  for (const key of fields) {
    const name =
      key === "local"
        ? "const verifyProofValue ="
        : "export const verifyProofAt =";
    invariant.equal(text.split(name).length, 2);
    const i = text.indexOf("  if (Array.isArray(proof)) {", text.indexOf(name));
    const j = text.indexOf("\n};", i);
    invariant.ok(i > 0 && j > i);
    text =
      text.slice(0, i) + replacement(key, text.slice(i, j)) + text.slice(j);
  }
  return text;
}
export const erase = (s) => change(s, (k) => `  $judgment(${k});`);
function spaces(s) {
  return [...s.matchAll(/(\s*)(\S)/g)].map((m) => m[1]);
}
export function guides(source) {
  const result = {};
  change(source, (k, part) => {
    const raw = render(judgment(k === "current"));
    invariant.equal(raw.replaceAll(/\s/g, ""), part.replaceAll(/\s/g, ""));
    const ordered = spaces(raw);
    const map = [];
    for (const [i, gap] of spaces(part).entries()) {
      if (gap !== ordered[i]) {
        invariant.match(gap, /^\n *$/);
        map.push([i, gap.length - 1]);
      }
    }
    invariant.equal(layout(raw, map), part);
    result[k] = map;
    return part;
  });
  return result;
}
export function interpreted(source, check = true) {
  const tools = ["interpret", "relation"]
    .map((n) => read(`${n}.mjs`).replaceAll("export function ", "function "))
    .join("\n");
  const seen = "proof, isPlainObject";
  const here =
    "claim, db, verifySub, isWrapper, isSolverResult, verifyProofAt, verifyProof, verifyCasesProof, verifyLemmaProof, verifyCurrent";
  const alone =
    "verifyProofValue, verifyUnkindedProofRecord,KINDED_PROOF_VERIFIERS";
  const body = change(source, (k) => {
    const current = k === "current";
    return `  return interpret(judgment(${current},${check}),{${seen},${current ? here : alone}});`;
  });
  return `${body}\n${tools}\n`;
}
export function variants() {
  const original = readFileSync(path, "utf8");
  return {
    candidate: interpreted(original),
    wrong: interpreted(original, false),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(guides(readFileSync(path, "utf8"))));
}
