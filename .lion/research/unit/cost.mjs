// GF.UNIT. Inventory the actual standalone inputs against the original
// archive. Generation and byte equality are checked separately by the driver.
import invariant from "node:assert/strict";
import ts from "typescript";
import { reference as archive, contents, isolated } from "../parity/build.mjs";
import { demandCosts, measure, sum, testFile } from "../parity/cost.mjs";

const frames = new Map([
  ["src/schemas/evaluation.ts", "frames/forms/evaluation.txt.ask"],
  ["src/evaluation/base-forms/array.ts", "frames/forms/array.txt.ask"],
  ["src/evaluation/special-forms/logic.ts", "frames/stage/logic.ts.txt.ask"],
  ["src/logic/bmc.ts", "frames/bmc.ts.ask"],
]);
const scripts = [
  "compile.mjs",
  "compiler/profile.mjs",
  "compiler/forms/generate.mjs",
  "compiler/stage/generate.mjs",
  "compiler/modes.mjs",
  "compiler/clause/language.mjs",
];
const proofs = [
  ".lion/proofs/parity/Demand.lean",
  ".lion/proofs/parity/Stage.lean",
];
const policies = { falsy: "&&", truthy: "||", present: "??" };
const operators = new Set(Object.values(policies));

function checkPolicies(text) {
  const file = ts.createSourceFile(
    "language.mjs",
    text,
    ts.ScriptTarget.Latest,
    true
  );
  const definitions = file.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => [...s.declarationList.declarations])
    .filter((d) => d.name.getText() === "policy");
  invariant.equal(definitions.length, 1);
  const entries = definitions[0].initializer.properties.map((p) => [
    p.name.getText(),
    p.initializer.text,
  ]);
  invariant.equal(entries.length, Object.keys(policies).length);
  invariant.deepEqual(Object.fromEntries(entries), policies);
  return entries.length;
}

// Independent AST counts. On the reference count each maximal left chain
// of a single operator as one group. Parentheses start a new group.
function choices(file, text, histogram) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  invariant.equal(source.parseDiagnostics.length, 0, file);
  let edges = 0,
    groups = 0;
  function visit(node) {
    if (
      ts.isBinaryExpression(node) &&
      operators.has(node.operatorToken.getText())
    ) {
      invariant.ok(!histogram, `raw operator in ${file}`);
      edges++;
      const p = node.parent;
      if (
        !(
          ts.isBinaryExpression(p) &&
          p.left === node &&
          p.operatorToken.kind === node.operatorToken.kind
        )
      ) {
        groups++;
      }
    }
    if (ts.isCallExpression(node) && node.expression.getText() === "$ask") {
      invariant.ok(histogram && node.arguments.length >= 3, file);
      const policy = node.arguments[0].getText();
      invariant.ok(Object.hasOwn(histogram, policy), file);
      const arity = node.arguments.length - 1;
      const bins = histogram[policy];
      bins[arity] = (bins[arity] ?? 0) + 1;
      groups++;
      edges += arity - 1;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { edges, groups };
}

export function unitCost(sourceRoot) {
  const files = contents(sourceRoot);
  const baseline = isolated(archive);
  const take = (name) => {
    invariant.ok(files.has(name), `missing input ${name}`);
    const bytes = files.get(name);
    files.delete(name);
    return bytes;
  };
  const policyCount = checkPolicies(
    files.get("compiler/clause/language.mjs").toString()
  );
  const compiler = sum(
    ...scripts.map((path) => measure(path, take(path).toString()))
  );
  const lean = { files: proofs.length, bytes: 0, lines: 0 };
  for (const name of proofs) {
    const bytes = take(name);
    lean.bytes += bytes.length;
    lean.lines +=
      bytes.toString().split("\n").length - Number(bytes.at(-1) === 10);
  }
  const old = [],
    regular = [],
    specialized = [],
    data = [];
  const histogram = { falsy: {}, truthy: {}, present: {} };
  const hiddenByFrame = {};
  let questions = 0,
    edges = 0,
    priorGroups = 0,
    priorEdges = 0;
  for (const [name, bytes] of baseline) {
    const raw = bytes.toString();
    const runtime = name.startsWith("src/") && !testFile.test(name);
    if (
      !(runtime && name.endsWith(".ts")) ||
      raw.startsWith("// Generated from ")
    ) {
      invariant.ok(take(`support/${name}`).equals(bytes), name);
      if (runtime && name.endsWith(".json")) {
        data.push(measure(name, raw));
      }
      continue;
    }
    const frame = frames.get(name);
    const source = take(frame ?? `programs/${name}.ask`).toString();
    const original = measure(name, raw);
    const authored = measure(name, source);
    const before = choices(name, raw);
    const after = choices(name, source, histogram);
    priorEdges += before.edges;
    priorGroups += before.groups;
    edges += after.edges;
    questions += after.groups;
    old.push(original);
    // A printed string is opaque to the generator's AST. Count the remaining
    // control sites it must emit, beyond the ordinary $ask expansion.
    const gap = original.branches - authored.branches - after.edges;
    if (frame) {
      invariant.ok(gap >= 0, name);
      hiddenByFrame[frame] = gap;
      specialized.push(authored);
    } else {
      invariant.equal(gap, 0, name);
      invariant.deepEqual(before, after, name);
      regular.push(authored);
    }
  }
  invariant.deepEqual([...files.keys()], []);
  invariant.deepEqual(
    [regular.length, specialized.length, data.length],
    [168, 4, 4]
  );
  const original = sum(...old);
  invariant.deepEqual(
    [original.files, original.nodes, original.branches, original.bytes],
    [172, 440_865, 13_481, 2_728_940]
  );
  const {
    written: { reference },
    specs,
    extractor,
  } = demandCosts();
  const common = sum(...data, specs, extractor);
  invariant.deepEqual(sum(common, original), reference);
  const programs = sum(...regular);
  const templates = sum(...specialized);
  const candidate = sum(common, programs, templates, compiler);
  const hidden = Object.values(hiddenByFrame).reduce((a, b) => a + b, 0);
  const charged = candidate.branches + questions + policyCount + hidden;
  const net = reference.branches - charged;
  const groupedReference = reference.branches - priorEdges + priorGroups;
  // The original also groups chains inside generated fragments. Reprice
  // both sides alike to isolate the cost of the compiler and definitions.
  const groupedCandidate =
    charged - (priorEdges - edges) + (priorGroups - questions);
  const sensitivity = {
    rawNet: reference.branches - candidate.branches,
    priorEdges,
    priorGroups,
    groupedReference,
    netAgainstGroups: groupedReference - charged,
    groupedCandidate,
    netGroupedBoth: groupedReference - groupedCandidate,
    netPerEdge: net - (edges - questions),
    netWithFreeResiduals: net + hidden,
    upperBound: net + hidden + compiler.branches + policyCount,
    needed: Math.ceil(reference.branches / 4),
  };
  return {
    reference,
    candidate,
    original,
    common,
    programs,
    frames: templates,
    compiler,
    lean,
    questions,
    edges,
    policies: policyCount,
    histogram,
    hidden,
    hiddenByFrame,
    charged,
    net,
    quarterNet: net >= sensitivity.needed,
    sensitivity,
    scope: [
      "Candidate TS/JS/JSON includes all author inputs, four common runtime JSON files, core specs and local extractor inputs. Generated targets are charged through their specs. Lean bytes and physical lines are separate.",
      "Charged adds one policy per $ask, the three definitions and all emitted control sites missing from the frame AST after restoring question edges. Raw branch and cognitive scores omit these choices. Predicates, evidence fields and proofs are not equivalent to branch counts.",
      "The upper bound makes compiler branches, policy definitions and residual generation free while charging one selection per question. Grouped reference also treats each original homogeneous chain as one selection. No reduction in independent semantics follows from syntax counts.",
    ],
  };
}
