/**
 * Datalog-native typed-hole lowering & open-world CALM isolation for
 * `@lionlang/core/evaluation/incomplete`.
 */

import {
  type HoleExpectedType,
  type HoleKind,
  inferExpectedTypeForOperator,
  shouldBlockProofWithHoles,
  shouldIsolateBlockedLogicForm,
} from "@/evaluation/hole-kernel";
import {
  analyzeFormBlockedUsage,
  extractRelationNameFromForm,
  isRelationAtomHead,
  type LogicHoleClosureRef,
  type LogicLoweringState,
  NON_RELATION_HEADS,
  recordBlockedRelationHoles,
  registerRelationDeclaration,
  registerRuleEdgesForForm,
  registerSchemaDeclaration,
} from "@/evaluation/incomplete-logic-analysis";
import { isPlainObject } from "@/logic/terms";

export {
  cloneLogicLoweringState,
  createLogicLoweringState,
  LOGIC_FORM_HEADS,
  type LogicHoleClosureRef,
  type LogicLoweringState,
  preScanLogicProgram,
} from "@/evaluation/incomplete-logic-analysis";

export interface LogicHoleMeta {
  readonly expectedSchema?: string;
  readonly expectedType: HoleExpectedType;
  readonly kind: HoleKind;
  readonly label: string;
  readonly meta?: unknown;
  readonly reason: string;
}

export interface LogicLowerStep {
  readonly expr: unknown;
  readonly holeId: string | null;
}

export interface LogicLoweringHost {
  readonly extractExplicitHoleMeta: (
    expr: readonly unknown[],
    fallbackType: HoleExpectedType
  ) => LogicHoleMeta;
  readonly getHoleBinding: (name: string) => string | undefined;
  readonly getInvalidPointer: (pointer: string) => string | undefined;
  readonly incrementCompleteCount: () => void;
  readonly isExplicitHoleExpr: (expr: unknown) => expr is readonly unknown[];
  readonly registerHole: (
    kind: HoleKind,
    label: string,
    pointer: string,
    expectedType: HoleExpectedType,
    reason: string,
    source: unknown,
    dependsOn: readonly string[],
    expectedSchema?: string,
    meta?: unknown
  ) => LogicHoleClosureRef | null;
  readonly wrapHoleStep: (
    closure: LogicHoleClosureRef | null,
    fallbackExpr: unknown
  ) => LogicLowerStep;
}

interface HoleCollectEnv {
  readonly foundIds: string[];
  readonly host: LogicLoweringHost;
  readonly state: LogicLoweringState;
  readonly varTypes: ReadonlyMap<string, HoleExpectedType>;
}

const escapePointerSegment = (seg: string): string =>
  seg.replaceAll("~", "~0").replaceAll("/", "~1");

const holeReason = (tag: string, detail: string): string =>
  [tag, detail].join(": ");

const pushUniqueId = (ids: string[], id: string): void => {
  if (!ids.includes(id)) {
    ids.push(id);
  }
};

const collectLogicVarTypes = (
  node: unknown,
  relCols: ReadonlyMap<string, readonly HoleExpectedType[]>,
  out: Map<string, HoleExpectedType>
): void => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "quote") {
    return;
  }
  const cols = typeof node[0] === "string" ? relCols.get(node[0]) : undefined;
  if (cols !== undefined) {
    for (let i = 1; i < node.length; i += 1) {
      const arg = node[i];
      const colType = cols[i - 1];
      if (
        typeof arg === "string" &&
        arg.startsWith("?") &&
        arg !== "?_" &&
        colType !== undefined &&
        colType !== "unknown" &&
        !out.has(arg)
      ) {
        out.set(arg, colType);
      }
    }
  }
  for (let i = 1; i < node.length; i += 1) {
    collectLogicVarTypes(node[i], relCols, out);
  }
};

const inferEqualitySiblingType = (
  sibling: unknown,
  varTypes: ReadonlyMap<string, HoleExpectedType>
): HoleExpectedType => {
  if (typeof sibling === "string" && sibling.startsWith("?")) {
    return varTypes.get(sibling) ?? "unknown";
  }
  if (typeof sibling === "number") {
    return "number";
  }
  return typeof sibling === "boolean" ? "boolean" : "unknown";
};

const inferChildExpectedType = (
  node: readonly unknown[],
  index: number,
  state: LogicLoweringState,
  varTypes: ReadonlyMap<string, HoleExpectedType>
): HoleExpectedType => {
  const head = node[0];
  if (typeof head !== "string" || index === 0) {
    return "unknown";
  }
  const colTypes = state.relationColumnTypes.get(head);
  if (colTypes !== undefined) {
    return colTypes[index - 1] ?? "unknown";
  }
  if (head === "=" || head === "!=") {
    return inferEqualitySiblingType(index === 1 ? node[2] : node[1], varTypes);
  }
  if (head === "aggregate/sum" || head === "aggregate/mean") {
    return "number";
  }
  return NON_RELATION_HEADS.has(head)
    ? "unknown"
    : inferExpectedTypeForOperator(head);
};

const collectProofBlockedRelations = (
  node: unknown,
  blocked: ReadonlySet<string>,
  out: Set<string>
): void => {
  if (blocked.size === 0) {
    return;
  }
  if (typeof node === "string") {
    if (blocked.has(node)) {
      out.add(node);
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectProofBlockedRelations(item, blocked, out);
    }
    return;
  }
  if (isPlainObject(node)) {
    for (const val of Object.values(node)) {
      collectProofBlockedRelations(val, blocked, out);
    }
  }
};

const collectCompositeHoles = (
  node: unknown,
  pointer: string,
  env: HoleCollectEnv
): void => {
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return;
    }
    const relHead = isRelationAtomHead(node[0]);
    for (let i = 0; i < node.length; i += 1) {
      const childType = inferChildExpectedType(
        node,
        i,
        env.state,
        env.varTypes
      );
      collectNestedHoles(
        node[i],
        `${pointer}/${i}`,
        childType,
        env,
        i === 0 && relHead
      );
    }
    return;
  }
  if (isPlainObject(node)) {
    for (const [k, v] of Object.entries(node)) {
      collectNestedHoles(
        v,
        `${pointer}/${escapePointerSegment(k)}`,
        "unknown",
        env
      );
    }
  }
};

const collectNestedHoles = (
  node: unknown,
  pointer: string,
  fallbackType: HoleExpectedType,
  env: HoleCollectEnv,
  skipBindingLookup = false
): void => {
  if (env.host.isExplicitHoleExpr(node)) {
    const meta = env.host.extractExplicitHoleMeta(node, fallbackType);
    const h = env.host.registerHole(
      meta.kind,
      meta.label,
      pointer,
      meta.expectedType,
      meta.reason,
      node,
      [],
      meta.expectedSchema,
      meta.meta
    );
    if (h !== null) {
      pushUniqueId(env.foundIds, h.id);
    }
    return;
  }
  const invalidMsg = env.host.getInvalidPointer(pointer);
  if (invalidMsg !== undefined) {
    const h = env.host.registerHole(
      "non_empty_error",
      "invalid",
      pointer,
      fallbackType,
      invalidMsg || "Invalid Lion expression",
      node,
      []
    );
    if (h !== null) {
      pushUniqueId(env.foundIds, h.id);
    }
    return;
  }
  if (typeof node === "string") {
    if (!(skipBindingLookup || node.startsWith("?"))) {
      const boundId = env.host.getHoleBinding(node);
      if (boundId !== undefined) {
        pushUniqueId(env.foundIds, boundId);
      }
    }
    return;
  }
  collectCompositeHoles(node, pointer, env);
};

const makeCollectEnv = (
  items: unknown,
  state: LogicLoweringState,
  host: LogicLoweringHost
): HoleCollectEnv => {
  const varTypes = new Map<string, HoleExpectedType>();
  collectLogicVarTypes(items, state.relationColumnTypes, varTypes);
  return { foundIds: [], host, state, varTypes };
};

const lowerFactForm = (
  items: readonly unknown[],
  pointer: string,
  state: LogicLoweringState,
  host: LogicLoweringHost
): LogicLowerStep => {
  const kept: unknown[] = ["fact"];
  const droppedIds: string[] = [];
  const emptyVars = new Map<string, HoleExpectedType>();
  for (let i = 1; i < items.length; i += 1) {
    const atom = items[i];
    const env: HoleCollectEnv = {
      foundIds: [],
      host,
      state,
      varTypes: emptyVars,
    };
    collectNestedHoles(atom, `${pointer}/${i}`, "unknown", env);
    if (env.foundIds.length === 0) {
      kept.push(atom);
    } else {
      if (Array.isArray(atom) && typeof atom[0] === "string") {
        recordBlockedRelationHoles(state, atom[0], env.foundIds);
      }
      for (const hid of env.foundIds) {
        pushUniqueId(droppedIds, hid);
      }
    }
  }
  if (kept.length > 1) {
    host.incrementCompleteCount();
    return { expr: kept, holeId: null };
  }
  if (droppedIds.length > 0) {
    const prop = host.registerHole(
      "propagated",
      "fact",
      pointer,
      "unknown",
      holeReason("propagated", "fact"),
      items,
      droppedIds
    );
    return host.wrapHoleStep(prop, items);
  }
  host.incrementCompleteCount();
  return { expr: items, holeId: null };
};

const expectedTypeForLogicResult = (head: string): HoleExpectedType => {
  if (head === "find" || head === "query") {
    return "array";
  }
  return head === "why" ? "record" : "unknown";
};

const isolateNonMonotonicBlockedForm = (
  head: string,
  items: readonly unknown[],
  pointer: string,
  touchedBlocked: readonly string[],
  state: LogicLoweringState,
  host: LogicLoweringHost
): LogicLowerStep => {
  const prop = host.registerHole(
    "propagated",
    head,
    pointer,
    expectedTypeForLogicResult(head),
    holeReason("non-monotonic-blocked", head),
    items,
    []
  );
  if (head === "rule") {
    const headRel = extractRelationNameFromForm(items);
    if (headRel !== null) {
      state.blockedRelations.add(headRel);
      state.nonMonotonicBlockedRelations.add(headRel);
    }
  }
  state.deferredBlockedLinks.push({
    closure: prop,
    relations: touchedBlocked,
  });
  return host.wrapHoleStep(prop, items);
};

export const lowerProofFormWithLogic = (
  head: string,
  items: readonly unknown[],
  pointer: string,
  state: LogicLoweringState,
  host: LogicLoweringHost
): LogicLowerStep => {
  const env = makeCollectEnv(items, state, host);
  collectNestedHoles(items, pointer, "unknown", env);
  const blockedRels = new Set<string>();
  collectProofBlockedRelations(items, state.blockedRelations, blockedRels);
  const touchesBlocked = blockedRels.size > 0;
  if (
    shouldBlockProofWithHoles(env.foundIds.length) ||
    shouldIsolateBlockedLogicForm(head, false, touchesBlocked)
  ) {
    const h = host.registerHole(
      "propagated",
      head,
      pointer,
      "record",
      holeReason("proof-incomplete", head),
      items,
      env.foundIds
    );
    const cert = {
      __lion_hole__: true,
      blockedByHoles: env.foundIds,
      ...(h === null ? {} : { holeId: h.id }),
      proved: false,
      verdict: "incomplete",
    };
    if (touchesBlocked) {
      state.deferredBlockedLinks.push({
        cert,
        closure: h,
        relations: [...blockedRels],
      });
    }
    return { expr: ["quote", cert], holeId: h === null ? null : h.id };
  }
  host.incrementCompleteCount();
  return { expr: items, holeId: null };
};

export const lowerBareLogicGoal = (
  goal: unknown,
  pointer: string,
  state: LogicLoweringState,
  host: LogicLoweringHost
): LogicLowerStep => {
  const env = makeCollectEnv(goal, state, host);
  collectNestedHoles(goal, pointer, "unknown", env);
  if (env.foundIds.length > 0) {
    const prop = host.registerHole(
      "propagated",
      "assuming",
      pointer,
      "boolean",
      holeReason("logic", "assuming"),
      goal,
      env.foundIds
    );
    return host.wrapHoleStep(prop, goal);
  }
  const usage = analyzeFormBlockedUsage("query", ["query", goal], state);
  if (
    shouldIsolateBlockedLogicForm(
      "query",
      usage.hasNonMonotonicBlockedRef,
      usage.touchedBlocked.length > 0
    )
  ) {
    return isolateNonMonotonicBlockedForm(
      "assuming",
      Array.isArray(goal) ? goal : [goal],
      pointer,
      usage.touchedBlocked,
      state,
      host
    );
  }
  host.incrementCompleteCount();
  return { expr: goal, holeId: null };
};

export const lowerLogicFormWithSemantics = (
  head: string,
  items: readonly unknown[],
  pointer: string,
  state: LogicLoweringState,
  host: LogicLoweringHost
): LogicLowerStep => {
  if (head === "schema") {
    registerSchemaDeclaration(items, state);
  }
  if (head === "relation") {
    registerRelationDeclaration(items, state);
  }
  if (head === "rule") {
    registerRuleEdgesForForm(items, state);
  }
  if (head === "fact") {
    return lowerFactForm(items, pointer, state, host);
  }
  const env = makeCollectEnv(items, state, host);
  collectNestedHoles(items, pointer, "unknown", env);
  if (env.foundIds.length > 0) {
    if (head === "rule" || head === "relation" || head === "invariant") {
      const relName = extractRelationNameFromForm(items);
      if (relName !== null) {
        recordBlockedRelationHoles(state, relName, env.foundIds);
      }
    }
    const prop = host.registerHole(
      "propagated",
      head,
      pointer,
      expectedTypeForLogicResult(head),
      holeReason("logic", head),
      items,
      env.foundIds
    );
    return host.wrapHoleStep(prop, items);
  }
  const usage = analyzeFormBlockedUsage(head, items, state);
  if (
    shouldIsolateBlockedLogicForm(
      head,
      usage.hasNonMonotonicBlockedRef,
      usage.touchedBlocked.length > 0
    )
  ) {
    return isolateNonMonotonicBlockedForm(
      head,
      items,
      pointer,
      usage.touchedBlocked,
      state,
      host
    );
  }
  host.incrementCompleteCount();
  return { expr: items, holeId: null };
};

/** Back-fills `dependsOn` / `blockedByHoles` for order-independent blocked-relation membranes once all fact holes are registered. */
export const finalizeBlockedLinks = (state: LogicLoweringState): void => {
  for (const link of state.deferredBlockedLinks) {
    const ids = new Set<string>([
      ...(link.closure?.dependsOn ?? []),
      ...(link.cert?.blockedByHoles ?? []),
    ]);
    for (const rel of link.relations) {
      for (const hid of state.blockedRelationHoles.get(rel) ?? []) {
        ids.add(hid);
      }
    }
    const merged = [...ids];
    if (link.closure !== null) {
      link.closure.dependsOn = merged;
    }
    if (link.cert !== undefined) {
      link.cert.blockedByHoles = merged;
    }
  }
};
