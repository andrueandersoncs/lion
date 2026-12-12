import { strict as ensure } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import type ts from "typescript";

// Use the workspace compiler that actually type-checks core. Metrics can
// depend on a different compiler with different implicit ambient types.
const compiler = createRequire(
  new URL("../../../package.json", import.meta.url)
)("typescript") as typeof ts;
export const compilerVersion = compiler.version;
export function diagnose(root: string, tree: ReadonlyMap<string, string>) {
  const dir = join(root, "packages/core");
  const cfg = compiler.readConfigFile(
    join(dir, "tsconfig.json"),
    compiler.sys.readFile
  );
  ensure(!cfg.error);
  const { options, fileNames, errors } = compiler.parseJsonConfigFileContent(
    cfg.config,
    compiler.sys,
    dir,
    {},
    join(dir, "tsconfig.json")
  );
  ensure(!errors.length);
  const host = compiler.createCompilerHost(options);
  host.getCurrentDirectory = () => dir;
  const originalRead = host.readFile,
    exists = host.fileExists;
  host.readFile = (file) =>
    tree.get(relative(root, file)) ?? originalRead(file);
  host.fileExists = (file) => tree.has(relative(root, file)) || exists(file);
  const program = compiler.createProgram(
    [...new Set([...fileNames, ...[...tree.keys()].map((f) => join(root, f))])],
    options,
    host
  );
  for (const [file, text] of tree) {
    ensure.equal(
      program.getSourceFile(join(root, file))?.text,
      text,
      "Overlay bypassed"
    );
  }
  const entry = program.getSourceFile(join(dir, "src/index.ts"));
  ensure(entry);
  const checker = program.getTypeChecker();
  const moduleSymbol = checker.getSymbolAtLocation(entry);
  ensure(moduleSymbol);
  const api = checker
    .getExportsOfModule(moduleSymbol)
    .map((symbol) => symbol.name)
    .sort();
  const diagnostics = compiler
    .getPreEmitDiagnostics(program)
    .map((d) => [
      d.code,
      d.file ? relative(root, d.file.fileName) : "",
      compiler.flattenDiagnosticMessageText(d.messageText, " "),
    ]);
  return { diagnostics, api };
}

// Apply the repo formatter before signing the projection. Compare top-level
// declaration bodies as a multiset, excluding import/export lists only.
function declarations(files: string[]) {
  const printer = compiler.createPrinter({ removeComments: true });
  return files
    .flatMap((code) => {
      const ast = compiler.createSourceFile(
        "unit.ts",
        code,
        compiler.ScriptTarget.Latest,
        true
      );
      return ast.statements
        .filter(
          (s) =>
            !(
              compiler.isImportDeclaration(s) || compiler.isExportDeclaration(s)
            )
        )
        .map((s) => printer.printNode(compiler.EmitHint.Unspecified, s, ast));
    })
    .sort();
}
export function validateProjection(
  base: ReadonlyMap<string, string>,
  tree: Map<string, string>
) {
  const originals: string[] = [];
  const output: string[] = [];
  for (const [file, text] of tree) {
    const prior = base.get(file);
    if (prior === text) {
      continue;
    }
    if (prior !== undefined) {
      originals.push(prior);
    }
    const formatted = execFileSync(
      join(import.meta.dirname, "../../../node_modules/.bin/biome"),
      ["check", "--write", "--stdin-file-path", file],
      {
        cwd: join(import.meta.dirname, "../../.."),
        input: text,
        encoding: "utf8",
      }
    );
    tree.set(file, formatted);
    output.push(formatted);
  }
  const before = declarations(originals);
  ensure.deepEqual(declarations(output), before, "Changed a declaration body");
  return before.length;
}
