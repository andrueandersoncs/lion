import invariant from "node:assert/strict";
import ts from "typescript";
import { expand, parse, row } from "./compile.mjs";
import { render } from "./law.mjs";

const names = {
  "!": "Unless",
  truth: "When",
  "===": "Equal",
  "!==": "Unequal",
  ">": "Above",
  "<": "Below",
  ">=": "AtLeast",
  "<=": "AtMost",
};
const capitalize = (s) => s.slice(0, 1).toUpperCase() + s.slice(1);
const label = ({ test, exit }) =>
  `$end${exit === "[]" ? "Empty" : capitalize(exit)}${names[test]}`;

function find(file, text) {
  invariant.ok(!text.includes("$end"));
  const all = [];
  function visit(n) {
    if (ts.isBlock(n)) {
      let last;
      for (const s of n.statements) {
        const r = row(s);
        if (!r) {
          continue;
        }
        const start = s.getStart(),
          indent = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
        if (
          !/^ *$/.test(indent) ||
          render(r, r.args, indent) !== s.getText() ||
          r.args.some((x) => x.includes("//"))
        ) {
          continue;
        }
        const name = label(r);
        if (
          last?.name === name &&
          text.slice(last.end, start) === `\n${indent}`
        ) {
          last.end = s.end;
          last.args.push(...r.args);
          last.length++;
        } else {
          last = {
            file,
            name,
            start,
            end: s.end,
            def: { test: r.test, exit: r.exit },
            args: r.args,
            length: 1,
          };
          all.push(last);
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(parse(text));
  // A delayed operand may itself contain a function with exits. Choose
  // innermost statements and leave the enclosing branch explicit.
  const candidates = all.toSorted((a, b) => a.end - b.end || b.start - a.start),
    chosen = [];
  for (const x of candidates) {
    if (!chosen.length || chosen.at(-1).end <= x.start) {
      chosen.push(x);
    }
  }
  return chosen;
}
export function migrate(before) {
  const rows = Object.entries(before).flatMap(([key, text]) => find(key, text));
  const active = Object.values(Object.groupBy(rows, (r) => r.name))
    .filter((xs) => {
      // Preserve the extra remaining independent choice of a response expression.
      const { test, exit } = xs[0].def;
      const weight = 1 + Number(test !== "truth");
      const open = Number(exit === "return" || exit === "throw");
      return (
        xs.reduce((s, r) => s + r.length * (weight - open) - 1, 0) > weight + 2
      );
    })
    .flat();
  const used = Object.groupBy(active, (r) => r.file);
  const definitions = {},
    programs = {};
  for (const [file, text] of Object.entries(before)) {
    let pos = 0,
      source = "";
    for (const { start, end, name, def, args } of (used[file] ?? []).toSorted(
      (a, b) => a.start - b.start
    )) {
      invariant.ok(start >= pos);
      definitions[name] = def;
      source += `${text.slice(pos, start) + name}(${args.join(", ")});`;
      pos = end;
    }
    const result = source + text.slice(pos);
    invariant.equal(expand(result, definitions) === text, true, file);
    programs[file] = result;
  }
  return { programs, definitions, rows: active };
}
if (import.meta.main) {
  const { data } = await Bun.file(process.argv[2]).json();
  const { programs, definitions, rows } = migrate(data.programs);
  const summary = Object.entries(Object.groupBy(rows, (r) => r.name)).map(
    ([k, xs]) => [k, xs.length, xs.reduce((s, r) => s + r.length, 0)]
  );
  console.log(summary);
  if (process.argv[3]) {
    await Bun.write(
      process.argv[3],
      JSON.stringify({ before: data.programs, after: programs, definitions })
    );
  }
}
