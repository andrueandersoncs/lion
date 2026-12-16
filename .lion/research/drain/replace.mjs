import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { typescript } from "../match/census.mjs";
export const file = "packages/core/src/logic/model.ts";
const read = (f) =>
  readFileSync(join(import.meta.dirname, `${f}.ts.txt`), "utf8").trim();
const code = (s) => {
  const m = typescript({ [file]: s });
  return { nodes: m.raw.nodes, sites: m.total, bytes: m.raw.bytes };
};
export function replacement(src) {
  const tree = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const definitions = new Map();
  for (const stmt of tree.statements) {
    if (ts.isVariableStatement(stmt)) {
      definitions.set(
        stmt.declarationList.declarations[0].name.getText(),
        stmt.getText()
      );
    }
  }
  function suffix(name, prefix) {
    const parts = definitions.get(name).split(prefix);
    invariant.equal(parts.length, 2);
    return (prefix + parts[1])
      .slice(0, parts[1].lastIndexOf("\n") + prefix.length)
      .replace(/\n\s*}\)$/, "");
  }
  const solve = suffix("solveStep", "      const induct =");
  const exhaust = suffix("walkSolvedExhaustion", "    const certs =");
  const snippets = {
    solveStep: read("fold").replace("__SOLVE__", () => solve),
    certificateOf: read("certificate"),
    walkSolvedExhaustion: read("exhaustion").replace(
      "__EXHAUST__",
      () => exhaust
    ),
  };
  let output = src;
  for (const [name, body] of Object.entries(snippets)) {
    const target = definitions.get(name);
    invariant.equal(src.split(target).length, 2, name);
    output = output.replace(target, () => body);
  }
  return {
    output,
    snippets,
    old: Object.keys(snippets).map((n) => definitions.get(n)),
  };
}
export function check() {
  const src = readFileSync(file, "utf8");
  const { output, snippets, old } = replacement(src);
  const name = resolve(file),
    configFile = resolve("packages/core/tsconfig.json");
  const config = ts.readConfigFile(configFile, ts.sys.readFile);
  const { options, fileNames } = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    resolve("packages/core"),
    {},
    configFile
  );
  const host = ts.createCompilerHost(options);
  const input = host.readFile;
  host.readFile = (f) => (f === name ? output : input(f));
  const program = ts.createProgram(fileNames, options, host);
  const actual = program.getSourceFile(name);
  invariant.ok(actual.text === output);
  const errors = [
    ...program.getSyntacticDiagnostics(actual),
    ...program.getSemanticDiagnostics(actual),
  ];
  if (errors.length) {
    throw new Error(
      errors
        .map(
          (d) =>
            `${output.slice(d.start, d.start + 42)} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`
        )
        .join("\n")
    );
  }
  return {
    before: code(old.join("\n")),
    after: code(Object.values(snippets).join("\n")),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(check()));
}
