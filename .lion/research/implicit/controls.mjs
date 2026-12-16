// Recompute proposed policies without using the migration's site list.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { runInThisContext } from "node:vm";
import ts from "typescript";
import { compile, read } from "./language.mjs";

export function omissions(programs) {
  let rejected = 0,
    different = 0,
    all = 0;
  const digest = createHash("sha256");
  for (const [file, text] of Object.entries(programs)) {
    const clean = compile(text);
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const relevant = [];
    function visit(n) {
      if (
        ts.isCallExpression(n) &&
        ["$any", "$all", "$present"].includes(n.expression.getText())
      ) {
        relevant.push(n.expression);
      }
      ts.forEachChild(n, visit);
    }
    visit(tree);
    for (const term of relevant) {
      let variant;
      const start = term.getStart();
      try {
        variant = compile(`${text.slice(0, start)}$q${text.slice(term.end)}`);
      } catch (e) {
        invariant.match(e.message, /Ambiguous grouping|Mixed questions/);
        rejected++;
      }
      if (variant !== undefined) {
        invariant.notEqual(variant, clean);
        different++;
      }
      digest.update(JSON.stringify([file, start, variant]));
      all++;
    }
  }
  invariant.equal(all, 727);
  return { rejected, different, all, digest: digest.digest("hex") };
}
export function witness() {
  const values = [null, 0, 7];
  const stop = { "&&": 1, "??": 2, "||": 3 };
  const seen = [];
  for (const [op, count] of Object.entries(stop)) {
    const source = values.map((_, i) => `take(${i})`).join(` ${op} `);
    const plan = read(source);
    const raw = compile(plan);
    invariant.equal(raw, source);
    const trace = [];
    const value = runInThisContext(`(take)=>${raw}`)((i) => {
      trace.push(i);
      return values[i];
    });
    invariant.equal(value, values[count - 1]);
    invariant.deepEqual(
      trace,
      values.slice(0, count).map((_, i) => i)
    );
    seen.push({ source, plan, value, trace });
  }
  invariant.equal(
    new Set(seen.map((r) => r.plan.slice(r.plan.indexOf("(")))).size,
    1
  );
  invariant.equal(seen.filter((r) => r.plan.startsWith("$q(")).length, 1);
  // Renaming a predicate changes the proposed default and can reach an effect.
  const active = [];
  for (const name of ["isValid", "valid"]) {
    const code = compile(`$q(${name}(), fail())`);
    const called = [];
    runInThisContext(`(${name},fail)=>${code}`)(
      () => true,
      () => called.push("fail")
    );
    active.push({ code, called });
  }
  invariant.deepEqual(
    active.map((x) => x.called),
    [["fail"], []]
  );
  return { seen, active };
}
