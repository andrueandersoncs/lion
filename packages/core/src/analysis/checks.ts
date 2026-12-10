/**
 * Static analysis lint checks for Lion programs (unused bindings, arity, dead branches, shadowing).
 */

import { Effect, Exit, Option } from "effect";
import type {
  SemanticChild,
  SemanticNode,
  StructuralPath,
} from "@/analysis/analyze";
import { callHeadTypoMessage } from "@/errors/evaluation";
import { nearestName } from "@/evaluation/base-forms/primitive";
import { bareSuggestionMaxEdits } from "@/evaluation/edit-distance-kernel";
import { boundNames, type Scope } from "@/evaluation/environment";
import { anonymousRuleHead, unsafeFind, unsafeRuleHead } from "@/logic/compile";
import { factNotDataMessage } from "@/logic/database";
import {
  parseInvariantOptions,
  parseQueryOptions,
  parseQueryOptionsShape,
  parseRelationDeclaration,
} from "@/logic/query-options";
import { isNamespacedName, LogicVariable, relationOf } from "@/logic/terms";
import { SPECIAL_FORM_NAMES } from "@/schemas/evaluation";
import type { LionExpressionType } from "@/schemas/lion-expression";

interface GoalInfo {
  readonly transparent: boolean;
  readonly vars: ReadonlySet<string>;
}

interface FormDiagnosticOptions {
  readonly environment: Readonly<Record<string, unknown>>;
  readonly inAssuming: boolean;
  readonly inScope: boolean;
  readonly relationColumns: ReadonlyMap<string, readonly string[]>;
}

export const partAt = (expression: unknown, path: StructuralPath): unknown =>
  path.reduce(
    (part: unknown, step) =>
      (part as Record<string | number, unknown> | undefined)?.[step],
    expression
  );

const errorOf = <A>(effect: Effect.Effect<A, { readonly message: string }>) =>
  Option.getOrUndefined(Exit.findErrorOption(Effect.runSyncExit(effect)))
    ?.message;

/** Near-miss spelling suggestion for an unbound bare (non-namespaced) call head, checked against special forms and bare names declared in scope. */
export const suggestBareCallHead = (
  name: string,
  scope: Scope
): string | undefined => {
  if (isNamespacedName(name) || name.length < 2) {
    return undefined;
  }
  const maxEdits = bareSuggestionMaxEdits(name.length);
  const candidates = [
    ...SPECIAL_FORM_NAMES,
    ...[...boundNames(scope)].filter(
      (candidate) => !isNamespacedName(candidate)
    ),
  ].filter((candidate) => candidate.length >= 2);
  const nearest = nearestName(name, candidates, maxEdits);
  return nearest === null ? undefined : callHeadTypoMessage(name, nearest);
};

export const childByRole = (node: SemanticNode, role: string) =>
  node.children.find((child) => child.role === role)?.node;

export const nodeBinding = (
  node: SemanticNode | undefined,
  kind: "binding" | "name"
) => (node?.meaning?.kind === kind ? node.meaning.binding : undefined);

export const withWarning = (
  child: SemanticChild,
  warning: string
): SemanticChild => ({ ...child, node: { ...child.node, warning } });

/** Collects declared relation column lists by binding id. */
export const collectRelationColumns = (
  nodes: readonly SemanticNode[],
  expression: LionExpressionType
): ReadonlyMap<string, readonly string[]> => {
  const columns = new Map<string, readonly string[]>();
  for (const node of nodes) {
    if (node.specialForm !== "relation" || node.quoted) {
      continue;
    }
    const binding = nodeBinding(childByRole(node, "binding"), "binding");
    const colsNode = childByRole(node, "columns");
    const cols =
      colsNode === undefined ? undefined : partAt(expression, colsNode.path);
    if (binding?.kind === "relation" && Array.isArray(cols)) {
      columns.set(binding.id, cols as readonly string[]);
    }
  }
  return columns;
};

/** Marks repeated parameter names in a `lambda` parameter list with warnings. */
export const warnDuplicateParams = (
  children: readonly SemanticChild[]
): SemanticChild[] =>
  children.map((child) => {
    if (child.role !== "parameters" || child.node.kind !== "array") {
      return child;
    }
    const seen = new Set<string>();
    const params = child.node.children.map((param) => {
      const target =
        param.node.kind === "array" ? param.node.children[0]?.node : param.node;
      const name = typeof target?.value === "string" ? target.value : undefined;
      if (name === undefined || !seen.has(name)) {
        if (name !== undefined) {
          seen.add(name);
        }
        return param;
      }
      const warning = `Parameter "${name}" is listed more than once; only the last value is bound.`;
      if (param.node.kind === "array" && param.node.children[0] !== undefined) {
        const [first, ...rest] = param.node.children;
        return {
          ...param,
          node: {
            ...param.node,
            children: [withWarning(first, warning), ...rest],
          },
        };
      }
      return withWarning(param, warning);
    });
    return { ...child, node: { ...child.node, children: params } };
  });

/** Marks `cond` branches that follow an unshadowed `else` branch. */
export const warnUnreachableCond = (
  children: readonly SemanticChild[]
): SemanticChild[] => {
  let sawElse = false;
  return children.map((child) => {
    if (child.role !== "branch") {
      return child;
    }
    if (sawElse) {
      return withWarning(
        child,
        'This branch can never be reached: an "else" branch comes first and always matches.'
      );
    }
    if (child.node.children[0]?.node?.meaning?.kind === "keyword") {
      sawElse = true;
    }
    return child;
  });
};

const mergeGoals = (parts: readonly GoalInfo[]): GoalInfo => {
  const vars = new Set<string>();
  let transparent = true;
  for (const part of parts) {
    transparent &&= part.transparent;
    for (const name of part.vars) {
      vars.add(name);
    }
  }
  return { transparent, vars };
};

const listedNames = (node: SemanticNode | undefined): ReadonlySet<string> => {
  const names = new Set<string>();
  if (node === undefined) {
    return names;
  }
  for (const raw of [node, ...node.children.map((c) => c.node)]) {
    const item =
      raw.kind === "array" && raw.children[0] !== undefined
        ? raw.children[0].node
        : raw;
    if (typeof item.value === "string" && item.value.startsWith("?")) {
      names.add(item.value.slice(1));
    }
  }
  return names;
};

const subtractVars = (
  info: GoalInfo,
  bound: ReadonlySet<string>
): GoalInfo => ({
  transparent: info.transparent,
  vars: new Set([...info.vars].filter((name) => !bound.has(name))),
});

const primitiveGoalVars = (node: SemanticNode): GoalInfo => {
  const { meaning } = node;
  if (meaning?.kind === "logic-variable") {
    const name = (node.value as string).slice(1);
    return {
      transparent: true,
      vars: name.startsWith("_") ? new Set() : new Set([name]),
    };
  }
  const opaque =
    meaning?.kind === "unbound" ||
    (meaning?.kind === "name" &&
      (meaning.binding.kind === "define" ||
        meaning.binding.kind === "parameter"));
  return opaque ? OPAQUE_GOAL : EMPTY_GOAL;
};

const scopedGoalVars = (
  node: SemanticNode,
  varRole: "variables" | "variable",
  skipNot: boolean
): GoalInfo => {
  const bound = listedNames(childByRole(node, varRole));
  const inner = childByRole(node, "goal");
  return inner === undefined
    ? EMPTY_GOAL
    : subtractVars(goalVars(inner, skipNot), bound);
};

const callGoalVars = (node: SemanticNode, skipNot: boolean): GoalInfo => {
  const kind = nodeBinding(node.children[0]?.node, "name")?.kind;
  if (kind !== "relation" && kind !== "schema" && kind !== "environment") {
    return OPAQUE_GOAL;
  }
  return mergeGoals(
    node.children.slice(1).map((child) => goalVars(child.node, skipNot))
  );
};

const goalVars = (node: SemanticNode, skipNot: boolean): GoalInfo => {
  if (node.quoted || SKIP_GOAL_FORMS.has(node.specialForm)) {
    return EMPTY_GOAL;
  }
  if (node.kind === "primitive") {
    return primitiveGoalVars(node);
  }
  if (node.kind === "invalid-call" || OPAQUE_GOAL_FORMS.has(node.specialForm)) {
    return OPAQUE_GOAL;
  }
  if ((node.specialForm === "not" || node.specialForm === "!=") && skipNot) {
    const merged = mergeGoals(
      node.children
        .filter((child) => child.role !== "operator")
        .map((child) => goalVars(child.node, true))
    );
    return { transparent: merged.transparent, vars: new Set() };
  }
  if (node.specialForm === "exists" || node.specialForm === "forall") {
    return scopedGoalVars(node, "variables", skipNot);
  }
  if (node.specialForm === "some") {
    return scopedGoalVars(node, "variable", skipNot);
  }
  if (node.kind === "call") {
    return callGoalVars(node, skipNot);
  }
  return mergeGoals(
    node.children
      .filter((child) => child.role !== "operator")
      .map((child) => goalVars(child.node, skipNot))
  );
};

const isRelationCall = (node: SemanticNode) =>
  node.kind === "call" &&
  nodeBinding(node.children[0]?.node, "name")?.kind === "relation";

/** Top-level atom arguments of a rule head (unwrapping `and`). */
const headArgNodes = (node: SemanticNode): SemanticNode[] => {
  if (node.specialForm === "and") {
    return node.children
      .filter((child) => child.role !== "operator")
      .flatMap((child) => headArgNodes(child.node));
  }
  if (node.specialForm === "=" || node.kind === "call") {
    return node.children.slice(1).map((child) => child.node);
  }
  return [node];
};

/** Free logic variables directly used by a rule-head argument or find template. */
const freeTermVars = (
  node: SemanticNode,
  includeAnonymous: boolean
): string[] => {
  if (
    node.quoted ||
    SKIP_FREE_TERM_FORMS.has(node.specialForm) ||
    isRelationCall(node)
  ) {
    return [];
  }
  if (node.meaning?.kind === "logic-variable") {
    const name = (node.value as string).slice(1);
    return includeAnonymous || !name.startsWith("_") ? [name] : [];
  }
  if (node.specialForm === "exists" || node.specialForm === "forall") {
    const bound = listedNames(childByRole(node, "variables"));
    const inner = childByRole(node, "goal");
    return inner === undefined
      ? []
      : freeTermVars(inner, includeAnonymous).filter(
          (name) => !bound.has(name)
        );
  }
  const allowAnon =
    includeAnonymous && node.specialForm !== "=" && node.specialForm !== "in";
  return node.children
    .filter((child) => child.role !== "operator")
    .flatMap((child) => freeTermVars(child.node, allowAnon));
};

const uniqueNames = (names: readonly string[]) => [...new Set(names)];

const relationDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType
): string | undefined => {
  const parts = partAt(expression, node.path) as readonly unknown[];
  const [, name, columns, options] = parts;
  if (typeof name !== "string" || !Array.isArray(columns)) {
    return undefined;
  }
  return errorOf(
    parseRelationDeclaration(name, columns as readonly string[], options)
  );
};

const invariantDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType
): string | undefined => {
  const optionsNode = childByRole(node, "options");
  if (optionsNode === undefined) {
    return undefined;
  }
  return errorOf(parseInvariantOptions(partAt(expression, optionsNode.path)));
};

const queryDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType
): string | undefined => {
  const optionsNode = childByRole(node, "options");
  if (optionsNode === undefined) {
    return undefined;
  }
  const options = partAt(expression, optionsNode.path);
  const goalNode = childByRole(node, "goal");
  const info = goalNode === undefined ? OPAQUE_GOAL : goalVars(goalNode, true);
  return errorOf(
    info.transparent
      ? parseQueryOptions(options, [...info.vars])
      : parseQueryOptionsShape(options)
  );
};

const ruleDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType,
  inAssuming: boolean
): string | undefined => {
  const headNode = childByRole(node, "head");
  if (headNode === undefined) {
    return undefined;
  }
  const headText = JSON.stringify(partAt(expression, headNode.path));
  const invented =
    headNode.specialForm === "exists"
      ? listedNames(childByRole(headNode, "variables"))
      : new Set<string>();
  const innerHead =
    headNode.specialForm === "exists"
      ? childByRole(headNode, "goal")
      : headNode;
  if (innerHead === undefined) {
    return undefined;
  }
  const allHead = uniqueNames(
    headArgNodes(innerHead).flatMap((arg) => freeTermVars(arg, true))
  );
  if (allHead.some((name) => name.startsWith("_"))) {
    return anonymousRuleHead(headText);
  }
  if (inAssuming) {
    return undefined;
  }
  const bodyNodes = node.children
    .filter((child) => child.role === "goal")
    .map((child) => child.node);
  const body = mergeGoals(bodyNodes.map((goal) => goalVars(goal, false)));
  if (!body.transparent) {
    return undefined;
  }
  const missing = allHead.filter(
    (name) => !(invented.has(name) || body.vars.has(name))
  );
  return missing.length === 0
    ? undefined
    : unsafeRuleHead(headText, missing.map((name) => `?${name}`).join(", "));
};

const findDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType,
  inScope: boolean
): string | undefined => {
  if (inScope) {
    return undefined;
  }
  const templateNode = childByRole(node, "template");
  const goalNode = childByRole(node, "goal");
  if (templateNode === undefined || goalNode === undefined) {
    return undefined;
  }
  const goal = goalVars(goalNode, false);
  if (!goal.transparent) {
    return undefined;
  }
  const missing = uniqueNames(freeTermVars(templateNode, false)).filter(
    (name) => !goal.vars.has(name)
  );
  return missing.length === 0
    ? undefined
    : unsafeFind(
        JSON.stringify(partAt(expression, node.path)),
        missing.map((name) => `?${name}`).join(", ")
      );
};

/** Whether a fact argument definitely evaluates to a value holding a logic variable. */
const guaranteedLogicVar = (node: SemanticNode): boolean => {
  if (node.quoted) {
    return false;
  }
  if (node.meaning?.kind === "logic-variable") {
    return true;
  }
  if (node.kind === "record") {
    return node.children.some((child) => guaranteedLogicVar(child.node));
  }
  const callee =
    node.kind === "call"
      ? nodeBinding(node.children[0]?.node, "name")
      : undefined;
  return (
    callee?.kind === "environment" &&
    callee.name === "array/make" &&
    node.children.slice(1).some((child) => guaranteedLogicVar(child.node))
  );
};

const asStaticTerm = (
  node: SemanticNode,
  expression: LionExpressionType
): unknown => {
  if (node.meaning?.kind === "logic-variable") {
    return new LogicVariable((node.value as string).slice(1));
  }
  if (node.kind === "record") {
    return Object.fromEntries(
      node.children.map((child) => [
        child.role,
        asStaticTerm(child.node, expression),
      ])
    );
  }
  if (node.kind === "call" || node.kind === "array") {
    return node.children.map((child) => asStaticTerm(child.node, expression));
  }
  return partAt(expression, node.path);
};

const factDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType,
  inAssuming: boolean,
  relationColumns: ReadonlyMap<string, readonly string[]>,
  environment: Readonly<Record<string, unknown>>
): string | undefined => {
  if (inAssuming) {
    return undefined;
  }
  for (const child of node.children) {
    if (child.role !== "fact" || child.node.kind !== "call") {
      continue;
    }
    const atom = child.node;
    const binding = nodeBinding(atom.children[0]?.node, "name");
    if (binding === undefined) {
      continue;
    }
    const columns =
      binding.kind === "environment"
        ? relationOf(environment[binding.name])?.columns
        : relationColumns.get(binding.id);
    if (columns === undefined) {
      continue;
    }
    const args = atom.children.slice(1);
    for (let at = 0; at < args.length && at < columns.length; at += 1) {
      const arg = args[at]?.node as SemanticNode;
      if (!guaranteedLogicVar(arg)) {
        continue;
      }
      return factNotDataMessage(
        columns[at] as string,
        JSON.stringify(partAt(expression, atom.path)),
        asStaticTerm(arg, expression)
      );
    }
  }
  return undefined;
};

/** Static diagnostic for a special-form node, sharing the runtime's exact messages. */
export const formDiagnostic = (
  node: SemanticNode,
  expression: LionExpressionType,
  options: FormDiagnosticOptions
): string | undefined =>
  node.quoted || node.diagnostic !== undefined || node.specialForm === undefined
    ? undefined
    : FORM_DIAGNOSTICS[node.specialForm]?.(node, expression, options);

const EMPTY_GOAL: GoalInfo = { transparent: true, vars: new Set() };

const OPAQUE_GOAL: GoalInfo = { transparent: false, vars: new Set() };

/** Free logic variables of a goal or term, and whether the subtree is statically transparent (contains no dynamic call/reference that could hide variables). When `skipNot` is true (for `query` output columns), variables that appear only inside `not` are excluded. */
const SKIP_GOAL_FORMS = new Set<string | undefined>([
  "quote",
  "find",
  "lambda",
]);

const OPAQUE_GOAL_FORMS = new Set<string | undefined>(["eval", "delay"]);

const SKIP_FREE_TERM_FORMS = new Set<string | undefined>([
  "quote",
  "some",
  "find",
  "lambda",
  "assuming",
]);

const FORM_DIAGNOSTICS: Readonly<
  Record<
    string,
    (
      node: SemanticNode,
      expression: LionExpressionType,
      options: FormDiagnosticOptions
    ) => string | undefined
  >
> = {
  fact: (node, expression, options) =>
    factDiagnostic(
      node,
      expression,
      options.inAssuming,
      options.relationColumns,
      options.environment
    ),
  find: (node, expression, options) =>
    findDiagnostic(node, expression, options.inScope),
  invariant: invariantDiagnostic,
  query: queryDiagnostic,
  relation: relationDiagnostic,
  rule: (node, expression, options) =>
    ruleDiagnostic(node, expression, options.inAssuming),
};
