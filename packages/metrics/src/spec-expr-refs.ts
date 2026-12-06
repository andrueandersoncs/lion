// Generated from specs/metrics/spec-expr-refs.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single shared zero-I/O Lion spec expression and type reference walker reused across spec-unused-symbols, policy/spec-unused-imports-constants, and policy/spec-unused-private-types to eliminate AST-handling drift. Strictly separates value vs type references (pass the same Set for both when scanning combined scopes), slices generic call heads and method names at `<` via kernel-verified helpers so value/method names never mask unused types or local symbols, and tokenizes ts/raw, ts/type, ts/expr, and ts/stmt payloads uniformly.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { extractDottedRootPrefix, genericTypeArgSuffix, genericValuePrefix, isImplicitEffectOp, isImplicitOwnGetOp } from "./spec-unused-symbols-kernel.ts";

const IDENT_TOKEN_RE: RegExp = /[A-Za-z_$][A-Za-z0-9_$]*/g;

/** Extracts all TypeScript identifier tokens from a type string or array of type strings into `out`. */
export const collectTypeStringIdents = (raw: unknown, out: Set<string>): void => {
  if (typeof (raw) === "string") {
    const matches = ((raw as string)).match(IDENT_TOKEN_RE);
    if ((matches) === null) {
      return;
    }
    for (const tok of matches) {
      (out).add(tok);
    }
    return;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      collectTypeStringIdents(item, out);
    }
  }
};

/** Records a value identifier string and its dotted root prefix (e.g. `Foo` from `Foo.bar`) in `out`. */
export const collectValueIdentRef = (raw: string, out: Set<string>): void => {
  (out).add(raw);
  const root = extractDottedRootPrefix(raw);
  if (root.length > 0) {
    (out).add(root);
  }
};

/** Splits a potentially generic value/callee string (e.g. `ns.invoke<A, B>` or `Map<K, V>`) at `<`, recording only the trimmed value prefix in `valOut` and only the `<...>` type-argument slice in `typeOut`. */
export const collectGenericCalleeRefs = (raw: string, valOut: Set<string>, typeOut: Set<string>): void => {
  const typeSuffix = genericTypeArgSuffix(raw);
  if (typeSuffix.length > 0) {
    const valPrefix = genericValuePrefix(raw);
    if (valPrefix.length > 0) {
      collectValueIdentRef(valPrefix, valOut);
    }
    collectTypeStringIdents(typeSuffix, typeOut);
    return;
  }
  collectValueIdentRef(raw, valOut);
};

/** Walks a Lion spec function/method/lambda parameter list (skipping `destr` entries), collecting parameter type annotations into `typeOut` and default expressions into `(valOut, typeOut)`. */
export const collectSpecParamListRefs = (params: unknown, valOut: Set<string>, typeOut: Set<string>, dynamicTypes = false): void => {
  if (!(Array.isArray(params))) {
    return;
  }
  for (const entry of params) {
    if (Array.isArray(entry) && (entry[0] !== "destr")) {
      {
        if (entry.length >= 2) {
          collectTypeStringIdents(entry[1], typeOut);
        }
        if (entry.length >= 3) {
          collectSpecExprRefs(entry[2], valOut, typeOut, dynamicTypes);
        }
      }
    }
  }
};

const collectSpecObjectSpreadEntries = (entries: readonly unknown[], valOut: Set<string>, typeOut: Set<string>, dynamicTypes: boolean): void => {
  for (const entry of entries) {
    if (Array.isArray(entry) && (entry.length >= 2) && (typeof (entry[0]) === "string")) {
      {
        const tag = entry[0] as string;
        if ((tag === "kv") || (tag === "prop") || (tag === "getter")) {
          if (entry.length >= 3) {
            collectSpecExprRefs(entry[2], valOut, typeOut, dynamicTypes);
          }
          continue;
        }
        if ((tag === "when") || (tag === "unless")) {
          collectSpecExprRefs(entry[1], valOut, typeOut, dynamicTypes);
          if (entry.length >= 4) {
            collectSpecExprRefs(entry[3], valOut, typeOut, dynamicTypes);
          }
          continue;
        }
        if (tag === "computed") {
          collectSpecExprRefs(entry[1], valOut, typeOut, dynamicTypes);
          if (entry.length >= 3) {
            collectSpecExprRefs(entry[2], valOut, typeOut, dynamicTypes);
          }
          continue;
        }
        if (tag === "...") {
          collectSpecExprRefs(entry[1], valOut, typeOut, dynamicTypes);
          continue;
        }
        collectSpecExprRefs(entry, valOut, typeOut, dynamicTypes);
      }
    } else {
      collectSpecExprRefs(entry, valOut, typeOut, dynamicTypes);
    }
  }
};

/** Walks any Lion spec expression AST node, recording value references in `valOut` and type-position references in `typeOut` (pass the same Set for both when analyzing combined value/type scopes). Handles compiler-implicit Effect/ownGet, ts/raw/type/expr/stmt tokenization, sliced generic call heads and method type arguments, object/spread, lambdas, destructuring, loops, try/catch/finally, and property-skipping forms uniformly. */
export const collectSpecExprRefs = (node: unknown, valOut: Set<string>, typeOut: Set<string>, dynamicTypes = false): void => {
  if (typeof (node) === "string") {
    collectValueIdentRef((node as string), valOut);
    return;
  }
  if (Array.isArray(node)) {
    {
      if (node.length === 0) {
        return;
      }
      const head = node[0];
      if ((head === "quote") || (head === "regex")) {
        return;
      }
      if (typeof (head) === "string") {
        {
          const headStr = head as string;
          if (isImplicitEffectOp(headStr)) {
            (valOut).add("Effect");
          }
          if (isImplicitOwnGetOp(headStr, dynamicTypes, node.length)) {
            (valOut).add("ownGet");
          }
          if ((headStr === "ts/raw") || (headStr === "ts/type") || (headStr === "ts/expr") || (headStr === "ts/stmt")) {
            for (let i = 1; i < node.length; i += 1) {
              if (typeof (node[i]) === "string") {
                collectTypeStringIdents(node[i], typeOut);
                if (valOut !== typeOut) {
                  collectTypeStringIdents(node[i], valOut);
                }
              } else {
                collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
              }
            }
            return;
          }
          if ((headStr === "as") || (headStr === "ts/satisfies")) {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            collectTypeStringIdents(node[2], typeOut);
            return;
          }
          if ((headStr === "ts/call-t") || (headStr === "ts/inst")) {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            collectTypeStringIdents(node[2], typeOut);
            for (let i = 3; i < node.length; i += 1) {
              collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if ((headStr === "ts/call") || (headStr === "ts/opt-call") || (headStr === "new") || (headStr === "global")) {
            if (typeof (node[1]) === "string") {
              collectGenericCalleeRefs((node[1] as string), valOut, typeOut);
            } else {
              collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            }
            for (let i = 2; i < node.length; i += 1) {
              collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if ((headStr === "map/new") || (headStr === "set/new") || (headStr === "weakmap/new")) {
            if (node.length >= 2) {
              collectTypeStringIdents(node[1], typeOut);
            }
            for (let i = 2; i < node.length; i += 1) {
              collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if ((headStr === "map/from") || (headStr === "set/from")) {
            if (node.length >= 2) {
              collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            }
            if (node.length >= 3) {
              collectTypeStringIdents(node[2], typeOut);
            }
            return;
          }
          if (headStr === "instanceof") {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            if (typeof (node[2]) === "string") {
              collectGenericCalleeRefs((node[2] as string), valOut, typeOut);
            } else {
              collectSpecExprRefs(node[2], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if ((headStr === ".") || (headStr === "?.")) {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            return;
          }
          if ((headStr === ".call") || (headStr === "ts/opt-mcall")) {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            if (typeof (node[2]) === "string") {
              const mTypeSuffix = genericTypeArgSuffix((node[2] as string));
              if (mTypeSuffix.length > 0) {
                collectTypeStringIdents(mTypeSuffix, typeOut);
              }
            }
            for (let i = 3; i < node.length; i += 1) {
              collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if (headStr === "set-prop!") {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            collectSpecExprRefs(node[3], valOut, typeOut, dynamicTypes);
            return;
          }
          if (headStr === "object/spread") {
            collectSpecObjectSpreadEntries(node.slice(1), valOut, typeOut, dynamicTypes);
            return;
          }
          if (headStr === "let-decl") {
            collectTypeStringIdents(node[2], typeOut);
            return;
          }
          if ((headStr === "define") || (headStr === "let")) {
            collectSpecExprRefs(node[2], valOut, typeOut, dynamicTypes);
            if (node.length >= 4) {
              collectTypeStringIdents(node[3], typeOut);
            }
            return;
          }
          if ((headStr === "define-destr") || (headStr === "let-destr")) {
            collectSpecExprRefs(node[3], valOut, typeOut, dynamicTypes);
            if (node.length >= 5) {
              collectTypeStringIdents(node[4], typeOut);
            }
            return;
          }
          if ((headStr === "lambda") || (headStr === "ts/async-lambda") || (headStr === "ts/fn") || (headStr === "ts/gen")) {
            collectSpecParamListRefs(node[1], valOut, typeOut, dynamicTypes);
            collectSpecExprRefs(node[2], valOut, typeOut, dynamicTypes);
            if (node.length >= 4) {
              collectTypeStringIdents(node[3], typeOut);
            }
            if (node.length >= 6) {
              collectTypeStringIdents(node[5], typeOut);
            }
            return;
          }
          if ((headStr === "for-of") || (headStr === "for-await") || (headStr === "for-range")) {
            for (let i = 2; i < node.length; i += 1) {
              collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if (headStr === "try") {
            collectSpecExprRefs(node[1], valOut, typeOut, dynamicTypes);
            for (let i = 3; i < node.length; i += 1) {
              collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
            }
            return;
          }
          if (!(isImplicitEffectOp(headStr))) {
            collectGenericCalleeRefs(headStr, valOut, typeOut);
          }
          for (let i = 1; i < node.length; i += 1) {
            collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
          }
          return;
        }
      }
      for (let i = 0; i < node.length; i += 1) {
        collectSpecExprRefs(node[i], valOut, typeOut, dynamicTypes);
      }
      return;
    }
  }
  if (typeof (node) === "object" && (node) !== null && !Array.isArray(node)) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectSpecExprRefs(val, valOut, typeOut, dynamicTypes);
    }
  }
};
