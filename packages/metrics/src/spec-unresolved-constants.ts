// Generated from specs/metrics/spec-unresolved-constants.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared zero-I/O Lion spec analyzer detecting unresolved SCREAMING_SNAKE_CASE constant identifiers in runtime expressions (such as constants left behind when splitting a helper into a new spec) before Lion silently compiles them into TypeScript string literals.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { extractDottedBaseName, shouldFlagUnresolvedConstant } from "./spec-unresolved-constant-kernel.ts";
import { importLocalBindingName } from "./spec-unused-symbols-kernel.ts";

export interface UnresolvedSpecConstantFinding {
  readonly raw: string;
  readonly symbol: string;
  readonly where: string;
}

const SCREAMING_CONST_RE: RegExp = /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/;

const BUILTIN_SCREAMING_CONSTANTS: ReadonlySet<string> = new Set(["MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "POSITIVE_INFINITY", "NEGATIVE_INFINITY", "SIG_DFL", "SIG_IGN"]);

const addPatternBoundNames = (pat: unknown, scope: Set<string>): void => {
  if ((typeof pat) === "string") {
    {
      scope.add((pat as string));
      return;
    }
  }
  if (Array.isArray(pat)) {
    {
      if (((pat).at(0) === "destr") && ((pat).at(1) !== null) && ((typeof (pat).at(1)) === "object")) {
        for (const entry of Object.entries(((pat).at(1) as Record<string, unknown>))) {
          if ((typeof (entry).at(1)) === "string") {
            scope.add(((entry).at(1) as string));
          } else {
            scope.add(((entry).at(0) as string));
          }
        }
      } else if ((typeof (pat).at(0)) === "string") {
        scope.add(((pat).at(0) as string));
      }
    }
  }
};

const collectModuleConstantScope = (specObj: Record<string, unknown>): Set<string> => {
  const scope = new Set<string>();
  const imports = Array.isArray(specObj.imports) ? (specObj.imports as readonly Record<string, unknown>[]) : ([] as readonly Record<string, unknown>[]);
  for (const imp of imports) {
    {
      if ((typeof imp.default) === "string") {
        scope.add((imp.default as string));
      }
      if ((typeof imp.namespace) === "string") {
        scope.add((imp.namespace as string));
      }
      if (Array.isArray(imp.names)) {
        for (const n of imp.names as readonly unknown[]) {
          if ((typeof n) === "string") {
            {
              const loc = importLocalBindingName((n as string));
              if (loc.length > 0) {
                scope.add(loc);
              }
            }
          }
        }
      }
      if (Array.isArray(imp.typeNames)) {
        for (const tn of imp.typeNames as readonly unknown[]) {
          if ((typeof tn) === "string") {
            {
              const tloc = importLocalBindingName((tn as string));
              if (tloc.length > 0) {
                scope.add(tloc);
              }
            }
          }
        }
      }
    }
  }
  if (Array.isArray(specObj.constants)) {
    for (const c of specObj.constants as readonly Record<string, unknown>[]) {
      if ((typeof c.name) === "string") {
        scope.add((c.name as string));
      }
    }
  }
  if (Array.isArray(specObj.functions)) {
    for (const f of specObj.functions as readonly Record<string, unknown>[]) {
      if ((typeof f.name) === "string") {
        scope.add((f.name as string));
      }
    }
  }
  if (Array.isArray(specObj.classes)) {
    for (const cls of specObj.classes as readonly Record<string, unknown>[]) {
      if ((typeof cls.name) === "string") {
        scope.add((cls.name as string));
      }
    }
  }
  if (Array.isArray(specObj.statements)) {
    for (const st of specObj.statements as readonly unknown[]) {
      if (Array.isArray(st) && (((st).at(0) === "define") || ((st).at(0) === "let") || ((st).at(0) === "const"))) {
        addPatternBoundNames((st).at(1), scope);
      }
    }
  }
  return scope;
};

const walkExprUnresolvedConstants = (node: unknown, scope: ReadonlySet<string>, where: string, hits: UnresolvedSpecConstantFinding[], seen: Set<string>): void => {
  if ((typeof node) === "string") {
    {
      const raw = node as string;
      const base = extractDottedBaseName(raw);
      const isScreaming = SCREAMING_CONST_RE.test(base);
      if (shouldFlagUnresolvedConstant(isScreaming, scope.has(base), BUILTIN_SCREAMING_CONSTANTS.has(base))) {
        {
          const dedupKey = `${where}:${base}`;
          if (!(seen.has(dedupKey))) {
            {
              seen.add(dedupKey);
              hits.push({ raw, "symbol": base, where });
            }
          }
        }
      }
      return;
    }
  }
  if (!(Array.isArray(node))) {
    {
      if ((node !== null) && ((typeof node) === "object")) {
        for (const v of Object.values((node as Record<string, unknown>))) {
          walkExprUnresolvedConstants(v, scope, where, hits, seen);
        }
      }
      return;
    }
  }
  const arr = node as readonly unknown[];
  if (arr.length === 0) {
    return;
  }
  const head = (arr).at(0);
  if ((head === "quote") || (head === "regex") || (head === "global") || (head === "ts/raw") || (head === "ts/type") || (head === "ts/expr") || (head === "ts/stmt") || (head === "null") || (head === "undefined")) {
    return;
  }
  if ((head === "as") || (head === "ts/satisfies") || (head === "ts/call-t") || (head === "ts/inst") || (head === "instanceof") || (head === ".") || (head === "ts/opt-prop") || (head === "ts/prop")) {
    {
      if (arr.length > 1) {
        walkExprUnresolvedConstants((arr).at(1), scope, where, hits, seen);
      }
      return;
    }
  }
  if ((head === ".call") || (head === "ts/opt-mcall") || (head === "ts/mcall-t")) {
    {
      if (arr.length > 1) {
        walkExprUnresolvedConstants((arr).at(1), scope, where, hits, seen);
      }
      const argStart = head === "ts/mcall-t" ? 4 : 3;
      for (let i = argStart; i < arr.length; i += 1) {
        walkExprUnresolvedConstants((arr).at(i), scope, where, hits, seen);
      }
      return;
    }
  }
  if (head === "set-prop!") {
    {
      if (arr.length > 1) {
        walkExprUnresolvedConstants((arr).at(1), scope, where, hits, seen);
      }
      if (arr.length > 3) {
        walkExprUnresolvedConstants((arr).at(3), scope, where, hits, seen);
      }
      return;
    }
  }
  if (head === "object/spread") {
    {
      for (let i = 1; i < arr.length; i += 1) {
        {
          const e = (arr).at(i);
          if (Array.isArray(e) && ((typeof (e).at(0)) === "string")) {
            {
              const tag = (e).at(0) as string;
              if ((tag === "kv") || (tag === "prop") || (tag === "getter")) {
                if (e.length >= 3) {
                  walkExprUnresolvedConstants((e).at(2), scope, where, hits, seen);
                }
              } else if ((tag === "when") || (tag === "unless")) {
                {
                  walkExprUnresolvedConstants((e).at(1), scope, where, hits, seen);
                  if (e.length >= 4) {
                    walkExprUnresolvedConstants((e).at(3), scope, where, hits, seen);
                  }
                }
              } else if (tag === "computed") {
                {
                  walkExprUnresolvedConstants((e).at(1), scope, where, hits, seen);
                  if (e.length >= 3) {
                    walkExprUnresolvedConstants((e).at(2), scope, where, hits, seen);
                  }
                }
              } else if (tag === "...") {
                walkExprUnresolvedConstants((e).at(1), scope, where, hits, seen);
              } else {
                walkExprUnresolvedConstants(e, scope, where, hits, seen);
              }
            }
          } else {
            walkExprUnresolvedConstants(e, scope, where, hits, seen);
          }
        }
      }
      return;
    }
  }
  if ((head === "begin") || (head === "block")) {
    {
      const local = new Set<string>(scope);
      for (let i = 1; i < arr.length; i += 1) {
        {
          const st = (arr).at(i);
          if (Array.isArray(st) && (((st).at(0) === "define") || ((st).at(0) === "let") || ((st).at(0) === "const"))) {
            {
              if (st.length > 2) {
                walkExprUnresolvedConstants((st).at(2), local, where, hits, seen);
              }
              addPatternBoundNames((st).at(1), local);
            }
          } else {
            walkExprUnresolvedConstants(st, local, where, hits, seen);
          }
        }
      }
      return;
    }
  }
  if ((head === "define") || (head === "let") || (head === "const")) {
    {
      if (arr.length > 2) {
        walkExprUnresolvedConstants((arr).at(2), scope, where, hits, seen);
      }
      return;
    }
  }
  if ((head === "lambda") || (head === "ts/async-lambda") || (head === "ts/gen-lambda")) {
    {
      const local = new Set<string>(scope);
      if (Array.isArray((arr).at(1))) {
        for (const p of (arr).at(1) as readonly unknown[]) {
          {
            if (Array.isArray(p) && (p.length >= 3)) {
              walkExprUnresolvedConstants((p).at(2), local, where, hits, seen);
            }
            addPatternBoundNames(p, local);
          }
        }
      }
      const bodyIdx = (arr.length >= 4) && ((typeof (arr).at(2)) === "string") ? 3 : 2;
      if (arr.length > bodyIdx) {
        walkExprUnresolvedConstants((arr).at(bodyIdx), local, where, hits, seen);
      }
      return;
    }
  }
  if ((head === "for-of") || (head === "for-in")) {
    {
      if (arr.length > 2) {
        walkExprUnresolvedConstants((arr).at(2), scope, where, hits, seen);
      }
      const local = new Set<string>(scope);
      addPatternBoundNames((arr).at(1), local);
      for (let i = 3; i < arr.length; i += 1) {
        walkExprUnresolvedConstants((arr).at(i), local, where, hits, seen);
      }
      return;
    }
  }
  if (head === "for-range") {
    {
      const local = new Set<string>(scope);
      addPatternBoundNames((arr).at(1), local);
      for (let i = 2; i < arr.length; i += 1) {
        walkExprUnresolvedConstants((arr).at(i), local, where, hits, seen);
      }
      return;
    }
  }
  if (head === "for") {
    {
      const local = new Set<string>(scope);
      const initSt = (arr).at(1);
      if (Array.isArray(initSt) && (((initSt).at(0) === "let") || ((initSt).at(0) === "define"))) {
        {
          walkExprUnresolvedConstants((initSt).at(2), local, where, hits, seen);
          addPatternBoundNames((initSt).at(1), local);
        }
      } else {
        walkExprUnresolvedConstants(initSt, local, where, hits, seen);
      }
      for (let i = 2; i < arr.length; i += 1) {
        walkExprUnresolvedConstants((arr).at(i), local, where, hits, seen);
      }
      return;
    }
  }
  if (head === "try") {
    {
      if (arr.length > 1) {
        walkExprUnresolvedConstants((arr).at(1), scope, where, hits, seen);
      }
      const local = new Set<string>(scope);
      addPatternBoundNames((arr).at(2), local);
      if (arr.length > 3) {
        walkExprUnresolvedConstants((arr).at(3), local, where, hits, seen);
      }
      if (arr.length > 4) {
        walkExprUnresolvedConstants((arr).at(4), scope, where, hits, seen);
      }
      return;
    }
  }
  if (head === "cond") {
    {
      for (let i = 1; i < arr.length; i += 1) {
        {
          const br = (arr).at(i);
          if (Array.isArray(br)) {
            if ((br).at(0) === "else") {
              walkExprUnresolvedConstants((br).at(1), scope, where, hits, seen);
            } else {
              {
                walkExprUnresolvedConstants((br).at(0), scope, where, hits, seen);
                walkExprUnresolvedConstants((br).at(1), scope, where, hits, seen);
              }
            }
          }
        }
      }
      return;
    }
  }
  if (head === "new") {
    {
      if ((arr.length > 1) && ((typeof (arr).at(1)) !== "string")) {
        walkExprUnresolvedConstants((arr).at(1), scope, where, hits, seen);
      }
      for (let i = 2; i < arr.length; i += 1) {
        walkExprUnresolvedConstants((arr).at(i), scope, where, hits, seen);
      }
      return;
    }
  }
  if (head === "ts/call") {
    {
      for (let i = 1; i < arr.length; i += 1) {
        walkExprUnresolvedConstants((arr).at(i), scope, where, hits, seen);
      }
      return;
    }
  }
  const startIdx = (typeof head) === "string" ? 1 : 0;
  for (let i = startIdx; i < arr.length; i += 1) {
    walkExprUnresolvedConstants((arr).at(i), scope, where, hits, seen);
  }
};

/** Scans a parsed LionModuleSpec and returns every unresolved SCREAMING_SNAKE_CASE constant identifier in runtime expressions that would silently compile as a JS string literal. */
export const findUnresolvedSpecConstants = (spec: unknown): readonly UnresolvedSpecConstantFinding[] => {
  if ((spec === null) || ((typeof spec) !== "object")) {
    return [] as readonly UnresolvedSpecConstantFinding[];
  }
  const specObj = spec as Record<string, unknown>;
  const moduleScope = collectModuleConstantScope(specObj);
  const hits = [] as UnresolvedSpecConstantFinding[];
  const seen = new Set<string>();
  if (Array.isArray(specObj.constants)) {
    for (const c of specObj.constants as readonly Record<string, unknown>[]) {
      walkExprUnresolvedConstants(c.value, moduleScope, `const ${String((c.name ?? "?"))}`, hits, seen);
    }
  }
  if (Array.isArray(specObj.functions)) {
    for (const f of specObj.functions as readonly Record<string, unknown>[]) {
      {
        const fnScope = new Set<string>(moduleScope);
        const fnWhere = `function ${String((f.name ?? "?"))}`;
        if (Array.isArray(f.params)) {
          for (const p of f.params as readonly unknown[]) {
            {
              if (Array.isArray(p) && (p.length >= 3)) {
                walkExprUnresolvedConstants((p).at(2), fnScope, fnWhere, hits, seen);
              }
              addPatternBoundNames(p, fnScope);
            }
          }
        }
        walkExprUnresolvedConstants(f.body, fnScope, fnWhere, hits, seen);
      }
    }
  }
  if (Array.isArray(specObj.classes)) {
    for (const cls of specObj.classes as readonly Record<string, unknown>[]) {
      {
        const clsName = String((cls.name ?? "?"));
        if (Array.isArray(cls.fields)) {
          for (const field of cls.fields as readonly Record<string, unknown>[]) {
            if (field.init !== undefined) {
              walkExprUnresolvedConstants(field.init, moduleScope, `field ${clsName}.${String((field.name ?? "?"))}`, hits, seen);
            }
          }
        }
        if (Array.isArray(cls.methods)) {
          for (const m of cls.methods as readonly Record<string, unknown>[]) {
            {
              const mScope = new Set<string>(moduleScope);
              const mWhere = `method ${clsName}.${String((m.name ?? "?"))}`;
              if (Array.isArray(m.params)) {
                for (const p of m.params as readonly unknown[]) {
                  {
                    if (Array.isArray(p) && (p.length >= 3)) {
                      walkExprUnresolvedConstants((p).at(2), mScope, mWhere, hits, seen);
                    }
                    addPatternBoundNames(p, mScope);
                  }
                }
              }
              walkExprUnresolvedConstants(m.body, mScope, mWhere, hits, seen);
            }
          }
        }
      }
    }
  }
  if (Array.isArray(specObj.statements)) {
    {
      const stScope = new Set<string>(moduleScope);
      for (const st of specObj.statements as readonly unknown[]) {
        walkExprUnresolvedConstants(st, stScope, "statement", hits, seen);
      }
    }
  }
  return hits;
};

/** Formats an actionable error message explaining how to fix an unresolved SCREAMING_SNAKE_CASE constant in a Lion spec. */
export const formatUnresolvedSpecConstantDiagnostic = (finding: UnresolvedSpecConstantFinding): string =>
  `${finding.where}: unresolved constant "${finding.symbol}" is not declared or imported in this spec and would silently compile as a string literal — import/pass it or wrap an intentional literal in ["quote", "${finding.raw}"]`;
