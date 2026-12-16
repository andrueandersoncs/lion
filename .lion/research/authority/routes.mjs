import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";
import ts from "typescript";
import { logic } from "./logic.mjs";
import { theory } from "./theory.mjs";
import { transitions } from "./transitions.mjs";

function entries(file, name, spread) {
  const tree = ts.createSourceFile(
    file,
    readFileSync(`packages/core/src/logic/${file}`, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(tree.parseDiagnostics.length, 0);
  const definitions = tree.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => [...s.declarationList.declarations])
    .filter((d) => d.name.getText() === name);
  invariant.equal(definitions.length, 1);
  const obj = definitions[0].initializer;
  invariant.ok(ts.isObjectLiteralExpression(obj));
  const keys = [];
  let imported = 0;
  for (const row of obj.properties) {
    if (ts.isSpreadAssignment(row)) {
      invariant.ok(spread && row.expression.getText() === spread.name);
      imported++;
      keys.push(...spread.keys);
    } else {
      invariant.ok(
        ts.isPropertyAssignment(row) &&
          (ts.isStringLiteral(row.name) || ts.isIdentifier(row.name))
      );
      keys.push(row.name.text);
    }
  }
  invariant.equal(imported, Number(!!spread));
  invariant.equal(new Set(keys).size, keys.length);
  return keys.sort();
}
export function inventory() {
  const name = "THEORY_CERT_VERIFIERS",
    keys = entries("smt.ts", name);
  return entries("proof.ts", "KINDED_PROOF_VERIFIERS", { name, keys });
}
export const q = (x) => ["quote", x];
export const wrap = (proof) => ({ proved: true, proof });
export function valid(...args) {
  return evalLionSync(["proof/valid?", ...args.map(q)]);
}
export function samples() {
  const raw = [theory(), transitions(), logic()].flatMap(Object.entries);
  invariant.deepEqual(raw.map(([k]) => k).sort(), inventory());
  return Object.fromEntries(
    raw.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  );
}
export function inspect(w, bad, claim, wrong) {
  return {
    direct: valid(w),
    damage: valid(bad),
    claim: valid(w, claim),
    wrong: valid(w, wrong),
    wrapper: valid(wrap(w)),
    nested: valid(wrap(wrap(w)), claim),
    array: valid([w]),
    grouped: valid([w], claim),
    mixed: valid([w, bad]),
    negative: valid({ ...w, proved: false }),
    vacuous: valid({ ...w, vacuous: true }),
    innerVacuous: valid(wrap({ ...w, vacuous: true })),
    outerVacuous: valid({ ...wrap(w), vacuous: true }),
    ambiguous: valid({ ...wrap(w), fact: ["unrelated", 0] }),
    unknown: valid({ ...w, kind: "unregistered" }),
  };
}
export function survey(rows) {
  const outcomes = {};
  for (const [
    key,
    { witness, bad, claim, wrong, source, program },
  ] of Object.entries(rows)) {
    invariant.ok(source.length && Array.isArray(program));
    invariant.equal(witness.kind, key);
    invariant.equal(bad.kind, key);
    invariant.notDeepEqual(bad, witness);
    invariant.notDeepEqual(claim, wrong);
    outcomes[key] = inspect(witness, bad, claim, wrong);
  }
  return outcomes;
}
if (import.meta.main) {
  console.log(JSON.stringify(survey(samples())));
}
