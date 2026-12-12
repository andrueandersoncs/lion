/**
 * Pure static AST, schema, variable-type, and CALM dependency analysis for
 * Datalog-native typed holes in `@lionlang/core/evaluation/incomplete`.
 */

import type { HoleExpectedType } from "@/evaluation/hole-kernel";
import { isPlainObject } from "@/logic/terms";

export interface LogicHoleClosureRef {
  dependsOn: readonly string[];
  readonly id: string;
}

export interface LogicProofCertRef {
  blockedByHoles: readonly string[];
}

export interface DeferredBlockedLink {
  readonly cert?: LogicProofCertRef;
  readonly closure: LogicHoleClosureRef | null;
  readonly relations: readonly string[];
}

interface ScannedRuleEdge {
  readonly bodyRelations: readonly string[];
  readonly headRelation: string;
  readonly isAggregateHead: boolean;
  readonly nonMonotonicRelations: readonly string[];
}

export interface LogicLoweringState {
  readonly blockedRelationHoles: Map<string, Set<string>>;
  readonly blockedRelations: Set<string>;
  readonly deferredBlockedLinks: DeferredBlockedLink[];
  readonly nonMonotonicBlockedRelations: Set<string>;
  readonly relationColumnTypes: Map<string, readonly HoleExpectedType[]>;
  readonly ruleDependents: Map<string, Set<string>>;
  readonly schemas: Map<string, unknown>;
}

export const LOGIC_FORM_HEADS: ReadonlySet<string> = new Set([
  "fact",
  "rule",
  "relation",
  "schema",
  "find",
  "query",
  "assuming",
  "invariant",
  "retract",
  "why",
]);

export const NON_RELATION_HEADS: ReadonlySet<string> = new Set([
  ...LOGIC_FORM_HEADS,
  "=",
  "!=",
  "in",
  "and",
  "or",
  "not",
  "quote",
  "lambda",
  "define",
  "begin",
  "cond",
  "match",
]);

export const createLogicLoweringState = (): LogicLoweringState => ({
  blockedRelationHoles: new Map(),
  blockedRelations: new Set(),
  deferredBlockedLinks: [],
  nonMonotonicBlockedRelations: new Set(),
  relationColumnTypes: new Map(),
  ruleDependents: new Map(),
  schemas: new Map(),
});

export const cloneLogicLoweringState = (
  base: LogicLoweringState
): LogicLoweringState => ({
  blockedRelationHoles: new Map(
    [...base.blockedRelationHoles].map(([k, v]) => [k, new Set(v)])
  ),
  blockedRelations: new Set(base.blockedRelations),
  deferredBlockedLinks: [],
  nonMonotonicBlockedRelations: new Set(base.nonMonotonicBlockedRelations),
  relationColumnTypes: new Map(base.relationColumnTypes),
  ruleDependents: new Map(
    [...base.ruleDependents].map(([k, v]) => [k, new Set(v)])
  ),
  schemas: new Map(base.schemas),
});

export const isRelationAtomHead = (head: unknown): head is string =>
  typeof head === "string" &&
  head.length > 0 &&
  !head.startsWith("?") &&
  !head.includes("/") &&
  !NON_RELATION_HEADS.has(head);

export const extractRelationNameFromForm = (
  items: readonly unknown[]
): string | null => {
  const head = items[1];
  if (Array.isArray(head) && typeof head[0] === "string") {
    return head[0];
  }
  return typeof head === "string" ? head : null;
};

const SCHEMA_PREDICATE_TYPES: Readonly<Record<string, HoleExpectedType>> = {
  "value/array?": "array",
  "value/boolean?": "boolean",
  "value/integer?": "number",
  "value/number?": "number",
  "value/object?": "record",
  "value/string?": "string",
};

const extractAnyOfType = (
  branches: readonly unknown[],
  schemas: ReadonlyMap<string, unknown>,
  seen: Set<string>
): HoleExpectedType => {
  let agreed: HoleExpectedType | null = null;
  for (const branch of branches) {
    if (branch === null || branch === "value/null?") {
      continue;
    }
    const inferred = extractSchemaFieldType(branch, schemas, seen);
    if (inferred === "unknown" || (agreed !== null && agreed !== inferred)) {
      return "unknown";
    }
    agreed = inferred;
  }
  return agreed ?? "unknown";
};

const extractSchemaCombinatorType = (
  spec: readonly unknown[],
  schemas: ReadonlyMap<string, unknown>,
  seen: Set<string>
): HoleExpectedType => {
  const head = spec[0];
  if (head === "schema/optional" || head === "schema/open") {
    return extractSchemaFieldType(spec[1], schemas, seen);
  }
  if (head === "schema/arrayOf") {
    return "array";
  }
  if (head === "schema/anyOf") {
    return extractAnyOfType(spec.slice(1), schemas, seen);
  }
  if (head === "schema/allOf") {
    for (let i = 1; i < spec.length; i += 1) {
      const inferred = extractSchemaFieldType(spec[i], schemas, seen);
      if (inferred !== "unknown") {
        return inferred;
      }
    }
  }
  return "unknown";
};

const extractSchemaFieldType = (
  spec: unknown,
  schemas: ReadonlyMap<string, unknown>,
  seen: Set<string> = new Set()
): HoleExpectedType => {
  if (typeof spec === "string") {
    const direct = SCHEMA_PREDICATE_TYPES[spec];
    if (direct !== undefined) {
      return direct;
    }
    if (schemas.has(spec) && !seen.has(spec)) {
      seen.add(spec);
      const resolved = extractSchemaFieldType(schemas.get(spec), schemas, seen);
      seen.delete(spec);
      return resolved;
    }
    return "unknown";
  }
  if (Array.isArray(spec) && spec.length >= 2) {
    return extractSchemaCombinatorType(spec, schemas, seen);
  }
  return isPlainObject(spec) ? "record" : "unknown";
};

const resolveSchemaRecordShape = (
  spec: unknown,
  schemas: ReadonlyMap<string, unknown>,
  seen: Set<string> = new Set()
): Readonly<Record<string, unknown>> | undefined => {
  if (typeof spec === "string" && schemas.has(spec) && !seen.has(spec)) {
    seen.add(spec);
    return resolveSchemaRecordShape(schemas.get(spec), schemas, seen);
  }
  if (Array.isArray(spec) && spec[0] === "schema/open" && spec.length >= 2) {
    return resolveSchemaRecordShape(spec[1], schemas, seen);
  }
  return isPlainObject(spec) ? spec : undefined;
};

export const registerSchemaDeclaration = (
  items: readonly unknown[],
  state: LogicLoweringState
): void => {
  for (let i = 1; i + 1 < items.length; i += 2) {
    if (typeof items[i] === "string") {
      state.schemas.set(items[i] as string, items[i + 1]);
    }
  }
};

export const registerRelationDeclaration = (
  items: readonly unknown[],
  state: LogicLoweringState
): void => {
  const [_, relName, cols, opts] = items;
  if (
    typeof relName !== "string" ||
    !Array.isArray(cols) ||
    !isPlainObject(opts) ||
    typeof opts.schema !== "string"
  ) {
    return;
  }
  const shape = resolveSchemaRecordShape(opts.schema, state.schemas);
  if (shape === undefined) {
    return;
  }
  state.relationColumnTypes.set(
    relName,
    cols.map((c) =>
      typeof c === "string" && Object.hasOwn(shape, c)
        ? extractSchemaFieldType(shape[c], state.schemas)
        : "unknown"
    )
  );
};

const hasAggregateCall = (node: unknown): boolean => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "quote") {
    return false;
  }
  if (typeof node[0] === "string" && node[0].startsWith("aggregate/")) {
    return true;
  }
  return node.some(hasAggregateCall);
};

const collectGoalRelations = (
  node: unknown,
  inNonMono: boolean,
  allRels: Set<string>,
  nonMonoRels: Set<string>
): void => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "quote") {
    return;
  }
  const head = node[0];
  const nextNonMono =
    inNonMono ||
    head === "not" ||
    (typeof head === "string" && head.startsWith("aggregate/"));
  if (isRelationAtomHead(head)) {
    allRels.add(head);
    if (nextNonMono) {
      nonMonoRels.add(head);
    }
  }
  for (let i = head === "find" ? 2 : 1; i < node.length; i += 1) {
    collectGoalRelations(node[i], nextNonMono, allRels, nonMonoRels);
  }
};

const containsPreHole = (
  node: unknown,
  holeDefines: ReadonlySet<string>,
  isHole: (expr: unknown) => boolean
): boolean => {
  if (isHole(node)) {
    return true;
  }
  if (typeof node === "string") {
    return !node.startsWith("?") && holeDefines.has(node);
  }
  if (Array.isArray(node)) {
    return (
      node[0] !== "quote" &&
      node.some((c) => containsPreHole(c, holeDefines, isHole))
    );
  }
  return (
    isPlainObject(node) &&
    Object.values(node).some((v) => containsPreHole(v, holeDefines, isHole))
  );
};

const addRuleDependent = (
  state: LogicLoweringState,
  bodyRel: string,
  headRel: string
): void => {
  let deps = state.ruleDependents.get(bodyRel);
  if (deps === undefined) {
    deps = new Set();
    state.ruleDependents.set(bodyRel, deps);
  }
  deps.add(headRel);
};

const collectTopLevelForms = (node: unknown, out: unknown[]): void => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "assuming") {
    return;
  }
  if (node[0] === "begin") {
    for (let i = 1; i < node.length; i += 1) {
      collectTopLevelForms(node[i], out);
    }
    return;
  }
  out.push(node);
};

const propagatePreScanClosure = (
  edges: readonly ScannedRuleEdge[],
  state: LogicLoweringState
): void => {
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      const touches = e.bodyRelations.some((r) =>
        state.blockedRelations.has(r)
      );
      if (touches && !state.blockedRelations.has(e.headRelation)) {
        state.blockedRelations.add(e.headRelation);
        changed = true;
      }
      const nonMono =
        (e.isAggregateHead && touches) ||
        e.nonMonotonicRelations.some((r) => state.blockedRelations.has(r)) ||
        e.bodyRelations.some((r) => state.nonMonotonicBlockedRelations.has(r));
      if (nonMono && !state.nonMonotonicBlockedRelations.has(e.headRelation)) {
        state.nonMonotonicBlockedRelations.add(e.headRelation);
        state.blockedRelations.add(e.headRelation);
        changed = true;
      }
    }
  }
};

export const registerRuleEdgesForForm = (
  form: readonly unknown[],
  state: LogicLoweringState
): ScannedRuleEdge | null => {
  const headRel = extractRelationNameFromForm(form);
  if (headRel === null) {
    return null;
  }
  const isAggHead = hasAggregateCall(form[1]);
  const bodyRels = new Set<string>();
  const nonMonoRels = new Set<string>();
  for (let i = 2; i < form.length; i += 1) {
    collectGoalRelations(form[i], isAggHead, bodyRels, nonMonoRels);
  }
  for (const r of bodyRels) {
    addRuleDependent(state, r, headRel);
  }
  return {
    bodyRelations: [...bodyRels],
    headRelation: headRel,
    isAggregateHead: isAggHead,
    nonMonotonicRelations: [...nonMonoRels],
  };
};

interface PreScanEnv {
  readonly holeDefines: Set<string>;
  readonly isHole: (expr: unknown) => boolean;
  readonly ruleEdges: ScannedRuleEdge[];
  readonly state: LogicLoweringState;
}

const scanFactAtoms = (form: readonly unknown[], env: PreScanEnv): void => {
  for (let i = 1; i < form.length; i += 1) {
    const atom = form[i];
    if (
      Array.isArray(atom) &&
      typeof atom[0] === "string" &&
      containsPreHole(atom, env.holeDefines, env.isHole)
    ) {
      env.state.blockedRelations.add(atom[0]);
    }
  }
};

const scanTopLevelForm = (form: readonly unknown[], env: PreScanEnv): void => {
  const head = form[0];
  if (head === "define" && form.length === 3 && typeof form[1] === "string") {
    if (containsPreHole(form[2], env.holeDefines, env.isHole)) {
      env.holeDefines.add(form[1]);
    }
    return;
  }
  if (head === "fact") {
    scanFactAtoms(form, env);
    return;
  }
  if (head === "rule") {
    const edge = registerRuleEdgesForForm(form, env.state);
    if (edge !== null) {
      env.ruleEdges.push(edge);
      if (containsPreHole(form, env.holeDefines, env.isHole)) {
        env.state.blockedRelations.add(edge.headRelation);
      }
    }
    return;
  }
  if (
    (head === "relation" || head === "invariant") &&
    containsPreHole(form, env.holeDefines, env.isHole)
  ) {
    const rel = extractRelationNameFromForm(form);
    if (rel !== null) {
      env.state.blockedRelations.add(rel);
    }
  }
};

export const preScanLogicProgram = (
  ast: unknown,
  state: LogicLoweringState,
  isHole: (expr: unknown) => boolean,
  initialHoleDefines?: ReadonlySet<string>
): void => {
  const forms: unknown[] = [];
  collectTopLevelForms(ast, forms);
  for (const f of forms) {
    if (Array.isArray(f) && f[0] === "schema") {
      registerSchemaDeclaration(f, state);
    }
  }
  for (const f of forms) {
    if (Array.isArray(f) && f[0] === "relation") {
      registerRelationDeclaration(f, state);
    }
  }
  const env: PreScanEnv = {
    holeDefines: new Set(initialHoleDefines ?? []),
    isHole,
    ruleEdges: [],
    state,
  };
  for (const f of forms) {
    if (Array.isArray(f) && typeof f[0] === "string") {
      scanTopLevelForm(f, env);
    }
  }
  propagatePreScanClosure(env.ruleEdges, state);
};

export const recordBlockedRelationHoles = (
  state: LogicLoweringState,
  relName: string,
  holeIds: readonly string[],
  nonMonotonic = false
): void => {
  state.blockedRelations.add(relName);
  if (nonMonotonic) {
    state.nonMonotonicBlockedRelations.add(relName);
  }
  if (holeIds.length === 0) {
    return;
  }
  const queue = [relName];
  const visited = new Set(queue);
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    state.blockedRelations.add(cur);
    let bucket = state.blockedRelationHoles.get(cur);
    if (bucket === undefined) {
      bucket = new Set();
      state.blockedRelationHoles.set(cur, bucket);
    }
    for (const hid of holeIds) {
      bucket.add(hid);
    }
    for (const next of state.ruleDependents.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
};

export const analyzeFormBlockedUsage = (
  head: string,
  items: readonly unknown[],
  state: LogicLoweringState
): {
  readonly hasNonMonotonicBlockedRef: boolean;
  readonly touchedBlocked: readonly string[];
} => {
  const allRels = new Set<string>();
  const nonMonoRels = new Set<string>();
  const hasHeader = head === "rule" || head === "find";
  const initialNonMono = hasHeader && hasAggregateCall(items[1]);
  for (let i = hasHeader ? 2 : 1; i < items.length; i += 1) {
    collectGoalRelations(items[i], initialNonMono, allRels, nonMonoRels);
  }
  const touchedBlocked = [...allRels].filter((r) =>
    state.blockedRelations.has(r)
  );
  const hasNonMonotonicBlockedRef =
    [...nonMonoRels].some((r) => state.blockedRelations.has(r)) ||
    touchedBlocked.some((r) => state.nonMonotonicBlockedRelations.has(r));
  return { hasNonMonotonicBlockedRef, touchedBlocked };
};
