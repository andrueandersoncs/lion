// GF.WALK. Compare the two indexed searches, including the production
// helpers in full even where they also serve other operations. The charge
// is local to this operation, not a prediction of package deletion.
import invariant from "node:assert/strict";
import ts from "typescript";
import { measure, sum } from "../parity/cost.mjs";

const logic = "packages/core/src/logic/";
const here = ".lion/research/walk/";
const production = {
  [`${logic}temporal.ts`]: [
    "STUTTER_ACTION",
    "findSccWitnessEdge",
    "buildFairCycleWalk",
    "checkIndexedLeadsTo",
  ],
  [`${logic}ltl.ts`]: [
    "buildTransitionAdj",
    "computeEnabledSets",
    "isNonTrivialScc",
    "actionsTakenInScc",
    "findFairnessViolation",
    "findFairAcceptingScc",
    "bfsParents",
    "reconstructPath",
    "shortestPath",
  ],
  [`${logic}strata.ts`]: ["minTarjanLow", "stronglyConnected"],
  [`${logic}terms.ts`]: ["getOrSet", "pushMap", "addMapSet"],
  [`${logic}transition-spec.ts`]: ["encodeCanonicalEdge"],
};
const candidate = {
  [`${here}progress.mjs`]: ["table", "cycle", "steps", "witness", "ordered"],
  [`${here}walk.mjs`]: ["walk", "path", "components"],
};
const initial = {
  [`${here}initial.mjs`]: candidate[`${here}progress.mjs`],
  [`${here}walk.mjs`]: candidate[`${here}walk.mjs`],
  ".lion/research/cycle/evidence.mjs": ["firsts", "basis"],
};
const options = {
  allowJs: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  verbatimModuleSyntax: true,
  removeComments: true,
};

// The manifest is an independent check on a closure found by the TS binder.
// Only the named files are loaded. Any new external binding must be audited.
function slice(expected, entry) {
  const files = Object.keys(expected);
  const program = ts.createProgram(files, {
    ...options,
    noResolve: true,
    noLib: true,
    types: [],
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { "@/*": ["./packages/core/src/*"] },
  });
  const checker = program.getTypeChecker();
  const start = program.getSourceFile(files[0]);
  const root = checker
    .getExportsOfModule(checker.getSymbolAtLocation(start))
    .find((x) => x.name === entry);
  const reached = new Set();
  const bindings = new Set();
  function include(declaration) {
    let statement = declaration;
    while (!ts.isSourceFile(statement.parent)) {
      statement = statement.parent;
    }
    reached.add(statement);
  }
  function visit(node) {
    if (ts.isTypeNode(node) || ts.isTypeParameterDeclaration(node)) {
      return;
    }
    if (ts.isIdentifier(node)) {
      const p = node.parent;
      if (
        (ts.isPropertyAccessExpression(p) ||
          ts.isPropertyAssignment(p) ||
          ts.isBindingElement(p)) &&
        (node === p.propertyName ||
          (!ts.isBindingElement(p) && node === p.name))
      ) {
        return;
      }
      const symbol = ts.isShorthandPropertyAssignment(p)
        ? checker.getShorthandAssignmentValueSymbol(p)
        : checker.getSymbolAtLocation(node);
      if (symbol?.flags & ts.SymbolFlags.Alias) {
        const [specifier] = symbol.declarations;
        invariant.ok(ts.isImportSpecifier(specifier), node.text);
        bindings.add(specifier);
        const target = checker.getAliasedSymbol(symbol).valueDeclaration;
        invariant.ok(target, `unresolved import ${node.text}`);
        include(target);
      } else if (symbol?.valueDeclaration) {
        include(symbol.valueDeclaration);
      } else {
        invariant.ok(
          [
            "undefined",
            "String",
            "Number",
            "Map",
            "Set",
            "Math",
            "Array",
            "Error",
            "Symbol",
          ].includes(node.text),
          `unresolved name ${node.text}`
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  include(root.valueDeclaration);
  for (const statement of reached) {
    visit(statement);
  }

  const modules = {};
  for (const file of files) {
    const source = program.getSourceFile(file);
    invariant.equal(source.parseDiagnostics.length, 0);
    invariant.ok(
      !source.text.startsWith("// Generated from"),
      "charge the originating spec separately before including generated code"
    );
    const names = [];
    const parts = [];
    for (const node of source.statements) {
      if (reached.has(node)) {
        const decl = ts.isVariableStatement(node)
          ? node.declarationList.declarations
          : [node];
        names.push(...decl.map((d) => d.name.text));
        parts.push(node.getText());
      } else if (ts.isImportDeclaration(node)) {
        const group = node.importClause?.namedBindings;
        const used = group?.elements?.filter((e) => bindings.has(e)) ?? [];
        if (used.length) {
          parts.push(
            `import { ${used.map((e) => e.getText()).join(", ")} } from ${node.moduleSpecifier.getText()};`
          );
        }
      }
    }
    invariant.deepEqual(names, expected[file], file);
    // Include all candidate entry code including the CLI. For shared files
    // select declarations and their used value imports, excluding comments
    // outside those declarations, type definitions and other operations.
    const whole = file.startsWith(here);
    const raw = whole ? source.text : `${parts.join("\n")}\n`;
    const emitted = ts.transpileModule(raw, {
      fileName: file,
      compilerOptions: options,
      reportDiagnostics: true,
    });
    invariant.equal(emitted.diagnostics.length, 0, file);
    modules[file] = {
      names,
      whole,
      source: measure(file, raw),
      js: measure(`${file}.mjs`, emitted.outputText),
    };
  }
  const totals = (field) => {
    const { branches, ...rest } = sum(
      ...Object.values(modules).map((m) => m[field])
    );
    return { ...rest, controls: branches };
  };
  return { ...totals("source"), js: totals("js"), modules };
}
export function costs() {
  return {
    production: slice(production, "checkIndexedLeadsTo"),
    initial: slice(initial, "ordered"),
    candidate: slice(candidate, "ordered"),
    generated: [],
    authoredSpecs: [],
    excluded: [
      "Type-only declarations and imports",
      "Input exploration and validation",
      "General LTL, symbolic and refinement searches",
      "Certificate validators and independent oracles",
      "Shared JS host and built-ins",
    ],
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(costs(), null, 2));
}
