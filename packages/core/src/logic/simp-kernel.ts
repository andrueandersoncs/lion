// Generated from specs/simp-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified term-rewriting pattern instantiation and structural path navigation/replacement kernel for proof/simp.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isPatternVar accepts ?x and rejects bare ? or non-? strings (proved: true, proof/valid?: true)
 * - [prove] instantiatePattern substitutes bound variables inside nested arrays and records for all integers (proved: true, proof/valid?: true)
 * - [prove] getAtPath after replaceAtPath reads back the replacement at nested paths for all integers (proved: true, proof/valid?: true)
 * - [prove] replaceAtPath at empty path returns replacement directly for all integers (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

/** Whether a term is a rewrite pattern variable (`?x` with length > 1). */
export const isPatternVar = (value: unknown): value is string =>
  typeof value === "string" &&
  (value as unknown as string).startsWith("?" as unknown as string) &&
  ((value as unknown as string).length as unknown as number) >
    (1 as unknown as number);

/** Substitutes pattern variables in a rewrite template according to `bindings`. */
export const instantiatePattern = (
  template: unknown,
  bindings: Readonly<Record<string, unknown>>
): unknown => {
  if (isPatternVar(template)) {
    if (
      Object.hasOwn(
        bindings as unknown as Record<string, unknown>,
        template as unknown as string
      )
    ) {
      return Object.hasOwn(
        bindings as unknown as Record<string, unknown>,
        template as unknown as string
      )
        ? (bindings as unknown as Record<string, unknown>)[
            template as unknown as string
          ]
        : null;
    }
    return template;
  }
  if (Array.isArray(template)) {
    return (template as unknown as readonly unknown[]).map((item: unknown) =>
      instantiatePattern(item, bindings)
    );
  }
  if (isPlainObject(template)) {
    return (
      Object.keys(
        template as unknown as Record<string, unknown>
      ) as unknown as readonly unknown[]
    ).reduce<unknown>(
      (acc: unknown, k: unknown) => ({
        ...(acc as unknown as Record<string, unknown>),
        [k as unknown as string]: instantiatePattern(
          Object.hasOwn(
            template as unknown as Record<string, unknown>,
            k as unknown as string
          )
            ? (template as unknown as Record<string, unknown>)[
                k as unknown as string
              ]
            : null,
          bindings
        ),
      }),
      {}
    );
  }
  return template;
};

/** Tail-recursive structural path lookup returning `{ found: true, value }` or `{ found: false }`. */
const getAtPathLoop = (
  __init_cur: unknown,
  path: unknown,
  __init_idx: unknown
): { readonly found: boolean; readonly value?: unknown } => {
  let cur = __init_cur;
  let idx = __init_idx;
  while (true) {
    if (
      (idx as unknown as number) >=
      ((path as unknown as readonly unknown[]).length as unknown as number)
    ) {
      return { found: true, value: cur } as unknown as {
        readonly found: boolean;
        readonly value?: unknown;
      };
    }
    const seg =
      (path as unknown as readonly unknown[]).at(idx as unknown as number) ??
      null;
    if (
      typeof seg === "number" &&
      Number.isFinite(seg) &&
      Array.isArray(cur) &&
      (seg as unknown as number) >= (0 as unknown as number) &&
      (seg as unknown as number) <
        ((cur as unknown as readonly unknown[]).length as unknown as number)
    ) {
      const __next_cur =
        (cur as unknown as readonly unknown[]).at(seg as unknown as number) ??
        null;
      const __next_idx = (idx as unknown as number) + (1 as unknown as number);
      cur = __next_cur;
      idx = __next_idx;
      continue;
    }
    if (
      typeof seg === "string" &&
      isPlainObject(cur) &&
      Object.hasOwn(
        cur as unknown as Record<string, unknown>,
        seg as unknown as string
      )
    ) {
      const __next_cur = Object.hasOwn(
        cur as unknown as Record<string, unknown>,
        seg as unknown as string
      )
        ? (cur as unknown as Record<string, unknown>)[seg as unknown as string]
        : null;
      const __next_idx = (idx as unknown as number) + (1 as unknown as number);
      cur = __next_cur;
      idx = __next_idx;
      continue;
    }
    return { found: false } as unknown as {
      readonly found: boolean;
      readonly value?: unknown;
    };
  }
};

/** Reads the subterm at a structural rewrite path (array indices & object keys). */
export const getAtPath = (
  term: unknown,
  path: readonly (number | string)[]
): { readonly found: boolean; readonly value?: unknown } =>
  getAtPathLoop(term, path, 0) as unknown as {
    readonly found: boolean;
    readonly value?: unknown;
  };

/** Recursively replaces the subterm at a dynamic structural rewrite path. */
const replaceAtPathLoop = (
  term: unknown,
  path: unknown,
  replacement: unknown
): unknown => {
  if ((path as unknown as readonly unknown[]).length === 0) {
    return replacement;
  }
  const seg =
    (path as unknown as readonly unknown[]).at(0 as unknown as number) ?? null;
  const rest = (path as unknown as readonly unknown[]).slice(
    1 as unknown as number
  );
  if (
    typeof seg === "number" &&
    Number.isFinite(seg) &&
    Array.isArray(term) &&
    (seg as unknown as number) >= (0 as unknown as number) &&
    (seg as unknown as number) <
      ((term as unknown as readonly unknown[]).length as unknown as number)
  ) {
    return [
      ...((term as unknown as readonly unknown[]).slice(
        0 as unknown as number,
        seg as unknown as number
      ) as unknown as readonly unknown[]),
      ...([
        replaceAtPathLoop(
          (term as unknown as readonly unknown[]).at(
            seg as unknown as number
          ) ?? null,
          rest,
          replacement
        ),
      ] as unknown as readonly unknown[]),
      ...((term as unknown as readonly unknown[]).slice(
        ((seg as unknown as number) +
          (1 as unknown as number)) as unknown as number
      ) as unknown as readonly unknown[]),
    ];
  }
  if (typeof seg === "string" && isPlainObject(term)) {
    return {
      ...(term as unknown as Record<string, unknown>),
      [seg as unknown as string]: replaceAtPathLoop(
        Object.hasOwn(
          term as unknown as Record<string, unknown>,
          seg as unknown as string
        )
          ? (term as unknown as Record<string, unknown>)[
              seg as unknown as string
            ]
          : null,
        rest,
        replacement
      ),
    };
  }
  return term;
};

/** Immutably replaces the subterm at a structural rewrite path. */
export const replaceAtPath = (
  term: unknown,
  path: readonly (number | string)[],
  replacement: unknown
): unknown => replaceAtPathLoop(term, path, replacement);
