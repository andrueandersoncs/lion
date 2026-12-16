import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { prefersByKey } from "../../../packages/core/src/logic/aggregate-kernel.ts";
import { source } from "./language.mjs";
import { compare } from "./pairs.mjs";
import { target } from "./target.mjs";

export async function changed() {
  const name = "prefersByKey";
  const spec = JSON.parse(
    readFileSync("specs/aggregate-kernel.lion.json", "utf8")
  );
  const original = readFileSync(spec.target, "utf8");
  const left = source(spec.functions.find((f) => f.name === name));
  const prefix = "(keyOrder === 0) && ";
  const adjust = `${prefix}(valueOrder < 0)`;
  invariant.equal(original.split(adjust).length, 2);
  const result = [];
  for (const policy of [
    "(valueOrder > 0)",
    "((valueOrder < 0) && (valueOrder !== -17))",
  ]) {
    const text = original.replace(adjust, `${prefix}${policy}`);
    const right = target(text, name);
    const { samples, pins, first } = compare(left, right);
    const code = ts.transpileModule(text, {
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText;
    const actual = (
      await import(
        `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
      )
    )[name];
    for (const { args, x, y } of samples) {
      invariant.equal(prefersByKey(...args), x);
      invariant.equal(actual(...args), y);
    }
    const signs = [false, true].flatMap((d) =>
      [-1, 0, 1].flatMap((k) => [-1, 0, 1].map((v) => [d, k, v]))
    );
    const visible = signs.filter(
      (xs) => prefersByKey(...xs) !== actual(...xs)
    ).length;
    const failures = samples.filter((p) => p.x !== p.y).length;
    invariant.ok(failures > 0 && first);
    invariant.throws(
      () => compare(left, right, () => samples.slice(1).map((r) => r.args)),
      /Incomplete enumeration/
    );
    invariant.throws(
      () => compare(left, right, () => samples.map(() => samples[0].args)),
      /Duplicate class/
    );
    result.push({
      policy,
      first,
      pins,
      classes: samples.length,
      failures,
      visible,
    });
  }
  invariant.equal(result[0].visible, 4);
  invariant.equal(result[1].visible, 0);
  invariant.equal(result[1].first.args[2], -17);
  invariant.equal(
    target(original.replace(adjust, `${prefix}(valueOrder + 1 < 0)`), name),
    null
  );
  return result;
}
if (import.meta.main) {
  console.log(JSON.stringify(await changed()));
}
