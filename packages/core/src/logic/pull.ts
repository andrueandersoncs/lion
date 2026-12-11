/**
 * Declarative explicit-stack `pull` and `pull-many` projections over both base and derived relations, with cached FK discovery, `:as`/`:default`/`:limit`, and cycle-safe `...` recursion.
 */

import { Effect } from "effect";
import { type LogicError, logicError } from "@/errors/evaluation";
import type { LogicDatabase } from "@/logic/database";
import { fastTupleKey } from "@/logic/fast-aggregates";
import type { Rows, Tuple } from "@/logic/model";
import { discoverForeignKeys, type ForeignKeyEdge } from "@/logic/ontology";
import {
  clampPullLimit,
  isReverseRefName,
  shouldRecursePull,
} from "@/logic/pull-kernel";
import { isPlainObject, type RelationInfo } from "@/logic/terms";

interface PullTarget {
  readonly relation: RelationInfo;
  readonly tuple: Tuple;
}

interface ResolvedPullTargets {
  readonly many: boolean;
  readonly targets: readonly PullTarget[];
}

interface PullFrame {
  readonly ancestors: ReadonlySet<string>;
  readonly depth: number;
  itemIndex: number;
  readonly maxDepth: number;
  readonly out: Record<string, unknown>;
  readonly pattern: readonly unknown[];
  readonly relation: RelationInfo;
  readonly tuple: Tuple;
}

interface PullContext {
  readonly database: LogicDatabase;
  discoveredFks: readonly ForeignKeyEdge[] | undefined;
}

const rowsForPull = (
  database: LogicDatabase,
  relationName: string
): Rows | undefined => {
  const isDerived = database.rules.some(
    (r) => r.head.relation.name === relationName
  );
  const derived = database.model?.relations.get(relationName);
  if (isDerived && derived !== undefined) {
    return derived;
  }
  if (derived !== undefined && derived.size > 0) {
    return derived;
  }
  const external = database.externalView?.(relationName);
  if (external !== undefined) {
    return external;
  }
  return derived ?? database.facts.get(relationName);
};

const lookupByColumn = (
  database: LogicDatabase,
  rel: RelationInfo,
  colName: string,
  val: unknown
): readonly Tuple[] => {
  const idx = rel.columns.indexOf(colName);
  const rows = rowsForPull(database, rel.name);
  if (idx < 0 || rows === undefined) {
    return [];
  }
  return [...rows.lookup([idx], [val])];
};

const resolveDirectFk = (
  database: LogicDatabase,
  curRel: RelationInfo,
  curTuple: Tuple,
  colName: string
): ResolvedPullTargets | undefined => {
  const refSpec = curRel.references?.[colName];
  if (refSpec === undefined) {
    return undefined;
  }
  const colIdx = curRel.columns.indexOf(colName);
  const dstRel = database.relations.get(refSpec[0]);
  if (colIdx < 0 || dstRel === undefined) {
    return undefined;
  }
  const matched = lookupByColumn(
    database,
    dstRel,
    refSpec[1],
    curTuple[colIdx]
  );
  const dstColIdx = dstRel.columns.indexOf(refSpec[1]);
  const isUniqueKey =
    dstRel.key?.length === 1 &&
    (dstRel.key as readonly number[])[0] === dstColIdx;
  return {
    many: !isUniqueKey,
    targets: matched.map((t) => ({ relation: dstRel, tuple: t })),
  };
};

const resolveBridgeFk = (
  database: LogicDatabase,
  curRel: RelationInfo,
  curTuple: Tuple,
  targetRel: RelationInfo,
  reverse: boolean
): ResolvedPullTargets | undefined => {
  const refs = targetRel.references;
  if (refs === undefined || targetRel.columns.length !== 2) {
    return undefined;
  }
  const c0 = targetRel.columns[0] as string;
  const c1 = targetRel.columns[1] as string;
  const r0 = refs[c0];
  const r1 = refs[c1];
  if (r0 === undefined || r1 === undefined) {
    return undefined;
  }
  const matchCol = reverse ? c1 : c0;
  const matchRef = reverse ? r1 : r0;
  const followIdx = reverse ? 0 : 1;
  const followRef = reverse ? r0 : r1;
  if (matchRef[0] !== curRel.name) {
    return undefined;
  }
  const curKeyIdx = curRel.columns.indexOf(matchRef[1]);
  const dstRel = database.relations.get(followRef[0]);
  if (curKeyIdx < 0 || dstRel === undefined) {
    return undefined;
  }
  const edges = lookupByColumn(
    database,
    targetRel,
    matchCol,
    curTuple[curKeyIdx]
  );
  const outTargets: PullTarget[] = [];
  for (const edge of edges) {
    for (const dt of lookupByColumn(
      database,
      dstRel,
      followRef[1],
      edge[followIdx]
    )) {
      outTargets.push({ relation: dstRel, tuple: dt });
    }
  }
  return { many: true, targets: outTargets };
};

const resolveIncomingFk = (
  ctx: PullContext,
  curRel: RelationInfo,
  curTuple: Tuple,
  targetRel: RelationInfo
): ResolvedPullTargets | undefined => {
  const refs = targetRel.references ?? {};
  for (const [fkCol, fkTarget] of Object.entries(refs)) {
    if (fkTarget[0] !== curRel.name) {
      continue;
    }
    const curColIdx = curRel.columns.indexOf(fkTarget[1]);
    if (curColIdx < 0) {
      continue;
    }
    const matched = lookupByColumn(
      ctx.database,
      targetRel,
      fkCol,
      curTuple[curColIdx]
    );
    return {
      many: true,
      targets: matched.map((t) => ({ relation: targetRel, tuple: t })),
    };
  }
  ctx.discoveredFks ??= discoverForeignKeys(ctx.database);
  for (const edge of ctx.discoveredFks) {
    if (edge.from !== targetRel.name || edge.to !== curRel.name) {
      continue;
    }
    const curColIdx = curRel.columns.indexOf(edge.toColumn);
    if (curColIdx < 0) {
      continue;
    }
    const matched = lookupByColumn(
      ctx.database,
      targetRel,
      edge.fromColumn,
      curTuple[curColIdx]
    );
    return {
      many: true,
      targets: matched.map((t) => ({ relation: targetRel, tuple: t })),
    };
  }
  return undefined;
};

const resolvePullRef = (
  ctx: PullContext,
  curRel: RelationInfo,
  curTuple: Tuple,
  refName: string
): ResolvedPullTargets => {
  const reverse = isReverseRefName(refName);
  const targetName = reverse ? refName.slice(1) : refName;
  if (!reverse) {
    const direct = resolveDirectFk(ctx.database, curRel, curTuple, targetName);
    if (direct !== undefined) {
      return direct;
    }
  }
  const targetRel = ctx.database.relations.get(targetName);
  if (targetRel === undefined) {
    return { many: true, targets: [] };
  }
  return (
    resolveBridgeFk(ctx.database, curRel, curTuple, targetRel, reverse) ??
    resolveIncomingFk(ctx, curRel, curTuple, targetRel) ?? {
      many: true,
      targets: [],
    }
  );
};

const applyPullAttrSpec = (
  frame: PullFrame,
  spec: Record<string, unknown>
): void => {
  const attrName = spec.attr;
  if (typeof attrName !== "string") {
    return;
  }
  const ci = frame.relation.columns.indexOf(attrName);
  const val = ci >= 0 ? frame.tuple[ci] : undefined;
  const outKey = typeof spec.as === "string" ? (spec.as as string) : attrName;
  if (val !== undefined && val !== null) {
    frame.out[outKey] = val;
  } else if (spec.default !== undefined) {
    frame.out[outKey] = spec.default;
  } else if (val === null) {
    frame.out[outKey] = null;
  }
};

const projectRefAttr = (
  targets: readonly PullTarget[],
  projAttr: string,
  many: boolean
): unknown => {
  const vals: unknown[] = [];
  for (const t of targets) {
    const ci = t.relation.columns.indexOf(projAttr);
    if (ci >= 0) {
      vals.push(t.tuple[ci]);
    }
  }
  return many ? vals : vals[0];
};

const pushPullSubframes = (
  frame: PullFrame,
  targets: readonly PullTarget[],
  subPattern: readonly unknown[],
  nextMaxDepth: number,
  many: boolean,
  outKey: string,
  stack: PullFrame[]
): void => {
  const childOutList: Record<string, unknown>[] = [];
  const nextFrames: PullFrame[] = [];
  for (const t of targets) {
    const tKey = `${t.relation.name}\u0000${fastTupleKey(t.tuple)}`;
    if (
      !shouldRecursePull(
        frame.depth + 1,
        nextMaxDepth,
        frame.ancestors.has(tKey)
      )
    ) {
      continue;
    }
    const childOut: Record<string, unknown> = {};
    childOutList.push(childOut);
    const nextAncestors = new Set(frame.ancestors);
    nextAncestors.add(tKey);
    nextFrames.push({
      ancestors: nextAncestors,
      depth: frame.depth + 1,
      itemIndex: 0,
      maxDepth: nextMaxDepth,
      out: childOut,
      pattern: subPattern,
      relation: t.relation,
      tuple: t.tuple,
    });
  }
  if (many) {
    frame.out[outKey] = childOutList;
  } else if (childOutList.length > 0) {
    frame.out[outKey] = childOutList[0];
  }
  for (let ni = 0; ni < nextFrames.length; ni += 1) {
    stack.push(nextFrames.at(-1 - ni) as PullFrame);
  }
};

const applyPullRefSpec = (
  ctx: PullContext,
  frame: PullFrame,
  spec: Record<string, unknown>,
  refName: string,
  stack: PullFrame[]
): void => {
  const reverse = isReverseRefName(refName);
  const outKey =
    typeof spec.as === "string"
      ? (spec.as as string)
      : reverse
        ? refName.slice(1)
        : refName;
  const resolved = resolvePullRef(ctx, frame.relation, frame.tuple, refName);
  const rawLimit = spec.limit;
  const takeCount =
    typeof rawLimit === "number"
      ? clampPullLimit(resolved.targets.length, rawLimit)
      : resolved.targets.length;
  const targets = resolved.targets.slice(0, takeCount);
  if (targets.length === 0) {
    if (spec.default !== undefined) {
      frame.out[outKey] = spec.default;
    } else if (resolved.many) {
      frame.out[outKey] = [];
    }
    return;
  }
  if (typeof spec.attr === "string") {
    frame.out[outKey] = projectRefAttr(targets, spec.attr, resolved.many);
    return;
  }
  const rawDepth = spec.depth;
  const subPattern = Array.isArray(spec.pattern)
    ? (spec.pattern as readonly unknown[])
    : rawDepth === "..." || typeof rawDepth === "number"
      ? frame.pattern
      : ["*"];
  const nextMaxDepth =
    rawDepth === "..."
      ? -1
      : typeof rawDepth === "number"
        ? rawDepth
        : frame.maxDepth;
  pushPullSubframes(
    frame,
    targets,
    subPattern,
    nextMaxDepth,
    resolved.many,
    outKey,
    stack
  );
};

const stepPullItem = (
  ctx: PullContext,
  frame: PullFrame,
  item: unknown,
  stack: PullFrame[]
): void => {
  if (item === "*") {
    for (let ci = 0; ci < frame.relation.columns.length; ci += 1) {
      frame.out[frame.relation.columns[ci] as string] = frame.tuple[ci];
    }
    return;
  }
  if (typeof item === "string") {
    const ci = frame.relation.columns.indexOf(item);
    if (ci >= 0) {
      frame.out[item] = frame.tuple[ci];
    }
    return;
  }
  if (!isPlainObject(item)) {
    return;
  }
  const refName = item.ref;
  if (refName === undefined) {
    applyPullAttrSpec(frame, item);
  } else if (typeof refName === "string") {
    applyPullRefSpec(ctx, frame, item, refName, stack);
  }
};

const pullOneWithContext = (
  ctx: PullContext,
  rel: RelationInfo,
  rows: Rows,
  keyValue: unknown,
  pattern: readonly unknown[]
): Record<string, unknown> | null => {
  const keyCols = rel.key ?? [0];
  const lookupPos =
    keyCols.length > 1 && Array.isArray(keyValue)
      ? keyCols
      : [keyCols[0] as number];
  const lookupVals =
    keyCols.length > 1 && Array.isArray(keyValue)
      ? (keyValue as readonly unknown[])
      : [keyValue];
  let rootTuple: Tuple | undefined;
  for (const matched of rows.lookup(lookupPos, lookupVals)) {
    rootTuple = matched;
    break;
  }
  if (rootTuple === undefined) {
    return null;
  }
  const rootOut: Record<string, unknown> = {};
  const stack: PullFrame[] = [
    {
      ancestors: new Set([`${rel.name}\u0000${fastTupleKey(rootTuple)}`]),
      depth: 0,
      itemIndex: 0,
      maxDepth: -1,
      out: rootOut,
      pattern,
      relation: rel,
      tuple: rootTuple,
    },
  ];
  while (stack.length > 0) {
    const frame = stack.at(-1) as PullFrame;
    if (frame.itemIndex >= frame.pattern.length) {
      stack.pop();
      continue;
    }
    const item = frame.pattern[frame.itemIndex];
    frame.itemIndex += 1;
    stepPullItem(ctx, frame, item, stack);
  }
  return rootOut;
};

/** Declaratively projects a nested hierarchical JSON document from `database` (supporting both base and derived relations) starting at `(relationName, keyValue)`. */
export const pullFromDatabase = (
  database: LogicDatabase,
  relationName: string,
  keyValue: unknown,
  pattern: readonly unknown[]
): Effect.Effect<Record<string, unknown> | null, LogicError> =>
  Effect.suspend(() => {
    const rel = database.relations.get(relationName);
    if (rel === undefined) {
      return logicError(
        `db/pull database error (unknown relation): ${relationName}.`
      );
    }
    const rows = rowsForPull(database, relationName);
    if (rows === undefined) {
      return Effect.succeed(null);
    }
    const ctx: PullContext = { database, discoveredFks: undefined };
    return Effect.succeed(
      pullOneWithContext(ctx, rel, rows, keyValue, pattern)
    );
  });

/** Batch-projects multiple entity keys from `relationName` sharing one cached FK-discovery context. */
export const pullManyFromDatabase = (
  database: LogicDatabase,
  relationName: string,
  keyValues: readonly unknown[],
  pattern: readonly unknown[]
): Effect.Effect<readonly (Record<string, unknown> | null)[], LogicError> =>
  Effect.suspend(() => {
    const rel = database.relations.get(relationName);
    if (rel === undefined) {
      return logicError(
        `db/pull-many database error (unknown relation): ${relationName}.`
      );
    }
    const rows = rowsForPull(database, relationName);
    if (rows === undefined) {
      return Effect.succeed(keyValues.map(() => null));
    }
    const ctx: PullContext = { database, discoveredFks: undefined };
    return Effect.succeed(
      keyValues.map((k) => pullOneWithContext(ctx, rel, rows, k, pattern))
    );
  });
