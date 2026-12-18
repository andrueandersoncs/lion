/**
 * Pure semantic graph presentation, port layout, folding, and keyboard navigation model for @lionlang/repl.
 */

import type { SpecialFormName } from "@lionlang/core";
import type { EditorBinding, IndexedSemanticNode } from "./types";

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
  object: true,
  "special-form": true,
};

export const ORDERED_CHILD_CONTAINER_KINDS: Readonly<
  Partial<Record<IndexedSemanticNode["kind"], true>>
> = { array: true, call: true, "special-form": true };

const NON_EXPRESSION_ROLES: Readonly<Record<string, true>> = {
  "binding-pair": true,
  bindings: true,
  change: true,
  changes: true,
  parameters: true,
  pattern: true,
  schema: true,
  variables: true,
};

const RUNNABLE_NODE_KINDS: Readonly<
  Partial<Record<IndexedSemanticNode["kind"], true>>
> = { call: true, hole: true, object: true };

const NON_STANDALONE_FORMS = new Set<SpecialFormName>(["rel", "rule"]);

const pluralize = (count: number, noun: string, plural = `${noun}s`): string =>
  `${count} ${count === 1 ? noun : plural}`;

export const isInvalidSemanticNode = (semantic: IndexedSemanticNode): boolean =>
  (!semantic.quoted && semantic.diagnostic !== undefined) ||
  semantic.meaning?.kind === "unbound";

export const getGraphNodeColorKey = (
  semantic: IndexedSemanticNode,
  presentation: GraphNodePresentation | undefined
): GraphNodeColorKey =>
  isInvalidSemanticNode(semantic) ? "invalid" : (presentation?.mark ?? "call");

export const bindingOfSemanticNode = (
  semantic: IndexedSemanticNode
): EditorBinding | undefined =>
  semantic.meaning?.kind === "name" || semantic.meaning?.kind === "binding"
    ? semantic.meaning.binding
    : undefined;

const bindingLabel = ({ kind }: EditorBinding): string => kind;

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
    return !(
      semantic.specialForm !== undefined &&
      NON_STANDALONE_FORMS.has(semantic.specialForm)
    );
  }
  return RUNNABLE_NODE_KINDS[semantic.kind] === true;
};

const SPECIAL_FORM_DESCRIPTIONS: Readonly<
  Record<SpecialFormName, readonly [description: string, detail: string]>
> = {
  adt: ["algebraic data", "tag + fields"],
  and: ["short-circuit and", "all true → bool"],
  assuming: ["speculative facts", "facts → body"],
  begin: ["ordered sequence", "steps → last"],
  catch: ["catch error", "body → fallback"],
  "check-system": ["temporal check", "safety / liveness"],
  delay: ["lazy thunk", "runs when forced"],
  disambiguate: ["active probe", "hypotheses → probe"],
  eval: ["evaluate data", "code → value"],
  fact: ["assert fact", "rel + args"],
  fn: ["function value", "params → body"],
  force: ["force thunk", "thunk → value"],
  handle: ["effect handler", "body + clauses"],
  hole: ["typed hole", "incomplete slot"],
  if: ["branch", "cond → then / else"],
  let: ["local bindings", "bindings → body"],
  letrec: ["mutual recursion", "fns → body"],
  match: ["pattern dispatch", "value → branch"],
  or: ["short-circuit or", "any true → bool"],
  perform: ["perform effect", "op + arg"],
  prove: ["De Bruijn proof", "spec → cert"],
  query: ["Datalog query", "goals → rows"],
  quote: ["literal datum", "not evaluated"],
  raise: ["raise error", "message → err"],
  rat: ["exact rational", "num / den"],
  rel: ["declare relation", "name + schema"],
  retract: ["retract fact", "rel + args"],
  rule: ["derivation rule", "body → head"],
  truth: ["Bel truth value", "atom → T/F/U/C"],
  verify: ["verify cert", "certId → verdict"],
  why: ["explain fact", "atom → derivation"],
};

const describeSpecialForm = (
  semantic: IndexedSemanticNode,
  byId: ReadonlyMap<string, IndexedSemanticNode>
): GraphNodePresentation | undefined => {
  const form = semantic.specialForm;
  if (!form) {
    return undefined;
  }
  if (semantic.diagnostic !== undefined) {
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
  if (form === "begin") {
    const stepCount = roleCount("sequence-item");
    return {
      description: "ordered sequence",
      detail:
        stepCount === 0
          ? "0 steps → null"
          : `${pluralize(stepCount, "step")} → last`,
      mark: form,
    };
  }
  if (form === "fn") {
    const params = children.find(({ role }) => role === "parameters");
    return {
      description: "function value",
      detail: `${pluralize(params?.children.length ?? 0, "param")} → body`,
      mark: form,
    };
  }
  if (form === "let") {
    const binds = children.find(({ role }) => role === "bindings");
    return {
      description: "local bindings",
      detail: `${pluralize(binds?.children.length ?? 0, "binding")} → body`,
      mark: form,
    };
  }
  if (form === "hole") {
    return {
      description: "typed hole",
      detail: semantic.label,
      mark: "hole",
    };
  }
  const [description, detail] = SPECIAL_FORM_DESCRIPTIONS[form];
  return { description, detail, mark: form };
};

const FORM_PARTS: Readonly<
  Record<string, (count: number) => Omit<GraphNodePresentation, "mark">>
> = {
  "binding-pair": () => ({ description: "binding", detail: "name ← expr" }),
  bindings: (count) => ({
    description: "binding list",
    detail: pluralize(count, "binding"),
  }),
  changes: (count) => ({
    description: "assumptions",
    detail: pluralize(count, "fact"),
  }),
  parameters: (count) => ({
    description: "parameter list",
    detail: pluralize(count, "name"),
  }),
  variables: (count) => ({
    description: "variable list",
    detail: pluralize(count, "variable"),
  }),
};

const describeStructuredNode = (
  semantic: IndexedSemanticNode
): GraphNodePresentation | undefined => {
  const itemCount = semantic.children.length;
  const part = FORM_PARTS[semantic.role];
  if (part && semantic.kind === "array") {
    return { mark: "syntax", ...part(itemCount) };
  }
  if (semantic.kind === "object") {
    return {
      description: semantic.quoted ? "quoted record" : "record literal",
      detail: pluralize(itemCount, "field"),
      mark: "record",
    };
  }
  if (semantic.kind === "array") {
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
  const { meaning } = semantic;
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
    case "unbound":
      return {
        description: "unbound symbol",
        detail: "fails when it runs",
        mark: "string",
      };
    default:
      return {
        description: "data",
        detail: semantic.quoted ? "written as is" : "string datum",
        mark: "string",
      };
  }
};

const describeLeafNode = (
  semantic: IndexedSemanticNode,
  uses: ReadonlyMap<string, number>
): GraphNodePresentation | undefined => {
  if (semantic.kind === "hole") {
    return { description: "typed hole", detail: semantic.label, mark: "hole" };
  }
  if (semantic.kind !== "literal" && semantic.kind !== "symbol") {
    return undefined;
  }
  const { value } = semantic;
  if (typeof value === "string") {
    return describeString(semantic, value, uses);
  }
  if (typeof value === "number") {
    return {
      description: "number literal",
      detail: "exact rational",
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
  describeLeafNode(semantic, uses) ??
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
  let { parentId } = node;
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
    case "if":
      return '<path d="M5 5v14M5 9h5c3 0 3-4 6-4h3M5 15h5c3 0 3 4 6 4h3"/><path d="m17 3 2 2-2 2M17 17l2 2-2 2"/>';
    case "let":
      return '<path d="M4 8h5M4 16h5M13 6v12M17 6v12"/><path d="m11 12 2-2 2 2-2 2-2-2Z"/>';
    case "eval":
    case "perform":
    case "handle":
      return '<path d="m8 5 10 7-10 7V5Z"/><path d="M4 5v14"/>';
    case "fn":
      return '<path d="M6 19c3.5-1 5.5-5.5 7-13M9 5c2.5 0 3.8 1.5 5 5l3 9"/>';
    case "delay":
    case "force":
      return '<path d="M7 4h10M7 20h10"/><path d="M8 4c0 4 4 5 4 8s-4 4-4 8M16 4c0 4-4 5-4 8s4 4 4 8"/>';
    case "match":
    case "adt":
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
    case "rat":
      return '<path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16"/>';
    case "boolean":
      return '<path d="m4 12 5 5L20 6"/>';
    case "null":
      return '<circle cx="12" cy="12" r="7"/><path d="m7 17 10-10"/>';
    case "reference":
      return '<path d="M5 12h12M13 8l4 4-4 4"/><path d="M5 7v10"/>';
    case "variable":
    case "hole":
      return '<path d="M9 8.5a3 3 0 1 1 4.2 2.75c-.75.33-1.2 1.07-1.2 1.9V14"/><path d="M12 18h.01"/>';
    default:
      return '<path d="m9 6-5 6 5 6M15 6l5 6-5 6"/><path d="m13 4-2 16"/>';
  }
};
