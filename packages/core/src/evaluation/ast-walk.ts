/**
 * Shared scope-aware Lion AST walker and immutable AST mapper respecting quote, lambda, begin, define, and let lexical bindings.
 */

import { isPlainObject } from "@/logic/terms";

export interface AstWalkContext {
  readonly bound: ReadonlySet<string>;
  readonly path: readonly (string | number)[];
  readonly quoted: boolean;
}

export interface AstWalkOptions {
  readonly bound?: ReadonlySet<string>;
  readonly trackPath?: boolean;
  readonly trackScope?: boolean;
  readonly visitQuoted?: boolean;
}

interface WalkConfig {
  readonly trackPath: boolean;
  readonly trackScope: boolean;
  readonly visitQuoted: boolean;
}

// biome-ignore lint/suspicious/noConfusingVoidType: visitor callbacks return boolean or omit return
export type AstVisitor = (node: unknown, ctx: AstWalkContext) => boolean | void;

export type AstMapper = (
  node: unknown,
  ctx: AstWalkContext
) => { readonly handled: true; readonly value: unknown } | undefined;

const EMPTY_BOUND: ReadonlySet<string> = new Set<string>();

const EMPTY_PATH: readonly (string | number)[] = [];

/** Whether `node` is a `["quote", ...]` AST array form. */
export const isQuotedAstForm = (node: unknown): boolean =>
  Array.isArray(node) && node.length > 0 && (node.at(0) ?? null) === "quote";

/** Extracts the bound identifier name from a `define` target (`"x"` or `["f", ...]`), or undefined if malformed. */
export const defineTargetName = (target: unknown): string | undefined => {
  if (typeof target === "string") {
    return target;
  }
  if (
    Array.isArray(target) &&
    target.length > 0 &&
    typeof (target.at(0) ?? undefined) === "string"
  ) {
    return target.at(0) ?? undefined;
  }
  return undefined;
};

/** Extracts bound parameter names from a Lion `lambda` parameter list (`"x"`, `["x", "y"]`, or `[["x", Schema], "y"]`). */
export const extractLambdaParamNames = (params: unknown): readonly string[] => {
  if (typeof params === "string") {
    return [params];
  }
  if (!Array.isArray(params)) {
    return [];
  }
  const names: string[] = [];
  for (const param of params) {
    if (typeof param === "string") {
      names.push(param);
    } else if (Array.isArray(param) && typeof param[0] === "string") {
      names.push(param[0]);
    }
  }
  return names;
};

const extendBound = (
  bound: ReadonlySet<string>,
  names: readonly string[]
): ReadonlySet<string> => {
  if (names.length === 0) {
    return bound;
  }
  const next = new Set(bound);
  for (const name of names) {
    next.add(name);
  }
  return next;
};

const childPath = (
  path: readonly (string | number)[],
  segment: string | number,
  trackPath: boolean
): readonly (string | number)[] =>
  trackPath ? [...path, segment] : EMPTY_PATH;

const walkLambdaNode = (
  node: readonly unknown[],
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  visitor: AstVisitor,
  cfg: WalkConfig
): void => {
  const params = node[1];
  if (Array.isArray(params)) {
    for (let i = 0; i < params.length; i += 1) {
      const p = params[i];
      if (Array.isArray(p) && p.length >= 2) {
        walkNode(
          p[1],
          bound,
          childPath(
            childPath(childPath(path, 1, cfg.trackPath), i, cfg.trackPath),
            1,
            cfg.trackPath
          ),
          false,
          visitor,
          cfg
        );
      }
    }
  }
  const bodyBound = extendBound(bound, extractLambdaParamNames(params));
  if (node.length >= 3) {
    walkNode(
      node[2],
      bodyBound,
      childPath(path, 2, cfg.trackPath),
      false,
      visitor,
      cfg
    );
  }
  if (node.length >= 4) {
    walkNode(
      node[3],
      bound,
      childPath(path, 3, cfg.trackPath),
      false,
      visitor,
      cfg
    );
  }
};

const walkBeginNode = (
  node: readonly unknown[],
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  visitor: AstVisitor,
  cfg: WalkConfig
): void => {
  let current = bound;
  for (let i = 1; i < node.length; i += 1) {
    const form = node[i];
    walkNode(
      form,
      current,
      childPath(path, i, cfg.trackPath),
      false,
      visitor,
      cfg
    );
    if (Array.isArray(form) && form[0] === "define" && !current.has("define")) {
      const name = defineTargetName(form[1]);
      if (name !== undefined) {
        current = extendBound(current, [name]);
      }
    }
  }
};

const walkLetNode = (
  node: readonly unknown[],
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  sequential: boolean,
  visitor: AstVisitor,
  cfg: WalkConfig
): void => {
  const bindings = node[1];
  const next = new Set(bound);
  if (Array.isArray(bindings)) {
    for (let i = 0; i < bindings.length; i += 1) {
      const pair = bindings[i];
      if (Array.isArray(pair) && pair.length >= 2) {
        walkNode(
          pair[1],
          sequential ? next : bound,
          childPath(
            childPath(childPath(path, 1, cfg.trackPath), i, cfg.trackPath),
            1,
            cfg.trackPath
          ),
          false,
          visitor,
          cfg
        );
        if (typeof pair[0] === "string") {
          next.add(pair[0]);
        }
      }
    }
  }
  for (let i = 2; i < node.length; i += 1) {
    walkNode(
      node[i],
      next,
      childPath(path, i, cfg.trackPath),
      false,
      visitor,
      cfg
    );
  }
};

const walkDefineNode = (
  node: readonly unknown[],
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  visitor: AstVisitor,
  cfg: WalkConfig
): void => {
  const target = node[1];
  const inner = Array.isArray(target)
    ? extendBound(bound, extractLambdaParamNames(target.slice(1)))
    : bound;
  for (let i = 2; i < node.length; i += 1) {
    walkNode(
      node[i],
      inner,
      childPath(path, i, cfg.trackPath),
      false,
      visitor,
      cfg
    );
  }
};

const walkScopedArray = (
  node: readonly unknown[],
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  visitor: AstVisitor,
  cfg: WalkConfig
): boolean => {
  const head = node[0];
  if (typeof head !== "string" || bound.has(head)) {
    return false;
  }
  if (head === "lambda") {
    walkLambdaNode(node, bound, path, visitor, cfg);
    return true;
  }
  if (head === "begin") {
    walkBeginNode(node, bound, path, visitor, cfg);
    return true;
  }
  if (head === "define") {
    walkDefineNode(node, bound, path, visitor, cfg);
    return true;
  }
  if (head === "let" || head === "let*") {
    walkLetNode(node, bound, path, head === "let*", visitor, cfg);
    return true;
  }
  return false;
};

const isActiveQuote = (
  node: readonly unknown[],
  bound: ReadonlySet<string>,
  quoted: boolean
): boolean => !quoted && node[0] === "quote" && !bound.has("quote");

const walkNode = (
  node: unknown,
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  quoted: boolean,
  visitor: AstVisitor,
  cfg: WalkConfig
): void => {
  if (visitor(node, { bound, path, quoted }) === false) {
    return;
  }
  if (Array.isArray(node)) {
    const isQuote = isActiveQuote(node, bound, quoted);
    if (isQuote && !cfg.visitQuoted) {
      return;
    }
    if (
      cfg.trackScope &&
      !quoted &&
      !isQuote &&
      walkScopedArray(node, bound, path, visitor, cfg)
    ) {
      return;
    }
    const childQuoted = quoted || isQuote;
    for (let i = 0; i < node.length; i += 1) {
      walkNode(
        node[i],
        bound,
        childPath(path, i, cfg.trackPath),
        childQuoted,
        visitor,
        cfg
      );
    }
    return;
  }
  if (isPlainObject(node)) {
    for (const entry of Object.entries(node)) {
      walkNode(
        entry[1],
        bound,
        childPath(path, entry[0], cfg.trackPath),
        quoted,
        visitor,
        cfg
      );
    }
  }
};

/** Walks a Lion JSON AST with quote awareness and optional lexical scope and structural path tracking. Return `false` from `visitor` to skip descending into a node's children. */
export const walkLionAst = (
  root: unknown,
  visitor: AstVisitor,
  options?: AstWalkOptions
): void =>
  walkNode(root, options?.bound ?? EMPTY_BOUND, EMPTY_PATH, false, visitor, {
    trackPath: options?.trackPath === true,
    trackScope: options?.trackScope !== false,
    visitQuoted: options?.visitQuoted === true,
  });

const mapNode = (
  node: unknown,
  bound: ReadonlySet<string>,
  path: readonly (string | number)[],
  quoted: boolean,
  transform: AstMapper,
  cfg: WalkConfig
): unknown => {
  const replaced = transform(node, { bound, path, quoted });
  if (replaced !== undefined) {
    return replaced.value;
  }
  if (Array.isArray(node)) {
    const isQuote = isActiveQuote(node, bound, quoted);
    if (isQuote && !cfg.visitQuoted) {
      return node;
    }
    const childQuoted = quoted || isQuote;
    const out: unknown[] = [];
    for (let i = 0; i < node.length; i += 1) {
      out.push(
        mapNode(
          node[i],
          bound,
          childPath(path, i, cfg.trackPath),
          childQuoted,
          transform,
          cfg
        )
      );
    }
    return out;
  }
  if (isPlainObject(node)) {
    const entries: [string, unknown][] = [];
    for (const pair of Object.entries(node)) {
      entries.push([
        pair[0],
        mapNode(
          pair[1],
          bound,
          childPath(path, pair[0], cfg.trackPath),
          quoted,
          transform,
          cfg
        ),
      ]);
    }
    return Object.fromEntries(entries);
  }
  return node;
};

/** Immutably transforms a Lion JSON AST top-down while skipping `quote` forms by default. */
export const mapLionAst = (
  root: unknown,
  transform: AstMapper,
  options?: AstWalkOptions
): unknown =>
  mapNode(root, options?.bound ?? EMPTY_BOUND, EMPTY_PATH, false, transform, {
    trackPath: options?.trackPath === true,
    trackScope: options?.trackScope !== false,
    visitQuoted: options?.visitQuoted === true,
  });
