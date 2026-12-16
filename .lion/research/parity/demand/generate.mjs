// GF.DEMAND. Share the unchanged module context. No production source is written.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forms, project } from "../forms/generate.mjs";

export const logic = "src/evaluation/special-forms/logic.ts";
export const array = "src/evaluation/base-forms/array.ts";
export const ops = ["and", "or", "implies", "not", "was"];
const read = (file) => readFileSync(file, "utf8");
export const implementation = read(new URL("./goals.ts.txt", import.meta.url));
function replaceOnce(text, needle, value) {
  const parts = text.split(needle);
  invariant.equal(parts.length, 2, needle);
  return parts.join(value);
}

export function generate(code = implementation) {
  const names = forms.filter((f) => ops.includes(f.name));
  invariant.equal(names.length, ops.length);
  const base = project(
    forms.map((f) =>
      ops.includes(f.name) ? { ...f, target: "compileGoal" } : f
    )
  );
  let registrations = base[array];
  let module = read(`packages/core/${logic}`);
  for (const { target, shape } of names) {
    registrations = replaceOnce(
      registrations,
      `  ${target},\n`,
      target === "compileAnd" ? "  compileGoal,\n" : ""
    );
    module = replaceOnce(module, `  type ${shape},\n`, "");
  }
  const start = module.indexOf("const unaryGoal =");
  const end = module.indexOf(
    "/** The values of the operands of a form that binds"
  );
  const tail = module.indexOf(
    "/** Negates a goal, or a boolean outside of logic."
  );
  invariant.ok(start > 0 && start < end && end < tail);
  const shared = `${module.slice(0, start) + code}\n${module.slice(end, tail).trimEnd()}\n`;
  const result = replaceOnce(
    shared,
    'compileNot(["not",',
    'compileGoal(["not",'
  );
  return { ...base, [logic]: result, [array]: registrations };
}
