/**
 * Shared zero-I/O Lion spec analyzer detecting unresolved SCREAMING_SNAKE_CASE constants, camelCase/PascalCase identifiers, and same-block forward-referenced local variables in runtime expressions before Lion silently compiles them into TypeScript string literals.
 */

import { extractBoundNames, SKIP_SPEC_HEADS } from "./spec-grammar-helpers.ts";
import {
  classifyUnresolvedIdentifier,
  extractDottedBaseName,
  isScreamingConstantName,
  isScreamingConstCharCode,
  shouldFlagUnresolvedConstant,
  shouldFlagUnresolvedIdentifier,
} from "./spec-unresolved-constant-kernel.ts";
import { importLocalBindingName } from "./spec-unused-symbols-kernel.ts";

export interface UnresolvedSpecConstantFinding {
  readonly kind: UnresolvedSpecIdentifierKind;
  readonly raw: string;
  readonly symbol: string;
  readonly where: string;
}

export type UnresolvedSpecIdentifierKind =
  | "constant"
  | "camel_identifier"
  | "pascal_identifier"
  | "forward_local";

const SCREAMING_CONST_RE: RegExp = /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/;

const CAMEL_IDENT_RE: RegExp = /^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/;

const PASCAL_IDENT_RE: RegExp = /^[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*$/;

const PLAIN_IDENT_RE: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const BUILTIN_SCREAMING_CONSTANTS: ReadonlySet<string> = new Set([
  "MAX_SAFE_INTEGER",
  "MIN_SAFE_INTEGER",
  "POSITIVE_INFINITY",
  "NEGATIVE_INFINITY",
  "SIG_DFL",
  "SIG_IGN",
]);

const addPatternBoundNames = (pat: unknown, scope: Set<string>): void => {
  if (
    Array.isArray(pat) &&
    pat.at(0) === "destr" &&
    pat.at(1) !== null &&
    typeof pat.at(1) === "object" &&
    !Array.isArray(pat.at(1))
  ) {
    for (const entry of Object.entries(pat.at(1) as Record<string, unknown>)) {
      if (typeof entry.at(1) === "string") {
        scope.add(entry.at(1) as string);
      } else {
        scope.add(entry.at(0) as string);
      }
    }
    return;
  }
  for (const bn of extractBoundNames(pat)) {
    scope.add(bn);
  }
};

const addLoopBoundNames = (pat: unknown, scope: Set<string>): void => {
  if (
    Array.isArray(pat) &&
    (pat as readonly unknown[]).length > 0 &&
    pat.at(0) !== "destr" &&
    (pat as readonly unknown[]).every((item) => typeof item === "string")
  ) {
    for (const item of pat as readonly string[]) {
      addPatternBoundNames(item, scope);
    }
    return;
  }
  addPatternBoundNames(pat, scope);
};

const addStmtDeclNames = (st: unknown, scope: Set<string>): void => {
  if (!Array.isArray(st) || (st as readonly unknown[]).length < 2) {
    return;
  }
  const arr = st as readonly unknown[];
  const h = arr.at(0);
  if (h === "define" || h === "let" || h === "let-decl" || h === "const") {
    addPatternBoundNames(arr.at(1), scope);
    return;
  }
  if (h === "define-destr" || h === "let-destr") {
    if (Array.isArray(arr.at(2))) {
      for (const item of arr.at(2) as readonly unknown[]) {
        addPatternBoundNames(item, scope);
      }
    } else if (arr.at(1) !== null && typeof arr.at(1) === "object") {
      for (const entry of Object.entries(
        arr.at(1) as Record<string, unknown>
      )) {
        if (typeof entry.at(1) === "string") {
          scope.add(entry.at(1) as string);
        } else {
          scope.add(entry.at(0) as string);
        }
      }
    }
  }
};

const isRecursiveLambdaRhs = (rhs: unknown): boolean => {
  if (!Array.isArray(rhs)) {
    return false;
  }
  const h = (rhs as readonly unknown[]).at(0);
  return (
    h === "lambda" ||
    h === "ts/async-lambda" ||
    h === "ts/fn" ||
    h === "ts/gen" ||
    h === "ts/gen-lambda"
  );
};

const collectModuleConstantScope = (
  specObj: Record<string, unknown>
): Set<string> => {
  const scope = new Set<string>(["this", "arguments"]);
  const imports = Array.isArray(specObj.imports)
    ? (specObj.imports as readonly Record<string, unknown>[])
    : ([] as readonly Record<string, unknown>[]);
  for (const imp of imports) {
    if (
      typeof imp.defaultName === "string" &&
      (imp.defaultName as string).length > 0
    ) {
      scope.add(imp.defaultName as string);
    }
    if (typeof imp.default === "string" && (imp.default as string).length > 0) {
      scope.add(imp.default as string);
    }
    if (
      typeof imp.namespace === "string" &&
      (imp.namespace as string).length > 0
    ) {
      scope.add(imp.namespace as string);
    }
    if (Array.isArray(imp.names)) {
      for (const n of imp.names as readonly unknown[]) {
        if (typeof n === "string") {
          const loc = importLocalBindingName(n as string);
          if (loc.length > 0) {
            scope.add(loc);
          }
        }
      }
    }
    if (Array.isArray(imp.typeNames)) {
      for (const tn of imp.typeNames as readonly unknown[]) {
        if (typeof tn === "string") {
          const tloc = importLocalBindingName(tn as string);
          if (tloc.length > 0) {
            scope.add(tloc);
          }
        }
      }
    }
  }
  if (Array.isArray(specObj.constants)) {
    for (const c of specObj.constants as readonly Record<string, unknown>[]) {
      if (typeof c.name === "string") {
        scope.add(c.name as string);
      }
    }
  }
  if (Array.isArray(specObj.functions)) {
    for (const f of specObj.functions as readonly Record<string, unknown>[]) {
      if (typeof f.name === "string") {
        scope.add(f.name as string);
      }
    }
  }
  if (Array.isArray(specObj.classes)) {
    for (const cls of specObj.classes as readonly Record<string, unknown>[]) {
      if (typeof cls.name === "string") {
        scope.add(cls.name as string);
      }
    }
  }
  return scope;
};

const walkSeqUnresolved = (
  items: readonly unknown[],
  startIdx: number,
  scope: ReadonlySet<string>,
  futureScope: ReadonlySet<string>,
  where: string,
  hits: UnresolvedSpecConstantFinding[],
  seen: Set<string>
): void => {
  const local = new Set<string>(scope);
  for (let i = startIdx; i < items.length; i += 1) {
    const st = items.at(i);
    const nextFuture = new Set<string>(futureScope);
    for (let j = i + 1; j < items.length; j += 1) {
      addStmtDeclNames(items.at(j), nextFuture);
    }
    if (Array.isArray(st)) {
      const stArr = st as readonly unknown[];
      const sh = stArr.at(0);
      if (sh === "define" || sh === "let" || sh === "const") {
        const rhs = stArr.at(2);
        if (isRecursiveLambdaRhs(rhs)) {
          addStmtDeclNames(stArr, local);
          walkExprUnresolvedConstants(
            rhs,
            local,
            nextFuture,
            where,
            hits,
            seen
          );
        } else {
          if (stArr.length > 2) {
            walkExprUnresolvedConstants(
              rhs,
              local,
              nextFuture,
              where,
              hits,
              seen
            );
          }
          addStmtDeclNames(stArr, local);
        }
      } else if (sh === "define-destr" || sh === "let-destr") {
        if (stArr.length > 3) {
          walkExprUnresolvedConstants(
            stArr.at(3),
            local,
            nextFuture,
            where,
            hits,
            seen
          );
        }
        addStmtDeclNames(stArr, local);
      } else if (sh === "let-decl") {
        addStmtDeclNames(stArr, local);
      } else {
        walkExprUnresolvedConstants(
          stArr,
          local,
          nextFuture,
          where,
          hits,
          seen
        );
      }
    } else {
      walkExprUnresolvedConstants(st, local, nextFuture, where, hits, seen);
    }
  }
};

const walkExprUnresolvedConstants = (
  node: unknown,
  scope: ReadonlySet<string>,
  futureScope: ReadonlySet<string>,
  where: string,
  hits: UnresolvedSpecConstantFinding[],
  seen: Set<string>
): void => {
  if (typeof node === "string") {
    const raw = node as string;
    const base = extractDottedBaseName(raw);
    let allScreamingChars =
      isScreamingConstantName(base) && SCREAMING_CONST_RE.test(base);
    if (allScreamingChars) {
      for (let ci = 0; ci < base.length; ci += 1) {
        if (!isScreamingConstCharCode(base.charCodeAt(ci))) {
          allScreamingChars = false;
          break;
        }
      }
    }
    const isScreamingHit = shouldFlagUnresolvedConstant(
      allScreamingChars,
      scope.has(base),
      BUILTIN_SCREAMING_CONSTANTS.has(base)
    );
    const isCamel = CAMEL_IDENT_RE.test(raw);
    const isPascal = PASCAL_IDENT_RE.test(raw);
    const isForwardLocal = PLAIN_IDENT_RE.test(raw) && futureScope.has(raw);
    const rawInScope = scope.has(raw);
    const effectiveInScope = isScreamingHit ? false : rawInScope;
    if (
      shouldFlagUnresolvedIdentifier(
        isScreamingHit,
        isCamel,
        isPascal,
        isForwardLocal,
        effectiveInScope,
        false
      )
    ) {
      const kind = classifyUnresolvedIdentifier(
        isScreamingHit,
        isCamel,
        isPascal,
        isForwardLocal,
        effectiveInScope,
        false
      ) as UnresolvedSpecIdentifierKind;
      const sym = kind === "constant" ? base : raw;
      const dedupKey = `${where}:${kind}:${sym}`;
      if (!seen.has(dedupKey)) {
        seen.add(dedupKey);
        hits.push({ kind, raw, symbol: sym, where });
      }
    }
    return;
  }
  if (!Array.isArray(node)) {
    if (node !== null && typeof node === "object") {
      for (const v of Object.values(node as Record<string, unknown>)) {
        walkExprUnresolvedConstants(v, scope, futureScope, where, hits, seen);
      }
    }
    return;
  }
  const arr = node as readonly unknown[];
  if (arr.length === 0) {
    return;
  }
  const head = arr.at(0);
  if (
    typeof head === "string" &&
    (SKIP_SPEC_HEADS.has(head as string) ||
      head === "quote" ||
      head === "regex" ||
      head === "global" ||
      head === "ts/raw" ||
      head === "ts/type" ||
      head === "ts/expr" ||
      head === "ts/stmt" ||
      head === "null" ||
      head === "undefined" ||
      head === "let-decl" ||
      head === "map/new" ||
      head === "set/new" ||
      head === "weakmap/new" ||
      head === "break" ||
      head === "continue")
  ) {
    return;
  }
  if (
    head === "as" ||
    head === "ts/satisfies" ||
    head === "ts/inst" ||
    head === "instanceof" ||
    head === "." ||
    head === "?." ||
    head === "ts/opt-prop" ||
    head === "ts/prop" ||
    head === "map/from" ||
    head === "set/from"
  ) {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "ts/call-t") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    for (let i = 3; i < arr.length; i += 1) {
      walkExprUnresolvedConstants(
        arr.at(i),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === ".call" || head === "ts/opt-mcall" || head === "ts/mcall-t") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    const argStart = head === "ts/mcall-t" ? 4 : 3;
    for (let i = argStart; i < arr.length; i += 1) {
      walkExprUnresolvedConstants(
        arr.at(i),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "set-prop!") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    if (arr.length > 3) {
      walkExprUnresolvedConstants(
        arr.at(3),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "object/spread") {
    for (let i = 1; i < arr.length; i += 1) {
      const e = arr.at(i);
      if (Array.isArray(e) && typeof e.at(0) === "string") {
        const tag = e.at(0) as string;
        if (tag === "kv" || tag === "prop" || tag === "getter") {
          if (e.length >= 3) {
            walkExprUnresolvedConstants(
              e.at(2),
              scope,
              futureScope,
              where,
              hits,
              seen
            );
          }
        } else if (tag === "when" || tag === "unless") {
          walkExprUnresolvedConstants(
            e.at(1),
            scope,
            futureScope,
            where,
            hits,
            seen
          );
          if (e.length >= 4) {
            walkExprUnresolvedConstants(
              e.at(3),
              scope,
              futureScope,
              where,
              hits,
              seen
            );
          }
        } else if (tag === "computed") {
          walkExprUnresolvedConstants(
            e.at(1),
            scope,
            futureScope,
            where,
            hits,
            seen
          );
          if (e.length >= 3) {
            walkExprUnresolvedConstants(
              e.at(2),
              scope,
              futureScope,
              where,
              hits,
              seen
            );
          }
        } else if (tag === "...") {
          walkExprUnresolvedConstants(
            e.at(1),
            scope,
            futureScope,
            where,
            hits,
            seen
          );
        } else {
          walkExprUnresolvedConstants(e, scope, futureScope, where, hits, seen);
        }
      } else {
        walkExprUnresolvedConstants(e, scope, futureScope, where, hits, seen);
      }
    }
    return;
  }
  if (head === "begin" || head === "block" || head === "effect/gen") {
    walkSeqUnresolved(arr, 1, scope, futureScope, where, hits, seen);
    return;
  }
  if (head === "effect/gen-self") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    walkSeqUnresolved(arr, 2, scope, futureScope, where, hits, seen);
    return;
  }
  if (head === "while") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    walkSeqUnresolved(arr, 2, scope, futureScope, where, hits, seen);
    return;
  }
  if (
    head === "define" ||
    head === "let" ||
    head === "const" ||
    head === "set!"
  ) {
    if (arr.length > 2) {
      walkExprUnresolvedConstants(
        arr.at(2),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "define-destr" || head === "let-destr") {
    if (arr.length > 3) {
      walkExprUnresolvedConstants(
        arr.at(3),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (
    head === "lambda" ||
    head === "ts/async-lambda" ||
    head === "ts/fn" ||
    head === "ts/gen" ||
    head === "ts/gen-lambda"
  ) {
    const local = new Set<string>(scope);
    if (Array.isArray(arr.at(1))) {
      for (const p of arr.at(1) as readonly unknown[]) {
        if (Array.isArray(p) && p.length >= 3 && p.at(0) !== "destr") {
          walkExprUnresolvedConstants(
            p.at(2),
            local,
            futureScope,
            where,
            hits,
            seen
          );
        }
        addPatternBoundNames(p, local);
      }
    }
    const bodyIdx = arr.length >= 4 && typeof arr.at(2) === "string" ? 3 : 2;
    if (arr.length > bodyIdx) {
      walkExprUnresolvedConstants(
        arr.at(bodyIdx),
        local,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "for-of" || head === "for-await" || head === "for-in") {
    if (arr.length > 2) {
      walkExprUnresolvedConstants(
        arr.at(2),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    const local = new Set<string>(scope);
    addLoopBoundNames(arr.at(1), local);
    walkSeqUnresolved(arr, 3, local, futureScope, where, hits, seen);
    return;
  }
  if (head === "for-range") {
    if (arr.length > 2) {
      walkExprUnresolvedConstants(
        arr.at(2),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    if (arr.length > 3) {
      walkExprUnresolvedConstants(
        arr.at(3),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    const local = new Set<string>(scope);
    addLoopBoundNames(arr.at(1), local);
    walkSeqUnresolved(arr, 4, local, futureScope, where, hits, seen);
    return;
  }
  if (head === "for") {
    const local = new Set<string>(scope);
    const initSt = arr.at(1);
    if (
      Array.isArray(initSt) &&
      (initSt.at(0) === "let" || initSt.at(0) === "define")
    ) {
      walkExprUnresolvedConstants(
        initSt.at(2),
        local,
        futureScope,
        where,
        hits,
        seen
      );
      addStmtDeclNames(initSt, local);
    } else {
      walkExprUnresolvedConstants(
        initSt,
        local,
        futureScope,
        where,
        hits,
        seen
      );
    }
    if (arr.length > 2) {
      walkExprUnresolvedConstants(
        arr.at(2),
        local,
        futureScope,
        where,
        hits,
        seen
      );
    }
    if (arr.length > 3) {
      walkExprUnresolvedConstants(
        arr.at(3),
        local,
        futureScope,
        where,
        hits,
        seen
      );
    }
    walkSeqUnresolved(arr, 4, local, futureScope, where, hits, seen);
    return;
  }
  if (head === "try") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    const local = new Set<string>(scope);
    addPatternBoundNames(arr.at(2), local);
    if (arr.length > 3) {
      walkExprUnresolvedConstants(
        arr.at(3),
        local,
        futureScope,
        where,
        hits,
        seen
      );
    }
    if (arr.length > 4) {
      walkExprUnresolvedConstants(
        arr.at(4),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "try-finally") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    if (arr.length > 2) {
      walkExprUnresolvedConstants(
        arr.at(2),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "switch") {
    if (arr.length > 1) {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    for (let i = 2; i < arr.length; i += 1) {
      const cl = arr.at(i);
      if (Array.isArray(cl)) {
        if (cl.at(0) === "case") {
          walkSeqUnresolved(
            cl as readonly unknown[],
            2,
            scope,
            futureScope,
            where,
            hits,
            seen
          );
        } else if (cl.at(0) === "default") {
          walkSeqUnresolved(
            cl as readonly unknown[],
            1,
            scope,
            futureScope,
            where,
            hits,
            seen
          );
        }
      }
    }
    return;
  }
  if (head === "cond") {
    for (let i = 1; i < arr.length; i += 1) {
      const br = arr.at(i);
      if (Array.isArray(br)) {
        const brArr = br as readonly unknown[];
        if (brArr.at(0) !== "else") {
          walkExprUnresolvedConstants(
            brArr.at(0),
            scope,
            futureScope,
            where,
            hits,
            seen
          );
        }
        for (let j = 1; j < brArr.length; j += 1) {
          walkExprUnresolvedConstants(
            brArr.at(j),
            scope,
            futureScope,
            where,
            hits,
            seen
          );
        }
      }
    }
    return;
  }
  if (head === "new") {
    if (arr.length > 1 && typeof arr.at(1) !== "string") {
      walkExprUnresolvedConstants(
        arr.at(1),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    for (let i = 2; i < arr.length; i += 1) {
      walkExprUnresolvedConstants(
        arr.at(i),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  if (head === "ts/call") {
    for (let i = 1; i < arr.length; i += 1) {
      walkExprUnresolvedConstants(
        arr.at(i),
        scope,
        futureScope,
        where,
        hits,
        seen
      );
    }
    return;
  }
  const startIdx = typeof head === "string" ? 1 : 0;
  for (let i = startIdx; i < arr.length; i += 1) {
    walkExprUnresolvedConstants(
      arr.at(i),
      scope,
      futureScope,
      where,
      hits,
      seen
    );
  }
};

/** Scans a parsed LionModuleSpec and returns every unresolved SCREAMING_SNAKE_CASE constant, camelCase/PascalCase identifier, or same-block forward-referenced local variable in runtime expressions that would silently compile as a JS string literal. */
export const findUnresolvedSpecConstants = (
  spec: unknown
): readonly UnresolvedSpecConstantFinding[] => {
  if (spec === null || typeof spec !== "object") {
    return [] as readonly UnresolvedSpecConstantFinding[];
  }
  const specObj = spec as Record<string, unknown>;
  const moduleScope = collectModuleConstantScope(specObj);
  const emptyFuture = new Set<string>();
  const hits = [] as UnresolvedSpecConstantFinding[];
  const seen = new Set<string>();
  if (Array.isArray(specObj.constants)) {
    for (const c of specObj.constants as readonly Record<string, unknown>[]) {
      walkExprUnresolvedConstants(
        c.value,
        moduleScope,
        emptyFuture,
        `const ${String(c.name ?? "?")}`,
        hits,
        seen
      );
    }
  }
  if (Array.isArray(specObj.functions)) {
    for (const f of specObj.functions as readonly Record<string, unknown>[]) {
      const fnScope = new Set<string>(moduleScope);
      if (Array.isArray(f.localNames)) {
        for (const ln of f.localNames as readonly unknown[]) {
          if (typeof ln === "string") {
            fnScope.add(ln as string);
          }
        }
      }
      const fnWhere = `function ${String(f.name ?? "?")}`;
      if (Array.isArray(f.params)) {
        for (const p of f.params as readonly unknown[]) {
          if (Array.isArray(p) && p.length >= 3 && p.at(0) !== "destr") {
            walkExprUnresolvedConstants(
              p.at(2),
              fnScope,
              emptyFuture,
              fnWhere,
              hits,
              seen
            );
          }
          addPatternBoundNames(p, fnScope);
        }
      }
      walkExprUnresolvedConstants(
        f.body,
        fnScope,
        emptyFuture,
        fnWhere,
        hits,
        seen
      );
    }
  }
  if (Array.isArray(specObj.classes)) {
    for (const cls of specObj.classes as readonly Record<string, unknown>[]) {
      const clsName = String(cls.name ?? "?");
      if (Array.isArray(cls.fields)) {
        for (const field of cls.fields as readonly Record<string, unknown>[]) {
          if (field.init !== undefined) {
            walkExprUnresolvedConstants(
              field.init,
              moduleScope,
              emptyFuture,
              `field ${clsName}.${String(field.name ?? "?")}`,
              hits,
              seen
            );
          }
        }
      }
      if (Array.isArray(cls.methods)) {
        for (const m of cls.methods as readonly Record<string, unknown>[]) {
          const mScope = new Set<string>(moduleScope);
          if (Array.isArray(m.localNames)) {
            for (const ln of m.localNames as readonly unknown[]) {
              if (typeof ln === "string") {
                mScope.add(ln as string);
              }
            }
          }
          const mWhere = `method ${clsName}.${String(m.name ?? "?")}`;
          if (Array.isArray(m.params)) {
            for (const p of m.params as readonly unknown[]) {
              if (Array.isArray(p) && p.length >= 3 && p.at(0) !== "destr") {
                walkExprUnresolvedConstants(
                  p.at(2),
                  mScope,
                  emptyFuture,
                  mWhere,
                  hits,
                  seen
                );
              }
              addPatternBoundNames(p, mScope);
            }
          }
          walkExprUnresolvedConstants(
            m.body,
            mScope,
            emptyFuture,
            mWhere,
            hits,
            seen
          );
        }
      }
    }
  }
  if (Array.isArray(specObj.statements)) {
    walkSeqUnresolved(
      specObj.statements as readonly unknown[],
      0,
      moduleScope,
      emptyFuture,
      "statement",
      hits,
      seen
    );
  }
  return hits;
};

/** Formats an actionable error message explaining how to fix an unresolved constant, camelCase/PascalCase identifier, or forward-referenced local variable in a Lion spec. */
export const formatUnresolvedSpecConstantDiagnostic = (
  finding: UnresolvedSpecConstantFinding
): string => {
  if (finding.kind === "forward_local") {
    return `${finding.where}: forward-referenced local "${finding.symbol}" is declared later in an enclosing block and would silently compile as a string literal — declare "${finding.symbol}" before this reference or wrap an intentional literal in ["quote", "${finding.raw}"]`;
  }
  if (finding.kind === "camel_identifier") {
    return `${finding.where}: unresolved identifier "${finding.symbol}" is not declared or imported in this spec and would silently compile as a string literal — fix the typo/import or wrap an intentional literal in ["quote", "${finding.raw}"]`;
  }
  if (finding.kind === "pascal_identifier") {
    return `${finding.where}: unresolved PascalCase identifier "${finding.symbol}" is not declared or imported in this spec and would silently compile as a string literal — import/declare it or wrap an intentional literal in ["quote", "${finding.raw}"]`;
  }
  return `${finding.where}: unresolved constant "${finding.symbol}" is not declared or imported in this spec and would silently compile as a string literal — import/pass it or wrap an intentional literal in ["quote", "${finding.raw}"]`;
};
