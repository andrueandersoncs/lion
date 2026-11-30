/**
 * What each part of a program is, read without running it: its kind, the
 * special form it is, the role each part plays in its form, and what each
 * string means. A string means what the evaluator makes of it, by the same
 * scopes, found by the same functions (`bodyNames`, `definedIn`,
 * `declaredIn`): a name that a scope around it declares, a logic variable,
 * data, or, where it can only have been meant as a name, an error.
 */

import { Effect, Exit, Option } from "effect";
import {
  collectRelationColumns,
  formDiagnostic,
  suggestBareCallHead,
  warnDuplicateParams,
  warnUnreachableCond,
} from "@/analysis/checks";
import {
  countOf,
  MalformedFormError,
  unboundSet,
  whatOf,
  wrongCount,
} from "@/errors/evaluation";
import { nameOrString } from "@/evaluation/base-forms/primitive";
import { declares, type Scope, scopeWith } from "@/evaluation/environment";
import { run } from "@/evaluation/evaluate";
import { bodyNames, declaredIn, definedIn } from "@/evaluation/hoisting";
import { SCHEMA_ARGUMENT } from "@/logic/fit";
import { isLogicVariableName, isNamespacedName } from "@/logic/terms";
import { Exact, type LionNumber, toNearest } from "@/numbers/exact";
import {
  fitsForm,
  isMatchCase,
  isSpecialFormName,
  parameterNames,
  type SpecialFormName,
  USAGE,
} from "@/schemas/evaluation";
import type { LionExpressionType } from "@/schemas/lion-expression";

export type StructuralPath = readonly (number | string)[];

export type SemanticKind =
  | "primitive"
  | "record"
  | "array"
  | "empty-array"
  | "call"
  | "special-form"
  | "invalid-call";

/**
 * What binds a name: a lambda's parameter, a `define` in a lambda's body or
 * at the top of the program, a `relation` or `schema` form, or the host's
 * environment.
 */
export type BindingKind =
  | "parameter"
  | "define"
  | "relation"
  | "schema"
  | "environment";

/** A binding a scope declares. */
export interface SemanticBinding {
  /** The pointers of the strings that bind it; none for the environment's. */
  readonly at: readonly string[];
  /** The same for every string that means this binding. */
  readonly id: string;
  readonly kind: BindingKind;
  readonly name: string;
  /** True for a binding of the run's top scope. */
  readonly top: boolean;
}

/**
 * What a string means where it is written:
 * - `name`: a scope around it declares it, so it evaluates to, or `set!`
 *   changes, that binding;
 * - `binding`: it binds a name, as a parameter, a `define`, a `relation`, or
 *   a `schema` does;
 * - `logic-variable`: a `?name` no scope declares;
 * - `data`: it evaluates to itself, or the form reads it as written;
 * - `unbound`: only a name can stand there, and no scope declares it, so
 *   evaluating it fails: a `module/name` that reads as a misspelled name,
 *   the name a `set!` changes, or the head of a call, which is looked up
 *   where the call runs and fails unless the run has bound it by then, as
 *   code `eval` ran can;
 * - `form`: the name of the special form an array is;
 * - `keyword`: `else` as a condition of `cond`, which always holds.
 */
export type StringMeaning =
  | { readonly kind: "name"; readonly binding: SemanticBinding }
  | { readonly kind: "binding"; readonly binding: SemanticBinding }
  | {
      readonly kind: "logic-variable" | "data" | "unbound" | "form" | "keyword";
    };

export interface SemanticChild {
  readonly node: SemanticNode;
  readonly order: number;
  readonly role: string;
}

export interface SemanticNode {
  readonly children: readonly SemanticChild[];
  /** What fails when the part runs: a malformed form, or a name nothing binds. */
  readonly diagnostic?: string;
  readonly kind: SemanticKind;
  readonly label: string;
  /** What a string means; only strings have one. */
  readonly meaning?: StringMeaning;
  readonly path: StructuralPath;
  readonly pointer: string;
  /** True for a part that is data, never evaluated: inside quote, or read as written. */
  readonly quoted: boolean;
  readonly specialForm?: SpecialFormName;
  readonly value?: boolean | null | number | string;
  /** What is wrong though nothing fails, such as a case no value can reach. */
  readonly warning?: string;
}

type Role = (index: number, length: number, part?: unknown) => string;

const roleByIndex =
  (roles: readonly string[], fallback: string): Role =>
  (index) =>
    roles[index] ?? fallback;

/** What each element of a special form is, by position. */
const ROLES: Record<SpecialFormName, Role> = {
  eval: roleByIndex(["operator", "expression"], "argument"),
  quote: roleByIndex(["operator", "quoted-value"], "quoted-value"),
  delay: roleByIndex(["operator", "expression"], "expression"),
  begin: roleByIndex(["operator"], "sequence-item"),
  define: roleByIndex(["operator", "binding", "value", "options"], "options"),
  "set!": roleByIndex(["operator", "binding", "value"], "value"),
  lambda: roleByIndex(["operator", "parameters", "body", "returns"], "returns"),
  cond: roleByIndex(["operator"], "branch"),
  // A last part that is a pair is a case, and the match has no fallback.
  match: (index, length, part) => {
    if (index < 2) {
      return index === 0 ? "operator" : "subject";
    }
    return index === length - 1 && !isMatchCase(part) ? "fallback" : "pattern";
  },
  relation: roleByIndex(
    ["operator", "binding", "columns", "options"],
    "options"
  ),
  schema: (index) => {
    if (index === 0) {
      return "operator";
    }
    return index % 2 === 1 ? "binding" : "shape";
  },
  rule: roleByIndex(["operator", "head"], "goal"),
  fact: roleByIndex(["operator"], "fact"),
  retract: roleByIndex(["operator"], "fact"),
  query: roleByIndex(["operator", "goal", "options"], "options"),
  find: roleByIndex(["operator", "template", "goal"], "goal"),
  assuming: (index, length) => {
    if (index === 0) {
      return "operator";
    }
    return index === length - 1 ? "expression" : "change";
  },
  exists: roleByIndex(["operator", "variables", "goal"], "goal"),
  some: roleByIndex(["operator", "variable", "goal"], "goal"),
  why: roleByIndex(["operator", "fact"], "fact"),
  was: roleByIndex(["operator", "goal"], "goal"),
  not: roleByIndex(["operator", "goal"], "goal"),
  and: roleByIndex(["operator"], "goal"),
  or: roleByIndex(["operator"], "goal"),
  "=": roleByIndex(["operator", "left", "right"], "right"),
  in: roleByIndex(["operator", "element", "list"], "list"),
  snapshot: roleByIndex(["operator"], "argument"),
  invariant: roleByIndex(["operator", "goal", "options"], "options"),
};

const CALL_ROLE = roleByIndex(["callee"], "argument");

/** The parts of a `cond` case and of a `match` case, by position. */
const CASE_ROLES: Record<string, readonly [string, string]> = {
  branch: ["condition", "result"],
  pattern: ["schema", "function"],
};

/** The parts a form reads as written, never evaluated. */
const WRITTEN = new Set(["quoted-value", "columns", "options"]);

const escapePointerSegment = (segment: number | string) =>
  String(segment).replaceAll("~", "~0").replaceAll("/", "~1");

export const pathToPointer = (path: StructuralPath): string =>
  path.length === 0 ? "" : `/${path.map(escapePointerSegment).join("/")}`;

const primitiveLabel = (value: boolean | null | LionNumber | string) => {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  return String(value);
};

/** A binding as it is found: its sites are added as the program is read. */
interface Binding extends SemanticBinding {
  readonly at: string[];
  kind: BindingKind;
}

/** A scope of the program, with the binding each of its names holds. */
interface Frame extends Scope {
  readonly bindings: Map<string, Binding>;
  readonly parent: Frame | undefined;
}

/**
 * A scope declaring `names`, written at `owner`: the run's top scope, a
 * lambda's body, or a schema's shape.
 */
const frame = (
  names: Iterable<string>,
  kindOf: (name: string) => BindingKind,
  owner: string | undefined,
  parent: Frame | undefined
): Frame => ({
  bindings: new Map(
    [...names].map((name) => [
      name,
      {
        at: [],
        id: `${owner ?? ""}#${name}`,
        kind: kindOf(name),
        name,
        top: owner === undefined,
      },
    ])
  ),
  parent,
});

/** The binding of the nearest scope that declares a name. */
const bindingOf = (scope: Frame | undefined, name: string) => {
  for (let at = scope; at !== undefined; at = at.parent) {
    const binding = at.bindings.get(name);
    if (binding !== undefined) {
      return binding;
    }
  }
  return undefined;
};

/** Where a part is written. */
interface Context {
  /** The context a lambda is written in, for the parts of its own context. */
  readonly around?: Context;
  /** The scope a `define` binds in: the nearest lambda's body, or the top. */
  readonly body: Frame;
  readonly quoted: boolean;
  /** The scopes around the part. */
  readonly scope: Frame;
  /** The run's top scope, where a relation or schema is bound. */
  readonly top: Frame;
}

const DATA: StringMeaning = { kind: "data" };

/**
 * What a string evaluates to in a scope, as `compileReference` reads it:
 * the binding a scope declares, a logic variable, a misspelled name, or
 * itself.
 */
const evaluated = (
  name: string,
  scope: Frame
): readonly [StringMeaning, string?] => {
  const binding = bindingOf(scope, name);
  if (binding !== undefined) {
    return [{ kind: "name", binding }];
  }
  if (isLogicVariableName(name)) {
    return [{ kind: "logic-variable" }];
  }
  const misspelled = isNamespacedName(name)
    ? Option.getOrUndefined(Exit.findErrorOption(nameOrString(scope, name)))
    : undefined;
  return misspelled === undefined
    ? [DATA]
    : [{ kind: "unbound" }, misspelled.message];
};

const stringNode = (
  value: string,
  path: StructuralPath,
  quoted: boolean,
  [meaning, diagnostic]: readonly [StringMeaning, string?]
): SemanticNode => ({
  path,
  pointer: pathToPointer(path),
  quoted,
  kind: "primitive",
  label: primitiveLabel(value),
  value,
  children: [],
  meaning,
  ...(diagnostic === undefined ? {} : { diagnostic }),
});

const arrayNode = (
  expression: readonly LionExpressionType[],
  path: StructuralPath,
  quoted: boolean,
  part: (value: LionExpressionType, order: number) => SemanticChild
): SemanticNode => ({
  path,
  pointer: pathToPointer(path),
  quoted,
  kind: expression.length === 0 ? "empty-array" : "array",
  label:
    expression.length === 0 ? "empty array" : `array · ${expression.length}`,
  children: expression.map(part),
});

/**
 * A string that binds a name: a parameter, or the name of a define, a
 * relation, or a schema. A binding no scope declares, as when the form that
 * makes it is found where the scope's own names were not looked for, binds
 * the name only when it runs: no string written before means it.
 */
const site = (
  name: string,
  path: StructuralPath,
  binding: Binding | undefined,
  kind: BindingKind = "define"
): SemanticNode => {
  const pointer = pathToPointer(path);
  const bound = binding ?? {
    at: [],
    id: pointer,
    kind,
    name,
    top: kind !== "define",
  };
  bound.at.push(pointer);
  return stringNode(name, path, false, [{ kind: "binding", binding: bound }]);
};

/**
 * What the string at the head of a call is, as `compileHead` reads it: a
 * name, never data, so one no scope declares is unbound where it is written.
 */
const headMeaning = (
  name: string,
  context: Context
): readonly [StringMeaning, string?] => {
  const meaning = evaluated(name, context.scope);
  return meaning[0].kind === "data" ? [{ kind: "unbound" }] : meaning;
};

const headNode = (
  value: string,
  path: StructuralPath,
  context: Context
): SemanticNode => {
  const result = headMeaning(value, context);
  const [meaning, diagnostic] = result;
  const warning =
    meaning.kind === "unbound" && diagnostic === undefined
      ? suggestBareCallHead(value, context.scope)
      : undefined;
  return {
    ...stringNode(value, path, false, result),
    ...(warning === undefined ? {} : { warning }),
  };
};
const isPrimitiveExpr = (
  expression: LionExpressionType
): expression is boolean | Exact | null | number =>
  expression === null ||
  typeof expression !== "object" ||
  expression instanceof Exact;

const analyzeRecord = (
  expression: Record<string, LionExpressionType>,
  path: StructuralPath,
  base: {
    readonly path: StructuralPath;
    readonly pointer: string;
    readonly quoted: boolean;
  },
  context: Context
): SemanticNode => {
  const entries = Object.entries(expression);
  return {
    ...base,
    kind: "record",
    label: entries.length === 0 ? "empty record" : `record · ${entries.length}`,
    children: entries.map(([key, value], order) => ({
      role: key,
      order,
      node: analyzeNode(value, [...path, key], context),
    })),
  };
};

const analyzeNode = (
  expression: LionExpressionType,
  path: StructuralPath,
  context: Context
): SemanticNode => {
  const { quoted } = context;
  if (typeof expression === "string") {
    return stringNode(
      expression,
      path,
      quoted,
      quoted ? [DATA] : evaluated(expression, context.scope)
    );
  }
  const base = { path, pointer: pathToPointer(path), quoted };
  if (isPrimitiveExpr(expression)) {
    return {
      ...base,
      kind: "primitive",
      label: primitiveLabel(expression),
      // A node holds a JSON value; an exact number's label is its digits.
      value: expression instanceof Exact ? toNearest(expression) : expression,
      children: [],
    };
  }
  if (!Array.isArray(expression)) {
    return analyzeRecord(
      expression as Record<string, LionExpressionType>,
      path,
      base,
      context
    );
  }
  const head = expression[0];
  if (quoted || expression.length === 0) {
    return arrayNode(expression, path, quoted, (value, order) => ({
      role: "item",
      order,
      node: analyzeNode(value, [...path, order], context),
    }));
  }
  if (!isSpecialFormName(head) || declares(context.scope, head)) {
    return {
      ...base,
      kind: "call",
      label: typeof head === "string" ? head : "call",
      children: expression.map((value, order) => ({
        role: CALL_ROLE(order, expression.length),
        order,
        node:
          order === 0 && typeof value === "string"
            ? headNode(value, [...path, 0], context)
            : analyzeNode(value, [...path, order], context),
      })),
    };
  }
  if (!fitsForm(head, expression)) {
    const error = new MalformedFormError({
      expression,
      form: head,
      usage: USAGE[head],
    });
    return {
      ...base,
      kind: "invalid-call",
      label: `invalid ${head}`,
      specialForm: head,
      diagnostic: error.message,
      children: expression.map((value, order) => ({
        role: order === 0 ? "operator" : "argument",
        order,
        node:
          order === 0
            ? stringNode(head, [...path, order], false, [{ kind: "form" }])
            : analyzeNode(value, [...path, order], context),
      })),
    };
  }
  return formNode(head, expression, path, context);
};

/** A well-formed special form, each part read as the form reads it. */
const formNode = (
  form: SpecialFormName,
  expression: readonly LionExpressionType[],
  path: StructuralPath,
  context: Context
): SemanticNode => ({
  path,
  pointer: pathToPointer(path),
  quoted: false,
  kind: "special-form",
  label: form,
  specialForm: form,
  children: formParts(form, expression, path, context),
});

/**
 * The scope of a lambda's body, as `compileLambda` makes it: its
 * parameters and the names its body defines.
 */
const lambdaContext = (
  [, parameters, body]: readonly LionExpressionType[],
  path: StructuralPath,
  context: Context
): Context => {
  const names = parameterNames(parameters as readonly unknown[]);
  const scope = frame(
    bodyNames(names, body, context.scope),
    (name) => (names.includes(name) ? "parameter" : "define"),
    pathToPointer(path),
    context.scope
  );
  return { ...context, around: context, body: scope, scope };
};

/**
 * The scope of a schema's shape, as `evaluateSchema` makes it: the schemas
 * of its form, inside the scope the form is written in. A shape runs as a
 * lambda of its own, so what it defines it defines for itself.
 */
const shapeContext = (
  form: readonly LionExpressionType[],
  shape: LionExpressionType,
  path: StructuralPath,
  context: Context
): Context => {
  const schemas: Frame = {
    bindings: new Map(
      form.flatMap((name, at) => {
        const binding =
          at % 2 === 1 && typeof name === "string"
            ? context.top.bindings.get(name)
            : undefined;
        return binding === undefined ? [] : [[name as string, binding]];
      })
    ),
    parent: context.scope,
  };
  const scope = frame(
    definedIn(shape, schemas),
    () => "define",
    pathToPointer(path),
    schemas
  );
  return { ...context, body: scope, scope };
};

/** Reads the part at `order` of a well-formed special form. */
const formPart = (
  form: SpecialFormName,
  expression: readonly LionExpressionType[],
  order: number,
  path: StructuralPath,
  context: Context
): SemanticNode => {
  const value = expression[order] as LionExpressionType;
  const at = [...path, order];
  const role = ROLES[form](order, expression.length, value);
  if (role === "operator") {
    return stringNode(value as string, at, false, [{ kind: "form" }]);
  }
  if (WRITTEN.has(role)) {
    return analyzeNode(value, at, { ...context, quoted: true });
  }
  if (role === "binding") {
    return binding(form, value as string, at, context);
  }
  if (role === "parameters" && typeof value === "string") {
    // One name for the list of every argument binds where it stands.
    return site(value, at, context.scope.bindings.get(value));
  }
  if (role === "parameters" || role === "variables") {
    const parameter = (name: string, place: StructuralPath) =>
      site(name, place, context.scope.bindings.get(name));
    return arrayNode(
      value as string[],
      at,
      role === "variables",
      (name, n) => ({
        role: role === "parameters" ? "parameter" : "variable",
        order: n,
        node:
          role === "parameters"
            ? contracted(name, [...at, n], parameter, context.around ?? context)
            : variable(name as string, [...at, n]),
      })
    );
  }
  if (role === "variable") {
    return variable(value as string, at);
  }
  if (role === "branch" || role === "pattern") {
    return casePart(role, value as LionExpressionType[], at, context);
  }
  if (role === "shape") {
    return analyzeNode(value, at, shapeContext(expression, value, at, context));
  }
  if (role === "change") {
    // A change `assuming` makes is read by its first element, `fact` or
    // `retract`, whatever a scope binds that name to.
    const parts = value as LionExpressionType[];
    return formNode(parts[0] as "fact" | "retract", parts, at, context);
  }
  return analyzeNode(value, at, context);
};

/**
 * A lambda's parameter: a name it binds, or a name and the schema of its
 * contract, which is read where the lambda is written.
 */
const contracted = (
  written: LionExpressionType,
  at: StructuralPath,
  parameter: (name: string, place: StructuralPath) => SemanticNode,
  around: Context
): SemanticNode =>
  typeof written === "string"
    ? parameter(written, at)
    : arrayNode(written as LionExpressionType[], at, false, (part, k) => ({
        role: k === 0 ? "parameter" : "contract",
        order: k,
        node:
          k === 0
            ? parameter(part as string, [...at, k])
            : analyzeNode(part, [...at, k], around),
      }));

/** The parts of a well-formed special form, each read as the form reads it. */
const formParts = (
  form: SpecialFormName,
  expression: readonly LionExpressionType[],
  path: StructuralPath,
  context: Context
): SemanticChild[] => {
  const inner =
    form === "lambda" ? lambdaContext(expression, path, context) : context;
  return expression.map((_, order) => ({
    role: ROLES[form](order, expression.length, expression[order]),
    order,
    node: formPart(
      form,
      expression,
      order,
      path,
      order === 0 || (form === "lambda" && order === 3) ? context : inner
    ),
  }));
};

/**
 * The name a `define`, `set!`, `relation`, or `schema` form binds: a define
 * binds in its body, a relation or schema in the run's top scope, and a
 * `set!` changes the nearest binding, or fails when no scope declares one.
 */
const binding = (
  form: SpecialFormName,
  name: string,
  path: StructuralPath,
  context: Context
): SemanticNode => {
  if (form === "set!") {
    const changed = bindingOf(context.scope, name);
    return changed === undefined
      ? stringNode(name, path, false, [
          { kind: "unbound" },
          unboundSet(name).message,
        ])
      : stringNode(name, path, false, [{ kind: "name", binding: changed }]);
  }
  if (form === "define") {
    return site(name, path, context.body.bindings.get(name));
  }
  const kind = form === "schema" ? "schema" : "relation";
  const declared = context.top.bindings.get(name);
  if (declared !== undefined && declared.kind !== "define") {
    declared.kind = kind;
  }
  return site(name, path, declared, kind);
};

/** A variable `exists` or `some` lists, read as written. */
const variable = (name: string, path: StructuralPath) =>
  stringNode(name, path, true, [
    isLogicVariableName(name) ? { kind: "logic-variable" } : DATA,
  ]);

/** A case of `cond` or `match`: two expressions, and `else` for a condition. */
const casePart = (
  role: string,
  parts: readonly LionExpressionType[],
  path: StructuralPath,
  context: Context
) =>
  arrayNode(parts, path, false, (value, order) => {
    const at = [...path, order];
    const isElse =
      role === "branch" &&
      order === 0 &&
      value === "else" &&
      !declares(context.scope, "else");
    return {
      role: CASE_ROLES[role]?.[order] ?? "part",
      order,
      node: isElse
        ? stringNode("else", at, false, [{ kind: "keyword" }])
        : analyzeNode(value, at, context),
    };
  });

/**
 * Reads a program as a run with `environment` reads it: its top scope
 * declares the names the environment binds, the names the program defines
 * at its top, and the relations and schemas it declares, and each lambda's
 * body declares its parameters and what it defines.
 */
export const analyze = (
  expression: LionExpressionType,
  environment: Readonly<Record<string, unknown>> = {}
): SemanticNode => {
  const host = scopeWith(Object.keys(environment), undefined);
  const defined = new Set(definedIn(expression, host));
  const declared = new Set(declaredIn(expression, host));
  const top = frame(
    new Set([...host.bindings.keys(), ...defined, ...declared]),
    (name) => {
      if (defined.has(name)) {
        return "define";
      }
      return declared.has(name) ? "relation" : "environment";
    },
    undefined,
    undefined
  );
  return withCaseWarnings(
    analyzeNode(expression, [], {
      body: top,
      quoted: false,
      scope: top,
      top,
    }),
    expression,
    environment
  );
};

export const flattenAnalysis = (
  root: SemanticNode
): readonly SemanticNode[] => {
  const nodes: SemanticNode[] = [];
  const visit = (node: SemanticNode) => {
    nodes.push(node);
    for (const child of node.children) {
      visit(child.node);
    }
  };
  visit(root);
  return nodes;
};

/** The part of an expression at a path. */
const partAt = (expression: unknown, path: StructuralPath): unknown =>
  path.reduce(
    (part: unknown, step) =>
      (part as Record<string | number, unknown> | undefined)?.[step],
    expression
  );

/**
 * Whether a part has the same value wherever it runs: each name in it is
 * the host's, or bound inside the part itself, as a lambda's parameter is,
 * and it has no logic variable.
 */
const closed = (node: SemanticNode, inside: string): boolean => {
  const { meaning } = node;
  if (meaning?.kind === "logic-variable" || meaning?.kind === "unbound") {
    return false;
  }
  if (
    meaning?.kind === "name" &&
    meaning.binding.kind !== "environment" &&
    !meaning.binding.at.every((at) => at.startsWith(inside))
  ) {
    return false;
  }
  return node.children.every((child) => closed(child.node, inside));
};

/** The most cases of a match whose reach is checked, as pairs are many. */
const MOST_CASES = 12;

/**
 * Whether every value `later` allows fits `earlier`, as `schema/includes?`
 * says it, run on the host's environment; undefined when it cannot say.
 */
const included = (
  later: unknown,
  earlier: unknown,
  environment: Readonly<Record<string, unknown>>
) => {
  const exit = Effect.runSyncExit(
    run(["schema/includes?", later, earlier], environment)
  );
  return Exit.isSuccess(exit) ? exit.value === true : undefined;
};

const includes = (
  later: unknown,
  earlier: unknown,
  environment: Readonly<Record<string, unknown>>
) => included(later, earlier, environment) === true;

/**
 * The schema of the contract of the parameter a match's subject names, when
 * it is one: the second part of the pair that binds it.
 */
const contractOf = (
  subject: SemanticNode | undefined,
  expression: LionExpressionType,
  nodes: ReadonlyMap<string, SemanticNode>
): SemanticNode | undefined => {
  const binding =
    subject?.meaning?.kind === "name" ? subject.meaning.binding : undefined;
  const [site] = binding?.kind === "parameter" ? binding.at : [];
  if (site === undefined || !site.endsWith("/0")) {
    return undefined;
  }
  const pair = site.slice(0, -2);
  const node = nodes.get(`${pair}/1`);
  const written =
    node === undefined ? undefined : partAt(expression, node.path);
  return written === undefined ? undefined : node;
};

/**
 * The warning of a match with no fallback whose subject is a parameter
 * with a contract, when its cases leave out values the contract allows.
 */
const uncovered = (
  node: SemanticNode,
  schemas: readonly unknown[],
  expression: LionExpressionType,
  nodes: ReadonlyMap<string, SemanticNode>,
  environment: Readonly<Record<string, unknown>>
) => {
  if (node.children.some((child) => child.role === "fallback")) {
    return undefined;
  }
  const subject = node.children.find((child) => child.role === "subject");
  const contract = contractOf(subject?.node, expression, nodes);
  if (contract === undefined || !closed(contract, contract.pointer)) {
    return undefined;
  }
  const schema = partAt(expression, contract.path);
  const covered = included(schema, ["schema/anyOf", ...schemas], environment);
  return covered === false
    ? `The cases leave out values "${subject?.node.value}" can have: some value of its contract, ${JSON.stringify(schema)}, fits no case, and the match has no fallback.`
    : undefined;
};

interface StaticArity {
  readonly range: readonly [number, number];
  readonly what?: string;
}

const defineArity = (
  node: SemanticNode,
  mutated: ReadonlySet<string>
): readonly (readonly [string, StaticArity])[] => {
  const nameNode = node.children.find((c) => c.role === "binding")?.node;
  const valueNode = node.children.find((c) => c.role === "value")?.node;
  const params =
    valueNode?.specialForm === "lambda"
      ? valueNode.children.find((c) => c.role === "parameters")?.node
      : undefined;
  return nameNode?.meaning?.kind === "binding" &&
    nameNode.meaning.binding.kind === "define" &&
    nameNode.meaning.binding.at.length === 1 &&
    !mutated.has(nameNode.meaning.binding.id) &&
    (params?.kind === "array" || params?.kind === "empty-array")
    ? [
        [
          nameNode.meaning.binding.id,
          { range: [params.children.length, params.children.length] },
        ],
      ]
    : [];
};

const nodeArities = (
  node: SemanticNode,
  expression: LionExpressionType,
  mutated: ReadonlySet<string>
): readonly (readonly [string, StaticArity])[] => {
  if (node.specialForm === "relation") {
    const nameNode = node.children.find((c) => c.role === "binding")?.node;
    const colsNode = node.children.find((c) => c.role === "columns")?.node;
    const cols =
      colsNode === undefined ? undefined : partAt(expression, colsNode.path);
    return nameNode?.meaning?.kind === "binding" &&
      nameNode.meaning.binding.kind === "relation" &&
      Array.isArray(cols)
      ? [
          [
            nameNode.meaning.binding.id,
            { range: [cols.length, cols.length], what: cols.join(", ") },
          ],
        ]
      : [];
  }
  if (node.specialForm === "schema") {
    return node.children.flatMap((child) =>
      child.role === "binding" &&
      child.node.meaning?.kind === "binding" &&
      child.node.meaning.binding.kind === "schema"
        ? [
            [
              child.node.meaning.binding.id,
              { range: [1, 1], what: SCHEMA_ARGUMENT },
            ] as const,
          ]
        : []
    );
  }
  if (node.specialForm === "define") {
    return defineArity(node, mutated);
  }
  return [];
};

/**
 * Collects the fixed arity of bindings declared in the program: relations
 * (by their columns), schemas (1 argument), and unmutated single-site
 * `define`s whose value is a fixed-parameter lambda.
 */
const collectArities = (
  nodes: readonly SemanticNode[],
  expression: LionExpressionType
): ReadonlyMap<string, StaticArity> => {
  const mutated = new Set(
    nodes.flatMap((node) => {
      if (node.specialForm !== "set!") {
        return [];
      }
      const target = node.children.find((c) => c.role === "binding")?.node;
      return target?.meaning?.kind === "name"
        ? [target.meaning.binding.id]
        : [];
    })
  );
  const found = new Map<string, StaticArity | null>();
  for (const node of nodes) {
    for (const [id, arity] of nodeArities(node, expression, mutated)) {
      const prev = found.get(id);
      if (prev === undefined) {
        found.set(id, arity);
      } else if (
        prev !== null &&
        (prev.range[0] !== arity.range[0] ||
          prev.range[1] !== arity.range[1] ||
          prev.what !== arity.what)
      ) {
        found.set(id, null);
      }
    }
  }
  return new Map(
    [...found].flatMap(([id, arity]) =>
      arity === null ? [] : ([[id, arity]] as const)
    )
  );
};

const checkCount = (
  label: string,
  range: readonly [number, number],
  got: number,
  what?: string
): string | undefined =>
  got < range[0] || got > range[1]
    ? wrongCount(label, range, got, what).message
    : undefined;

/**
 * The arity diagnostic of a call whose callee takes a known number of
 * arguments and whose call gives another number; undefined otherwise.
 */
const arityDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType,
  environment: Readonly<Record<string, unknown>>,
  arities: ReadonlyMap<string, StaticArity>
): string | undefined => {
  if (node.kind !== "call" || node.quoted || node.diagnostic !== undefined) {
    return undefined;
  }
  const callee = node.children[0]?.node;
  const got = node.children.length - 1;
  if (callee?.meaning?.kind === "name") {
    const { binding } = callee.meaning;
    if (binding.kind === "environment") {
      const fn = environment[binding.name];
      const range = countOf(fn);
      return range === undefined
        ? undefined
        : checkCount(JSON.stringify(binding.name), range, got, whatOf(fn));
    }
    const known = arities.get(binding.id);
    return known === undefined
      ? undefined
      : checkCount(JSON.stringify(binding.name), known.range, got, known.what);
  }
  if (callee?.specialForm === "lambda") {
    const params = callee.children.find((c) => c.role === "parameters")?.node;
    if (params?.kind === "array" || params?.kind === "empty-array") {
      const count = params.children.length;
      return checkCount(
        JSON.stringify(partAt(expression, callee.path)),
        [count, count],
        got
      );
    }
  }
  return undefined;
};

/**
 * The match cases no value can reach, each warned of: a case whose schema
 * includes no value an earlier case's schema leaves, as `schema/includes?`
 * decides, so the earlier case takes every value that fits it. Only cases
 * whose schemas have one value wherever the match runs are checked. Also
 * flags calls that pass the wrong number of arguments to a statically known
 * function, relation, schema, or lambda.
 */
const ENCLOSING_SCOPE = new Set([
  "lambda",
  "rule",
  "query",
  "find",
  "invariant",
]);

const withCaseWarnings = (
  root: SemanticNode,
  expression: LionExpressionType,
  environment: Readonly<Record<string, unknown>>
): SemanticNode => {
  const flat = flattenAnalysis(root);
  const nodes = new Map(flat.map((node) => [node.pointer, node] as const));
  const arities = collectArities(flat, expression);
  const relationColumns = collectRelationColumns(flat, expression);
  const warn = (
    node: SemanticNode,
    inScope: boolean,
    inAssuming: boolean
  ): SemanticNode => {
    const nextScope =
      inScope ||
      (node.specialForm !== undefined && ENCLOSING_SCOPE.has(node.specialForm));
    let children = node.children.map((child) => ({
      ...child,
      node: warn(
        child.node,
        nextScope,
        node.specialForm === "assuming" && child.role === "change"
      ),
    }));
    if (node.specialForm === "lambda" && !node.quoted) {
      children = warnDuplicateParams(children);
    } else if (node.specialForm === "cond" && !node.quoted) {
      children = warnUnreachableCond(children);
    }
    const diagnostic =
      arityDiagnostic(node, expression, environment, arities) ??
      formDiagnostic(node, expression, {
        environment,
        inAssuming,
        inScope,
        relationColumns,
      });
    if (node.specialForm !== "match") {
      return {
        ...node,
        children,
        ...(diagnostic === undefined ? {} : { diagnostic }),
      };
    }
    const cases = children.filter(
      (child) => child.role === "pattern" && child.node.children[0]
    );
    const schemaOf = (child: SemanticChild) =>
      child.node.children[0]?.node as SemanticNode;
    const checked =
      cases.length <= MOST_CASES &&
      cases.every((child) => closed(schemaOf(child), schemaOf(child).pointer));
    if (!checked) {
      return { ...node, children };
    }
    const leftOut = uncovered(
      node,
      cases.map((child) => partAt(expression, schemaOf(child).path)),
      expression,
      nodes,
      environment
    );
    const warned = children.map((child) => {
      const at = cases.indexOf(child);
      const later = partAt(expression, schemaOf(child)?.path ?? []);
      const earlier = cases
        .slice(0, Math.max(at, 0))
        .findIndex((each) =>
          includes(later, partAt(expression, schemaOf(each).path), environment)
        );
      return at <= 0 || earlier < 0
        ? child
        : {
            ...child,
            node: {
              ...child.node,
              warning: `This case can never be reached: every value its schema allows fits the schema of case ${earlier + 1}, which comes first.`,
            },
          };
    });
    return {
      ...node,
      children: warned,
      ...(leftOut === undefined ? {} : { warning: leftOut }),
    };
  };
  return warn(root, false, false);
};
