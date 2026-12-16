import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { census, typescript } from "../match/census.mjs";

const part = (name) =>
  readFileSync(join(import.meta.dirname, `${name}.ts.txt`), "utf8").trimEnd();
const path = (name) => `src/evaluation/${name}.ts`;

function section(s, start, end, replacement) {
  const i = s.indexOf(start),
    j = end ? s.indexOf(end, i) : s.length;
  invariant.ok(i >= 0 && i === s.lastIndexOf(start) && j > i, start);
  return s.slice(0, i) + replacement + s.slice(j);
}
function change(s, a, b = "") {
  invariant.equal(s.split(a).length, 2, a);
  return s.replace(a, () => b);
}
function family(s, form) {
  const begin = form === "begin";
  const question = begin ? "resolveLogic" : "answer, resolveLogic";
  let out = section(
    s,
    begin ? "  const after =" : "  const truth =",
    null,
    `${part(form)}\n`
  );
  out = change(out, `import { ${question} }`, "import { control }");
  out = change(out, 'import { LogicValue } from "@/logic/terms";\n');
  out = change(out, "  type Environment,\n");
  out = change(out, "  toEffect,\n");
  if (begin) {
    return change(out, "  Pending,\n");
  }
  out = change(out, 'import { Effect } from "effect";\n');
  return change(out, "  andThen,\n", "  Done,\n");
}
function replace(name, s) {
  switch (name) {
    case "compiled":
      return section(
        section(s, "interface Made {", "export type Compiled", ""),
        "const joined =",
        "/** Registers the root",
        `${part("scan")}\n\n`
      );
    case "asking":
      return (
        change(
          s,
          'import { Pending } from "@/evaluation/compiled";',
          'import { type Compiled, Done, Pending, scan, toEffect } from "@/evaluation/compiled";\nimport type { Environment } from "@/evaluation/environment";'
        ) +
        "\n" +
        part("control") +
        "\n"
      );
    case "special-forms/begin":
      return family(s, "begin");
    case "special-forms/cond":
      return family(s, "cond");
    case "special-forms/function":
      return section(
        s,
        "    const fn = head(environment, depth);",
        "\n  };\n};\n\nconst _applyInRegistered",
        part("apply")
      );
    default:
      throw new RangeError(name);
  }
}
const price = (files) => {
  const r = typescript(files);
  return {
    nodes: r.raw.nodes,
    sites: r.total,
    bytes: r.raw.bytes,
    controls: r.controls,
    comparisons: r.relations,
  };
};

export function implement() {
  const before = {},
    after = {};
  for (const name of [
    "compiled",
    "asking",
    "special-forms/cond",
    "special-forms/begin",
    "special-forms/function",
  ]) {
    const key = path(name);
    const original = readFileSync(join("packages/core", key), "utf8");
    before[key] = original;
    after[key] = replace(name, original);
    invariant.notEqual(after[key], original);
  }
  const erased = [
    "const joined =",
    "const after =",
    "const decide =",
    "const from =",
    "if (fn instanceof Pending)",
  ];
  for (const key of erased) {
    invariant.ok(
      Object.values(before).some((s) => s.includes(key)) &&
        !Object.values(after).some((s) => s.includes(key)),
      key
    );
  }
  return { before, after };
}
export function cost({ before, after } = implement()) {
  const base = census();
  const original = {
    nodes: base.raw.nodes,
    sites: base.implementation.total,
    bytes: base.raw.bytes,
    controls: base.implementation.controls,
    comparisons: base.implementation.relations,
  };
  const old = price(before),
    current = price(after);
  const diff = Object.fromEntries(
    Object.keys(old).map((k) => [k, current[k] - old[k]])
  );
  const next = Object.fromEntries(
    Object.keys(original).map((k) => [k, original[k] + diff[k]])
  );
  return { original, old, current, diff, next };
}
if (import.meta.main) {
  console.log(JSON.stringify(cost()));
}
