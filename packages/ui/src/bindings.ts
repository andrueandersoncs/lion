/**
 * Pure `ui/*` Lion language bindings for `@lionlang/ui`:
 * - `makeUiBindings`: plain JS constructors returning JSON-serializable `UiNode`s
 * - `makeUiKernelBindings`: `@lionlang/core` `RuntimeVal` host functions for `createKernel({ bindings })`
 */

import {
  err,
  expectData,
  makeHostFn,
  ok,
  type RuntimeVal,
  valFromJson,
  valToJson,
} from "@lionlang/core";
import {
  isPropsRecord,
  isUiNode,
  normalizeChildren,
  UI_KINDS,
  type UiKind,
  type UiNode,
  type UiProps,
} from "./types.ts";

const makeNode = (
  kind: UiKind,
  props: UiProps,
  children: readonly unknown[]
): UiNode => ({ $ui: kind, children: normalizeChildren(children), props });

const element =
  (kind: UiKind) =>
  (...args: readonly unknown[]): UiNode => {
    if (args.length > 0 && isPropsRecord(args[0])) {
      return makeNode(kind, args[0], args.slice(1));
    }
    return makeNode(kind, {}, args);
  };

const whyElement = (...args: readonly unknown[]): UiNode => {
  if (args.length >= 2 && isPropsRecord(args[0])) {
    return makeNode("why", { ...args[0], data: args[1] }, args.slice(2));
  }
  return makeNode("why", { data: args[0] ?? null }, []);
};

const proofElement = (...args: readonly unknown[]): UiNode => {
  if (args.length >= 2 && isPropsRecord(args[0])) {
    return makeNode("proof", { ...args[0], data: args[1] }, args.slice(2));
  }
  return makeNode("proof", { data: args[0] ?? null }, []);
};

export const makeUiBindings = (
  namespace = "ui"
): Record<string, (...args: readonly unknown[]) => unknown> => {
  const bindings: Record<string, (...args: readonly unknown[]) => unknown> = {
    [`${namespace}/node?`]: (value: unknown) => isUiNode(value),
  };
  for (const kind of UI_KINDS) {
    if (kind === "why") {
      bindings[`${namespace}/why`] = whyElement;
    } else if (kind === "proof") {
      bindings[`${namespace}/proof`] = proofElement;
    } else {
      bindings[`${namespace}/${kind}`] = element(kind);
    }
  }
  return bindings;
};

/**
 * Returns `@lionlang/core` `RuntimeVal` host bindings for every `ui/*` constructor
 * and `ui/node?` so any Lion JSON program evaluates natively inside
 * `createKernel({ bindings: makeUiKernelBindings() })`.
 */
export const makeUiKernelBindings = (
  namespace = "ui"
): Record<string, RuntimeVal> => {
  const plain = makeUiBindings(namespace);
  const kernelBindings: Record<string, RuntimeVal> = {};
  for (const [name, fn] of Object.entries(plain)) {
    kernelBindings[name] = makeHostFn(
      name,
      (args) => {
        const jsArgs: unknown[] = [];
        for (const arg of args) {
          const d = expectData(arg, name);
          if (d.tag !== "ok") {
            return d;
          }
          jsArgs.push(valToJson(d.value));
        }
        try {
          return ok(valFromJson(fn(...jsArgs)));
        } catch (e) {
          return err(e instanceof Error ? e.message : String(e));
        }
      },
      "pure"
    );
  }
  return kernelBindings;
};
