/**
 * Semantic ontology, foreign-key discovery, join-path routing, answerability
 * grading, and empty-result filter probing for Lion logic databases.
 *
 * Pure and zero-I/O: operates directly on an in-memory `LogicDatabase`.
 */
import type { LogicDatabase } from "@/logic/database";
import type { TupleSet } from "@/logic/model";
import { type RelationInfo, render, valueKey } from "@/logic/terms";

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
  readonly kind: "conjunction-empty" | "empty-filter";
  readonly numericRange?: { readonly max: number; readonly min: number };
  readonly operator: string;
  readonly relation: string;
  readonly sampleValues: readonly unknown[];
  readonly soloMatches: number;
  readonly typeMismatches?: readonly unknown[];
}

const STOPWORDS = new Set([
  "a",
  "all",
  "an",
  "and",
  "are",
  "as",
  "at",
  "average",
  "avg",
  "be",
  "between",
  "by",
  "can",
  "could",
  "count",
  "do",
  "does",
  "each",
  "find",
  "for",
  "from",
  "get",
  "had",
  "has",
  "have",
  "how",
  "in",
  "is",
  "least",
  "list",
  "many",
  "max",
  "min",
  "most",
  "not",
  "of",
  "on",
  "or",
  "our",
  "per",
  "should",
  "show",
  "sum",
  "that",
  "the",
  "these",
  "this",
  "those",
  "to",
  "top",
  "total",
  "we",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "would",
]);

const SELF_REF_HINTS = [
  "parent",
  "manager",
  "supervisor",
  "owner",
  "prev",
  "next",
  "root",
  "ref",
  "target",
  "source",
];

const rowsOf = (
  database: LogicDatabase,
  relationName: string
): readonly (readonly unknown[])[] => {
  const derived = database.model?.relations.get(relationName);
  const base: TupleSet | undefined = database.facts.get(relationName);
  const set = derived !== undefined && derived.size > 0 ? derived : base;
  return set === undefined ? [] : [...set.values()];
};

const WHITESPACE_RE = /\s+/;

/** Splits camelCase, snake_case, kebab-case, and prose into lowercase tokens. */
export const tokenizeIdentifier = (text: string): readonly string[] => {
  const spaced = text
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase();
  return spaced.length === 0 ? [] : spaced.split(WHITESPACE_RE);
};

const isSmallDenseDomain = (values: readonly unknown[]): boolean => {
  if (values.length === 0) {
    return false;
  }
  return values.every(
    (value) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 16
  );
};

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
    const distinct = new Set<string>();
    let nullCount = 0;
    for (const row of rows) {
      const value = row[index];
      if (value === null || value === undefined) {
        nullCount += 1;
      } else {
        distinct.add(valueKey(value));
      }
    }
    const nonNull = rowCount - nullCount;
    const distinctCount = distinct.size;
    const distinctRatio = nonNull === 0 ? 0 : distinctCount / nonNull;
    return {
      column,
      distinctCount,
      distinctRatio,
      isKey: keySet.has(index),
      isUnique:
        (relation.key?.length === 1 && keySet.has(index)) ||
        (nonNull >= 2 && distinctCount === nonNull),
      nullCount,
    };
  });
  return { columns, relation: relationName, rowCount };
};

interface ColumnValues {
  readonly distinctKeys: ReadonlySet<string>;
  readonly nonNullCount: number;
  readonly rawValues: readonly unknown[];
}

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
    containment: matched / source.distinctKeys.size,
    joinMatches: matched,
  };
};

interface TargetCandidate {
  readonly column: string;
  readonly relation: string;
  readonly values: ColumnValues;
}

const buildColumnCache = (
  database: LogicDatabase
): Map<string, Map<string, ColumnValues>> => {
  const cache = new Map<string, Map<string, ColumnValues>>();
  for (const [name, relation] of database.relations) {
    const rows = rowsOf(database, name);
    const byColumn = new Map<string, ColumnValues>();
    for (let i = 0; i < relation.columns.length; i += 1) {
      const col = relation.columns[i];
      if (col !== undefined) {
        byColumn.set(col, collectColumnValues(rows, i));
      }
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
      target.relation === sourceRelation &&
      (target.column === sourceColumn || !looksSelfReferential(sourceColumn))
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
      const confidence = Math.min(1, containment * (namedTarget ? 1 : 0.9));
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

/**
 * Discovers foreign-key edges across declared relations:
 * 1. Emits all declared `references` from `relation` metadata.
 * 2. Infers data-confirmed FKs where source values are contained in a unique/key
 *    target column, skipping dense `0..16` domains unless FK-named.
 */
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
  const pushHop = (hop: JoinHop) => {
    const list = adjacency.get(hop.from) ?? [];
    list.push(hop);
    adjacency.set(hop.from, list);
  };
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
  let score = 0;
  const matchedFields: string[] = [];

  if (relation.name.toLowerCase() === queryLower) {
    score += 12;
    matchedFields.push("name");
  } else {
    const nameHits = tokenOverlap(
      queryTokens,
      tokenizeIdentifier(relation.name)
    );
    if (nameHits > 0) {
      score += nameHits * 5;
      matchedFields.push("name");
    }
  }

  const synonyms = relation.synonyms ?? [];
  const exactSynonym = synonyms.some((syn) => syn.toLowerCase() === queryLower);
  if (exactSynonym) {
    score += 10;
    matchedFields.push("synonyms");
  } else {
    const synTokens = synonyms.flatMap(tokenizeIdentifier);
    const synHits = tokenOverlap(queryTokens, synTokens);
    if (synHits > 0) {
      score += synHits * 5;
      matchedFields.push("synonyms");
    }
  }

  const colHits = tokenOverlap(
    queryTokens,
    relation.columns.flatMap(tokenizeIdentifier)
  );
  if (colHits > 0) {
    score += colHits * 3;
    matchedFields.push("columns");
  }

  if (relation.description !== undefined) {
    const descHits = tokenOverlap(
      queryTokens,
      tokenizeIdentifier(relation.description)
    );
    if (descHits > 0) {
      score += descHits * 2;
      matchedFields.push("description");
    }
  }

  if (score > 0 && relation.certified === true) {
    score += 2;
  }

  return { matchedFields, score };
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

/**
 * Searches declared relations, columns, descriptions, synonyms, and derived
 * rules with certified-relation boosting and optional join-path expansion.
 */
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

/**
 * Pre-flight answerability check: grades how well the database ontology covers
 * a natural-language question or explicit list of domain concepts.
 */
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

  const coverage = concepts.length === 0 ? 1 : covered.length / concepts.length;
  return {
    answerable: missing.length === 0,
    coverage,
    covered,
    joinPaths,
    missing,
    suggestedRelations,
  };
};

interface ExtractedFilter {
  readonly column: string;
  readonly columnIndex: number;
  readonly operator: "=" | "<" | "<=" | ">" | ">=";
  readonly relation: string;
  readonly value: unknown;
}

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

const COMPARISON_OPS: Readonly<Record<string, "=" | "<" | "<=" | ">" | ">=">> =
  {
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

const FLIP_OP: Readonly<
  Record<"<" | "<=" | "=" | ">" | ">=", "<" | "<=" | "=" | ">" | ">=">
> = {
  "<": ">",
  "<=": ">=",
  "=": "=",
  ">": "<",
  ">=": "<=",
};

const collectVariableConstraints = (
  goals: readonly unknown[]
): Map<
  string,
  {
    readonly operator: "=" | "<" | "<=" | ">" | ">=";
    readonly value: unknown;
  }[]
> => {
  const map = new Map<
    string,
    {
      readonly operator: "=" | "<" | "<=" | ">" | ">=";
      readonly value: unknown;
    }[]
  >();
  const add = (
    variable: string,
    operator: "=" | "<" | "<=" | ">" | ">=",
    value: unknown
  ) => {
    const list = map.get(variable) ?? [];
    list.push({ operator, value });
    map.set(variable, list);
  };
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
      add(goal[1], op, goal[2]);
    } else if (isGroundLiteral(goal[1]) && isVariableToken(goal[2])) {
      add(goal[2], FLIP_OP[op], goal[1]);
    }
  }
  return map;
};

const extractGoalFilters = (
  relation: RelationInfo,
  goal: readonly unknown[],
  varConstraints: ReadonlyMap<
    string,
    {
      readonly operator: "=" | "<" | "<=" | ">" | ">=";
      readonly value: unknown;
    }[]
  >,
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
  operator: "=" | "<" | "<=" | ">" | ">=",
  expected: unknown
): boolean => {
  if (operator === "=") {
    return valueKey(actual) === valueKey(expected);
  }
  if (typeof actual !== "number" || typeof expected !== "number") {
    return false;
  }
  if (operator === "<") {
    return actual < expected;
  }
  if (operator === "<=") {
    return actual <= expected;
  }
  if (operator === ">") {
    return actual > expected;
  }
  return actual >= expected;
};

const buildFilterHint = (
  filter: ExtractedFilter,
  caseMatches: readonly string[],
  typeMismatches: readonly unknown[],
  numericRange: { readonly max: number; readonly min: number } | undefined,
  sampleValues: readonly unknown[]
): string => {
  const base = `Column "${filter.column}" of "${filter.relation}" has no row matching ${filter.operator} ${JSON.stringify(render(filter.value))}`;
  if (caseMatches.length > 0) {
    return `${base}, but matches case-insensitively: ${JSON.stringify(caseMatches)}.`;
  }
  if (typeMismatches.length > 0) {
    return `${base}, but has type-mismatched value(s): ${JSON.stringify(typeMismatches)}.`;
  }
  if (numericRange !== undefined && typeof filter.value === "number") {
    return `${base} (actual numeric range: ${numericRange.min}..${numericRange.max}).`;
  }
  return sampleValues.length > 0
    ? `${base}. Sample values: ${JSON.stringify(sampleValues)}.`
    : `${base} (relation has no rows).`;
};

const isTypeMismatch = (expected: unknown, cell: unknown): boolean =>
  (typeof expected === "number" &&
    typeof cell === "string" &&
    cell === String(expected)) ||
  (typeof expected === "string" &&
    typeof cell === "number" &&
    String(cell) === expected);

const isCaseMismatch = (
  expected: unknown,
  expectedLower: string | undefined,
  cell: unknown
): cell is string =>
  expectedLower !== undefined &&
  typeof cell === "string" &&
  cell.toLowerCase() === expectedLower &&
  cell !== expected;

const recordDistinctCell = (
  cell: unknown,
  filterValue: unknown,
  expectedLower: string | undefined,
  sampleValues: unknown[],
  caseMatches: string[],
  typeMismatches: unknown[]
): void => {
  if (sampleValues.length < 8) {
    sampleValues.push(render(cell));
  }
  if (isCaseMismatch(filterValue, expectedLower, cell)) {
    caseMatches.push(cell);
  }
  if (isTypeMismatch(filterValue, cell)) {
    typeMismatches.push(cell);
  }
};

const summarizeColumnForFilter = (
  rows: readonly (readonly unknown[])[],
  filter: ExtractedFilter
) => {
  let soloMatches = 0;
  const distinctKeys = new Set<string>();
  const sampleValues: unknown[] = [];
  const caseMatches: string[] = [];
  const typeMismatches: unknown[] = [];
  let minNum: number | undefined;
  let maxNum: number | undefined;
  const expectedLower =
    typeof filter.value === "string" ? filter.value.toLowerCase() : undefined;

  for (const row of rows) {
    const cell = row[filter.columnIndex];
    if (matchesOperator(cell, filter.operator, filter.value)) {
      soloMatches += 1;
    }
    const key = valueKey(cell);
    if (!distinctKeys.has(key)) {
      distinctKeys.add(key);
      recordDistinctCell(
        cell,
        filter.value,
        expectedLower,
        sampleValues,
        caseMatches,
        typeMismatches
      );
    }
    if (typeof cell === "number" && Number.isFinite(cell)) {
      minNum = minNum === undefined ? cell : Math.min(minNum, cell);
      maxNum = maxNum === undefined ? cell : Math.max(maxNum, cell);
    }
  }
  const numericRange =
    minNum !== undefined && maxNum !== undefined
      ? { max: maxNum, min: minNum }
      : undefined;
  return {
    caseMatches,
    numericRange,
    sampleValues,
    soloMatches,
    typeMismatches,
  };
};

const diagnoseSingleFilter = (
  rows: readonly (readonly unknown[])[],
  filter: ExtractedFilter
): EmptyFilterDiagnostic => {
  const {
    caseMatches,
    numericRange,
    sampleValues,
    soloMatches,
    typeMismatches,
  } = summarizeColumnForFilter(rows, filter);

  return {
    ...(caseMatches.length === 0 ? {} : { caseMatches }),
    column: filter.column,
    expected: render(filter.value),
    hint:
      soloMatches === 0
        ? buildFilterHint(
            filter,
            caseMatches,
            typeMismatches,
            numericRange,
            sampleValues
          )
        : `Filter "${filter.relation}.${filter.column} ${filter.operator} ${JSON.stringify(render(filter.value))}" matched ${soloMatches} row(s) alone, so the combination of filters or joins eliminated all rows.`,
    kind: soloMatches === 0 ? "empty-filter" : "conjunction-empty",
    ...(numericRange === undefined ? {} : { numericRange }),
    operator: filter.operator,
    relation: filter.relation,
    sampleValues,
    soloMatches,
    ...(typeMismatches.length === 0 ? {} : { typeMismatches }),
  };
};

/**
 * Probes an empty query by testing each single-relation literal filter on its
 * own and reporting case mismatches, type mismatches, numeric ranges, sample
 * values, or conjunction-only emptiness.
 */
export const probeEmptyQuery = (
  database: LogicDatabase,
  query: unknown
): readonly EmptyFilterDiagnostic[] => {
  const filters = extractFiltersFromQuery(database, query);
  if (filters.length === 0) {
    return [];
  }
  const results = filters.map((filter) =>
    diagnoseSingleFilter(rowsOf(database, filter.relation), filter)
  );
  const zeroMatches = results.filter((diag) => diag.soloMatches === 0);
  return zeroMatches.length > 0 ? zeroMatches : results;
};
