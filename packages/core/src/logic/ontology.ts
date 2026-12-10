/**
 * Schema discovery, foreign-key inference, semantic relation scoring, query answerability, and certified ontology extraction.
 */

import { emptyFilterProbeMsg } from "@/errors/evaluation";
import type { LogicDatabase } from "@/logic/database";
import type { TupleSet } from "@/logic/model";
import {
  answerabilityCoverage,
  containmentRatio,
  distinctRatio,
  fkConfidence,
  flipFilterOp,
  isColumnUnique,
  isSmallDenseValue,
  scoreRelationParts,
  shouldSkipSelfRef,
} from "@/logic/ontology-kernel";
import { pushMap, type RelationInfo, render, valueKey } from "@/logic/terms";

export interface ColumnUniqueness {
  readonly column: string;
  readonly distinctCount: number;
  readonly distinctRatio: number;
  readonly isKey: boolean;
  readonly isUnique: boolean;
  readonly nullCount: number;
}

export interface RelationUniquenessProfile {
  readonly columns: readonly ColumnUniqueness[];
  readonly relation: string;
  readonly rowCount: number;
}

export interface ForeignKeyEdge {
  readonly confidence: number;
  readonly containment: number;
  readonly from: string;
  readonly fromColumn: string;
  readonly joinMatches: number;
  readonly source: "declared" | "inferred";
  readonly to: string;
  readonly toColumn: string;
}

export interface DiscoverForeignKeysOptions {
  readonly includeInferred?: boolean;
  readonly minContainment?: number;
}

export interface JoinHop {
  readonly direction: "forward" | "reverse";
  readonly from: string;
  readonly fromColumn: string;
  readonly source: "declared" | "inferred";
  readonly to: string;
  readonly toColumn: string;
}

export interface OntologySearchHit {
  readonly certified: boolean;
  readonly columns: readonly string[];
  readonly description?: string;
  readonly joinPaths?: readonly (readonly JoinHop[])[];
  readonly kind: "derived" | "relation";
  readonly matchedFields: readonly string[];
  readonly name: string;
  readonly score: number;
  readonly synonyms: readonly string[];
}

export interface SearchOntologyOptions {
  readonly limit?: number;
  readonly seenRelations?: readonly string[];
}

export interface ConceptCoverage {
  readonly concept: string;
  readonly matchedRelations: readonly string[];
}

export interface AnswerabilityReport {
  readonly answerable: boolean;
  readonly coverage: number;
  readonly covered: readonly ConceptCoverage[];
  readonly joinPaths: readonly (readonly JoinHop[])[];
  readonly missing: readonly string[];
  readonly suggestedRelations: readonly string[];
}

export interface EmptyFilterDiagnostic {
  readonly caseMatches?: readonly string[];
  readonly column: string;
  readonly expected: unknown;
  readonly hint: string;
  readonly kind: "conjunction-empty" | "empty-filter" | "fk-join-mismatch";
  readonly numericRange?: { readonly max: number; readonly min: number };
  readonly operator: string;
  readonly relation: string;
  readonly sampleValues: readonly unknown[];
  readonly soloMatches: number;
  readonly typeMismatches?: readonly unknown[];
}

interface ColumnValues {
  readonly distinctKeys: ReadonlySet<string>;
  readonly nonNullCount: number;
  readonly rawValues: readonly unknown[];
}

interface TargetCandidate {
  readonly column: string;
  readonly relation: string;
  readonly values: ColumnValues;
}

interface ExtractedFilter {
  readonly column: string;
  readonly columnIndex: number;
  readonly operator: FilterOp;
  readonly relation: string;
  readonly value: unknown;
}

interface VarConstraint {
  readonly operator: FilterOp;
  readonly value: unknown;
}

interface FilterSummary {
  readonly caseMatches: string[];
  readonly numericRange:
    | { readonly max: number; readonly min: number }
    | undefined;
  readonly sampleValues: unknown[];
  readonly soloMatches: number;
  readonly typeMismatches: unknown[];
}

type FilterOp = "=" | "<" | "<=" | ">" | ">=";

const STOPWORDS = new Set(
  "a,all,an,and,are,as,at,average,avg,be,between,by,can,could,count,do,does,each,find,for,from,get,had,has,have,how,in,is,least,list,many,max,min,most,not,of,on,or,our,per,should,show,sum,that,the,these,this,those,to,top,total,we,what,when,where,which,who,will,with,would".split(
    ","
  )
);

const SELF_REF_HINTS =
  "parent,manager,supervisor,owner,prev,next,root,ref,target,source".split(",");

const rowsOf = (
  database: LogicDatabase,
  relationName: string
): readonly (readonly unknown[])[] => {
  const derived = database.model?.relations?.get(relationName);
  const base: TupleSet | undefined = database.facts.get(relationName);
  const set = derived !== undefined && derived.size > 0 ? derived : base;
  return set === undefined ? [] : [...set.values()];
};

/** Splits camelCase, snake_case, kebab-case, and prose into lowercase tokens. */
export const tokenizeIdentifier = (text: string): readonly string[] => {
  const spaced = text
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase();
  return spaced.length === 0 ? [] : spaced.split(WHITESPACE_RE);
};

const isSmallDenseDomain = (values: readonly unknown[]): boolean =>
  values.length > 0 && values.every(isSmallDenseValue);

const columnNamesTarget = (column: string, targetRelation: string): boolean => {
  const colTokens = new Set(tokenizeIdentifier(column));
  const targetTokens = tokenizeIdentifier(targetRelation);
  return (
    targetTokens.length > 0 &&
    targetTokens.every((token) => colTokens.has(token))
  );
};

const looksSelfReferential = (column: string): boolean => {
  const tokens = tokenizeIdentifier(column);
  return tokens.some((token) => SELF_REF_HINTS.includes(token));
};

/** Profiles row count and per-column distinctness for a declared relation. */
export const profileRelationUniqueness = (
  database: LogicDatabase,
  relationName: string
): RelationUniquenessProfile | undefined => {
  const relation = database.relations.get(relationName);
  if (relation === undefined) {
    return undefined;
  }
  const rows = rowsOf(database, relationName);
  const rowCount = rows.length;
  const keySet = new Set(relation.key ?? []);
  const columns: ColumnUniqueness[] = relation.columns.map((column, index) => {
    const { distinctKeys, nonNullCount } = collectColumnValues(rows, index);
    const distinctCount = distinctKeys.size;
    const isKey = keySet.has(index);
    return {
      column,
      distinctCount,
      distinctRatio: distinctRatio(distinctCount, nonNullCount),
      isKey,
      isUnique: isColumnUnique(
        relation.key?.length ?? 0,
        isKey,
        nonNullCount,
        distinctCount
      ),
      nullCount: rowCount - nonNullCount,
    };
  });
  return { columns, relation: relationName, rowCount };
};

const collectColumnValues = (
  rows: readonly (readonly unknown[])[],
  index: number
): ColumnValues => {
  const distinctKeys = new Set<string>();
  const rawValues: unknown[] = [];
  let nonNullCount = 0;
  for (const row of rows) {
    const value = row[index];
    if (value !== null && value !== undefined) {
      nonNullCount += 1;
      const key = valueKey(value);
      if (!distinctKeys.has(key)) {
        distinctKeys.add(key);
        rawValues.push(value);
      }
    }
  }
  return { distinctKeys, nonNullCount, rawValues };
};

const measureContainment = (
  source: ColumnValues,
  target: ColumnValues
): { readonly containment: number; readonly joinMatches: number } => {
  if (source.distinctKeys.size === 0 || target.distinctKeys.size === 0) {
    return { containment: 0, joinMatches: 0 };
  }
  let matched = 0;
  for (const key of source.distinctKeys) {
    if (target.distinctKeys.has(key)) {
      matched += 1;
    }
  }
  return {
    containment: containmentRatio(
      matched,
      source.distinctKeys.size,
      target.distinctKeys.size
    ),
    joinMatches: matched,
  };
};

const buildColumnCache = (
  database: LogicDatabase
): Map<string, Map<string, ColumnValues>> => {
  const cache = new Map<string, Map<string, ColumnValues>>();
  for (const [name, relation] of database.relations) {
    const rows = rowsOf(database, name);
    const byColumn = new Map<string, ColumnValues>();
    for (const [i, col] of relation.columns.entries()) {
      byColumn.set(col, collectColumnValues(rows, i));
    }
    cache.set(name, byColumn);
  }
  return cache;
};

const collectTargetCandidates = (
  database: LogicDatabase,
  cache: Map<string, Map<string, ColumnValues>>
): readonly TargetCandidate[] => {
  const targets: TargetCandidate[] = [];
  for (const name of database.relations.keys()) {
    const profile = profileRelationUniqueness(database, name);
    const byColumn = cache.get(name);
    if (profile === undefined || byColumn === undefined) {
      continue;
    }
    for (const colProfile of profile.columns) {
      const values = byColumn.get(colProfile.column);
      if (
        colProfile.isUnique &&
        values !== undefined &&
        values.nonNullCount > 0
      ) {
        targets.push({ column: colProfile.column, relation: name, values });
      }
    }
  }
  return targets;
};

const inferForeignKeysForColumn = (
  sourceRelation: string,
  sourceColumn: string,
  sourceValues: ColumnValues,
  targets: readonly TargetCandidate[],
  declaredKeys: ReadonlySet<string>,
  minContainment: number
): readonly ForeignKeyEdge[] => {
  if (sourceValues.distinctKeys.size === 0) {
    return [];
  }
  const smallDomain = isSmallDenseDomain(sourceValues.rawValues);
  const inferred: ForeignKeyEdge[] = [];
  for (const target of targets) {
    const edgeKey = `${sourceRelation}.${sourceColumn}->${target.relation}.${target.column}`;
    if (declaredKeys.has(edgeKey)) {
      continue;
    }
    if (
      shouldSkipSelfRef(
        sourceRelation,
        sourceColumn,
        target.relation,
        target.column,
        looksSelfReferential(sourceColumn)
      )
    ) {
      continue;
    }
    const namedTarget = columnNamesTarget(sourceColumn, target.relation);
    if (smallDomain && !namedTarget) {
      continue;
    }
    const { containment, joinMatches } = measureContainment(
      sourceValues,
      target.values
    );
    if (joinMatches >= 1 && containment >= minContainment) {
      const confidence = fkConfidence(containment, namedTarget);
      inferred.push({
        confidence,
        containment,
        from: sourceRelation,
        fromColumn: sourceColumn,
        joinMatches,
        source: "inferred",
        to: target.relation,
        toColumn: target.column,
      });
    }
  }
  return inferred;
};

const collectDeclaredForeignKeys = (
  database: LogicDatabase,
  cache: Map<string, Map<string, ColumnValues>>
): {
  readonly declaredKeys: Set<string>;
  readonly edges: ForeignKeyEdge[];
} => {
  const edges: ForeignKeyEdge[] = [];
  const declaredKeys = new Set<string>();
  for (const relation of database.relations.values()) {
    if (relation.references === undefined) {
      continue;
    }
    const srcMap = cache.get(relation.name);
    for (const [col, [targetRel, targetCol]] of Object.entries(
      relation.references
    )) {
      declaredKeys.add(`${relation.name}.${col}->${targetRel}.${targetCol}`);
      const srcVals = srcMap?.get(col);
      const dstVals = cache.get(targetRel)?.get(targetCol);
      const stats =
        srcVals !== undefined && dstVals !== undefined
          ? measureContainment(srcVals, dstVals)
          : { containment: 1, joinMatches: 0 };
      edges.push({
        confidence: 1,
        containment: stats.containment,
        from: relation.name,
        fromColumn: col,
        joinMatches: stats.joinMatches,
        source: "declared",
        to: targetRel,
        toColumn: targetCol,
      });
    }
  }
  return { declaredKeys, edges };
};

const collectInferredForeignKeys = (
  database: LogicDatabase,
  cache: Map<string, Map<string, ColumnValues>>,
  declaredKeys: ReadonlySet<string>,
  minContainment: number
): ForeignKeyEdge[] => {
  const edges: ForeignKeyEdge[] = [];
  const targets = collectTargetCandidates(database, cache);
  for (const relation of database.relations.values()) {
    const srcMap = cache.get(relation.name);
    if (srcMap === undefined) {
      continue;
    }
    for (const column of relation.columns) {
      const srcValues = srcMap.get(column);
      if (srcValues !== undefined) {
        edges.push(
          ...inferForeignKeysForColumn(
            relation.name,
            column,
            srcValues,
            targets,
            declaredKeys,
            minContainment
          )
        );
      }
    }
  }
  return edges;
};

/** Discovers foreign-key edges across declared relations: 1. Emits all declared `references` from `relation` metadata. 2. Infers data-confirmed FKs where source values are contained in a unique/key target column, skipping dense `0..16` domains unless FK-named. */
export const discoverForeignKeys = (
  database: LogicDatabase,
  options: DiscoverForeignKeysOptions = {}
): readonly ForeignKeyEdge[] => {
  const minContainment = options.minContainment ?? 0.8;
  const includeInferred = options.includeInferred ?? true;
  const cache = buildColumnCache(database);
  const { declaredKeys, edges } = collectDeclaredForeignKeys(database, cache);
  if (includeInferred) {
    edges.push(
      ...collectInferredForeignKeys(
        database,
        cache,
        declaredKeys,
        minContainment
      )
    );
  }
  return edges.sort((a, b) =>
    `${a.from}.${a.fromColumn}->${a.to}.${a.toColumn}`.localeCompare(
      `${b.from}.${b.fromColumn}->${b.to}.${b.toColumn}`
    )
  );
};

/** Finds the shortest undirected foreign-key join path between two relations. */
export const findJoinPath = (
  database: LogicDatabase,
  fromRelation: string,
  toRelation: string,
  options: DiscoverForeignKeysOptions = {}
): readonly JoinHop[] | undefined => {
  if (
    !(
      database.relations.has(fromRelation) && database.relations.has(toRelation)
    )
  ) {
    return undefined;
  }
  if (fromRelation === toRelation) {
    return [];
  }
  const edges = discoverForeignKeys(database, options);
  const adjacency = new Map<string, JoinHop[]>();
  const pushHop = (hop: JoinHop) => pushMap(adjacency, hop.from, hop);
  for (const edge of edges) {
    pushHop({
      direction: "forward",
      from: edge.from,
      fromColumn: edge.fromColumn,
      source: edge.source,
      to: edge.to,
      toColumn: edge.toColumn,
    });
    pushHop({
      direction: "reverse",
      from: edge.to,
      fromColumn: edge.toColumn,
      source: edge.source,
      to: edge.from,
      toColumn: edge.fromColumn,
    });
  }
  const visited = new Set<string>([fromRelation]);
  const queue: { readonly node: string; readonly path: readonly JoinHop[] }[] =
    [{ node: fromRelation, path: [] }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    for (const hop of adjacency.get(current.node) ?? []) {
      if (visited.has(hop.to)) {
        continue;
      }
      const nextPath = [...current.path, hop];
      if (hop.to === toRelation) {
        return nextPath;
      }
      visited.add(hop.to);
      queue.push({ node: hop.to, path: nextPath });
    }
  }
  return undefined;
};

const tokenOverlap = (
  queryTokens: readonly string[],
  candidateTokens: readonly string[]
): number => {
  let hits = 0;
  for (const q of queryTokens) {
    if (
      candidateTokens.some((c) => c === q || c.startsWith(q) || q.startsWith(c))
    ) {
      hits += 1;
    }
  }
  return hits;
};

const scoreRelation = (
  relation: RelationInfo,
  queryLower: string,
  queryTokens: readonly string[]
): { readonly matchedFields: readonly string[]; readonly score: number } => {
  const matchedFields: string[] = [];
  const exactName = relation.name.toLowerCase() === queryLower;
  const nameHits = exactName
    ? 0
    : tokenOverlap(queryTokens, tokenizeIdentifier(relation.name));
  if (exactName || nameHits > 0) {
    matchedFields.push("name");
  }
  const synonyms = relation.synonyms ?? [];
  const exactSynonym = synonyms.some((syn) => syn.toLowerCase() === queryLower);
  const synHits = exactSynonym
    ? 0
    : tokenOverlap(queryTokens, synonyms.flatMap(tokenizeIdentifier));
  if (exactSynonym || synHits > 0) {
    matchedFields.push("synonyms");
  }
  const colHits = tokenOverlap(
    queryTokens,
    relation.columns.flatMap(tokenizeIdentifier)
  );
  if (colHits > 0) {
    matchedFields.push("columns");
  }
  const descHits =
    relation.description === undefined
      ? 0
      : tokenOverlap(queryTokens, tokenizeIdentifier(relation.description));
  if (descHits > 0) {
    matchedFields.push("description");
  }
  return {
    matchedFields,
    score: scoreRelationParts(
      exactName,
      nameHits,
      exactSynonym,
      synHits,
      colHits,
      descHits,
      relation.certified === true
    ),
  };
};

const derivedRelationNames = (database: LogicDatabase): ReadonlySet<string> => {
  const derived = new Set<string>();
  for (const rule of database.rules) {
    derived.add(rule.head.relation.name);
  }
  return derived;
};

const joinPathsFromAnchors = (
  database: LogicDatabase,
  seen: readonly string[],
  target: string
): readonly (readonly JoinHop[])[] => {
  const joinPaths: (readonly JoinHop[])[] = [];
  for (const anchor of seen) {
    if (anchor === target) {
      continue;
    }
    const path = findJoinPath(database, anchor, target);
    if (path !== undefined && path.length > 0) {
      joinPaths.push(path);
    }
  }
  return joinPaths;
};

/** Searches declared relations, columns, descriptions, synonyms, and derived rules with certified-relation boosting and optional join-path expansion. */
export const searchOntology = (
  database: LogicDatabase,
  query: string,
  options: SearchOntologyOptions = {}
): readonly OntologySearchHit[] => {
  const queryLower = query.trim().toLowerCase();
  const queryTokens = tokenizeIdentifier(query);
  if (queryTokens.length === 0) {
    return [];
  }
  const derived = derivedRelationNames(database);
  const seen = options.seenRelations ?? [];
  const hits: OntologySearchHit[] = [];
  for (const relation of database.relations.values()) {
    const { matchedFields, score } = scoreRelation(
      relation,
      queryLower,
      queryTokens
    );
    if (score === 0) {
      continue;
    }
    const joinPaths = joinPathsFromAnchors(database, seen, relation.name);
    hits.push({
      certified: relation.certified === true,
      columns: [...relation.columns],
      ...(relation.description === undefined
        ? {}
        : { description: relation.description }),
      ...(joinPaths.length === 0 ? {} : { joinPaths }),
      kind: derived.has(relation.name) ? "derived" : "relation",
      matchedFields,
      name: relation.name,
      score,
      synonyms: [...(relation.synonyms ?? [])],
    });
  }
  hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return options.limit === undefined ? hits : hits.slice(0, options.limit);
};

const extractConcepts = (
  input: string | readonly string[]
): readonly string[] => {
  if (Array.isArray(input)) {
    return input.map((item) => item.trim()).filter((item) => item.length > 0);
  }
  const seen = new Set<string>();
  const concepts: string[] = [];
  for (const token of tokenizeIdentifier(input as string)) {
    if (token.length >= 2 && !STOPWORDS.has(token) && !seen.has(token)) {
      seen.add(token);
      concepts.push(token);
    }
  }
  return concepts;
};

/** Pre-flight answerability check: grades how well the database ontology covers a natural-language question or explicit list of domain concepts. */
export const checkAnswerable = (
  database: LogicDatabase,
  input: string | readonly string[]
): AnswerabilityReport => {
  const concepts = extractConcepts(input);
  const covered: ConceptCoverage[] = [];
  const missing: string[] = [];
  const suggested = new Set<string>();
  for (const concept of concepts) {
    const matches = searchOntology(database, concept, { limit: 3 });
    if (matches.length === 0) {
      missing.push(concept);
    } else {
      const names = matches.map((hit) => hit.name);
      covered.push({ concept, matchedRelations: names });
      if (names[0] !== undefined) {
        suggested.add(names[0]);
      }
    }
  }
  const suggestedRelations = [...suggested].sort();
  const joinPaths: (readonly JoinHop[])[] = [];
  for (let i = 0; i < suggestedRelations.length - 1; i += 1) {
    const from = suggestedRelations[i];
    const to = suggestedRelations[i + 1];
    if (from !== undefined && to !== undefined) {
      const path = findJoinPath(database, from, to);
      if (path !== undefined && path.length > 0) {
        joinPaths.push(path);
      }
    }
  }
  const coverage = answerabilityCoverage(covered.length, concepts.length);
  return {
    answerable: missing.length === 0,
    coverage,
    covered,
    joinPaths,
    missing,
    suggestedRelations,
  };
};

const isVariableToken = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("?");

const isGroundLiteral = (value: unknown): boolean =>
  typeof value === "string"
    ? !value.startsWith("?")
    : typeof value === "number" || typeof value === "boolean" || value === null;

const extractGoalList = (expression: unknown): readonly unknown[] => {
  if (!Array.isArray(expression) || expression.length === 0) {
    return [];
  }
  const head = expression[0];
  if (head === "begin") {
    return extractGoalList(expression.at(-1));
  }
  if (head === "find" && expression.length >= 3) {
    return extractGoalList(expression[2]);
  }
  if (head === "query" && expression.length >= 2) {
    return extractGoalList(expression[1]);
  }
  if (head === "and") {
    return expression.slice(1).flatMap(extractGoalList);
  }
  return [expression];
};

const collectVariableConstraints = (
  goals: readonly unknown[]
): Map<string, VarConstraint[]> => {
  const map = new Map<string, VarConstraint[]>();
  for (const goal of goals) {
    if (
      !Array.isArray(goal) ||
      goal.length !== 3 ||
      typeof goal[0] !== "string"
    ) {
      continue;
    }
    const op = COMPARISON_OPS[goal[0]];
    if (op === undefined) {
      continue;
    }
    if (isVariableToken(goal[1]) && isGroundLiteral(goal[2])) {
      pushMap(map, goal[1], { operator: op, value: goal[2] });
    } else if (isGroundLiteral(goal[1]) && isVariableToken(goal[2])) {
      pushMap(map, goal[2], { operator: flipFilterOp(op), value: goal[1] });
    }
  }
  return map;
};

const extractGoalFilters = (
  relation: RelationInfo,
  goal: readonly unknown[],
  varConstraints: ReadonlyMap<string, VarConstraint[]>,
  filters: ExtractedFilter[]
): void => {
  for (let i = 0; i < relation.columns.length; i += 1) {
    const arg = goal[i + 1];
    const column = relation.columns[i];
    if (column === undefined) {
      continue;
    }
    if (isGroundLiteral(arg)) {
      filters.push({
        column,
        columnIndex: i,
        operator: "=",
        relation: relation.name,
        value: arg,
      });
    } else if (isVariableToken(arg)) {
      for (const constraint of varConstraints.get(arg) ?? []) {
        filters.push({
          column,
          columnIndex: i,
          operator: constraint.operator,
          relation: relation.name,
          value: constraint.value,
        });
      }
    }
  }
};

const extractFiltersFromQuery = (
  database: LogicDatabase,
  query: unknown
): readonly ExtractedFilter[] => {
  const goals = extractGoalList(query);
  const varConstraints = collectVariableConstraints(goals);
  const filters: ExtractedFilter[] = [];
  for (const goal of goals) {
    if (!Array.isArray(goal) || typeof goal[0] !== "string") {
      continue;
    }
    const relation = database.relations.get(goal[0]);
    if (relation !== undefined && goal.length - 1 === relation.columns.length) {
      extractGoalFilters(relation, goal, varConstraints, filters);
    }
  }
  return filters;
};

const matchesOperator = (
  actual: unknown,
  operator: FilterOp,
  expected: unknown
): boolean => {
  if (operator === "=") {
    return valueKey(actual) === valueKey(expected);
  }
  return (
    typeof actual === "number" &&
    typeof expected === "number" &&
    NUM_CMP[operator](actual, expected)
  );
};

const emptyFilterHint = (
  relation: string,
  column: string,
  op: string,
  val: string,
  kind: string,
  detail: string
): string => emptyFilterProbeMsg(relation, column, op, val, kind, detail);

const buildFilterHint = (
  filter: ExtractedFilter,
  summary: FilterSummary
): string => {
  const v = JSON.stringify(render(filter.value));
  if (summary.caseMatches.length > 0) {
    return emptyFilterHint(
      filter.relation,
      filter.column,
      filter.operator,
      v,
      "case-insensitive",
      JSON.stringify(summary.caseMatches)
    );
  }
  if (summary.typeMismatches.length > 0) {
    return emptyFilterHint(
      filter.relation,
      filter.column,
      filter.operator,
      v,
      "type-mismatched",
      JSON.stringify(summary.typeMismatches)
    );
  }
  if (summary.numericRange !== undefined) {
    return emptyFilterHint(
      filter.relation,
      filter.column,
      filter.operator,
      v,
      "numeric range",
      `${summary.numericRange.min}..${summary.numericRange.max}`
    );
  }
  return summary.sampleValues.length > 0
    ? emptyFilterHint(
        filter.relation,
        filter.column,
        filter.operator,
        v,
        "sample values",
        JSON.stringify(summary.sampleValues)
      )
    : emptyFilterHint(
        filter.relation,
        filter.column,
        filter.operator,
        v,
        "no rows",
        "empty"
      );
};

const recordDistinct = (
  cell: unknown,
  expected: unknown,
  expectedLower: string | undefined,
  summary: FilterSummary
): void => {
  if (summary.sampleValues.length < 8) {
    summary.sampleValues.push(render(cell));
  }
  if (
    expectedLower !== undefined &&
    typeof cell === "string" &&
    cell.toLowerCase() === expectedLower &&
    cell !== expected
  ) {
    summary.caseMatches.push(cell);
  }
  if (
    (typeof expected === "number" &&
      typeof cell === "string" &&
      cell === String(expected)) ||
    (typeof expected === "string" &&
      typeof cell === "number" &&
      String(cell) === expected)
  ) {
    summary.typeMismatches.push(cell);
  }
};

const summarizeColumnForFilter = (
  rows: readonly (readonly unknown[])[],
  filter: ExtractedFilter
): FilterSummary => {
  const summary: {
    caseMatches: string[];
    numericRange: { readonly max: number; readonly min: number } | undefined;
    sampleValues: unknown[];
    soloMatches: number;
    typeMismatches: unknown[];
  } = {
    caseMatches: [],
    numericRange: undefined,
    sampleValues: [],
    soloMatches: 0,
    typeMismatches: [],
  };
  const distinctKeys = new Set<string>();
  let minNum: number | undefined;
  let maxNum: number | undefined;
  const expectedLower =
    typeof filter.value === "string" ? filter.value.toLowerCase() : undefined;
  for (const row of rows) {
    const cell = row[filter.columnIndex];
    if (matchesOperator(cell, filter.operator, filter.value)) {
      summary.soloMatches += 1;
    }
    const key = valueKey(cell);
    if (!distinctKeys.has(key)) {
      distinctKeys.add(key);
      recordDistinct(cell, filter.value, expectedLower, summary);
    }
    if (typeof cell === "number" && Number.isFinite(cell)) {
      minNum = minNum === undefined ? cell : Math.min(minNum, cell);
      maxNum = maxNum === undefined ? cell : Math.max(maxNum, cell);
    }
  }
  if (minNum !== undefined && maxNum !== undefined) {
    summary.numericRange = { max: maxNum, min: minNum };
  }
  return summary;
};

const diagnoseSingleFilter = (
  rows: readonly (readonly unknown[])[],
  filter: ExtractedFilter
): EmptyFilterDiagnostic => {
  const summary = summarizeColumnForFilter(rows, filter);
  const {
    caseMatches,
    numericRange,
    sampleValues,
    soloMatches,
    typeMismatches,
  } = summary;
  return {
    ...(caseMatches.length === 0 ? {} : { caseMatches }),
    column: filter.column,
    expected: render(filter.value),
    hint:
      soloMatches === 0
        ? buildFilterHint(filter, summary)
        : emptyFilterHint(
            filter.relation,
            filter.column,
            filter.operator,
            JSON.stringify(render(filter.value)),
            "joined empty",
            `${soloMatches} solo`
          ),
    kind: soloMatches === 0 ? "empty-filter" : "conjunction-empty",
    ...(numericRange === undefined ? {} : { numericRange }),
    operator: filter.operator,
    relation: filter.relation,
    sampleValues,
    soloMatches,
    ...(typeMismatches.length === 0 ? {} : { typeMismatches }),
  };
};

interface JoinedColumnUse {
  readonly column: string;
  readonly columnIndex: number;
  readonly relation: string;
}

const collectVarJoinUses = (
  database: LogicDatabase,
  goals: readonly unknown[]
): ReadonlyMap<string, readonly JoinedColumnUse[]> => {
  const byVar = new Map<string, JoinedColumnUse[]>();
  for (const goal of goals) {
    if (!Array.isArray(goal) || typeof goal[0] !== "string") {
      continue;
    }
    const relation = database.relations.get(goal[0]);
    if (relation === undefined || goal.length - 1 !== relation.columns.length) {
      continue;
    }
    for (let i = 0; i < relation.columns.length; i += 1) {
      const arg = goal[i + 1];
      const column = relation.columns[i];
      if (column !== undefined && isVariableToken(arg) && arg !== "?_") {
        pushMap(byVar, arg, {
          column,
          columnIndex: i,
          relation: relation.name,
        });
      }
    }
  }
  return byVar;
};

const fkMatchesPair = (
  fk: ForeignKeyEdge,
  left: JoinedColumnUse,
  right: JoinedColumnUse
): boolean =>
  (fk.from === left.relation && fk.to === right.relation) ||
  (fk.from === right.relation && fk.to === left.relation);

const fkMatchesExactColumns = (
  fk: ForeignKeyEdge,
  left: JoinedColumnUse,
  right: JoinedColumnUse
): boolean =>
  (fk.from === left.relation &&
    fk.fromColumn === left.column &&
    fk.to === right.relation &&
    fk.toColumn === right.column) ||
  (fk.from === right.relation &&
    fk.fromColumn === right.column &&
    fk.to === left.relation &&
    fk.toColumn === left.column);

const diagnoseSingleFkJoin = (
  database: LogicDatabase,
  edges: readonly ForeignKeyEdge[],
  left: JoinedColumnUse,
  right: JoinedColumnUse
): EmptyFilterDiagnostic | undefined => {
  if (left.relation === right.relation) {
    return undefined;
  }
  const leftRows = rowsOf(database, left.relation);
  const rightRows = rowsOf(database, right.relation);
  if (leftRows.length === 0 || rightRows.length === 0) {
    return undefined;
  }
  const rightKeys = new Set(
    rightRows.map((row) => valueKey(row[right.columnIndex]))
  );
  const hasOverlap = leftRows.some((row) =>
    rightKeys.has(valueKey(row[left.columnIndex]))
  );
  if (hasOverlap) {
    return undefined;
  }
  const fk = edges.find((edge) => fkMatchesPair(edge, left, right));
  if (fk === undefined) {
    return undefined;
  }
  const exact = fkMatchesExactColumns(fk, left, right);
  const hint = emptyFilterHint(
    left.relation,
    left.column,
    "join",
    `${right.relation}.${right.column}`,
    exact ? "orphan foreign key" : "fk-join-mismatch",
    `${fk.from}.${fk.fromColumn} -> ${fk.to}.${fk.toColumn}`
  );
  return {
    column: left.column,
    expected: `${right.relation}.${right.column}`,
    hint,
    kind: "fk-join-mismatch",
    operator: "join",
    relation: left.relation,
    sampleValues: leftRows
      .slice(0, 5)
      .map((row) => render(row[left.columnIndex])),
    soloMatches: 0,
  };
};

const diagnoseFkJoinMismatches = (
  database: LogicDatabase,
  goals: readonly unknown[]
): readonly EmptyFilterDiagnostic[] => {
  const byVar = collectVarJoinUses(database, goals);
  const edges = discoverForeignKeys(database);
  if (edges.length === 0) {
    return [];
  }
  const out: EmptyFilterDiagnostic[] = [];
  const seen = new Set<string>();
  for (const uses of byVar.values()) {
    for (let i = 0; i < uses.length; i += 1) {
      for (let j = i + 1; j < uses.length; j += 1) {
        const left = uses[i];
        const right = uses[j];
        if (left === undefined || right === undefined) {
          continue;
        }
        const key = `${left.relation}.${left.column}=${right.relation}.${right.column}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        const diag = diagnoseSingleFkJoin(database, edges, left, right);
        if (diag !== undefined) {
          out.push(diag);
        }
      }
    }
  }
  return out;
};

/** Probes an empty query by testing single-relation literal filters and joined foreign-key columns, reporting case/type mismatches, numeric ranges, sample values, FK join mismatches, or conjunction emptiness. */
export const probeEmptyQuery = (
  database: LogicDatabase,
  query: unknown
): readonly EmptyFilterDiagnostic[] => {
  const goals = extractGoalList(query);
  const fkDiags = diagnoseFkJoinMismatches(database, goals);
  const filters = extractFiltersFromQuery(database, query);
  const results = filters.map((filter) =>
    diagnoseSingleFilter(rowsOf(database, filter.relation), filter)
  );
  const zeroMatches = results.filter((diag) => diag.soloMatches === 0);
  if (zeroMatches.length > 0) {
    return [...zeroMatches, ...fkDiags];
  }
  return [...fkDiags, ...results];
};

const WHITESPACE_RE = /\s+/;

const COMPARISON_OPS: Readonly<Record<string, FilterOp>> = {
  "=": "=",
  "<": "<",
  "<=": "<=",
  ">": ">",
  ">=": ">=",
  "number/<": "<",
  "number/<=": "<=",
  "number/=": "=",
  "number/>": ">",
  "number/>=": ">=",
  "number/equals?": "=",
  "string/equals?": "=",
  "value/equals?": "=",
};

const NUM_CMP: Readonly<
  Record<Exclude<FilterOp, "=">, (a: number, b: number) => boolean>
> = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
};
