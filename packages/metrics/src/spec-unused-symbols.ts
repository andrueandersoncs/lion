// Generated from specs/metrics/spec-unused-symbols.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared zero-I/O Lion spec analyzer detecting unused imports (plain, aliased, default, type), unused non-exported constants, unused non-exported helper functions, unused non-exported classes, and unused private: types/interfaces across all LionModuleSpec sections including top-level statements, classes, theorems, and compiler-implicit Effect/ownGet references. Used by both extract-ts (`validateSpecAst`) and the modular `spec-unused-symbols` policy invariant.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { collectSpecExprRefs, collectSpecParamListRefs, collectTypeStringIdents } from "./spec-expr-refs.ts";
import { exportLocalBindingName, importLocalBindingName, isPrivateTypeDecl, isSideEffectBindingName, shouldFlagUnusedClass, shouldFlagUnusedConstant, shouldFlagUnusedFunction, shouldFlagUnusedImport, shouldFlagUnusedPrivateType, typeDeclHeaderTail, typeDeclLocalName } from "./spec-unused-symbols-kernel.ts";

export interface SpecUnusedSymbolFinding {
  readonly from?: string;
  readonly kind: "unused-class" | "unused-const" | "unused-function" | "unused-import" | "unused-interface" | "unused-type" | "unused-type-import";
  readonly raw?: string;
  readonly symbol: string;
}

const collectPublicTypeMapRefs = (raw: unknown, out: Set<string>): void => {
  if (!((typeof (raw) === "object" && (raw) !== null && !Array.isArray(raw)))) {
    return;
  }
  for (const entry of Object.entries((raw as Record<string, unknown>))) {
    {
      const key = entry[0] as string;
      if (!(isPrivateTypeDecl(key))) {
        collectTypeStringIdents(typeDeclHeaderTail(key), out);
        collectTypeStringIdents(entry[1], out);
      }
    }
  }
};

const collectPrivateTypeMapDeps = (raw: unknown, privateDeps: Map<string, Set<string>>): void => {
  if (!((typeof (raw) === "object" && (raw) !== null && !Array.isArray(raw)))) {
    return;
  }
  for (const entry of Object.entries((raw as Record<string, unknown>))) {
    {
      const key = entry[0] as string;
      if (isPrivateTypeDecl(key)) {
        {
          const local = typeDeclLocalName(key);
          if ((local).length > 0) {
            {
              const deps = new Set<string>();
              collectTypeStringIdents(typeDeclHeaderTail(key), deps);
              collectTypeStringIdents(entry[1], deps);
              (deps).delete(local);
              mergePrivateDeps(privateDeps, local, deps);
            }
          }
        }
      }
    }
  }
};

const collectFunctionRefs = (fnRec: Record<string, unknown>, out: Set<string>, dynamicTypes: boolean): void => {
  collectTypeStringIdents(fnRec.typeParams, out);
  collectTypeStringIdents(fnRec.returns, out);
  collectSpecParamListRefs(fnRec.params, out, out, dynamicTypes);
  collectSpecExprRefs(fnRec.body, out, out, dynamicTypes);
};

const collectClassRefs = (clsRec: Record<string, unknown>, out: Set<string>, dynamicTypes: boolean): void => {
  collectTypeStringIdents(clsRec.typeParams, out);
  collectTypeStringIdents(clsRec.extends, out);
  collectTypeStringIdents(clsRec.implements, out);
  const fields = clsRec.fields;
  if (Array.isArray(fields)) {
    for (const fld of fields) {
      if (typeof (fld) === "object" && (fld) !== null && !Array.isArray(fld)) {
        {
          const fldRec = fld as Record<string, unknown>;
          collectTypeStringIdents(fldRec.type, out);
          if (Object.hasOwn(fldRec, "init")) {
            collectSpecExprRefs(fldRec.init, out, out, dynamicTypes);
          }
        }
      }
    }
  }
  const methods = clsRec.methods;
  if (Array.isArray(methods)) {
    for (const m of methods) {
      if (typeof (m) === "object" && (m) !== null && !Array.isArray(m)) {
        {
          const mRec = m as Record<string, unknown>;
          collectTypeStringIdents(mRec.typeParams, out);
          collectTypeStringIdents(mRec.returns, out);
          collectSpecParamListRefs(mRec.params, out, out, dynamicTypes);
          collectSpecExprRefs(mRec.body, out, out, dynamicTypes);
        }
      }
    }
  }
};

const collectRootRefs = (rec: Record<string, unknown>, liveRefs: Set<string>, dynamicTypes: boolean): void => {
  collectPublicTypeMapRefs(rec.interfaces, liveRefs);
  collectPublicTypeMapRefs(rec.types, liveRefs);
  const barrel = rec.barrel;
  if (typeof (barrel) === "object" && (barrel) !== null && !Array.isArray(barrel)) {
    {
      const regs = ((barrel as Record<string, unknown>)).registries;
      if (Array.isArray(regs)) {
        for (const reg of regs) {
          if (typeof (reg) === "object" && (reg) !== null && !Array.isArray(reg)) {
            collectTypeStringIdents(((reg as Record<string, unknown>)).type, liveRefs);
          }
        }
      }
    }
  }
  const exportNames = rec.exportNames;
  if (Array.isArray(exportNames)) {
    for (const entry of exportNames) {
      if (typeof (entry) === "string") {
        (liveRefs).add(exportLocalBindingName((entry as string)));
      }
    }
  }
  const fns = rec.functions;
  if (Array.isArray(fns)) {
    for (const fn of fns) {
      if (typeof (fn) === "object" && (fn) !== null && !Array.isArray(fn)) {
        {
          const fnRec = fn as Record<string, unknown>;
          if (fnRec.export !== false) {
            collectFunctionRefs(fnRec, liveRefs, dynamicTypes);
          }
        }
      }
    }
  }
  const classes = rec.classes;
  if (Array.isArray(classes)) {
    for (const cls of classes) {
      if (typeof (cls) === "object" && (cls) !== null && !Array.isArray(cls)) {
        {
          const clsRec = cls as Record<string, unknown>;
          if (clsRec.export !== false) {
            collectClassRefs(clsRec, liveRefs, dynamicTypes);
          }
        }
      }
    }
  }
  const stmts = rec.statements;
  if (Array.isArray(stmts)) {
    for (const st of stmts) {
      collectSpecExprRefs(st, liveRefs, liveRefs, dynamicTypes);
    }
  }
  const theorems = rec.theorems;
  if (Array.isArray(theorems)) {
    for (const thm of theorems) {
      if (typeof (thm) === "object" && (thm) !== null && !Array.isArray(thm)) {
        {
          const thmRec = thm as Record<string, unknown>;
          collectSpecExprRefs(thmRec.goal, liveRefs, liveRefs, dynamicTypes);
          collectSpecExprRefs(thmRec.spec, liveRefs, liveRefs, dynamicTypes);
        }
      }
    }
  }
};

const mergePrivateDeps = (privateDeps: Map<string, Set<string>>, name: string, deps: Set<string>): void => {
  const existing = (privateDeps).get(name);
  if (existing === undefined) {
    (privateDeps).set(name, deps);
  } else {
    for (const d of deps) {
      (existing).add(d);
    }
  }
};

const propagatePrivateLiveness = (constants: unknown, functions: unknown, classes: unknown, interfaces: unknown, types: unknown, liveRefs: Set<string>, dynamicTypes: boolean): void => {
  const privateDeps = new Map<string, Set<string>>();
  if (Array.isArray(constants)) {
    for (const c of constants) {
      if (typeof (c) === "object" && (c) !== null && !Array.isArray(c)) {
        {
          const cRec = c as Record<string, unknown>;
          const name = typeof (cRec.name) === "string" ? (cRec.name as string) : "";
          const isRoot = (cRec.export !== false) || isSideEffectBindingName(name);
          const deps = new Set<string>();
          collectTypeStringIdents(cRec.type, deps);
          if (Object.hasOwn(cRec, "value")) {
            collectSpecExprRefs(cRec.value, deps, deps, dynamicTypes);
          }
          (deps).delete(name);
          if (isRoot) {
            for (const d of deps) {
              (liveRefs).add(d);
            }
          } else {
            mergePrivateDeps(privateDeps, name, deps);
          }
        }
      }
    }
  }
  if (Array.isArray(functions)) {
    for (const fn of functions) {
      if (typeof (fn) === "object" && (fn) !== null && !Array.isArray(fn)) {
        {
          const fnRec = fn as Record<string, unknown>;
          if (fnRec.export === false) {
            {
              const name = typeof (fnRec.name) === "string" ? (fnRec.name as string) : "";
              const deps = new Set<string>();
              collectFunctionRefs(fnRec, deps, dynamicTypes);
              (deps).delete(name);
              mergePrivateDeps(privateDeps, name, deps);
            }
          }
        }
      }
    }
  }
  if (Array.isArray(classes)) {
    for (const cls of classes) {
      if (typeof (cls) === "object" && (cls) !== null && !Array.isArray(cls)) {
        {
          const clsRec = cls as Record<string, unknown>;
          if (clsRec.export === false) {
            {
              const name = typeof (clsRec.name) === "string" ? (clsRec.name as string) : "";
              const deps = new Set<string>();
              collectClassRefs(clsRec, deps, dynamicTypes);
              (deps).delete(name);
              mergePrivateDeps(privateDeps, name, deps);
            }
          }
        }
      }
    }
  }
  collectPrivateTypeMapDeps(interfaces, privateDeps);
  collectPrivateTypeMapDeps(types, privateDeps);
  const expanded = new Set<string>();
  let changed = true;
  while (changed) {
    {
      changed = false;
      for (const entry of [...(privateDeps).entries()]) {
        {
          const symName = entry[0];
          const deps = entry[1];
          if ((liveRefs).has(symName) && !((expanded).has(symName))) {
            {
              (expanded).add(symName);
              for (const d of deps) {
                (liveRefs).add(d);
              }
              changed = true;
            }
          }
        }
      }
    }
  }
};

const compareUnusedFindings = (a: SpecUnusedSymbolFinding, b: SpecUnusedSymbolFinding): number => {
  const kindCmp = a.kind.localeCompare(b.kind);
  if (kindCmp !== 0) {
    return kindCmp;
  }
  const symCmp = a.symbol.localeCompare(b.symbol);
  if (symCmp !== 0) {
    return symCmp;
  }
  return ((a.from ?? "")).localeCompare((b.from ?? ""));
};

/** Scans a parsed LionModuleSpec JSON object for unused imports (default, named, aliased, type), unused non-exported constants, unused non-exported helper functions, unused non-exported classes, and unused private: types/interfaces, accounting for top-level statements, public types, classes, theorems, exportNames, compiler-implicit Effect/ownGet helpers, and _-prefixed side-effect constant bindings. */
export const findUnusedSpecSymbols = (spec: unknown): readonly SpecUnusedSymbolFinding[] => {
  const findings = [] as SpecUnusedSymbolFinding[];
  if (!((typeof (spec) === "object" && (spec) !== null && !Array.isArray(spec)))) {
    return findings;
  }
  const rec = spec as Record<string, unknown>;
  const dynamicTypes = rec.dynamicTypes === true;
  const liveRefs = new Set<string>();
  collectRootRefs(rec, liveRefs, dynamicTypes);
  propagatePrivateLiveness(rec.constants, rec.functions, rec.classes, rec.interfaces, rec.types, liveRefs, dynamicTypes);
  const seen = new Set<string>();
  const pushFinding = (finding: SpecUnusedSymbolFinding) => {
  const key = `${finding.kind}\u0000${finding.symbol}\u0000${finding.from ?? ""}`;
  if (!((seen).has(key))) {
    (seen).add(key);
    (findings).push(finding);
  }
};
  const imports = rec.imports;
  if (Array.isArray(imports)) {
    for (const imp of imports) {
      if (typeof (imp) === "object" && (imp) !== null && !Array.isArray(imp)) {
        {
          const impRec = imp as Record<string, unknown>;
          const from = typeof (impRec.from) === "string" ? (impRec.from as string) : "";
          const defaultName = impRec.defaultName;
          if ((typeof (defaultName) === "string") && shouldFlagUnusedImport((defaultName as string), (liveRefs).has((defaultName as string)))) {
            pushFinding({ from, "kind": "unused-import", "raw": (defaultName as string), "symbol": (defaultName as string) });
          }
          const names = impRec.names;
          if (Array.isArray(names)) {
            for (const rawEntry of names) {
              if (typeof (rawEntry) === "string") {
                {
                  const rawStr = rawEntry as string;
                  const local = importLocalBindingName(rawStr);
                  if (shouldFlagUnusedImport(local, (liveRefs).has(local))) {
                    pushFinding({ from, "kind": (((rawStr).trim()).startsWith("type ") ? "unused-type-import" : "unused-import"), "raw": rawStr, "symbol": local });
                  }
                }
              }
            }
          }
          const typeNames = impRec.typeNames;
          if (Array.isArray(typeNames)) {
            for (const rawType of typeNames) {
              if (typeof (rawType) === "string") {
                {
                  const rawStr = rawType as string;
                  const local = importLocalBindingName(rawStr);
                  if (shouldFlagUnusedImport(local, (liveRefs).has(local))) {
                    pushFinding({ from, "kind": "unused-type-import", "raw": rawStr, "symbol": local });
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  const constants = rec.constants;
  if (Array.isArray(constants)) {
    for (const c of constants) {
      if (typeof (c) === "object" && (c) !== null && !Array.isArray(c)) {
        {
          const cRec = c as Record<string, unknown>;
          const cName = typeof (cRec.name) === "string" ? (cRec.name as string) : "";
          const isExported = cRec.export !== false;
          if (shouldFlagUnusedConstant(cName, isExported, (liveRefs).has(cName))) {
            pushFinding({ "kind": "unused-const", "symbol": cName });
          }
        }
      }
    }
  }
  const functions = rec.functions;
  if (Array.isArray(functions)) {
    for (const fn of functions) {
      if (typeof (fn) === "object" && (fn) !== null && !Array.isArray(fn)) {
        {
          const fnRec = fn as Record<string, unknown>;
          const fnName = typeof (fnRec.name) === "string" ? (fnRec.name as string) : "";
          const isExported = fnRec.export !== false;
          if (shouldFlagUnusedFunction(fnName, isExported, (liveRefs).has(fnName))) {
            pushFinding({ "kind": "unused-function", "symbol": fnName });
          }
        }
      }
    }
  }
  const classes = rec.classes;
  if (Array.isArray(classes)) {
    for (const cls of classes) {
      if (typeof (cls) === "object" && (cls) !== null && !Array.isArray(cls)) {
        {
          const clsRec = cls as Record<string, unknown>;
          const clsName = typeof (clsRec.name) === "string" ? (clsRec.name as string) : "";
          const isExported = clsRec.export !== false;
          if (shouldFlagUnusedClass(clsName, isExported, (liveRefs).has(clsName))) {
            pushFinding({ "kind": "unused-class", "symbol": clsName });
          }
        }
      }
    }
  }
  const interfaces = rec.interfaces;
  if (typeof (interfaces) === "object" && (interfaces) !== null && !Array.isArray(interfaces)) {
    for (const entry of Object.entries((interfaces as Record<string, unknown>))) {
      {
        const rawKey = entry[0] as string;
        const local = typeDeclLocalName(rawKey);
        if (shouldFlagUnusedPrivateType(rawKey, (liveRefs).has(local))) {
          pushFinding({ "kind": "unused-interface", "raw": rawKey, "symbol": local });
        }
      }
    }
  }
  const types = rec.types;
  if (typeof (types) === "object" && (types) !== null && !Array.isArray(types)) {
    for (const entry of Object.entries((types as Record<string, unknown>))) {
      {
        const rawKey = entry[0] as string;
        const local = typeDeclLocalName(rawKey);
        if (shouldFlagUnusedPrivateType(rawKey, (liveRefs).has(local))) {
          pushFinding({ "kind": "unused-type", "raw": rawKey, "symbol": local });
        }
      }
    }
  }
  return findings.sort(compareUnusedFindings);
};

/** Formats a single SpecUnusedSymbolFinding into an actionable diagnostic message shared by extract-ts and the modular policy invariant. */
export const formatUnusedSpecSymbolDiagnostic = (finding: SpecUnusedSymbolFinding): string => {
  if (finding.kind === "unused-const") {
    return `unused non-exported constant "${finding.symbol}" (remove it, export it, or prefix with "_" if intentionally evaluated only for side effects)`;
  }
  if (finding.kind === "unused-function") {
    return `unused non-exported function "${finding.symbol}" (remove it or export it)`;
  }
  if (finding.kind === "unused-class") {
    return `unused non-exported class "${finding.symbol}" (remove it or export it)`;
  }
  if (finding.kind === "unused-interface") {
    return `unused private interface "${finding.symbol}" (remove "${finding.raw ?? `private:${finding.symbol}`}" from interfaces or drop the "private:" prefix to export it)`;
  }
  if (finding.kind === "unused-type") {
    return `unused private type "${finding.symbol}" (remove "${finding.raw ?? `private:${finding.symbol}`}" from types or drop the "private:" prefix to export it)`;
  }
  if (finding.kind === "unused-type-import") {
    return `unused type import "${finding.symbol}" from "${finding.from ?? ""}" (remove it from imports.typeNames)`;
  }
  return `unused import "${finding.symbol}" from "${finding.from ?? ""}" (remove it from imports)`;
};
