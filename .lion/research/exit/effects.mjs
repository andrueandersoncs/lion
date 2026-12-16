// Two different questions about the very same function schema. Work on
// in-memory versions of symbols.ts, keeping the live schema registries.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { runInThisContext } from "node:vm";
import ts from "typescript";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import {
  isInductiveSchema,
  isStructurallyUninhabited,
} from "../../../packages/core/src/logic/symbols.ts";
import {
  allowedBy,
  buildOf,
  throughNames,
} from "../../../packages/core/src/logic/terms.ts";

const root = resolve(import.meta.dirname, "../../../packages/core");
const file = "src/logic/symbols.ts";
const path = join(root, file);
const guard = "built === undefined";
const names = ["fnSchemaInhabited", "isInductiveSchema"];
const load = createRequire(import.meta.url);

function inspect(text, project) {
  const host = ts.createCompilerHost(project.options, true);
  const get = host.getSourceFile.bind(host);
  host.getSourceFile = (name, ...args) =>
    name === path
      ? ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
      : get(name, ...args);
  const program = ts.createProgram(project.fileNames, project.options, host);
  const tree = program.getSourceFile(path);
  invariant.equal(tree.text, text);
  invariant.deepEqual(program.getSyntacticDiagnostics(tree), []);
  invariant.deepEqual(program.getSemanticDiagnostics(tree), []);
  const checker = program.getTypeChecker();
  const declarations = tree.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => [...s.declarationList.declarations]);
  return names.map((name) => {
    const fn = declarations.find((d) => d.name.getText() === name).initializer;
    invariant.equal(fn.type.getText(), "boolean");
    const matches = fn.body.statements.filter(
      (s) => ts.isIfStatement(s) && s.expression.getText() === guard
    );
    invariant.equal(matches.length, 1);
    const [branch] = matches;
    invariant.equal(
      checker.typeToString(checker.getTypeAtLocation(branch.expression.left)),
      "Built | undefined"
    );
    const body = branch.thenStatement.statements;
    invariant.equal(body.length, 1);
    invariant(ts.isReturnStatement(body[0]));
    const result = body[0].expression;
    invariant(["true", "false"].includes(result.getText()));
    return {
      name,
      line: tree.getLineAndCharacterOfPosition(branch.getStart()).line + 1,
      start: result.getStart(),
      end: result.end,
      answer: result.getText() === "true",
    };
  });
}

// Evaluate the full production module. The wrapper additionally exposes its
// private fnSchemaInhabited so we can observe the answer before negation.
function execute(text) {
  const { outputText } = ts.transpileModule(text, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ESNext,
    },
  });
  const factory = runInThisContext(`(exports,require)=>{ ${outputText}
    return {...exports,fnSchemaInhabited}; }`);
  return factory({}, (id) => {
    invariant(id.startsWith("@/"));
    return load(join(root, "src", `${id.slice(2)}.ts`));
  });
}

function observe(api, schema) {
  const inhabited = api.fnSchemaInhabited(schema, new Set());
  const uninhabited = api.isStructurallyUninhabited(schema);
  const inductive = api.isInductiveSchema(schema);
  invariant.equal(uninhabited, !inhabited);
  return { inhabited, uninhabited, inductive };
}

export function effects() {
  const config = join(root, "tsconfig.json");
  const project = ts.parseJsonConfigFileContent(
    ts.readConfigFile(config, ts.sys.readFile).config,
    ts.sys,
    root,
    {},
    config
  );
  invariant.deepEqual(project.errors, []);
  const text = readFileSync(path, "utf8");
  const sites = inspect(text, project);
  invariant.deepEqual(
    sites.map((s) => s.answer),
    [true, false]
  );
  const versions = [execute(text)];
  for (const [i, site] of sites.entries()) {
    const changed =
      text.slice(0, site.start) +
      String(sites[1 - i].answer) +
      text.slice(site.end);
    invariant.deepEqual(
      inspect(changed, project).map((s) => s.answer),
      i === 0 ? [false, false] : [true, true]
    );
    versions.push(execute(changed));
  }
  const classify = (schema) => {
    const results = versions.map((api) => observe(api, schema));
    invariant.equal(results[0].uninhabited, isStructurallyUninhabited(schema));
    invariant.equal(results[0].inductive, isInductiveSchema(schema));
    return results;
  };
  const predicates = ["value/number?", "value/integer?", "value/string?"];
  const trials = predicates.map((name) => {
    const schema = evalLionSync(name);
    invariant.equal(typeof schema, "function");
    invariant.equal(throughNames(schema), schema);
    invariant.equal(allowedBy(schema), undefined);
    invariant.equal(buildOf(schema), undefined);
    const [original, replaceInhabited, replaceInductive] = classify(schema);
    invariant.deepEqual(original, {
      inhabited: true,
      uninhabited: false,
      inductive: false,
    });
    invariant.deepEqual(replaceInhabited, {
      ...original,
      inhabited: false,
      uninhabited: true,
    });
    invariant.deepEqual(replaceInductive, { ...original, inductive: true });
    return { original, replaceInhabited, replaceInductive };
  });
  // The array constructor has build metadata. Neither exit should run.
  const control = ["schema/arrayOf", "value/number?"];
  const array = evalLionSync(control);
  invariant.ok(buildOf(array));
  const unaffected = classify(array);
  for (const row of unaffected) {
    invariant.deepEqual(row, {
      inhabited: true,
      uninhabited: false,
      inductive: true,
    });
  }
  return {
    file,
    guard,
    sites,
    predicates,
    ...trials[0],
    control,
    unchanged: unaffected[0],
    conflict: true,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(effects()));
}
