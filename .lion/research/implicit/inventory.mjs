// Independent census of the authored inputs in GF.IMPLICIT. Follow dependencies
// on emitted files, but charge the originating specification once per target.
import invariant from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { measure, sum, testFile } from "../parity/cost.mjs";

const root = "packages/core/src";
const generated = /^\/\/ Generated from (specs\/[^ ]+)/;
const read = (file) => readFileSync(file, "utf8");

export function inventory() {
  const core = {};
  const tool = {};
  const specs = {};
  const other = {};
  const seen = new Set();
  function charge(file, owner) {
    const text = read(file);
    const spec = text.match(generated)?.[1];
    const path = spec ?? file;
    invariant.ok(!seen.has(path), `duplicate input ${path}`);
    seen.add(path);
    if (spec) {
      const data = read(spec);
      invariant.equal(JSON.parse(data).target, file, spec);
      specs[spec] = data;
    } else if (file.endsWith(".json")) {
      other[file] = text;
    } else {
      invariant.ok(file.endsWith(".ts"), file);
      owner[file] = text;
    }
    return text;
  }
  for (const name of readdirSync(root, { recursive: true }).sort()) {
    if (
      !testFile.test(name) &&
      (name.endsWith(".ts") || name.endsWith(".json"))
    ) {
      charge(join(root, name), core);
    }
  }
  invariant.equal(Object.keys(specs).length, 47);
  const work = new Set(["packages/metrics/extract.ts"]);
  for (const file of work) {
    const text = charge(file, tool);
    const imports = ts.preProcessFile(
      text.replaceAll("lazyRequire(", "require("),
      true,
      true
    );
    for (const { fileName } of imports.importedFiles) {
      if (fileName.startsWith(".")) {
        const path = join(dirname(file), fileName);
        if (!path.startsWith(`${root}/`)) {
          work.add(path);
        }
      }
    }
  }
  invariant.ok(work.has("packages/metrics/src/lion-compiler.ts"));
  invariant.equal(work.size, 32);
  invariant.deepEqual(
    [core, tool, specs, other].map((files) => Object.keys(files).length),
    [172, 27, 52, 4]
  );
  return { core, tool, specs, other };
}

const operators = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

export function measureGroups(files) {
  const rows = [];
  let groups = 0;
  let edges = 0;
  // Only immediate binary parents can extend a group. Parentheses break it.
  function walk(node, parentOp) {
    const op = ts.isBinaryExpression(node)
      ? node.operatorToken.kind
      : undefined;
    if (operators.has(op)) {
      edges++;
      groups += Number(op !== parentOp);
    }
    ts.forEachChild(node, (child) => walk(child, op));
  }
  for (const [file, text] of Object.entries(files)) {
    rows.push(measure(file, text));
    if (!file.endsWith(".json")) {
      walk(ts.createSourceFile(file, text, ts.ScriptTarget.Latest));
    }
  }
  return { raw: sum(...rows), groups, edges };
}

if (import.meta.main) {
  const checks = measureGroups({
    "nest.ts": "(a && b) && c && d || (e ?? f ?? g);",
    "data.json": '["a && b", "||", "??"]',
  });
  invariant.deepEqual([checks.groups, checks.edges], [4, 6]);
  const totals = {};
  for (const [name, files] of Object.entries(inventory())) {
    totals[name] = measureGroups(files);
  }
  const rows = Object.values(totals);
  totals.all = {
    raw: sum(...rows.map((row) => row.raw)),
    groups: rows.reduce((n, row) => n + row.groups, 0),
    edges: rows.reduce((n, row) => n + row.edges, 0),
  };
  invariant.equal(totals.all.raw.nodes, 580_803);
  invariant.equal(totals.all.raw.branches, 16_011);
  invariant.deepEqual([totals.core.groups, totals.core.edges], [3232, 4042]);
  console.log(JSON.stringify(totals, null, 2));
}
