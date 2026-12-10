/**
 * Pure static module linker resolving top-level `["import", "<specifier>"]` forms into one self-contained Lion JSON program.
 */

import { pathToPointer, type StructuralPath } from "@/analysis/analyze";
import { Exact } from "@/numbers/exact";
import type { LionExpressionType } from "@/schemas/lion-expression";

export type BundleErrorCode = "cycle" | "malformed" | "missing" | "nested";

/** Structured error raised during static module linking. */
export class BundleError extends Error {
  readonly chain: readonly string[] | undefined;
  readonly code: BundleErrorCode;
  readonly moduleId: string;
  readonly pointer: string;

  constructor(
    code: BundleErrorCode,
    moduleId: string,
    pointer: string,
    message: string,
    chain?: readonly string[]
  ) {
    super(message);
    this.name = "BundleError";
    this.code = code;
    this.moduleId = moduleId;
    this.pointer = pointer;
    this.chain = chain;
  }
}

export interface ModuleResolver {
  readonly load: (
    id: string
  ) => LionExpressionType | Promise<LionExpressionType>;
  readonly resolve: (specifier: string, fromId: string) => string;
}

export interface SyncModuleResolver {
  readonly load: (id: string) => LionExpressionType;
  readonly resolve: (specifier: string, fromId: string) => string;
}

export interface BundleResult {
  readonly modules: readonly string[];
  readonly program: LionExpressionType;
}

const isPlainRecord = (
  value: unknown
): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Exact);

const isImportForm = (value: readonly unknown[]): boolean =>
  value[0] === "import";

const isBeginForm = (value: readonly unknown[]): boolean =>
  value[0] === "begin";

const parseImportSpecifier = (
  form: readonly unknown[],
  moduleId: string,
  pointer: string
): string => {
  if (
    form.length !== 2 ||
    typeof form[1] !== "string" ||
    form[1].length === 0
  ) {
    throw new BundleError(
      "malformed",
      moduleId,
      pointer,
      `${moduleId} at ${pointer || "/"}: import takes a single non-empty string path, as in ["import", "./rules.lion.json"].`
    );
  }
  return form[1];
};

const validateNestedImports = (
  expr: unknown,
  moduleId: string,
  path: StructuralPath,
  allowTopLevel: boolean
): void => {
  if (!Array.isArray(expr)) {
    if (isPlainRecord(expr)) {
      for (const [key, val] of Object.entries(expr)) {
        validateNestedImports(val, moduleId, [...path, key], false);
      }
    }
    return;
  }
  if (expr[0] === "quote") {
    return;
  }
  if (isImportForm(expr)) {
    const pointer = pathToPointer(path);
    if (!allowTopLevel) {
      throw new BundleError(
        "nested",
        moduleId,
        pointer,
        `${moduleId} at ${pointer || "/"}: ["import", ...] is only allowed at the top level of a program or top-level begin.`
      );
    }
    parseImportSpecifier(expr, moduleId, pointer);
    return;
  }
  if (allowTopLevel && isBeginForm(expr)) {
    for (let i = 1; i < expr.length; i += 1) {
      validateNestedImports(expr[i], moduleId, [...path, i], true);
    }
    return;
  }
  for (let i = 0; i < expr.length; i += 1) {
    validateNestedImports(expr[i], moduleId, [...path, i], false);
  }
};

/** Returns true if a top-level expression or top-level `begin` contains any `["import", ...]` form. */
export const hasTopLevelImports = (program: unknown): boolean => {
  if (!Array.isArray(program) || program[0] === "quote") {
    return false;
  }
  if (isImportForm(program)) {
    return true;
  }
  if (isBeginForm(program)) {
    for (let i = 1; i < program.length; i += 1) {
      if (hasTopLevelImports(program[i])) {
        return true;
      }
    }
  }
  return false;
};

const collectTopLevelForms = (
  expr: LionExpressionType,
  basePath: StructuralPath,
  out: { readonly form: LionExpressionType; readonly path: StructuralPath }[]
): void => {
  if (Array.isArray(expr) && isBeginForm(expr)) {
    for (let i = 1; i < expr.length; i += 1) {
      collectTopLevelForms(
        expr[i] as LionExpressionType,
        [...basePath, i],
        out
      );
    }
    return;
  }
  out.push({ form: expr, path: basePath });
};

const loadModuleError = (
  err: unknown,
  targetId: string,
  pointer: string
): BundleError => {
  if (err instanceof BundleError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new BundleError(
    "missing",
    targetId,
    pointer,
    `Failed to load module "${targetId}" referenced at ${pointer || "/"}: ${msg}`
  );
};

const cycleError = (
  targetId: string,
  fromId: string,
  pointer: string,
  visiting: readonly string[]
): BundleError => {
  const start = visiting.indexOf(targetId);
  const chain = [...visiting.slice(Math.max(0, start)), targetId];
  return new BundleError(
    "cycle",
    fromId,
    pointer,
    `Circular import detected at ${pointer || "/"}: ${chain.join(" -> ")}`,
    chain
  );
};

const finalizeBundle = (
  forms: readonly LionExpressionType[],
  modules: readonly string[]
): BundleResult => ({
  modules,
  program:
    forms.length === 1 && forms[0] !== undefined
      ? forms[0]
      : (["begin", ...forms] as LionExpressionType),
});

/** Asynchronously resolves all top-level `["import", ...]` forms from `entryId` into one self-contained Lion program. */
export const bundleProgram = async (
  entryId: string,
  resolver: ModuleResolver
): Promise<BundleResult> => {
  const visiting: string[] = [];
  const visited = new Set<string>();
  const modules: string[] = [];
  const forms: LionExpressionType[] = [];

  const visit = async (
    moduleId: string,
    fromPointer: string
  ): Promise<void> => {
    if (visited.has(moduleId)) {
      return;
    }
    if (visiting.includes(moduleId)) {
      throw cycleError(moduleId, moduleId, fromPointer, visiting);
    }
    let loaded: LionExpressionType;
    try {
      loaded = await resolver.load(moduleId);
    } catch (err) {
      throw loadModuleError(err, moduleId, fromPointer);
    }
    validateNestedImports(loaded, moduleId, [], true);
    visiting.push(moduleId);
    const items: {
      readonly form: LionExpressionType;
      readonly path: StructuralPath;
    }[] = [];
    collectTopLevelForms(loaded, [], items);
    for (const item of items) {
      if (Array.isArray(item.form) && isImportForm(item.form)) {
        const ptr = pathToPointer(item.path);
        const specifier = parseImportSpecifier(item.form, moduleId, ptr);
        const nextId = resolver.resolve(specifier, moduleId);
        if (visiting.includes(nextId)) {
          throw cycleError(nextId, moduleId, ptr, visiting);
        }
        await visit(nextId, ptr);
      } else {
        forms.push(item.form);
      }
    }
    visiting.pop();
    visited.add(moduleId);
    modules.push(moduleId);
  };

  await visit(entryId, "");
  return finalizeBundle(forms, modules);
};

/** Synchronously resolves all top-level `["import", ...]` forms from `entryId` into one self-contained Lion program. */
export const bundleProgramSync = (
  entryId: string,
  resolver: SyncModuleResolver
): BundleResult => {
  const visiting: string[] = [];
  const visited = new Set<string>();
  const modules: string[] = [];
  const forms: LionExpressionType[] = [];

  const visit = (moduleId: string, fromPointer: string): void => {
    if (visited.has(moduleId)) {
      return;
    }
    if (visiting.includes(moduleId)) {
      throw cycleError(moduleId, moduleId, fromPointer, visiting);
    }
    let loaded: LionExpressionType;
    try {
      loaded = resolver.load(moduleId);
    } catch (err) {
      throw loadModuleError(err, moduleId, fromPointer);
    }
    validateNestedImports(loaded, moduleId, [], true);
    visiting.push(moduleId);
    const items: {
      readonly form: LionExpressionType;
      readonly path: StructuralPath;
    }[] = [];
    collectTopLevelForms(loaded, [], items);
    for (const item of items) {
      if (Array.isArray(item.form) && isImportForm(item.form)) {
        const ptr = pathToPointer(item.path);
        const specifier = parseImportSpecifier(item.form, moduleId, ptr);
        const nextId = resolver.resolve(specifier, moduleId);
        if (visiting.includes(nextId)) {
          throw cycleError(nextId, moduleId, ptr, visiting);
        }
        visit(nextId, ptr);
      } else {
        forms.push(item.form);
      }
    }
    visiting.pop();
    visited.add(moduleId);
    modules.push(moduleId);
  };

  visit(entryId, "");
  return finalizeBundle(forms, modules);
};
