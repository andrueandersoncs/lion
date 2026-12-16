import invariant from "node:assert/strict";
import ts from "typescript";
import { assemble, contents, isolated } from "../parity/build.mjs";
import { testFile } from "../parity/cost.mjs";
import { consumer, elaborate, readTypes } from "./compile.mjs";

export function erase(input, keep = new Set()) {
  const tree = ts.createSourceFile(
    "source.ts",
    input,
    ts.ScriptTarget.Latest,
    true
  );
  const hidden = [];
  function walk(n) {
    if (n.kind === ts.SyntaxKind.QuestionDotToken) {
      hidden.push([
        n.getStart(),
        ts.isPropertyAccessExpression(n.parent) ? "?" : "?.",
      ]);
    } else if (
      ts.isBinaryExpression(n) &&
      consumer(n) &&
      !keep.has(n.left.end) &&
      ts.isLeftHandSideExpression(n.left)
    ) {
      const rest = input.slice(n.left.end, n.end);
      if (/^ (?:===|!==) (?:undefined|null)$/.test(rest)) {
        hidden.push([n.left.end, rest]);
      }
    }
    ts.forEachChild(n, walk);
  }
  walk(tree);
  const expected = new Map();
  let text = "",
    start = 0;
  for (const [pos, word] of hidden.sort(([a], [b]) => a - b)) {
    invariant.ok(start <= pos);
    text += input.slice(start, pos);
    invariant.ok(!expected.has(text.length));
    expected.set(text.length, word);
    start = pos + word.length;
  }
  return { text: text + input.slice(start), expected };
}
export function migrate() {
  const original = {},
    truth = {},
    programs = {};
  for (const [name, data] of contents("packages/core/src")) {
    if (
      testFile.test(name) ||
      !name.endsWith(".ts") ||
      data.toString().startsWith("// Generated from")
    ) {
      continue;
    }
    const file = `src/${name}`;
    original[file] = data.toString();
    const { text, expected } = erase(original[file]);
    programs[file] = text;
    truth[file] = expected;
  }
  const sites = isolated((path) => {
    assemble(path, programs);
    return readTypes(path);
  });
  invariant.deepEqual(Object.keys(sites).sort(), Object.keys(original).sort());
  const empty = () => ({
    possible: 0,
    erased: 0,
    hits: 0,
    misses: 0,
    falseAlarm: 0,
    wrong: 0,
  });
  const stats = { test: empty(), optional: empty() };
  const errors = {};
  for (const [file, { text, calls }] of Object.entries(sites)) {
    const actual = truth[file];
    invariant.equal(text, programs[file]);
    for (const [i, { pos, op, proposed }] of calls.entries()) {
      const family = op === "test" ? "test" : "optional";
      const count = stats[family];
      count.possible++;
      const target = actual.get(pos) ?? "";
      if (target) {
        count.erased++;
        invariant.ok(op === "test" ? target.startsWith(" ") : op === target);
        actual.delete(pos);
        if (proposed === target) {
          count.hits++;
        } else if (proposed) {
          count.wrong++;
        } else {
          count.misses++;
        }
      } else if (proposed) {
        count.falseAlarm++;
      }
      if (proposed !== target) {
        errors[file] ??= [];
        errors[file].push([i, target]);
      }
    }
    invariant.equal(actual.size, 0, file);
  }
  const output = elaborate(sites, errors);
  invariant.deepEqual(output, original);
  return { original, programs, stats, errors, output };
}
if (import.meta.main) {
  console.log(JSON.stringify(migrate().stats));
}
