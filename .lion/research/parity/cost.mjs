// Count everything required for the running core, including the unmodified modules.
// Count specs separately from generated code. No semantic conclusions from AST size.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { measureSource } from "../../../packages/metrics/src/code.ts";
import { assemble, contents, isolated, reference, revision } from "./build.mjs";
import {
  generate as demand,
  implementation,
  logic,
} from "./demand/generate.mjs";
import { generate } from "./forms/generate.mjs";

const base = "packages/core";
const generatedBy = /^\/\/ Generated from (specs\/[^ ]+)/;
const slot = /\{\{\w+\}\}/g;
export const testFile = /(?:^|\/)tests\/|\.test\.ts$/;
export const syntax = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.QuestionDotToken,
]);

const empty = () => ({ files: 0, bytes: 0, nodes: 0, branches: 0 });
// Control nesting follows metrics/src/code.ts. Switch bodies increase depth
// once. Case labels and short-circuit tokens count as decisions only.
const nests = (node) =>
  ts.isSwitchStatement(node) ||
  (syntax.has(node.kind) && !ts.isToken(node) && !ts.isCaseClause(node));

function tally(total, name, raw) {
  const code = name.endsWith(".txt") ? raw.replace(slot, "") : raw;
  const parsed = name.endsWith(".json")
    ? ts.parseJsonText(name, code)
    : ts.createSourceFile(
        name,
        code,
        ts.ScriptTarget.Latest,
        false,
        name.endsWith(".mjs") ? ts.ScriptKind.JS : ts.ScriptKind.TS
      );
  invariant.equal(parsed.parseDiagnostics.length, 0, name);
  total.files++;
  total.bytes += Buffer.byteLength(raw);
  function walk(x, depth, nesting) {
    total.nodes++;
    let below = nesting;
    if ("maxAstDepth" in total) {
      below = ts.isFunctionLike(x) ? 0 : nesting + Number(nests(x));
      total.maxNesting = Math.max(total.maxNesting, below);
      total.maxAstDepth = Math.max(total.maxAstDepth, depth);
    }
    if (syntax.has(x.kind)) {
      total.branches++;
    }
    ts.forEachChild(x, (child) => walk(child, depth + 1, below));
  }
  walk(parsed, 0, 0);
  if ("lines" in total) {
    total.lines += raw.split("\n").length - Number(raw.endsWith("\n"));
    if (!name.endsWith(".json")) {
      total.cognitive += measureSource(name, code).cognitive;
    }
  }
}
export function sum(...sets) {
  const out = { ...sets[0] };
  for (const item of sets.slice(1)) {
    for (const label of Object.keys(item)) {
      out[label] =
        label === "maxAstDepth" || label === "maxNesting"
          ? Math.max(out[label], item[label])
          : out[label] + item[label];
    }
  }
  return out;
}

const detailed = () => ({
  ...empty(),
  lines: 0,
  maxAstDepth: 0,
  maxNesting: 0,
  cognitive: 0,
});
export function measure(name, text) {
  const result = detailed();
  tally(result, name, text);
  return result;
}

// Charge a generated target's authoring input once, never alongside the output.
function tallyAuthored(total, path, source) {
  const spec = source.match(generatedBy)?.[1];
  if (!spec) {
    tally(total, path, source);
    return;
  }
  const text = readFileSync(spec, "utf8");
  invariant.equal(JSON.parse(text).target, path);
  tally(total, spec, text);
}

// Include the local extraction CLI and its relative literal imports, even
// types, lazy helpers and mutation tables. Core imports are charged in core.
function extractorCosts() {
  const files = new Set(["packages/metrics/extract.ts"]);
  const total = detailed();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    tallyAuthored(total, file, source);
    const loads = ts.preProcessFile(
      source.replaceAll("lazyRequire(", "require("),
      true,
      true
    );
    for (const { fileName } of loads.importedFiles) {
      if (fileName.startsWith(".")) {
        const path = join(dirname(file), fileName);
        if (!path.startsWith(`${base}/src/`)) {
          files.add(path);
        }
      }
    }
  }
  invariant.ok(files.has("packages/metrics/src/lion-compiler.ts"));
  return total;
}

function tallyForms(total) {
  for (const [path, data] of contents(join(import.meta.dirname, "forms"))) {
    tally(total, path, data.toString());
  }
}

export function demandCosts() {
  const modules = demand();
  const before = isolated(reference);
  const after = isolated((path) => {
    assemble(path, modules);
    return contents(path);
  });
  invariant.deepEqual([...before.keys()].sort(), [...after.keys()].sort());
  invariant.ok(before.get(logic).equals(readFileSync(join(base, logic))));
  const regenerated = {};
  const host = detailed(),
    extracted = detailed(),
    specs = detailed();
  for (const [name, input] of before) {
    const output = after.get(name);
    const source = input.toString();
    if (Object.hasOwn(modules, name)) {
      invariant.equal(output.toString(), modules[name]);
      regenerated[name] = {
        identical: input.equals(output),
        reference: measure(name, source),
        candidate: measure(name, modules[name]),
      };
      continue;
    }
    invariant.ok(input.equals(output), name);
    if (
      !name.startsWith("src/") ||
      testFile.test(name) ||
      !(name.endsWith(".ts") || name.endsWith(".json"))
    ) {
      continue;
    }
    if (generatedBy.test(source)) {
      tally(extracted, name, source);
      tallyAuthored(specs, `${base}/${name}`, source);
    } else {
      tally(host, name, source);
    }
  }
  const rows = Object.values(regenerated);
  invariant.equal(rows.length, 3);
  const original = sum(...rows.map((row) => row.reference));
  const emitted = sum(...rows.map((row) => row.candidate));
  const runtime = {
    reference: sum(host, extracted, original),
    candidate: sum(host, extracted, emitted),
  };

  const extractor = extractorCosts();
  const common = sum(host, specs, extractor);
  const forms = detailed();
  tallyForms(forms);
  const generator = "demand/generate.mjs";
  const adapter = measure(
    generator,
    readFileSync(join(import.meta.dirname, generator), "utf8")
  );
  const goals = measure("demand/goals.ts.txt", implementation);
  const fresh = sum(forms, adapter, goals);
  // The procedure reads the full reference logic module. Show both its real
  // input footprint and the retained context without the deleted evaluators.
  const retained = demand("")[logic];
  invariant.equal(modules[logic].replace(implementation, ""), retained);
  const context = measure(logic, retained);
  const scaffold = regenerated[logic].reference;
  const written = {
    reference: sum(common, original),
    retainedOnly: sum(common, fresh, context),
    withScaffold: sum(common, fresh, scaffold),
  };
  return {
    revision,
    typescript: ts.version,
    regenerated,
    original,
    emitted,
    runtime,
    host,
    extracted,
    specs,
    extractor,
    forms,
    adapter,
    goals,
    context,
    written,
    scope: [
      "Runtime counts all non-test TS and JSON under core/src before bundling. The written totals use specs in place of extracted code.",
      "Shared specs and extractor inputs come from the checkout. The extractor includes local literal imports and the compiler spec. Third-party tools, tests and experiment harnesses are excluded.",
      "The retained-only estimate substitutes the surviving logic context for the complete input file. Only withScaffold charges the actual file read.",
      "Lines are physical. AST depth starts at zero. Control nesting resets per function. Template slots are removed only for parsing. Cognitive uses metrics/src/code.ts. JSON has no counted branches. Syntax counts cannot establish fewer semantic rules.",
    ],
  };
}
export function costs() {
  const replaced = generate();
  const shared = empty(),
    extracted = empty(),
    specs = empty(),
    old = empty(),
    fresh = empty();
  const roots = new Set();
  for (const [name, data] of contents(join(base, "src"))) {
    if (
      testFile.test(name) ||
      !(name.endsWith(".ts") || name.endsWith(".json"))
    ) {
      continue;
    }
    const path = `src/${name}`;
    const raw = data.toString();
    const from = raw.match(generatedBy);
    if (from) {
      invariant.equal(
        JSON.parse(readFileSync(from[1], "utf8")).target,
        `${base}/${path}`
      );
      roots.add(from[1]);
      tally(extracted, name, raw);
    } else if (Object.hasOwn(replaced, path)) {
      invariant.equal(raw, replaced[path]);
      tally(old, name, raw);
    } else {
      tally(shared, name, raw);
    }
  }
  invariant.equal(old.files, Object.keys(replaced).length);
  for (const file of roots) {
    tally(specs, file, readFileSync(file, "utf8"));
  }
  const compiler = empty();
  tally(
    compiler,
    "compiler.json",
    readFileSync("specs/lion-compiler.lion.json", "utf8")
  );
  tallyForms(fresh);
  const authored = sum(shared, specs, compiler);
  const baseline = sum(authored, old),
    candidate = sum(authored, fresh);
  const residual = sum(shared, extracted, old);
  return {
    typescript: ts.version,
    shared,
    specs,
    compiler,
    extracted,
    old,
    fresh,
    baseline,
    candidate,
    residual,
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify(process.argv.includes("--demand") ? demandCosts() : costs())
  );
}
