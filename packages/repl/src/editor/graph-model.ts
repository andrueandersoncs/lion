/**
 * Pure semantic graph presentation, port layout, folding, and keyboard navigation model for @lionlang/repl.
 */

import type { SemanticBinding } from "@lionlang/core/analysis/analyze";
import type { SpecialFormName } from "@lionlang/core/schemas/evaluation";
import type { IndexedSemanticNode } from "./types";

export interface GraphPort {
  readonly handleId: string;
  readonly label: string;
  readonly title: string;
}

export interface GraphNodePresentation {
  readonly description: string;
  readonly detail: string;
  readonly mark: GraphNodeMark;
}

export type GraphNodeMark =
  | SpecialFormName
  | "array"
  | "boolean"
  | "null"
  | "number"
  | "record"
  | "reference"
  | "string"
  | "syntax"
  | "variable";

export type GraphNodeColorKey = GraphNodeMark | "call" | "invalid";

export type EditableLiteralKind = "boolean" | "number" | "string";

export type GraphKeyboardCommand =
  | "add"
  | "delete"
  | "edit"
  | "earlier"
  | "later"
  | "quote"
  | "unfold";

export const GRAPH_NODE_WIDTH = 240;

export const GRAPH_NODE_HEIGHT = 96;

export const GRAPH_NODE_LAYOUT_HEIGHT = 138;

export const GRAPH_PORT_PITCH = 24;

export const MAX_VISIBLE_GRAPH_NODES = 300;

export const SOURCE_HANDLE_PREFIX = "source:";

export const TARGET_HANDLE_PREFIX = "target:";

export const CHILD_CONTAINER_KINDS: Readonly<
  Partial<Record<IndexedSemanticNode["kind"], true>>
> = {
  array: true,
  call: true,
  "empty-array": true,
  record: true,
  "special-form": true,
};

export const ORDERED_CHILD_CONTAINER_KINDS: Readonly<
  Partial<Record<IndexedSemanticNode["kind"], true>>
> = { array: true, call: true, "empty-array": true, "special-form": true };

const NON_EXPRESSION_ROLES: Readonly<Record<string, true>> = {
  branch: true,
  change: true,
  parameters: true,
  pattern: true,
  variables: true,
};

const RUNNABLE_NODE_KINDS: Readonly<
  Partial<Record<IndexedSemanticNode["kind"], true>>
> = { call: true, "empty-array": true, record: true };

const INVARIANT_DETAILS = new Map<unknown, string>([
  ["none", "0 rows"],
  ["some", "≥ 1 row"],
]);

const pluralize = (count: number, noun: string, plural = `${noun}s`): string =>
  `${count} ${count === 1 ? noun : plural}`;

export const isInvalidSemanticNode = (semantic: IndexedSemanticNode): boolean =>
  (semantic.kind === "invalid-call" && !semantic.quoted) ||
  semantic.meaning?.kind === "unbound";

export const getGraphNodeColorKey = (
  semantic: IndexedSemanticNode,
  presentation: GraphNodePresentation | undefined
): GraphNodeColorKey =>
  isInvalidSemanticNode(semantic) ? "invalid" : (presentation?.mark ?? "call");

export const bindingOfSemanticNode = (
  semantic: IndexedSemanticNode
): SemanticBinding | undefined =>
  semantic.meaning?.kind === "name" || semantic.meaning?.kind === "binding"
    ? semantic.meaning.binding
    : undefined;

const bindingLabel = ({ kind, top }: SemanticBinding): string => {
  if (kind === "define") {
    return top ? "top-level define" : "local define";
  }
  return kind;
};

export const getGraphNodeLayoutHeight = (inputCount: number): number =>
  Math.max(GRAPH_NODE_LAYOUT_HEIGHT, inputCount * GRAPH_PORT_PITCH + 32);

export const getGraphNodeContentHeight = (
  inputCount: number,
  compact: boolean
): number =>
  Math.max(
    compact ? 56 : GRAPH_NODE_HEIGHT,
    inputCount * GRAPH_PORT_PITCH + 24
  );

export const getInputPort = (child: IndexedSemanticNode): GraphPort => {
  const segment = child.path.at(-1);
  const label =
    typeof segment === "number" ? `[${segment}]` : (segment ?? child.role);
  return {
    handleId: `${TARGET_HANDLE_PREFIX}${child.id}`,
    label,
    title: `${label} · ${child.role}`,
  };
};

export const getOutputPort = (node: IndexedSemanticNode): GraphPort => ({
  handleId: `${SOURCE_HANDLE_PREFIX}${node.id}`,
  label: "value",
  title: `Value from ${node.pointer || "/"}`,
});

export const getGraphPortTopPct = (index: number, total: number): number =>
  ((index + 1) / (total + 1)) * 100;

export const canRunSemanticNode = (semantic: IndexedSemanticNode): boolean => {
  if (semantic.quoted || NON_EXPRESSION_ROLES[semantic.role]) {
    return false;
  }
  if (semantic.kind === "special-form") {
    return semantic.specialForm !== "define";
  }
  return RUNNABLE_NODE_KINDS[semantic.kind] === true;
};

const bindingName = (
  children: readonly IndexedSemanticNode[]
): string | undefined => {
  const binding = children.find(({ role }) => role === "binding")?.value;
  return typeof binding === "string" ? binding : undefined;
};

const describeSpecialForm = (
  semantic: IndexedSemanticNode,
  byId: ReadonlyMap<string, IndexedSemanticNode>
): GraphNodePresentation | undefined => {
  const form = semantic.specialForm;
  if (!form) {
    return undefined;
  }
  if (semantic.kind === "invalid-call") {
    return {
      description: "invalid Lion form",
      detail: "structure needs repair",
      mark: form,
    };
  }
  const children = semantic.children.flatMap((id) => {
    const child = byId.get(id);
    return child ? [child] : [];
  });
  const roleCount = (role: string) =>
    children.filter((child) => child.role === role).length;
  switch (form) {
    case "begin": {
      const stepCount = roleCount("sequence-item");
      return {
        description: "ordered sequence",
        detail:
          stepCount === 0
            ? "0 steps → []"
            : `${pluralize(stepCount, "step")} → last`,
        mark: form,
      };
    }
    case "cond":
      return {
        description: "first true wins",
        detail: pluralize(roleCount("branch"), "branch", "branches"),
        mark: form,
      };
    case "define": {
      const binding = bindingName(children);
      return {
        description: "binding in its body",
        detail: binding ? `${binding} ← value` : "binding ← value",
        mark: form,
      };
    }
    case "set!": {
      const binding = bindingName(children);
      return {
        description: "change a binding",
        detail: binding ? `${binding} ← value` : "binding ← value",
        mark: form,
      };
    }
    case "eval":
      return {
        description: "evaluate data",
        detail: "code → value",
        mark: form,
      };
    case "delay":
      return { description: "promise", detail: "runs when forced", mark: form };
    case "lambda": {
      const params = children.find(({ role }) => role === "parameters");
      return {
        description: "function value",
        detail: `${pluralize(params?.children?.length ?? 0, "param")} → body`,
        mark: form,
      };
    }
    case "match": {
      const patternCount = roleCount("pattern");
      return {
        description: "pattern dispatch",
        detail:
          roleCount("fallback") > 0
            ? `${patternCount} + fallback`
            : pluralize(patternCount, "case"),
        mark: form,
      };
    }
    case "quote":
      return {
        description: "literal syntax",
        detail: "not evaluated",
        mark: form,
      };
    case "relation": {
      const binding = bindingName(children);
      const columns = children.find(({ role }) => role === "columns");
      const options = new Set(
        children
          .find(({ role }) => role === "options")
          ?.children?.map((id) => byId.get(id)?.role)
      );
      const kind = options.has("key") ? "keyed relation" : "relation";
      return {
        description: options.has("schema") ? `${kind} with a schema` : kind,
        detail: `${binding ?? "relation"} · ${pluralize(columns?.children?.length ?? 0, "column")}`,
        mark: form,
      };
    }
    case "schema":
      return {
        description: "schema",
        detail: bindingName(children) ?? "what a value must be",
        mark: form,
      };
    case "rule":
      return {
        description: "derivation rule",
        detail: `${pluralize(roleCount("goal"), "goal")} → head`,
        mark: form,
      };
    case "fact":
      return {
        description: "add facts",
        detail: pluralize(roleCount("fact"), "fact"),
        mark: form,
      };
    case "retract":
      return {
        description: "remove facts",
        detail: pluralize(roleCount("fact"), "fact"),
        mark: form,
      };
    case "query":
      return { description: "find answers", detail: "goal → rows", mark: form };
    case "find":
      return {
        description: "collect matches",
        detail: "goal → list",
        mark: form,
      };
    case "assuming":
      return {
        description: "ask as if changed",
        detail: `${pluralize(roleCount("change"), "change")} → value`,
        mark: form,
      };
    case "exists":
      return {
        description: "holds for some values",
        detail: "variables + goal",
        mark: form,
      };
    case "some":
      return {
        description: "an unknown value",
        detail: "variable + goal",
        mark: form,
      };
    case "why":
      return {
        description: "explain a fact",
        detail: "fact → derivation",
        mark: form,
      };
    case "not":
      return {
        description: "negated goal",
        detail: "holds when absent",
        mark: form,
      };
    case "and":
      return {
        description: "every goal holds",
        detail: pluralize(roleCount("goal"), "goal"),
        mark: form,
      };
    case "or":
      return {
        description: "any goal holds",
        detail: pluralize(roleCount("goal"), "goal"),
        mark: form,
      };
    case "=":
      return { description: "unify terms", detail: "left = right", mark: form };
    case "in":
      return {
        description: "list membership",
        detail: "element ∈ list",
        mark: form,
      };
    case "snapshot":
      return {
        description: "save the database",
        detail: "database → program",
        mark: form,
      };
    case "invariant": {
      const options = children.find(({ role }) => role === "options");
      const assertVal = options?.children
        ?.map((id) => byId.get(id))
        ?.find((child) => child?.role === "assert")?.value;
      return {
        description: "invariant",
        detail: INVARIANT_DETAILS.get(assertVal) ?? "goal + assert",
        mark: form,
      };
    }
    case "was":
      return {
        description: "before the change",
        detail: "previous state",
        mark: form,
      };
    default:
      return undefined;
  }
};

const describeStructuredNode = (
  semantic: IndexedSemanticNode
): GraphNodePresentation | undefined => {
  const itemCount = semantic.children.length;
  const part = FORM_PARTS[semantic.role];
  if (part && (semantic.kind === "array" || semantic.kind === "empty-array")) {
    return { mark: "syntax", ...part(itemCount) };
  }
  if (semantic.kind === "record") {
    return {
      description: semantic.quoted ? "quoted record" : "record literal",
      detail: pluralize(itemCount, "field"),
      mark: "record",
    };
  }
  if (semantic.kind === "array" || semantic.kind === "empty-array") {
    return {
      description: semantic.quoted ? "quoted array" : "array literal",
      detail: pluralize(itemCount, "item"),
      mark: "array",
    };
  }
  return undefined;
};

const describeString = (
  semantic: IndexedSemanticNode,
  value: string,
  uses: ReadonlyMap<string, number>
): GraphNodePresentation => {
  const meaning = semantic.meaning;
  switch (meaning?.kind) {
    case "name":
      return {
        description: "name",
        detail: `→ ${bindingLabel(meaning.binding)}`,
        mark: "reference",
      };
    case "binding":
      return {
        description: `binds ${bindingLabel(meaning.binding)}`,
        detail: pluralize(uses.get(meaning.binding.id) ?? 0, "use"),
        mark: "syntax",
      };
    case "logic-variable":
      return {
        description: "logic variable",
        detail: semantic.quoted ? "listed" : "bound by a goal",
        mark: "variable",
      };
    case "form":
      return {
        description: "form keyword",
        detail: `${value} form`,
        mark: "syntax",
      };
    case "keyword":
      return {
        description: "branch keyword",
        detail: "always holds",
        mark: "syntax",
      };
    case "unbound":
      return {
        description: "unbound name",
        detail: "fails when it runs",
        mark: "string",
      };
    default:
      return {
        description: "data",
        detail: semantic.quoted ? "written as is" : "evaluates to itself",
        mark: "string",
      };
  }
};

const describePrimitiveNode = (
  semantic: IndexedSemanticNode,
  uses: ReadonlyMap<string, number>
): GraphNodePresentation | undefined => {
  if (semantic.kind !== "primitive") {
    return undefined;
  }
  const { value } = semantic;
  if (typeof value === "string") {
    return describeString(semantic, value, uses);
  }
  if (typeof value === "number") {
    return {
      description: "number literal",
      detail: "numeric value",
      mark: "number",
    };
  }
  if (typeof value === "boolean") {
    return {
      description: "boolean literal",
      detail: "truth value",
      mark: "boolean",
    };
  }
  if (value === null) {
    return { description: "null literal", detail: "empty value", mark: "null" };
  }
  return undefined;
};

export const describeSemanticNode = (
  semantic: IndexedSemanticNode,
  byId: ReadonlyMap<string, IndexedSemanticNode>,
  uses: ReadonlyMap<string, number>
): GraphNodePresentation | undefined =>
  describeStructuredNode(semantic) ??
  describePrimitiveNode(semantic, uses) ??
  describeSpecialForm(semantic, byId);

export const getEditableLiteralKind = (
  presentation: GraphNodePresentation | undefined
): EditableLiteralKind | undefined => {
  if (presentation?.mark === "boolean" || presentation?.mark === "number") {
    return presentation.mark;
  }
  if (
    presentation?.mark === "string" ||
    presentation?.mark === "reference" ||
    presentation?.mark === "variable"
  ) {
    return "string";
  }
  return undefined;
};

export const getVisibleSemanticNodes = (
  nodes: readonly IndexedSemanticNode[],
  unfolded: ReadonlySet<string>,
  limit = MAX_VISIBLE_GRAPH_NODES
): readonly IndexedSemanticNode[] =>
  nodes
    .filter(
      (node) =>
        !(
          (node.role === "operator" || node.role === "callee") &&
          node.parentId &&
          !unfolded.has(node.parentId)
        )
    )
    .slice(0, limit);

export const getNodeAncestors = (
  node: IndexedSemanticNode,
  byId: ReadonlyMap<string, IndexedSemanticNode>
): readonly string[] => {
  const ancestors: string[] = [];
  let parentId = node.parentId;
  while (parentId) {
    ancestors.push(parentId);
    parentId = byId.get(parentId)?.parentId ?? null;
  }
  return ancestors;
};

export const getGraphNavigationTarget = (
  key: string,
  shiftKey: boolean,
  selected: IndexedSemanticNode,
  nodes: readonly IndexedSemanticNode[]
): string | undefined => {
  if (shiftKey) {
    return undefined;
  }
  const selectedIndex = nodes.findIndex(({ id }) => id === selected.id);
  const visibleIds = new Set(nodes.map(({ id }) => id));
  const targets: Readonly<Record<string, string | undefined>> = {
    ArrowDown: nodes[selectedIndex + 1]?.id,
    ArrowLeft: selected.children.find((id) => visibleIds.has(id)),
    ArrowRight: selected.parentId ?? undefined,
    ArrowUp: nodes[selectedIndex - 1]?.id,
    End: nodes.at(-1)?.id,
    Home: nodes[0]?.id,
  };
  return targets[key];
};

export const getGraphKeyboardCommand = (
  key: string,
  shiftKey: boolean,
  repeat: boolean,
  selected: IndexedSemanticNode,
  stale: boolean
): GraphKeyboardCommand | undefined => {
  if (repeat) {
    return undefined;
  }
  const lower = key.toLowerCase();
  const command = shiftKey
    ? GRAPH_SHIFT_COMMANDS[lower]
    : GRAPH_KEY_COMMANDS[lower];
  if (!command || (stale && MUTATING_GRAPH_COMMANDS.has(command))) {
    return undefined;
  }
  if (command === "add" && CHILD_CONTAINER_KINDS[selected.kind] !== true) {
    return undefined;
  }
  if (command === "delete" && !selected.parentId) {
    return undefined;
  }
  return command;
};

export const getMarkSvgMarkup = (mark: GraphNodeMark): string => {
  switch (mark) {
    case "begin":
      return '<path d="M7 5h11M7 12h11M7 19h11"/><path d="M4 5h.01M4 12h.01M4 19h.01"/>';
    case "cond":
      return '<path d="M5 5v14M5 9h5c3 0 3-4 6-4h3M5 15h5c3 0 3 4 6 4h3"/><path d="m17 3 2 2-2 2M17 17l2 2-2 2"/>';
    case "define":
    case "set!":
      return '<path d="M4 8h5M4 16h5M13 6v12M17 6v12"/><path d="m11 12 2-2 2 2-2 2-2-2Z"/>';
    case "eval":
      return '<path d="m8 5 10 7-10 7V5Z"/><path d="M4 5v14"/>';
    case "lambda":
      return '<path d="M6 19c3.5-1 5.5-5.5 7-13M9 5c2.5 0 3.8 1.5 5 5l3 9"/>';
    case "delay":
      return '<path d="M7 4h10M7 20h10"/><path d="M8 4c0 4 4 5 4 8s-4 4-4 8M16 4c0 4-4 5-4 8s4 4 4 8"/>';
    case "match":
      return '<path d="m4 12 5-5 5 5-5 5-5-5Z"/><path d="M14 12h6M17 9l3 3-3 3"/>';
    case "quote":
      return '<path d="M5 6h6v6H7c0 3 1 5 3 6"/><path d="M14 6h6v6h-4c0 3 1 5 3 6"/>';
    case "record":
      return '<path d="M9 4H7v5l-3 3 3 3v5h2M15 4h2v5l3 3-3 3v5h-2"/><path d="M11 9h2M11 15h2"/>';
    case "array":
      return '<path d="M9 4H6v16h3M15 4h3v16h-3"/><path d="M11 9h2M11 15h2"/>';
    case "string":
      return '<path d="M5 7h6v5H7c0 2.5 1 4 3 5M14 7h5v5h-3c0 2.5 1 4 3 5"/>';
    case "number":
      return '<path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16"/>';
    case "boolean":
      return '<path d="m4 12 5 5L20 6"/>';
    case "null":
      return '<circle cx="12" cy="12" r="7"/><path d="m7 17 10-10"/>';
    case "reference":
      return '<path d="M5 12h12M13 8l4 4-4 4"/><path d="M5 7v10"/>';
    case "variable":
      return '<path d="M9 8.5a3 3 0 1 1 4.2 2.75c-.75.33-1.2 1.07-1.2 1.9V14"/><path d="M12 18h.01"/>';
    default:
      return '<path d="m9 6-5 6 5 6M15 6l5 6-5 6"/><path d="m13 4-2 16"/>';
  }
};

const FORM_PARTS: Readonly<
  Record<string, (count: number) => Omit<GraphNodePresentation, "mark">>
> = {
  branch: () => ({ description: "case", detail: "condition → result" }),
  columns: (count) => ({
    description: "column list",
    detail: pluralize(count, "column"),
  }),
  parameters: (count) => ({
    description: "parameter list",
    detail: pluralize(count, "name"),
  }),
  pattern: () => ({ description: "case", detail: "schema → function" }),
  variables: (count) => ({
    description: "variable list",
    detail: pluralize(count, "variable"),
  }),
};

const GRAPH_KEY_COMMANDS: Readonly<
  Partial<Record<string, GraphKeyboardCommand>>
> = {
  a: "add",
  backspace: "delete",
  delete: "delete",
  enter: "edit",
  f: "unfold",
  q: "quote",
};

const GRAPH_SHIFT_COMMANDS: Readonly<
  Partial<Record<string, GraphKeyboardCommand>>
> = { arrowdown: "later", arrowup: "earlier" };

const MUTATING_GRAPH_COMMANDS = new Set<GraphKeyboardCommand>([
  "add",
  "delete",
  "edit",
  "earlier",
  "later",
  "quote",
]);
