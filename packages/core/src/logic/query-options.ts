// Generated from specs/query-options.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Options for `query`, `invariant`, `relation`, `retract`, and `define` forms: validation, sorting, paging, and assertion checking.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isMergeLambdaForm accepts direct lambdas and closed lambda IIFEs while rejecting non-lambdas (proved: true, proof/valid?: true)
 * - [prove] isNonEmptyString accepts trimmed non-empty strings and rejects whitespace-only or non-string values (proved: true, proof/valid?: true)
 * - [prove] capitalizeForm uppercases the leading character of every Lion form name (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { AGGREGATORS } from "@/logic/aggregates";
import { isNonNegativeInt as isCount, isValidAssert, repeatedIn, useTopKSelection, validateKeyColumns } from "@/logic/query-options-kernel";
import { compareValues, type CustomMerge, isPlainObject, show } from "@/logic/terms";
import { fitsForm } from "@/schemas/evaluation";

interface IndexedRow {
  readonly index: number;
  readonly row: Record<string, unknown>;
}

interface SortKey {
  readonly descending: boolean;
  readonly name: string;
}

export interface QueryOptions {
  readonly assert?: Assertion;
  readonly limit?: number;
  readonly offset?: number;
  readonly order: readonly SortKey[];
  readonly stats?: boolean;
}

export type Assertion = "some" | "none";

/** The options each form takes, and an options record to show in messages. */
const FORMS = { "define": { "example": "{\"persist\": true}", "names": ["persist"] }, "invariant": { "example": "{\"assert\": \"none\"}", "names": ["assert"] }, "query": { "example": "{\"order\": \"-points\", \"limit\": 10}", "names": ["order", "limit", "offset", "assert", "stats"] }, "relation": { "example": "{\"key\": [\"id\"]}", "names": ["key", "schema", "merge", "backfill", "description", "fulltext", "synonyms", "certified", "history", "references"] }, "retract": { "example": "{\"where\": [\"source\", \"?s\", \"?_\", \"?_\", \"?_\", \"tertiary\", \"?_\"]}", "names": ["where"] } };

/** Every option key accepted by any Lion form, derived from the canonical `FORMS` table. */
export const FORM_OPTION_NAMES: readonly string[] = [...(new Set((Object.values(FORMS)).flatMap(((form) => form.names)))).values()];

/** `"-points"` sorts by `?points` in descending order; a `?` is optional. */
const SORT_KEY = /^(-?)\??([A-Za-z_][\w-]*)$/;

const MERGES = (Object.keys(AGGREGATORS)).map(((kind) => `"aggregate/${kind}"`));

const fail = (message: string): Effect.Effect<never, LogicError> =>
  Effect.fail(new LogicError({ message }));

/** Capitalizes the first character of a Lion form name for error messages. */
const capitalizeForm = (form: string): string =>
  `${((form).slice(0, 1)).toUpperCase()}${(form).slice(1)}`;

/** Validates that `options` is a plain record whose keys all belong to `names`, using the standard options-record and unknown-option wording. */
export const checkOptionRecord = (subject: string, form: string, example: string, names: readonly string[], options: unknown): Effect.Effect<Record<string, unknown>, LogicError> => {
  if (!(isPlainObject(options))) {
    return fail(optionsRecordMsg(`${subject}${" options"}`, example, show(options)));
  }
  const unknownKey = (Object.keys(options)).find(((key) => !((names).includes(key))));
  if (unknownKey !== undefined) {
    const known = (names).length === 1 ? "" : "";
    return fail(`Unknown ${form} option "${unknownKey}"; allowed: ${(names.map(((name) => `"${name}"`))).join(", ")}.`);
  }
  return Effect.succeed(options);
};

/** Reads the options record of a form, and fails with what is wrong with it. */
export const readOptions = (form: keyof typeof FORMS, options: unknown): Effect.Effect<Record<string, unknown>, LogicError> =>
  Effect.flatMap(checkOptionRecord(capitalizeForm(form), form, FORMS[form].example, FORMS[form].names, options), ((checked) => {
  const count = (["limit", "offset"]).find(((name) => (checked[name] !== undefined) && !(isCount(checked[name]))));
  if (count !== undefined) {
    return fail(`The ${form} option "${count}" must be a whole number of at least 0, but found ${show(checked[count])}.`);
  }
  const assertVal = checked.assert;
  return isValidAssert(assertVal) ? Effect.succeed(checked) : fail(assertOptionMsg(form, show(assertVal)));
}));

const parseOrder = (order: unknown, outputs: readonly string[] | undefined): Effect.Effect<readonly SortKey[], LogicError> =>
  Effect.gen(function* () {
  const specs = (typeof order) === "string" ? [order] : order;
  if (!((Array.isArray(specs) && (specs).every(((spec) => (typeof spec) === "string"))))) {
    return yield* fail(`The query option "order" must be a variable name or a list of them, such as ["-points", "name"], but found ${show(order)}.`);
  }
  const keys: SortKey[] = [];
  for (const spec of specs) {
    const match = SORT_KEY.exec(spec);
    const name = match?.[2];
    if ((name === undefined) || ((outputs !== undefined) && !((outputs).includes(name)))) {
      const available = outputs === undefined ? "none" : (((outputs).map(((output) => `?${output}`))).join(", ") || "none");
      return yield* fail(`Cannot order by ${JSON.stringify(spec)}: the query's variables are ${available}.`);
    }
    (keys).push({ "descending": (match?.[1] === "-"), name });
  }
  return keys;
});

/** Checks a query's options shape and sort-key syntax without requiring goal variables. */
export const parseQueryOptionsShape = (options: unknown): Effect.Effect<QueryOptions, LogicError> =>
  parseQueryOptions(options, undefined);

const repeats = (name: string, column: string, where: string): string =>
  `Relation "${name}" repeats the column "${column}"${where}.`;

const noColumn = (name: string, column: string, use: "key" | "merge", columns: readonly string[]): string =>
  `Relation "${name}" has no column "${column}" for its ${use}. Its columns are ${JSON.stringify(columns)}.`;

const keyProblem = (name: string, columns: readonly string[], key: readonly string[]): string | undefined => {
  const res = validateKeyColumns(columns, key);
  if (res.kind === "empty") {
    return `Relation "${name}" needs at least one key column.`;
  }
  if (res.kind === "unknown") {
    return noColumn(name, (res.column as string), "key", columns);
  }
  return res.kind === "repeated" ? repeats(name, (res.column as string), " in its key") : undefined;
};

/** True for an already-evaluated custom merge descriptor passed into `declareRelation`. */
const isCustomMerge = (value: unknown): value is CustomMerge =>
  ((typeof value) === "object") && (value !== null) && ("fn" in value) && ("id" in value) && ("aci" in value);

/** True for an inline lambda (or closed lambda IIFE) in a relation's `merge` option. */
export const isMergeLambdaForm = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value) && (((value).at(0) === "lambda") || (Array.isArray((value).at(0)) && (((value).at(0)).at(0) === "lambda")));

const isValidMergeLambda = (value: unknown): boolean => {
  if (!(isMergeLambdaForm(value))) {
    return false;
  }
  let inner: unknown = undefined;
  if (value[0] === "lambda") {
    inner = value;
  } else if (Array.isArray(value[0])) {
    inner = value[0][2];
  }
  return Array.isArray(inner) && fitsForm("lambda", inner) && Array.isArray(inner[1]) && ((inner[1]).length === 2);
};

const mergeProblem = (name: string, columns: readonly string[], key: readonly string[] | undefined, merge: readonly (readonly [string, unknown])[]): string | undefined => {
  if (key === undefined) {
    return `Relation "${name}" merges the rows a key gets, so it needs a key, as in {"key": ["id"], "merge": {...}}.`;
  }
  for (const [column, kind] of merge) {
    if (!((columns).includes(column))) {
      return noColumn(name, column, "merge", columns);
    }
    if ((key).includes(column)) {
      return `Relation "${name}" cannot merge "${column}": it is part of the key, and the key says which rows merge.`;
    }
    if (isCustomMerge(kind)) {
      continue;
    }
    if (isMergeLambdaForm(kind)) {
      if (!(isValidMergeLambda(kind))) {
        return mergeSpecErrorMsg(name, column, show(kind));
      }
      continue;
    }
    if (((typeof kind) !== "string") || !((MERGES).includes(JSON.stringify(kind)))) {
      return mergeSpecErrorMsg(name, column, JSON.stringify(kind));
    }
  }
  return;
};

const isNonEmptyString = (value: unknown): value is string =>
  (typeof (value) === "string") && (((value).trim()).length > 0);

const parseReferences = (value: unknown): Readonly<Record<string, readonly [string, string]>> | undefined => {
  if (!(isPlainObject(value))) {
    return undefined;
  }
  const result: Record<string, readonly [string, string]> = {  };
  for (const [column, target] of Object.entries(value)) {
    if (!((Array.isArray(target) && ((target).length === 2) && isNonEmptyString(target[0]) && isNonEmptyString(target[1])))) {
      return undefined;
    }
    result[column] = [target[0], target[1]];
  }
  return result;
};

const validateStringListOption = (name: string, label: string, raw: unknown): string | undefined =>
  Array.isArray(raw) && (raw).every(isNonEmptyString) ? undefined : relationMetaMsg(name, label, "string[]", show(raw));

function relationMetaMsg(name: string, field: string, expected: string, found: string): string {
  return `The ${field} of "${name}" requires ${expected}, got ${found}.`;
}

const booleanOptionError = (form: string, option: string, value: unknown): Effect.Effect<never, LogicError> =>
  fail(`The ${form} option "${option}" must be true or false, but found ${show(value)}.`);

const booleanMetaOptionError = (option: string, name: string, value: unknown): Effect.Effect<never, LogicError> =>
  fail(relationMetaMsg(name, option, "boolean", show(value)));

const parseRelationMetadata = (name: string, raw: Record<string, unknown>): Effect.Effect<{ certified?: boolean; description?: string; fulltext?: readonly string[]; history?: boolean; references?: Readonly<Record<string, readonly [string, string]>>; synonyms?: readonly string[] }, LogicError> => {
  const certified = raw.certified;
  const description = raw.description;
  const fulltext = raw.fulltext;
  const history = raw.history;
  const references = raw.references;
  const synonyms = raw.synonyms;
  const out: { certified?: boolean; description?: string; fulltext?: readonly string[]; history?: boolean; references?: Readonly<Record<string, readonly [string, string]>>; synonyms?: readonly string[] } = {  };
  if (description !== undefined) {
    if ((typeof description) !== "string") {
      return fail(relationMetaMsg(name, "description", "string", show(description)));
    }
    out.description = description;
  }
  if (synonyms !== undefined) {
    {
      const err = validateStringListOption(name, "synonyms", synonyms);
      if (err !== undefined) {
        return fail(err);
      }
      out.synonyms = synonyms as readonly string[];
    }
  }
  if (fulltext !== undefined) {
    {
      const err = validateStringListOption(name, "fulltext option", fulltext);
      if (err !== undefined) {
        return fail(err);
      }
      out.fulltext = fulltext as readonly string[];
    }
  }
  if (certified !== undefined) {
    if ((typeof certified) !== "boolean") {
      return booleanMetaOptionError("certified", name, certified);
    }
    out.certified = certified;
  }
  if (history !== undefined) {
    if ((typeof history) !== "boolean") {
      return booleanMetaOptionError("history", name, history);
    }
    out.history = history;
  }
  if (references !== undefined) {
    const parsedReferences = parseReferences(references);
    if (parsedReferences === undefined) {
      return fail(relationMetaMsg(name, "references", "column->[rel,col]", show(references)));
    }
    out.references = parsedReferences;
  }
  return Effect.succeed(out);
};

const referencesProblem = (name: string, columns: readonly string[], references: Readonly<Record<string, readonly [string, string]>>): string | undefined => {
  const missing = (Object.keys(references)).find(((col) => !((columns).includes(col))));
  return missing === undefined ? undefined : relationMetaMsg(name, "references", (columns).join(", "), missing);
};

/** Checks a relation's columns, key, merge, and references against each other; undefined if valid. */
export const validateRelationParts = (name: string, columns: readonly string[], key?: readonly string[], merge?: readonly (readonly [string, unknown])[], references?: Readonly<Record<string, readonly [string, string]>>): string | undefined => {
  const repeated = repeatedIn(columns);
  return (((repeated === undefined ? undefined : repeats(name, repeated, "")) ?? (key === undefined ? undefined : keyProblem(name, columns, key))) ?? ((merge === undefined) || ((merge).length === 0) ? undefined : mergeProblem(name, columns, key, merge))) ?? (references === undefined ? undefined : referencesProblem(name, columns, references));
};

/** Parses and validates a relation's options record (`key`, `schema`, `merge`, ontology metadata). */
export const parseRelationOptions = (name: string, options: unknown): Effect.Effect<{ readonly backfill: Readonly<Record<string, unknown>> | undefined; readonly key: readonly string[] | undefined; readonly merge: readonly (readonly [string, string | CustomMerge | readonly unknown[]])[] | undefined; readonly metadata: { certified?: boolean; description?: string; history?: boolean; references?: Readonly<Record<string, readonly [string, string]>>; synonyms?: readonly string[] }; readonly schema: string | undefined }, LogicError> =>
  Effect.gen(function* () {
  const raw = options === undefined ? {  } : (yield* readOptions("relation", options));
  const given = raw.key;
  const merge = raw.merge;
  const schema = raw.schema;
  const key = (typeof given) === "string" ? [given] : given;
  const isKey = Array.isArray(key) && (key).every(((column) => (typeof column) === "string"));
  if (!(((key === undefined) || isKey))) {
    return yield* fail(`The key of "${name}" must be a column name or a list of them, but found ${show(given)}.`);
  }
  if (!(((schema === undefined) || ((typeof schema) === "string")))) {
    return yield* fail(`The schema of "${name}" must be the name of a declared schema, but found ${show(schema)}.`);
  }
  const merges = isPlainObject(merge) ? Object.entries(merge) : undefined;
  if ((merge !== undefined) && ((merges === undefined) || !((merges).every(((entry) => {
  const kind = entry[1];
  return ((typeof kind) === "string") || isMergeLambdaForm(kind) || isCustomMerge(kind);
}))))) {
    return yield* fail(optionsRecordMsg(`${name}${" merge"}`, "{\"price\": \"aggregate/min\"}", show(merge)));
  }
  const backfill = raw.backfill;
  if ((backfill !== undefined) && !(isPlainObject(backfill))) {
    return yield* fail(optionsRecordMsg(`${name}${" backfill"}`, "{\"reward\": 0}", show(backfill)));
  }
  const metadata = yield* parseRelationMetadata(name, raw);
  return { "backfill": (backfill as Readonly<Record<string, unknown>> | undefined), "key": (key as readonly string[] | undefined), "merge": (merges as readonly (readonly [string, string | CustomMerge | readonly unknown[]])[] | undefined), metadata, schema };
});

/** Validates a relation declaration's options, columns, key, merge, and references together. */
export const parseRelationDeclaration = (name: string, columns: readonly string[], options: unknown): Effect.Effect<{ readonly backfill: Readonly<Record<string, unknown>> | undefined; readonly key: readonly string[] | undefined; readonly merge: readonly (readonly [string, string | CustomMerge | readonly unknown[]])[] | undefined; readonly metadata: { certified?: boolean; description?: string; history?: boolean; references?: Readonly<Record<string, readonly [string, string]>>; synonyms?: readonly string[] }; readonly schema: string | undefined }, LogicError> =>
  Effect.flatMap(parseRelationOptions(name, options), ((parsed) => {
  const problem = validateRelationParts(name, columns, parsed.key, parsed.merge, parsed.metadata.references);
  if (problem === undefined) {
    return Effect.succeed(parsed);
  }
  return fail(problem);
}));

/** Reads a conditional retraction's options record (`{"where": goal}`). */
export const parseRetractOptions = (options: unknown): Effect.Effect<unknown, LogicError> =>
  Effect.flatMap(readOptions("retract", options), ((raw) => raw.where === undefined ? fail("Retract options need \"where\", such as {\"where\": [\"source\", \"?s\", \"?_\", \"?_\", \"?_\", \"tertiary\", \"?_\"]}.") : Effect.succeed(raw.where)));

/** Reads a define form's optional options record (`{"persist": true}`). */
export const parseDefineOptions = (options: unknown): Effect.Effect<{ readonly persist: boolean }, LogicError> =>
  Effect.flatMap(readOptions("define", options), ((raw) => (typeof raw.persist) === "boolean" ? Effect.succeed({ "persist": raw.persist }) : booleanOptionError("define", "persist", raw.persist)));

/** Reads an invariant's options record. Its one option, "assert", is required. */
export const parseInvariantOptions = (options: unknown): Effect.Effect<Assertion, LogicError> =>
  Effect.flatMap(readOptions("invariant", options), ((raw) => raw.assert === undefined ? fail(assertOptionMsg("invariant", "none")) : Effect.succeed((raw.assert as Assertion))));

/** Reads and checks a query's options record. */
export const parseQueryOptions = (options: unknown, outputs: readonly string[] | undefined): Effect.Effect<QueryOptions, LogicError> =>
  options === undefined ? Effect.succeed({ "order": [] }) : Effect.gen(function* () {
  const raw = yield* readOptions("query", options);
  const order = raw.order === undefined ? [] : (yield* parseOrder(raw.order, outputs));
  if ((raw.stats !== undefined) && ((typeof raw.stats) !== "boolean")) {
    {
      return yield* booleanOptionError("query", "stats", raw.stats);
    }
  }
  return { ...(raw.assert === undefined ? {} : { "assert": raw.assert as Assertion }), ...(raw.limit === undefined ? {} : { "limit": raw.limit as number }), ...(raw.offset === undefined ? {} : { "offset": raw.offset as number }), order, ...(raw.stats === undefined ? {} : { "stats": raw.stats as boolean }) };
});

/** The answer a message shows as an example: the first in sort order. */
export const exampleOf = (rows: readonly Record<string, unknown>[]): Record<string, unknown> =>
  rows.reduce(((least, row) => compareValues(row, least) < 0 ? row : least));

/** Describes how a goal's answers break an assertion, or returns undefined. */
export const assertionProblem = (subject: string, assert: Assertion | undefined, rows: readonly Record<string, unknown>[], goal: unknown): string | undefined => {
  if ((assert === "some") && ((rows).length === 0)) {
    return `The ${subject} expected at least one answer but found none: ${show(goal)}.`;
  }
  if ((assert === "none") && ((rows).length > 0)) {
    return `The ${subject} expected no answers but found ${(rows).length}, such as ${JSON.stringify(exampleOf(rows))}: ${show(goal)}.`;
  }
  return undefined;
};

const compareRows = (keys: readonly SortKey[]): (a: Record<string, unknown>, b: Record<string, unknown>) => number =>
  (a: Record<string, unknown>, b: Record<string, unknown>) => {
  for (const key of keys) {
    const order = compareValues(a[key.name], b[key.name]);
    if (order !== 0) {
      return key.descending ? -(order) : order;
    }
  }
  return 0;
};

/** Stable comparator over indexed rows preserving original input order on ties. */
const compareIndexed = (cmp: (a: Record<string, unknown>, b: Record<string, unknown>) => number): (a: IndexedRow, b: IndexedRow) => number =>
  (a: IndexedRow, b: IndexedRow): number => {
  const order = cmp(a.row, b.row);
  return order !== 0 ? order : (a.index - b.index);
};

/** Restores the max-heap property upward from `idx`. */
const siftUp = (heap: IndexedRow[], idx: number, less: (a: IndexedRow, b: IndexedRow) => number): void => {
  let i = idx;
  while (i > 0) {
    const parent = Math.floor(((i - 1) / 2));
    const cur = heap[i];
    const par = heap[parent];
    if ((cur === undefined) || (par === undefined) || (less(cur, par) <= 0)) {
      break;
    }
    heap[i] = par;
    heap[parent] = cur;
    i = parent;
  }
};

/** Restores the max-heap property downward from `idx`. */
const siftDown = (heap: IndexedRow[], idx: number, less: (a: IndexedRow, b: IndexedRow) => number): void => {
  let i = idx;
  const len = (heap).length;
  while (true) {
    const left = (i * 2) + 1;
    const right = left + 1;
    let largest = i;
    const leftItem = heap[left];
    const largestItem = heap[largest];
    if ((left < len) && (leftItem !== undefined) && (largestItem !== undefined) && (less(leftItem, largestItem) > 0)) {
      largest = left;
    }
    const rightItem = heap[right];
    const bestItem = heap[largest];
    if ((right < len) && (rightItem !== undefined) && (bestItem !== undefined) && (less(rightItem, bestItem) > 0)) {
      largest = right;
    }
    if (largest === i) {
      break;
    }
    const cur = heap[i];
    const swap = heap[largest];
    if ((cur === undefined) || (swap === undefined)) {
      break;
    }
    heap[i] = swap;
    heap[largest] = cur;
    i = largest;
  }
};

/** Selects the smallest `k` rows in `O(N log K)` time and `O(K)` space using a bounded binary max-heap, preserving exact stability order of `Array.sort`. */
const selectTopK = (rows: readonly Record<string, unknown>[], k: number, cmp: (a: Record<string, unknown>, b: Record<string, unknown>) => number): readonly Record<string, unknown>[] => {
  const less = compareIndexed(cmp);
  const heap: IndexedRow[] = [];
  for (let index = 0; index < (rows).length; index += 1) {
    const row = rows[index];
    if (row === undefined) {
      continue;
    }
    const item: IndexedRow = { index, row };
    if ((heap).length < k) {
      (heap).push(item);
      siftUp(heap, ((heap).length - 1), less);
    } else {
      const top = heap[0];
      if ((top !== undefined) && (less(item, top) < 0)) {
        heap[0] = item;
        siftDown(heap, 0, less);
      }
    }
  }
  heap.sort(less);
  return (heap).map(((item) => item.row));
};

/** Sorts and pages a query's answers. Its assertion is checked before. */
export const applyQueryOptions = (rows: readonly Record<string, unknown>[], options: QueryOptions): readonly Record<string, unknown>[] => {
  const start = options.offset ?? 0;
  const end = options.limit === undefined ? undefined : (start + options.limit);
  if ((end !== undefined) && ((end === 0) || (start >= (rows).length))) {
    return [];
  }
  if ((options.order).length === 0) {
    return rows.slice(start, end);
  }
  const cmp = compareRows(options.order);
  if ((end !== undefined) && useTopKSelection((rows).length, end)) {
    return (selectTopK(rows, end, cmp)).slice(start, end);
  }
  return ([...(rows)].sort(cmp)).slice(start, end);
};

export const invariantRejectedMsg = (): string =>
  "This invariant does not hold, so it was not added.";

export const changeBreaksInvariantMsg = (describe: string): string =>
  `${describe} breaks an invariant, so nothing changed.`;

export const keyConflictDiffMsg = (shown: string, columns: string, rowB: string, rowA: string): string =>
  keyConflictMsg(shown, columns, `${rowB}${" vs "}${rowA}`);

export const keyConflictDerivedMsg = (shown: string, columns: string, ruleSrc: string, derived: string, held: string): string =>
  keyConflictMsg(shown, columns, `${ruleSrc}${" derived "}${derived}${" while "}${held}${" holds"}`);

export const mergeRuleAggregateMismatchMsg = (relationName: string, ruleSrc: string): string =>
  mergeRuleMismatchMsg(relationName, ruleSrc, "earlier rule");

export const mergeRuleColumnMismatchMsg = (relationName: string, mergeCols: string, ruleSrc: string): string =>
  mergeRuleMismatchMsg(relationName, ruleSrc, mergeCols);

/** Canonical [merges] error when a rule disagrees with a relation's declared or earlier merge columns. */
const mergeRuleMismatchMsg = (relationName: string, ruleSrc: string, expected: string): string =>
  `Rule ${ruleSrc} for "${relationName}" disagrees with its merge declaration (${expected}).`;

/** Canonical [merges] error when a merge spec is neither a supported aggregate nor a 2-parameter lambda. */
const mergeSpecErrorMsg = (name: string, column: string, shown: string): string =>
  `Relation "${name}" merges "${column}" with ${shown}, but a merge must be an aggregate (such as "aggregate/sum") or a 2-parameter lambda.`;

/** Canonical [invariants] error when an assert option is missing or not "some"/"none". */
const assertOptionMsg = (form: string, found: string): string =>
  `The ${form} option "assert" must be "some" or "none", but found ${found}.`;

/** Canonical [declarations] error when a schema or persisted definition name is not a valid identifier. */
export const invalidDeclNameMsg = (kind: string, shown: string): string =>
  `A ${kind}'s name must be a string that is not the name of a special form, but found ${shown}.`;

/** Canonical [options] error when an options/merge/backfill field is not a plain record. */
const optionsRecordMsg = (subject: string, example: string, shown: string): string =>
  `${subject} must be a record such as ${example}, but found ${shown}.`;

/** Canonical [merges] error when a keyed relation would hold two disagreeing rows. */
export const keyConflictMsg = (shown: string, columns: string, detail: string): string =>
  `"${shown}" is keyed by ${columns}, conflict: ${detail}.`;

/** Canonical [declarations] error when a referenced relation has not been declared. */
export const relationNotDeclaredMsg = (name: string): string =>
  `Relation "${name}" is not declared here.`;

/** Canonical [declarations] error when a relation references an undeclared schema. */
export const schemaNotDeclaredForRelationMsg = (relationName: string, schemaName: string): string =>
  `Relation "${relationName}" names the schema "${schemaName}" for its rows, but no schema is declared under that name. Declare it first, as in ["schema", "${schemaName}", {...}].`;

/** Canonical [declarations] wrapper for relation schema evolution violations. */
export const relationEvolutionErrorMsg = (relation: string, detail: string): string =>
  `Relation evolution error ("${relation}"): ${detail}.`;

/** Canonical [declarations] error when a backfill references a column not among newly added columns. */
export const backfillUnknownColumnMsg = (relation: string, unknownCol: string, addedColsJson: string): string =>
  `Backfill for "${relation}" names column "${unknownCol}", which is not among the newly added columns ${addedColsJson}.`;

/** Canonical [declarations] error when a name is already declared as another kind. */
export const nameAlreadyKindMsg = (name: string, kind: string, other: string): string =>
  `"${name}" is a ${kind} here, so it cannot also name a ${other}.`;

/** Canonical [declarations] error when a relation or schema is re-declared differently. */
export const alreadyDeclaredWithMsg = (kind: string, name: string, declared: string): string =>
  `${kind} "${name}" is already declared with ${declared}.`;

/** Canonical [declarations] error when a relation or schema is declared after another schema already used its name as a plain string. */
export const declareBeforeNamingMsg = (kind: string, name: string, user: string): string => {
  const together = kind === "Schema" ? `, or when the two name each other, declare them in one form: ["schema", "${user}", shape, "${name}", shape]` : "";
  return `${kind} "${name}" cannot be declared: schema "${user}" was declared with "${name}" as a plain string, since nothing had that name then. Declare "${name}" before "${user}"${together}. To keep the string, write ["quote", "${name}"] in the shape.`;
};
