/**
 * Standalone static multi-file `["import", ...]` bundler (`lion bundle`)
 * with circular-import detection, diamond deduplication, and exact-number preservation.
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { formatLionProgram, type JsonExpr } from "@lionlang/core";
import { parseExactJson } from "@lionlang/server";
import type { CliCommandDef } from "./cli-parser.ts";

export class BundleError extends Error {
  readonly pointer: string;

  constructor(message: string, pointer = "") {
    super(message);
    this.name = "BundleError";
    this.pointer = pointer;
  }
}

export interface ModuleResolver {
  readonly load: (id: string) => Promise<JsonExpr>;
  readonly resolve: (specifier: string, fromId: string) => string;
}

export interface BundleResult {
  readonly modules: readonly string[];
  readonly program: JsonExpr;
}

const isImportForm = (form: unknown): form is readonly ["import", unknown] =>
  Array.isArray(form) && form[0] === "import";

/** Returns true iff `expr` is or contains any top-level `["import", ...]` form. */
export const hasTopLevelImports = (expr: unknown): boolean => {
  if (isImportForm(expr)) {
    return true;
  }
  if (!Array.isArray(expr) || expr[0] !== "begin") {
    return false;
  }
  for (let i = 1; i < expr.length; i += 1) {
    if (isImportForm(expr[i])) {
      return true;
    }
  }
  return false;
};

/** Statically resolves top-level `["import", path]` forms into one self-contained Lion program. */
export const bundleProgram = async (
  entryId: string,
  resolver: ModuleResolver
): Promise<BundleResult> => {
  const loadedModules: string[] = [];
  const emitted = new Set<string>();
  const visiting = new Set<string>();

  const loadModule = async (id: string, pointer: string): Promise<JsonExpr> => {
    try {
      return await resolver.load(id);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new BundleError(
        `Failed to load module "${id}": ${detail}`,
        pointer
      );
    }
  };

  const inlineModule = async (
    id: string,
    isEntry: boolean,
    pointer: string
  ): Promise<readonly JsonExpr[]> => {
    if (visiting.has(id)) {
      throw new BundleError(`Circular import detected: "${id}"`, pointer);
    }
    if (!isEntry && emitted.has(id)) {
      return [];
    }
    visiting.add(id);
    try {
      const ast = await loadModule(id, pointer);
      if (!loadedModules.includes(id)) {
        loadedModules.push(id);
      }
      if (isImportForm(ast)) {
        if (ast.length !== 2 || typeof ast[1] !== "string") {
          throw new BundleError(
            'import expects a single string path: ["import", "./file.json"]',
            pointer
          );
        }
        const depId = resolver.resolve(ast[1], id);
        return await inlineModule(depId, false, pointer);
      }
      if (!Array.isArray(ast) || ast[0] !== "begin") {
        emitted.add(id);
        return [ast];
      }
      const stmts: JsonExpr[] = [];
      for (let i = 1; i < ast.length; i += 1) {
        const form = ast[i] as JsonExpr;
        const formPtr = isEntry ? `/${i}` : pointer;
        if (isImportForm(form)) {
          if (form.length !== 2 || typeof form[1] !== "string") {
            throw new BundleError(
              'import expects a single string path: ["import", "./file.json"]',
              formPtr
            );
          }
          const depId = resolver.resolve(form[1], id);
          const depStmts = await inlineModule(depId, false, formPtr);
          stmts.push(...depStmts);
        } else {
          stmts.push(form);
        }
      }
      emitted.add(id);
      return stmts;
    } finally {
      visiting.delete(id);
    }
  };

  const forms = await inlineModule(entryId, true, "");
  const program: JsonExpr =
    forms.length === 1 ? (forms[0] as JsonExpr) : ["begin", ...forms];
  return { modules: loadedModules, program };
};

/** Creates a filesystem-backed module resolver that preserves exact JSON numbers. */
export const createFsModuleResolver = (): ModuleResolver => ({
  load: async (id) => {
    const text = await readFile(id, "utf8");
    return parseExactJson(text) as JsonExpr;
  },
  resolve: (specifier, fromId) => resolve(dirname(fromId), specifier),
});

/** Bundles a Lion entry file and all its top-level `["import", ...]` dependencies. */
export const bundleFile = (entryPath: string): Promise<BundleResult> =>
  bundleProgram(resolve(entryPath), createFsModuleResolver());

/** CLI command `lion bundle <entry> [--out <path>] [--pretty]`. */
export const bundleCommand: CliCommandDef = {
  args: [{ description: "Entry Lion JSON file to bundle", name: "entry" }],
  description:
    'Resolve top-level ["import", ...] forms into a single self-contained Lion JSON program',
  flags: [
    {
      alias: "o",
      description: "Write bundled JSON to <path> instead of stdout",
      kind: "string",
      name: "out",
      valueName: "path",
    },
    {
      default: false,
      description: "Pretty-print bundled JSON with canonical indentation",
      kind: "boolean",
      name: "pretty",
    },
  ],
  name: "bundle",
  run: async ({ args, flags }) => {
    const entry = args[0] as string;
    const outPath = flags.out as string | undefined;
    const pretty = flags.pretty === true;
    const bundled = await bundleFile(entry);
    const text = pretty
      ? formatLionProgram(bundled.program).trimEnd()
      : JSON.stringify(bundled.program);
    if (outPath !== undefined) {
      await writeFile(outPath, `${text}\n`, "utf8");
      process.stdout.write(
        `${JSON.stringify({ modules: bundled.modules, out: outPath })}\n`
      );
      return;
    }
    process.stdout.write(`${text}\n`);
  },
};
