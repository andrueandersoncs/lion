/**
 * Core `LogicDatabase` managing relations, facts, rules, schemas, incremental maintenance, and queries.
 */

import { Effect } from "effect";
import {
  asNamedString,
  computedAddedTo,
  inventsIntoAggregate,
  type LogicError,
  logicError,
  producedNonData,
  type ResourceLimitError,
  takes,
  whyGroundMsg,
} from "@/errors/evaluation";
import { madeNow } from "@/evaluation/environment";
import {
  aggregateCall,
  aggregator,
  LATTICE_AGGREGATES,
} from "@/logic/aggregates";
import {
  aggregatesOf,
  type CompiledQuery,
  type CompiledRule,
  compileQuery,
  compileRule,
  compiling,
  equalityGoals,
  headsOf,
  isPlainRule,
  type Literal,
  questionPlans,
  whereTargetGoal,
  withMerge,
} from "@/logic/compile";
import { why } from "@/logic/explain";
import { checkOf, misfit } from "@/logic/fit";
import { rewriteQueries } from "@/logic/magic";
import { factsName, originalName } from "@/logic/magic-kernel";
import { maintain, type Pass, type Rows } from "@/logic/maintain";
import {
  addNet,
  aggregateKind,
  answer,
  answerKey,
  type Change,
  changedAnswers,
  EMPTY,
  each,
  forgetBehind,
  found,
  isHomeQuestion,
  keyColumns,
  type LogicEffect,
  Model,
  type NetCounts,
  type QueryObserver,
  readable,
  type Sink,
  splitNet,
  type Tuple,
  TupleSet,
  term,
  tupleOf,
  UNDIRECTED,
  undo,
  type Vars,
} from "@/logic/model";
import {
  type Assertion,
  alreadyDeclaredWithMsg,
  applyQueryOptions,
  assertionProblem,
  backfillUnknownColumnMsg,
  changeBreaksInvariantMsg,
  declareBeforeNamingMsg,
  exampleOf,
  invariantRejectedMsg,
  mergeRuleAggregateMismatchMsg,
  mergeRuleColumnMismatchMsg,
  nameAlreadyKindMsg,
  parseQueryOptions,
  relationEvolutionErrorMsg,
  relationNotDeclaredMsg,
  validateRelationParts,
} from "@/logic/query-options";
import { tryBuildSpilledPushdownModel } from "@/logic/spine-pushdown";
import {
  aggregateCycleMsg,
  aggregateThroughRecursionMsg,
  asked,
  components,
  computedNotRecursiveMsg,
  dependencyEdges,
  equalityHome,
  type Flow,
  flowsOf,
  forbiddenQuestions,
  isOpaque,
  makingRecursionActionLabel,
  mentioned,
  newValueInRecursionMsg,
  questionThroughRecursionMsg,
  reachableFrom,
  stronglyConnected,
} from "@/logic/strata";
import {
  Atom,
  type CustomMerge,
  compareValues,
  type DeferredCall,
  getOrSet,
  isData,
  isForm,
  isGroundValue,
  type LionFunction,
  LogicForm,
  LogicValue,
  LogicVariable,
  logicKey,
  type MergeKind,
  makeRelationValue,
  memoWeak,
  mergeKey,
  mergeLabel,
  pushMap,
  type RelationInfo,
  type RelationMetadata,
  render,
  replaceVariables,
  schemaOf,
  show,
  termVariables,
  valueKey,
} from "@/logic/terms";
import { holdsUnknown } from "@/logic/weights";
import { LionAskerService } from "@/services/asker";
import { LionDatabaseService } from "@/services/database";
import type { LionEnvironmentService } from "@/services/evaluation";

export interface LogicDatabaseOptions {
  /**
   * Derive only what each query can reach (the default). When false, every
   * query derives every row of the relations it reads, which is useful to
   * compare results.
   */
  readonly goalDirected?: boolean;
}

interface Asked {
  readonly bodies: readonly (readonly Literal[])[];
  readonly model: Model;
}

export interface GoalModel extends Asked {
  /** The relations whose facts the model's rules read, under other names. */
  readonly facts: ReadonlySet<string>;
}

export interface Invariant {
  readonly assert: Assertion;
  /** The evaluated goal, so a snapshot can write the invariant back out. */
  readonly goal: unknown;
  /**
   * Equal for invariants a snapshot would write the same way. Set when the
   * database adds the invariant; undefined when it has no written form.
   */
  readonly key?: string;
  readonly query: CompiledQuery;
}

export interface PersistedDefinition {
  readonly definition: unknown;
  readonly value: unknown;
}

export interface TxDatom {
  readonly added: boolean;
  readonly relation: string;
  readonly tuple: Tuple;
  readonly tx: number;
}

export interface TxRecord {
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly timestampMs: number;
  readonly tx: number;
  readonly txData: readonly TxDatom[];
}

export interface TxReport {
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly touched: ReadonlySet<string>;
  readonly tx: number;
  readonly txData: readonly TxDatom[];
}

export interface ExcisionRecord {
  readonly excisedCount: number;
  readonly id: number;
  readonly reason?: string;
  readonly relations: readonly string[];
  readonly timestampMs: number;
}

export interface RelationSpine {
  readonly add: (
    tuple: Tuple,
    weight?: number
  ) => Effect.Effect<void, LogicError>;
  readonly columnZoneBounds?: (
    position: number
  ) => { readonly max: number; readonly min: number } | undefined;
  readonly lookup: (
    positions: readonly number[],
    values: readonly unknown[]
  ) => Effect.Effect<readonly Tuple[], LogicError>;
  readonly rangeLookup?: (
    position: number,
    min?: number,
    max?: number
  ) => Effect.Effect<readonly Tuple[], LogicError>;
  readonly remove: (
    tuple: Tuple,
    weight?: number
  ) => Effect.Effect<void, LogicError>;
  readonly scan: () => Effect.Effect<
    readonly { readonly tuple: Tuple; readonly weight: number }[],
    LogicError
  >;
  readonly toTupleSet: () => Effect.Effect<TupleSet, LogicError>;
}

export interface SchemaDeclaration {
  readonly definition: DeferredCall;
  readonly schema: LionFunction;
  readonly shape: unknown;
  /** The strings the shape uses as data. */
  readonly strings: readonly string[];
}

interface FactChange {
  /** The relations whose facts the change wrote to. */
  readonly log?: () => readonly Change[] | undefined;
  /**
   * The rows each relation gained and lost. Worked out only when something
   * asks, so a change pays nothing for it otherwise.
   */
  readonly net: () => { readonly gained: Rows; readonly lost: Rows };
  readonly touched: ReadonlySet<string>;
}

interface Aside {
  readonly goals: ReadonlyMap<string, GoalModel>;
  readonly model: Model;
}

interface Upkeep {
  readonly after: Effect.Effect<void, never, LionEnvironmentService>;
  readonly undone: Effect.Effect<void, never, LionEnvironmentService>;
}

interface Program {
  readonly invariants: readonly Invariant[];
  readonly rules: readonly CompiledRule[];
}

interface Footprint {
  /**
   * The relations that hold only facts, and whose rows a goal of the
   * invariant matches.
   */
  readonly direct: ReadonlySet<string>;
  /**
   * True when what the invariant reads cannot be told: its goal, or a rule
   * behind a relation it reads, holds a function that may read anything.
   */
  readonly opaque: boolean;
  /**
   * Every relation the invariant reads any other way: asked about, under
   * "not" or by a schema, derived by rules or computed, or read by those.
   */
  readonly others: ReadonlySet<string>;
}

export interface ModelProvers {
  readonly bounds: (
    model: Model,
    target: unknown,
    goal: unknown,
    vars?: Vars,
    optimizeDirection?: "min" | "max"
  ) => LogicEffect<unknown>;
  readonly prove: (
    model: Model,
    goal: unknown,
    vars?: Vars,
    options?: unknown
  ) => LogicEffect<unknown>;
  readonly sensitivity: (
    database: LogicDatabase,
    model: Model,
    goal: unknown,
    vars?: Vars
  ) => LogicEffect<unknown>;
}

export type DatabaseCopyMode = "assume" | "clone" | "shell";

type Merge = readonly (readonly [number, MergeKind])[];

type Undo = (() => void) | undefined;

type Net = ReturnType<FactChange["net"]>;

type Components = readonly Set<string>[];

let registeredModelProvers: ModelProvers | undefined;

export class LogicDatabase {
  readonly relations = new Map<string, RelationInfo>();

  /** The schemas declared with a name, each a predicate on one value. */
  readonly schemas = new Map<string, LionFunction>();

  /** Named helpers persisted in the database with `{"persist": true}`. */
  readonly definitions = new Map<string, PersistedDefinition>();

  readonly facts = new Map<string, TupleSet>();

  /** Out-of-core paged spines backing spilled base relations. */
  readonly spines = new Map<string, RelationSpine>();

  /** Spilled relations whose tuples are currently hydrated in `facts`. */
  readonly hydratedSpines = new Set<string>();

  rules: readonly CompiledRule[] = [];

  invariants: readonly Invariant[] = [];

  /** The rows derived so far from the current facts and rules. */
  model: Model | undefined;

  /** Goal-directed queries, by query, for the same facts and rules: each query's rewritten bodies, and the model they run on. */
  readonly goals = new Map<string, GoalModel>();

  readonly goalDirected: boolean;

  /** Incremented whenever a committed change alters the database's state. */
  revision = 0;

  /** Monotonic transaction counter assigned to each committed fact change. */
  nextTxId = 1;

  /** Append-only reified transaction log for `db/tx-log`, `db/tx-range`, `db/history`, `db/as-of`, and `db/since`. */
  txLog: TxRecord[] = [];

  /** Audit-preserving excision records that persist across physical data removal. */
  excisions: ExcisionRecord[] = [];

  /** Registered host listeners notified with a structured `TxReport` after each committed fact mutation. */
  readonly txListeners = new Set<(report: TxReport) => void>();

  /** Optional transaction metadata attached by the host (e.g. `JournaledDatabase.commit({ meta })`) during evaluation. */
  pendingTxMeta: Readonly<Record<string, unknown>> | undefined;

  /** Most recent committed `TxReport`, if any. */
  lastTxReport: TxReport | undefined;

  /** Base relations touched by the most recent committed mutation, or `undefined` when rules/invariants changed. */
  lastTouched: ReadonlySet<string> | undefined;

  /** Internal flag set while restoring invariants from an already-validated Prolly checkpoint without forcing eager fact hydration. */
  restoringSnapshot = false;

  constructor(options: LogicDatabaseOptions = {}) {
    this.goalDirected = options.goalDirected ?? true;
  }

  /** Answers a logic question against this database (used by evaluation/asking without circular import). */
  ask(question: LogicValue): LogicEffect<unknown> {
    return askDatabase(this, question);
  }
}

const evolutionErrorMsg = (relation: string, detail: string): string =>
  relationEvolutionErrorMsg(relation, detail);

/** Registers proof/bounds/sensitivity evaluators for Models created by LogicDatabase (avoids circular runtime import with logic/proof). */
export const registerModelProvers = (provers: ModelProvers): void => {
  registeredModelProvers = provers;
};

/** Invokes the registered proof evaluator on `model` and `goal` (works on any Model instance without circular import of logic/proof). */
export const proveWithRegisteredProver = (
  model: Model,
  goal: unknown,
  vars?: Vars,
  options?: unknown
): LogicEffect<unknown> =>
  registeredModelProvers === undefined
    ? Effect.succeed({
        counterexample: undefined,
        proof: undefined,
        proved: false,
      })
    : registeredModelProvers.prove(model, goal, vars, options);

/** Hydrates any unhydrated spilled relations from their attached `RelationSpine` into `database.facts`. Zero-cost fast path when no spines are attached. */
export const ensureSpinesHydrated = (
  database: LogicDatabase
): Effect.Effect<void, LogicError> =>
  database.spines.size === 0 ||
  database.hydratedSpines.size >= database.spines.size
    ? Effect.void
    : Effect.gen(function* () {
        for (const [name, spine] of database.spines) {
          if (!database.hydratedSpines.has(name)) {
            database.facts.set(name, yield* spine.toTupleSet());
            database.hydratedSpines.add(name);
          }
        }
      });

const applySpineRows = (
  spines: ReadonlyMap<string, RelationSpine>,
  rowsByRelation: Rows,
  add: boolean
): Effect.Effect<void, LogicError> =>
  Effect.forEach(
    rowsByRelation,
    ([name, rows]) => {
      const spine = spines.get(name);
      return spine === undefined
        ? Effect.void
        : Effect.forEach(
            rows.values(),
            (tuple) => (add ? spine.add(tuple, 1) : spine.remove(tuple, 1)),
            { discard: true }
          );
    },
    { discard: true }
  );

const syncSpinesAfterChange = (
  database: LogicDatabase,
  net: Net
): Effect.Effect<void, LogicError> =>
  database.spines.size === 0
    ? Effect.void
    : applySpineRows(database.spines, net.gained, true).pipe(
        Effect.andThen(applySpineRows(database.spines, net.lost, false))
      );

/** A name is a relation or a schema, never both. */
const namedTwice = (name: string, kind: string, other: string) =>
  nameAlreadyKindMsg(name, kind, other);

/** A relation or schema is declared again only as it was declared. */
const declaredAlready = (kind: string, name: string, declared: string) =>
  alreadyDeclaredWithMsg(kind, name, declared);

/** What a relation's merge says, as the option writes it: column to aggregate or merge lambda. */
export const mergeOption = (
  relation: RelationInfo,
  formatCustomMerge?: (kind: CustomMerge) => unknown
) =>
  relation.merge === undefined
    ? undefined
    : Object.fromEntries(
        relation.merge.map(([position, kind]) => [
          relation.columns[position],
          typeof kind === "string"
            ? `aggregate/${kind}`
            : (formatCustomMerge?.(kind) ?? kind.written),
        ])
      );

const copyMetadata = (
  source: RelationMetadata | undefined,
  clone = false
): RelationMetadata => {
  if (source === undefined) {
    return {};
  }
  return {
    ...(source.description === undefined
      ? {}
      : { description: source.description }),
    ...(source.synonyms === undefined
      ? {}
      : { synonyms: clone ? [...source.synonyms] : source.synonyms }),
    ...(source.certified === undefined ? {} : { certified: source.certified }),
    ...(source.fulltext === undefined
      ? {}
      : { fulltext: clone ? [...source.fulltext] : source.fulltext }),
    ...(source.history === undefined ? {} : { history: source.history }),
    ...(source.references === undefined
      ? {}
      : { references: clone ? { ...source.references } : source.references }),
  };
};

/** Returns only the populated ontology metadata fields of a relation. */
export const relationMetadataOptions = (
  relation: RelationInfo
): Record<string, unknown> => copyMetadata(relation) as Record<string, unknown>;

/** Reconstructs the `relation` declaration form for snapshots and Prolly trees. */
export const relationDeclarationForm = (
  relation: RelationInfo,
  formatCustomMerge?: (kind: CustomMerge) => unknown
): unknown[] => {
  const merge = mergeOption(relation, formatCustomMerge);
  const options: Record<string, unknown> = {
    ...(relation.key === undefined ? {} : { key: keyColumns(relation) }),
    ...(merge === undefined ? {} : { merge }),
    ...relationMetadataOptions(relation),
  };
  return Object.keys(options).length === 0
    ? ["relation", relation.name, relation.columns]
    : ["relation", relation.name, relation.columns, options];
};

const describeRelation = (relation: RelationInfo) => {
  const columns = `columns ${JSON.stringify(relation.columns)}`;
  const key =
    relation.key === undefined
      ? ""
      : ` and key ${JSON.stringify(keyColumns(relation))}`;
  const merge =
    relation.merge === undefined
      ? ""
      : ` and merge ${JSON.stringify(mergeOption(relation))}`;
  const meta = relationMetadataOptions(relation);
  const metadata =
    Object.keys(meta).length === 0
      ? ""
      : ` and metadata ${JSON.stringify(meta)}`;
  return `${columns}${key}${merge}${metadata}`;
};

/** The rule that makes a relation's facts the candidates of its merge: it reads them under `factsName`, and its head joins each merged column. Its source is the relation's declaration, which is what makes facts combine. */
export const factsRule = (relation: RelationInfo): CompiledRule => {
  const vars = relation.columns.map(
    (_, position) => new LogicVariable(`_fact${position}`)
  );
  const kinds = new Map(relation.merge ?? []);
  const merge = mergeOption(relation);
  return {
    aggregates: [...kinds.keys()].sort((a, b) => a - b),
    body: [
      new Atom(
        { columns: relation.columns, name: factsName(relation.name) },
        vars
      ),
    ],
    given: true,
    head: new Atom(
      relation,
      vars.map((variable, position) => {
        const kind = kinds.get(position);
        return kind === undefined ? variable : aggregateCall(kind, variable);
      })
    ),
    source: [
      "relation",
      relation.name,
      relation.columns,
      { key: keyColumns(relation), ...(merge === undefined ? {} : { merge }) },
    ],
  };
};

const buildRelationInfo = (
  name: string,
  columns: readonly string[],
  key?: readonly string[],
  merge?: readonly (readonly [string, string | CustomMerge])[],
  metadata?: RelationMetadata
): RelationInfo => ({
  columns: [...columns],
  name,
  ...(key === undefined
    ? {}
    : { key: key.map((column) => columns.indexOf(column)) }),
  ...(merge === undefined || merge.length === 0
    ? {}
    : {
        merge: merge
          .map(
            ([column, kind]) =>
              [
                columns.indexOf(column),
                typeof kind === "string"
                  ? kind.slice("aggregate/".length)
                  : kind,
              ] as const
          )
          .sort(([a], [b]) => a - b),
      }),
  ...copyMetadata(metadata, true),
});

/** Validates monotonic key evolution: existing key columns stay in order, and any widened key column must be newly added with a non-null backfill. */
const evolutionKeyProblem = (
  existing: RelationInfo,
  relation: RelationInfo,
  backfill: Readonly<Record<string, unknown>>
): string | undefined => {
  const oldKey = existing.key ?? [];
  const newKey = relation.key ?? [];
  if (
    newKey.length < oldKey.length ||
    !oldKey.every((pos, idx) => newKey[idx] === pos)
  ) {
    return evolutionErrorMsg(existing.name, "cannot shrink/reorder key");
  }
  for (const pos of newKey.slice(oldKey.length)) {
    const colName = relation.columns[pos];
    if (
      pos < existing.columns.length ||
      colName === undefined ||
      backfill[colName] === undefined ||
      backfill[colName] === null
    ) {
      return evolutionErrorMsg(
        existing.name,
        `${colName ?? ""}: non-null backfill`
      );
    }
  }
  return undefined;
};

/** True when any user-written rule references the named relation in its head or body. */
const relationHasRuleRef = (database: LogicDatabase, name: string): boolean =>
  writtenRules(database.rules).some(
    (r) =>
      headsOf(r).some((h) => h.relation.name === name) ||
      r.body.some((lit) => lit instanceof Atom && lit.relation.name === name)
  );

/** Monotonically evolves an existing relation by appending columns with typed backfills (requiring non-null backfills for widened keys) and migrating existing facts atomically. */
const evolveRelation = (
  database: LogicDatabase,
  existing: RelationInfo,
  relation: RelationInfo,
  backfill: Readonly<Record<string, unknown>>
): Effect.Effect<RelationInfo, LogicError> => {
  const oldCols = existing.columns;
  const newCols = relation.columns;
  if (
    newCols.length <= oldCols.length ||
    !oldCols.every((col, idx) => newCols[idx] === col)
  ) {
    return logicError(
      evolutionErrorMsg(existing.name, "appending new columns")
    );
  }
  const addedCols = newCols.slice(oldCols.length);
  const unknownCol = Object.keys(backfill).find(
    (col) => !addedCols.includes(col)
  );
  if (unknownCol !== undefined) {
    return logicError(
      backfillUnknownColumnMsg(
        existing.name,
        unknownCol,
        JSON.stringify(addedCols)
      )
    );
  }
  const keyIssue = evolutionKeyProblem(existing, relation, backfill);
  if (keyIssue !== undefined) {
    return logicError(keyIssue);
  }
  if (relationHasRuleRef(database, existing.name)) {
    return logicError(
      evolutionErrorMsg(existing.name, `rules fix arity=${oldCols.length}`)
    );
  }
  const backfillValues = addedCols.map((col) =>
    Object.hasOwn(backfill, col) ? backfill[col] : null
  );
  const badVal = backfillValues.find((val) => !isData(val));
  if (badVal !== undefined) {
    return logicError(
      evolutionErrorMsg(existing.name, `non-data backfill ${notData(badVal)}`)
    );
  }
  const oldFacts = database.facts.get(existing.name);
  const migrated = new TupleSet();
  if (oldFacts !== undefined) {
    for (const row of oldFacts.values()) {
      migrated.add([...row, ...backfillValues]);
    }
  }
  database.relations.set(existing.name, relation);
  database.facts.set(existing.name, migrated);
  invalidateDatabaseModel(database);
  database.revision += 1;
  return Effect.succeed(relation);
};

export const declareRelation = (
  database: LogicDatabase,
  name: string,
  columns: readonly string[],
  key?: readonly string[],
  merge?: readonly (readonly [string, string | CustomMerge])[],
  metadata?: RelationMetadata,
  backfill?: Readonly<Record<string, unknown>>
): Effect.Effect<RelationInfo, LogicError> => {
  const columnProblem = validateRelationParts(name, columns);
  if (columnProblem !== undefined) {
    return logicError(columnProblem);
  }
  if (database.schemas.has(name)) {
    return logicError(namedTwice(name, "schema", "relation"));
  }
  const used = database.relations.has(name)
    ? undefined
    : usedAsString(database, name, "Relation");
  if (used !== undefined) {
    return logicError(used);
  }
  const problem = validateRelationParts(
    name,
    columns,
    key,
    merge,
    metadata?.references
  );
  if (problem !== undefined) {
    return logicError(problem);
  }
  const relation = buildRelationInfo(name, columns, key, merge, metadata);
  const existing = database.relations.get(name);
  if (existing !== undefined) {
    if (describeRelation(existing) === describeRelation(relation)) {
      return Effect.succeed(existing);
    }
    if (backfill === undefined) {
      return logicError(
        declaredAlready("Relation", name, describeRelation(existing))
      );
    }
    return evolveRelation(database, existing, relation, backfill);
  }
  database.relations.set(name, relation);
  database.facts.set(name, new TupleSet());
  if (relation.merge !== undefined) {
    database.rules = [...database.rules, factsRule(relation)];
    invalidateDatabaseModel(database);
  }
  database.revision += 1;
  return Effect.succeed(relation);
};

/** The Lion value bound to a relation's name: calling it with one term per column builds a goal. */
export const relationValue = (relation: RelationInfo) =>
  makeRelationValue(
    relation,
    takes(
      relation.columns.length,
      (...args: unknown[]) => Effect.succeed(new Atom(relation, args)),
      relation.columns.join(", ")
    )
  );

/** A binding for every relation declared in the database. */
export const relationBindings = (database: LogicDatabase) =>
  Object.fromEntries(
    [...database.relations.values()].map((relation) => [
      relation.name,
      relationValue(relation),
    ])
  );

/** Why nothing can be declared under a name: a schema already uses it as a string. What a shape's strings mean never changes, so the name stays free. */
const usedAsString = (
  database: LogicDatabase,
  name: string,
  kind: "Relation" | "Schema"
) => {
  for (const [user, schema] of database.schemas) {
    if (schemaOf(schema)?.strings?.has(name)) {
      return declareBeforeNamingMsg(kind, name, user);
    }
  }
  return undefined;
};

/** Declares the schemas of one form, which can name each other. A schema the database already holds under a name must have been written the same way, and stays the one the name stands for, so declaring it again changes nothing. Either every schema is declared, or none is. */
export const declareSchemas = (
  database: LogicDatabase,
  declarations: readonly SchemaDeclaration[]
): Effect.Effect<readonly LionFunction[], LogicError> => {
  const names = declarations.map(({ schema }) => schemaOf(schema)?.name ?? "");
  const fresh: SchemaDeclaration[] = [];
  for (const [index, declaration] of declarations.entries()) {
    const name = names[index] ?? "";
    if (database.relations.has(name)) {
      return logicError(namedTwice(name, "relation", "schema"));
    }
    const held = database.schemas.get(name);
    if (held === undefined) {
      const used = usedAsString(database, name, "Schema");
      if (used !== undefined) {
        return logicError(used);
      }
      fresh.push(declaration);
      continue;
    }
    const before = schemaOf(held)?.definition;
    const key = logicKey(before);
    if (key === undefined || key !== logicKey(declaration.definition)) {
      return logicError(
        declaredAlready("Schema", name, `the shape ${show(before)}`)
      );
    }
  }
  const group = fresh.map(({ schema }) => schemaOf(schema)?.name ?? "");
  for (const { definition, schema, shape, strings } of fresh) {
    const info = schemaOf(schema);
    if (info !== undefined) {
      info.definition = definition;
      info.group = group;
      info.shape = shape;
      info.strings = new Set(strings);
      database.schemas.set(info.name, schema);
    }
  }
  if (fresh.length > 0) {
    database.revision += 1;
  }
  return Effect.succeed(
    names.flatMap((name) => database.schemas.get(name) ?? [])
  );
};

/** A binding for every schema declared in the database. */
export const schemaBindings = (database: LogicDatabase) =>
  Object.fromEntries(database.schemas);

/** Persists a named helper definition in the database so later runs and snapshots keep it. */
export const definePersistent = (
  database: LogicDatabase,
  name: string,
  value: unknown,
  definition: unknown
): Effect.Effect<void, LogicError> => {
  if (database.relations.has(name)) {
    return logicError(namedTwice(name, "relation", "definition"));
  }
  if (database.schemas.has(name)) {
    return logicError(namedTwice(name, "schema", "definition"));
  }
  const previous = database.definitions.get(name);
  const prevKey =
    previous === undefined ? undefined : logicKey(previous.definition);
  const nextKey = logicKey(definition);
  if (previous === undefined || prevKey === undefined || prevKey !== nextKey) {
    database.definitions.set(name, { definition, value });
    database.revision += 1;
  }
  return Effect.void;
};

/** A binding for every persisted helper definition in the database. */
export const definitionBindings = (database: LogicDatabase) =>
  Object.fromEntries(
    [...database.definitions].map(([name, entry]) => [name, entry.value])
  );

/** How the call that builds a computed relation reads, without its columns. */
const computedCall = ({ args, relation }: Atom) =>
  show(relation.computed?.form(args.slice(0, relation.computed.inputs)));

export const factNotDataMessage = (
  column: string,
  atomText: string,
  arg: unknown
) =>
  `Facts may only contain data, but the "${column}" of ${atomText} is ${notData(arg)}`;

const checkMutableRelation = (
  database: LogicDatabase,
  atom: Atom,
  kind: string
): Effect.Effect<void, LogicError> => {
  if (atom.relation.computed !== undefined) {
    return logicError(computedAddedTo(computedCall(atom), kind));
  }
  return database.relations.has(atom.relation.name)
    ? Effect.void
    : logicError(relationNotDeclaredMsg(atom.relation.name));
};

const groundTuple = (
  database: LogicDatabase,
  atom: Atom
): Effect.Effect<Tuple, LogicError> =>
  checkMutableRelation(database, atom, "a fact").pipe(
    Effect.andThen(() => {
      const at = atom.args.findIndex((arg) => !isGroundValue(arg));
      return at < 0
        ? Effect.succeed(atom.args)
        : logicError(
            factNotDataMessage(
              atom.relation.columns[at] as string,
              show(atom),
              atom.args[at]
            )
          );
    })
  );

/** What an argument is, when it is not data. A string that is a name is the usual cause: it evaluated to what it names, so the message says how to write the string itself. */
const notData = (arg: unknown) =>
  asNamedString(arg) ??
  `${show(arg)}, which ${termVariables(arg).length > 0 ? "waits for a logic variable" : "is not data"}.`;

/** Forgets what was derived. */
export const invalidateDatabaseModel = (database: LogicDatabase) => {
  database.model = undefined;
  database.goals.clear();
};

const isAggregated = (rules: readonly CompiledRule[], relation: string) =>
  rules.some(
    (rule) => rule.head.relation.name === relation && rule.aggregates.length > 0
  );

/** The rules as written: without what a merge made of them. */
export const writtenRules = (rules: readonly CompiledRule[]) =>
  rules.flatMap((rule) => (rule.implied ? [] : [rule.written ?? rule]));

/** The rules the database runs, from the rules as written. A relation whose rules aggregate merges what each key gets with those aggregates, as a relation that declares a merge does: every rule that gives it a row gives a candidate, and so does every fact, which a rule of its own reads. So the rules a relation has, and the order they came in, never decide whether it can have facts or plain rules. */
const effectiveRules = (
  database: LogicDatabase,
  written: readonly CompiledRule[]
): CompiledRule[] | string => {
  const merges = new Map<string, Merge>();
  for (const rule of written) {
    const { name } = rule.head.relation;
    const declared = database.relations.get(name);
    if (
      rule.aggregates.length > 0 &&
      declared?.merge === undefined &&
      !merges.has(name)
    ) {
      merges.set(
        name,
        rule.aggregates.map(
          (position) => [position, aggregateKind(rule, position)] as const
        )
      );
    }
  }
  if (merges.size === 0) {
    return [...written];
  }
  const rules: CompiledRule[] = [];
  for (const rule of written) {
    const merge = merges.get(rule.head.relation.name);
    if (merge === undefined || rule.aggregates.length > 0 || rule.equates) {
      rules.push(rule);
    } else if (rule.invents === undefined) {
      rules.push(
        made(MERGED, rule, merge, () => {
          const head = withMerge(rule.head, merge);
          return {
            ...rule,
            aggregates: aggregatesOf(head),
            head,
            written: rule,
          };
        })
      );
    } else {
      return inventsIntoAggregate(
        `Rule ${show(rule.source)}`,
        rule.head.relation.name
      );
    }
  }
  for (const [name, merge] of merges) {
    const relation = database.relations.get(name);
    if (relation !== undefined) {
      rules.push(
        made(IMPLIED, relation, merge, () => ({
          ...factsRule({ ...relation, merge }),
          implied: true,
        }))
      );
    }
  }
  return rules;
};

const made = (
  kept: WeakMap<object, Map<string, CompiledRule>>,
  from: object,
  merge: Merge,
  make: () => CompiledRule
) =>
  getOrSet(
    getOrSet(kept, from, () => new Map()),
    merge.map(([position, kind]) => `${position}:${mergeKey(kind)}`).join(","),
    make
  );

/** The rows each relation gained and lost in a logged change. A row the change added and removed again, or removed and added again, is neither. */
const netOf = (
  database: LogicDatabase,
  touched: ReadonlySet<string>,
  log: readonly Change[]
) => {
  const names = new Map<TupleSet, string>();
  for (const name of touched) {
    const facts = database.facts.get(name);
    if (facts !== undefined) {
      names.set(facts, name);
    }
  }
  const counts: NetCounts = new Map();
  for (const [set, tuple, , added] of log) {
    addNet(
      counts,
      names.get(set) ?? "",
      valueKey(tuple),
      tuple,
      added ? 1 : -1
    );
  }
  return splitNet(counts);
};

/** Follows a change through the rows a goal-directed query derived, and says whether it could. The query's rules read facts under names of their own, and read what the database's model derived in full, which the change was followed through first. */
const followGoal = (
  { facts, model }: GoalModel,
  pass: Pass,
  net: Net,
  touched: ReadonlySet<string>
) => {
  const unread = [...touched].some(
    (name) =>
      !facts.has(name) &&
      [...model.strata.keys()].some((copy) => originalName(copy) === name)
  );
  if (unread) {
    return Effect.succeed(false);
  }
  const gained = new Map(pass.gained);
  const lost = new Map(pass.lost);
  for (const name of touched) {
    gained.set(factsName(name), net.gained.get(name) ?? new TupleSet());
    lost.set(factsName(name), net.lost.get(name) ?? new TupleSet());
  }
  return maintain(model, gained, lost, new Set(), pass.unknown).pipe(
    Effect.map(({ broken }) => broken === undefined),
    Effect.catch(() => Effect.succeed(false))
  );
};

/** The rows a change gave each relation, under the names a model reads them by: the facts of a relation that merges are the candidates its rule reads, under their own name, and not its rows. */
const givenTo = (database: LogicDatabase, rows: Rows) => {
  const candidates = candidateRelations(database.rules);
  return new Map(
    [...rows].map(([name, set]) => [
      candidates.has(name) ? factsName(name) : name,
      set,
    ])
  );
};

/** Brings what was derived up to date with a change to facts: the database's model, and then each goal-directed query's. When a rule fails on the new facts, what was derived is forgotten: the next reader derives it again, and is the one a failing rule fails. Rows that break a key are kept, and a question about them fails at once; the goal-directed queries, which may read them, are set aside, so that a refusal can follow the change back and find them as they were. */
const isModelRunning = (model: Model | undefined): boolean =>
  [...(model?.state?.values() ?? [])].includes("running");

const maintainOrTouch = <A>(
  database: LogicDatabase,
  effect: Effect.Effect<A, unknown, LionEnvironmentService>,
  fallback: A
): Effect.Effect<A, never, LionEnvironmentService> =>
  effect.pipe(
    Effect.catch(() =>
      Effect.sync(() => {
        invalidateDatabaseModel(database);
        return fallback;
      })
    )
  );

const follow = (
  database: LogicDatabase,
  net: Net,
  touched: ReadonlySet<string>
): Effect.Effect<Aside | undefined, never, LionEnvironmentService> =>
  Effect.suspend(() => {
    const { goals, model } = database;
    if (model === undefined || isModelRunning(model)) {
      invalidateDatabaseModel(database);
      return Effect.succeed(undefined);
    }
    if (goals.size > MOST_GOALS) {
      goals.clear();
    }
    return maintainOrTouch(
      database,
      Effect.gen(function* () {
        const pass = yield* maintain(
          model,
          givenTo(database, net.gained),
          givenTo(database, net.lost)
        );
        if (pass.broken !== undefined) {
          const aside = { goals: new Map(goals), model };
          goals.clear();
          return aside;
        }
        for (const [key, goal] of [...goals]) {
          if (!(yield* followGoal(goal, pass, net, touched))) {
            goals.delete(key);
          }
        }
        return undefined;
      }),
      undefined
    );
  });

/** Follows a refused change back through the model it was followed through, so every row has the candidates it had, past the groups it set aside, which are as they were, and gives back the goal-directed queries. */
const followBack = (database: LogicDatabase, aside: Aside, net: Net) =>
  Effect.suspend(() => {
    const { goals, model } = aside;
    database.goals.clear();
    if (database.model !== model) {
      invalidateDatabaseModel(database);
      return Effect.void;
    }
    for (const [key, goal] of goals) {
      database.goals.set(key, goal);
    }
    return maintainOrTouch(
      database,
      Effect.asVoid(
        maintain(
          model,
          givenTo(database, net.gained),
          givenTo(database, net.lost),
          new Set(),
          [],
          true
        )
      ),
      undefined
    );
  });

/** Takes one relation's rows over to a model of new rules, when the old model held them, and with them the candidates that give them, when its rules are what they were. */
const keep = (
  before: Model,
  next: Model,
  name: string,
  held: boolean,
  same: boolean
) => {
  const rows = before.relations.get(name) ?? before.facts.get(name);
  if (held && rows !== undefined) {
    next.state.set(name, "done");
    next.relations.set(name, rows);
  }
  const possible = before.possible.get(name);
  if (held && possible !== undefined) {
    next.possible.set(name, possible);
  }
  const support = before.support.get(name);
  if (held && same && support !== undefined) {
    next.support.set(name, support);
  }
  if (before.read.has(name)) {
    next.read.add(name);
  }
};

/** Takes what a model derived over to a model of new rules, and returns the relations whose rules are not what they were. A group of relations with the rules it had keeps its rows, and `why` derives them again to tell how they came about. A group whose rules changed takes its rows along to be compared with what the new rules give. */
const carry = (before: Model, next: Model) => {
  const stale = new Set<string>();
  for (const { members, rules } of new Set(next.strata.values())) {
    const names = [...members];
    const old = before.strata.get(names[0] ?? "");
    const same =
      old !== undefined &&
      old.members.size === members.size &&
      names.every((name) => old.members.has(name)) &&
      old.rules.length === rules.length &&
      old.rules.every((rule, at) => rule === rules[at]);
    const held = names.every(
      (name) => before.state.get(name) === "done" || !before.strata.has(name)
    );
    for (const name of names) {
      if (!same) {
        stale.add(name);
      }
      keep(before, next, name, held, same);
    }
  }
  for (const [name, inputs] of before.computed) {
    next.computed.set(name, inputs);
    next.relations.set(name, before.relations.get(name) ?? EMPTY);
  }
  return stale;
};

/** Brings what was derived up to date with a change to rules: a relation whose rules changed is derived again and compared with what it was, and what it gained and lost is followed through the relations that read it. */
const renew = (database: LogicDatabase, before: Model | undefined) =>
  Effect.suspend(() => {
    const running = isModelRunning(before);
    invalidateDatabaseModel(database);
    if (before === undefined || running) {
      return Effect.void;
    }
    const next = modelOf(database);
    const stale = carry(before, next);
    database.model = next;
    return maintainOrTouch(
      database,
      Effect.asVoid(maintain(next, new Map(), new Map(), stale)),
      undefined
    );
  });

/** True when a goal mentions `["was", ...]` anywhere inside it. */
const usesWas = (value: unknown): boolean =>
  isForm(value, "was") ||
  (value instanceof LogicValue && value.parts.some(usesWas));

/** Clones base facts and rules into an immutable pre-change `Model` for `was` checks. */
const snapshotBeforeModel = (
  database: LogicDatabase,
  rules: readonly CompiledRule[]
): Model => {
  const beforeFacts = new Map<string, TupleSet>();
  for (const [name, rows] of database.facts) {
    beforeFacts.set(name, rows.clone());
  }
  return new Model(beforeFacts, rules);
};

/** Subscribes a listener to structured `TxReport` deltas emitted on every committed fact mutation. Returns an unsubscribe callback. */
export const listenDatabase = (
  database: LogicDatabase,
  listener: (report: TxReport) => void
): (() => void) => {
  database.txListeners.add(listener);
  return () => database.txListeners.delete(listener);
};

const pushDatomsForRows = (
  database: LogicDatabase,
  rowsByRel: Rows,
  added: boolean,
  tx: number,
  txData: TxDatom[],
  loggedData: TxDatom[]
): void => {
  for (const [relName, rows] of rowsByRel) {
    const keepHistory = database.relations.get(relName)?.history !== false;
    for (const tuple of rows.values()) {
      const datom: TxDatom = { added, relation: relName, tuple, tx };
      txData.push(datom);
      if (keepHistory) {
        loggedData.push(datom);
      }
    }
  }
};

const collectPureInsertDatoms = (
  database: LogicDatabase,
  touched: ReadonlySet<string>,
  rawLog: readonly Change[],
  tx: number,
  txData: TxDatom[],
  loggedData: TxDatom[]
): void => {
  const names = new Map<TupleSet, string>();
  for (const name of touched) {
    const set = database.facts.get(name);
    if (set !== undefined) {
      names.set(set, name);
    }
  }
  for (const entry of rawLog) {
    const relName = names.get(entry[0]) ?? "";
    const keepHistory = database.relations.get(relName)?.history !== false;
    const datom: TxDatom = {
      added: true,
      relation: relName,
      tuple: entry[1],
      tx,
    };
    txData.push(datom);
    if (keepHistory) {
      loggedData.push(datom);
    }
  }
};

const recordCommittedFacts = (
  database: LogicDatabase,
  facts: FactChange | undefined
): void => {
  database.lastTouched = facts === undefined ? undefined : facts.touched;
  if (facts === undefined) {
    return;
  }
  const tx = database.nextTxId;
  database.nextTxId = tx + 1;
  const txData: TxDatom[] = [];
  const loggedData: TxDatom[] = [];
  const rawLog = facts?.log;
  const entries = rawLog === undefined ? undefined : rawLog();
  if (entries !== undefined && entries.every((e) => e[3])) {
    collectPureInsertDatoms(
      database,
      facts.touched,
      entries,
      tx,
      txData,
      loggedData
    );
  } else {
    const { gained, lost } = facts.net();
    pushDatomsForRows(database, lost, false, tx, txData, loggedData);
    pushDatomsForRows(database, gained, true, tx, txData, loggedData);
  }
  const meta = database.pendingTxMeta;
  if (loggedData.length > 0 || meta !== undefined) {
    database.txLog.push({
      ...(meta === undefined ? {} : { meta }),
      timestampMs: Date.now(),
      tx,
      txData: loggedData,
    });
  }
  const report: TxReport = {
    ...(meta === undefined ? {} : { meta }),
    revision: database.revision,
    touched: facts.touched,
    tx,
    txData,
  };
  database.lastTxReport = report;
  for (const listener of database.txListeners) {
    listener(report);
  }
};

/** Permanently removes matching facts from live relations, attached spines, and historical `txLog` entries while recording an un-excisable `ExcisionRecord`. */
export const exciseDatabase = (
  database: LogicDatabase,
  predicate: (datom: {
    readonly relation: string;
    readonly tuple: Tuple;
    readonly tx?: number;
  }) => boolean,
  reason?: string
): Effect.Effect<ExcisionRecord, LogicError> =>
  Effect.gen(function* () {
    yield* ensureSpinesHydrated(database);
    let excisedCount = 0;
    const touchedSet = new Set<string>();
    for (const [name, rows] of database.facts) {
      const toRemove: Tuple[] = [];
      for (const tuple of rows.values()) {
        if (predicate({ relation: name, tuple })) {
          toRemove.push(tuple);
        }
      }
      if (toRemove.length > 0) {
        touchedSet.add(name);
        const spine = database.spines.get(name);
        for (const tuple of toRemove) {
          if (rows.delete(tuple)) {
            excisedCount += 1;
          }
          if (spine !== undefined) {
            yield* spine.remove(tuple, 1);
          }
        }
        rows.tidy();
      }
    }
    const nextLog: TxRecord[] = [];
    for (const rec of database.txLog) {
      const kept: TxDatom[] = [];
      for (const datom of rec.txData) {
        if (
          predicate({
            relation: datom.relation,
            tuple: datom.tuple,
            tx: datom.tx,
          })
        ) {
          touchedSet.add(datom.relation);
          excisedCount += 1;
        } else {
          kept.push(datom);
        }
      }
      nextLog.push({ ...rec, txData: kept });
    }
    database.txLog = nextLog;
    invalidateDatabaseModel(database);
    database.revision += 1;
    database.lastTouched = touchedSet;
    const record: ExcisionRecord = {
      excisedCount,
      id: database.excisions.length + 1,
      ...(reason === undefined ? {} : { reason }),
      relations: [...touchedSet].sort(),
      timestampMs: Date.now(),
    };
    database.excisions.push(record);
    return record;
  });

const commit = (
  database: LogicDatabase,
  describe: string,
  change: () => Undo,
  upkeep: Upkeep,
  facts?: FactChange,
  checkLimit?: () => ResourceLimitError | undefined,
  beforeModel?: () => Model | undefined
) =>
  Effect.suspend(() => {
    const prev = beforeModel?.();
    const undo = change();
    if (undo === undefined) {
      return Effect.void;
    }
    const limitError = checkLimit?.();
    if (limitError !== undefined) {
      undo();
      return Effect.fail(limitError);
    }
    return upkeep.after.pipe(
      Effect.andThen(
        checkInvariants(
          database,
          database.invariants,
          changeBreaksInvariantMsg(describe),
          facts,
          prev
        )
      ),
      Effect.tap(() =>
        facts === undefined || database.spines.size === 0
          ? Effect.void
          : syncSpinesAfterChange(database, facts.net())
      ),
      Effect.tap(() =>
        Effect.sync(() => {
          database.revision += 1;
          if (database.model !== undefined) {
            forgetBehind(database.model);
          }
          return recordCommittedFacts(database, facts);
        })
      ),
      Effect.onError(() =>
        Effect.suspend(() => {
          undo();
          return upkeep.undone;
        })
      )
    );
  });

/** Makes one change: to facts with `write`, which gets the facts of a relation to write to and says whether it changed any, and with `program` to the rules and invariants. Each tuple the change adds or removes is logged: undoing the change takes it back tuple by tuple, which leaves every fact where it was. What was derived is brought up to date with just those tuples, and the relations whose rules changed are derived again; a change to both forgets what was derived. With no invariant that could refuse the change and nothing derived, nobody asks what changed, so nothing is logged. */
const changeDatabase = (
  database: LogicDatabase,
  describe: string,
  write: (
    facts: (relation: string) => TupleSet | undefined,
    log: Change[] | undefined
  ) => boolean,
  program?: Program,
  checkLimit?: () => ResourceLimitError | undefined
) => {
  const touched = new Set<string>();
  const { invariants, model: before, rules } = database;
  let log: Change[] | undefined;
  let net: Net | undefined;
  const change = () => {
    log = [];
    const changed = write((relation) => {
      const facts = database.facts.get(relation);
      if (!touched.has(relation)) {
        touched.add(relation);
        facts?.tidy();
      }
      return facts;
    }, log);
    database.rules = program?.rules ?? rules;
    database.invariants = program?.invariants ?? invariants;
    return changed || program !== undefined
      ? () => {
          database.rules = rules;
          database.invariants = invariants;
          undo(log ?? []);
        }
      : undefined;
  };
  const facts = {
    net: () => {
      net ??= netOf(database, touched, log ?? []);
      return net;
    },
    log: () => log,
    touched,
  };
  const back = () => ({ gained: facts.net().lost, lost: facts.net().gained });
  let aside: Aside | undefined;
  const upkeep =
    program === undefined
      ? {
          after: Effect.map(
            Effect.suspend(() => follow(database, facts.net(), touched)),
            (kept) => {
              aside = kept;
            }
          ),
          undone: Effect.suspend(() =>
            aside === undefined
              ? Effect.asVoid(follow(database, back(), touched))
              : followBack(database, aside, back())
          ),
        }
      : {
          after: Effect.suspend(() =>
            touched.size > 0
              ? Effect.sync(() => invalidateDatabaseModel(database))
              : renew(database, before)
          ),
          undone: Effect.sync(() => invalidateDatabaseModel(database)),
        };
  const needsBefore = (program?.invariants ?? invariants).some((inv) =>
    usesWas(inv.goal)
  );
  return ensureSpinesHydrated(database).pipe(
    Effect.andThen(
      commit(
        database,
        describe,
        change,
        upkeep,
        program === undefined ? facts : undefined,
        checkLimit,
        needsBefore ? () => snapshotBeforeModel(database, rules) : undefined
      )
    )
  );
};

const these = (atoms: readonly Atom[]) =>
  atoms.length === 1 ? "this fact" : "these facts";

/** Adds a fact. One whose key is already present replaces the old row, unless the relation declares a merge: then every fact is a candidate, and the key holds their join. Only the declaration decides, so what a fact form keeps never depends on the rules there are when it comes. */
const addFact = (
  facts: TupleSet,
  { key, merge }: RelationInfo,
  tuple: Tuple,
  log: Change[] | undefined
) => {
  let changed = false;
  if (key !== undefined && merge === undefined) {
    const keyValues = key.map((position) => tuple[position]);
    for (const old of [...facts.lookup(key, keyValues)]) {
      if (valueKey(old) !== valueKey(tuple)) {
        changed = facts.delete(old, log) || changed;
      }
    }
  }
  return facts.add(tuple, log) || changed;
};

/** The rows a fact form writes: of the rows it gives one key of a keyed relation, only the last, and the same row again. So a form that repeats a key says what its last row for the key says, and changes nothing that row holds already. */
const stated = (
  database: LogicDatabase,
  tuples: readonly (readonly [Atom, Tuple])[]
) => {
  const last = new Map<string, Tuple>();
  const ids: (string | undefined)[] = [];
  let keyed = 0;
  for (const [atom, tuple] of tuples.length < 2 ? [] : tuples) {
    const { key, merge, name } =
      database.relations.get(atom.relation.name) ?? atom.relation;
    const id =
      key === undefined || merge !== undefined
        ? undefined
        : valueKey([name, ...key.map((position) => tuple[position])]);
    ids.push(id);
    if (id !== undefined) {
      keyed += 1;
      last.set(id, tuple);
    }
  }
  if (last.size === keyed) {
    return tuples;
  }
  return tuples.filter(([, tuple], at) => {
    const kept = last.get(ids[at] ?? "");
    return kept === undefined || valueKey(kept) === valueKey(tuple);
  });
};

const groundEntries = (database: LogicDatabase, atoms: readonly Atom[]) =>
  Effect.forEach(atoms, (atom) =>
    Effect.map(groundTuple(database, atom), (tuple) => [atom, tuple] as const)
  );

export const assertFacts = (
  database: LogicDatabase,
  atoms: readonly Atom[],
  checkLimit?: () => ResourceLimitError | undefined
) =>
  Effect.flatMap(groundEntries(database, atoms), (tuples) =>
    changeDatabase(
      database,
      `Adding ${these(atoms)}`,
      (facts, log) => {
        let changed = false;
        for (const [{ relation }, tuple] of stated(database, tuples)) {
          const set = facts(relation.name);
          const declared = database.relations.get(relation.name) ?? relation;
          changed =
            (set !== undefined && addFact(set, declared, tuple, log)) ||
            changed;
        }
        return changed;
      },
      undefined,
      checkLimit
    ).pipe(Effect.map(() => atoms.map(render)))
  );

const componentOf = (ordered: Components, relation: string) =>
  ordered.find((component) => component.has(relation));

/** Which head columns aggregate, and how, such as `"1:sum"`. */
const aggregateShape = (rule: CompiledRule) =>
  rule.aggregates
    .map((position) => `${position}:${mergeKey(aggregateKind(rule, position))}`)
    .join(",");

const checkAggregateShapes = (rules: readonly CompiledRule[]) => {
  const shapes = new Map<string, string>();
  for (const rule of rules) {
    const shape = aggregateShape(rule);
    for (const { relation } of headsOf(rule)) {
      const earlier = shapes.get(relation.name);
      if (earlier !== undefined && earlier !== shape) {
        const merge = mergeOption(relation);
        return merge === undefined
          ? mergeRuleAggregateMismatchMsg(relation.name, show(rule.source))
          : mergeRuleColumnMismatchMsg(
              relation.name,
              show(merge),
              show(rule.source)
            );
      }
      shapes.set(relation.name, shape);
    }
  }
  return undefined;
};

const latticeNames = (conjunction: string) =>
  LATTICE_AGGREGATES.map((kind) => `aggregate/${kind}`)
    .join(", ")
    .replace(LAST_SEPARATOR, `, ${conjunction} $1`);

/** A recursive rule may aggregate only with lattice aggregates, whose values move one way, and only when every relation in its cycle aggregates too: replacing an aggregated row must not strand rows derived from the old one. */
const recursiveAggregateProblem = (
  rules: readonly CompiledRule[],
  rule: CompiledRule,
  component: ReadonlySet<string>,
  dependency: string
) => {
  const head = rule.head.relation.name;
  const other = rule.aggregates
    .map((position) => aggregateKind(rule, position))
    .find((kind) => aggregator(kind).join === undefined);
  if (other !== undefined) {
    return typeof other === "string"
      ? aggregateThroughRecursionMsg(
          show(rule.source),
          other,
          dependency,
          head,
          LATTICE_NAMES,
          false
        )
      : aggregateThroughRecursionMsg(
          show(rule.source),
          mergeLabel(other),
          dependency,
          head,
          LATTICE_NAMES,
          true
        );
  }
  const plain = [...component].find((name) => !isAggregated(rules, name));
  if (plain !== undefined) {
    return aggregateCycleMsg(plain, head, LATTICE_NAMES);
  }
  return undefined;
};

const computedCycleProblem = (
  rules: readonly CompiledRule[],
  ordered: Components
) => {
  for (const rule of rules) {
    for (const goal of rule.body) {
      const others =
        goal instanceof Atom && goal.relation.computed !== undefined
          ? [...(componentOf(ordered, goal.relation.name) ?? [])].filter(
              (member) => member !== goal.relation.name
            )
          : [];
      if (others.length > 0) {
        return computedNotRecursiveMsg(
          computedCall(goal as Atom),
          others.map((other) => `"${other}"`).join(", ")
        );
      }
    }
  }
  return undefined;
};

/** The strongly connected group of columns each column is in, by number. */
const componentsOf = (flows: readonly Flow[]) => {
  const targets = new Map<string, string[]>();
  for (const { from, to } of flows) {
    pushMap(targets, from, to);
  }
  const component = new Map<string, number>();
  for (const [at, members] of stronglyConnected(
    targets.keys(),
    (column) => targets.get(column) ?? []
  ).entries()) {
    for (const member of members) {
      component.set(member, at);
    }
  }
  return component;
};

/** How a rule's head makes a new value, for a message. */
const making = (arg: unknown) => {
  if (isForm(arg, "some")) {
    return makingRecursionActionLabel(true, show(arg.parts[0]));
  }
  const what = arg instanceof LogicVariable ? ` for ${show(arg)}` : "";
  return makingRecursionActionLabel(false, what);
};

/** Why a program may never finish, if it may. Values flow from the columns a rule's body reads to the columns of its head. A rule that makes a value for a column, by computing it or inventing it, can go on without end only when the value flows back, through the rules, into making another one: a cycle of columns that a made value passes through. Without such a cycle every value is made from finitely many others, so evaluation finishes. (This is weak acyclicity, from data exchange and Datalog±.) */
const newValueProblem = (
  recursive: readonly (readonly [CompiledRule, ReadonlySet<string>])[]
) => {
  const flows = recursive.flatMap(([rule, group]) =>
    flowsOf(rule).filter(({ source }) => group.has(source))
  );
  const component = componentsOf(flows);
  const cycle = flows.find(
    ({ from, made, to }) =>
      made &&
      component.get(from) !== undefined &&
      component.get(from) === component.get(to)
  );
  if (cycle === undefined) {
    return undefined;
  }
  const advice = isForm(cycle.arg, "some") ? "" : "";
  return newValueInRecursionMsg(
    show(cycle.rule.source),
    making(cycle.arg),
    isForm(cycle.arg, "some"),
    latticeNames("or")
  );
};

const recursiveQuestionMessage = (
  source: unknown,
  askedName: string,
  owner: string
) => questionThroughRecursionMsg(show(source), askedName, owner);

/** Checks one rule's recursion against the rest of the program. */
const recursionProblem = (
  rules: readonly CompiledRule[],
  rule: CompiledRule,
  ordered: Components,
  recursive: [CompiledRule, ReadonlySet<string>][],
  nonPlainRelations: ReadonlySet<string>
) => {
  const head = rule.head.relation.name;
  const component = componentOf(ordered, head) ?? new Set();
  const inCycle = ({ name }: RelationInfo) => component.has(name);
  const reads = rule.body
    .flatMap((goal) => (goal instanceof Atom ? [goal.relation] : []))
    .find(inCycle);
  if (reads !== undefined) {
    recursive.push([rule, component]);
  }
  const headArgs = headsOf(rule).flatMap((h) => h.args);
  const nonPlainComponent =
    nonPlainRelations.size > 0 &&
    [...component].some((name) => nonPlainRelations.has(name));
  const question = nonPlainComponent
    ? asked(rule.body, headArgs).find(inCycle)
    : forbiddenQuestions(rule.body, headArgs, component)[0];
  if (question !== undefined) {
    return recursiveQuestionMessage(rule.source, question.name, head);
  }
  return reads === undefined || rule.aggregates.length === 0
    ? undefined
    : recursiveAggregateProblem(rules, rule, component, reads.name);
};

/** An equality rule runs with the group that invents the unknowns it can meet (see `equalityHome`), so a question it asks about that group could not be answered in full yet. */
const equalityProblem = (
  rule: CompiledRule,
  rules: readonly CompiledRule[],
  ordered: Components
) => {
  const home = equalityHome(rule, rules);
  const group = home === undefined ? undefined : componentOf(ordered, home);
  const question = asked(rule.body, rule.head.args).find(({ name }) =>
    group?.has(name)
  );
  return question === undefined
    ? undefined
    : recursiveQuestionMessage(rule.source, question.name, home as string);
};

const checkProgram = (rules: readonly CompiledRule[]) => {
  const ordered = components(rules);
  const problem =
    checkAggregateShapes(rules) ?? computedCycleProblem(rules, ordered);
  if (problem !== undefined) {
    return problem;
  }
  const nonPlainRelations = new Set<string>();
  for (const rule of rules) {
    if (isPlainRule(rule)) {
      continue;
    }
    const owner = rule.equates
      ? equalityHome(rule, rules)
      : rule.head.relation.name;
    if (owner !== undefined) {
      nonPlainRelations.add(owner);
    }
  }
  const recursive: [CompiledRule, ReadonlySet<string>][] = [];
  for (const rule of rules) {
    const recursion = rule.equates
      ? equalityProblem(rule, rules, ordered)
      : recursionProblem(rules, rule, ordered, recursive, nonPlainRelations);
    if (recursion !== undefined) {
      return recursion;
    }
  }
  return newValueProblem(recursive);
};

/** Adds rules. A rule the database already holds, one a snapshot would write the same way, is not added again, so adding it changes nothing. */
const addRules = (
  database: LogicDatabase,
  added: readonly CompiledRule[],
  kept: readonly Omit<Invariant, "key">[] = []
): LogicEffect<void> => {
  const held = new Set(database.rules.map((rule) => rule.key));
  const rules = added.filter(
    (rule) => rule.key === undefined || !held.has(rule.key)
  );
  if (rules.length === 0) {
    return Effect.void;
  }
  const heads = rules.flatMap((rule) => (rule.equates ? [] : headsOf(rule)));
  const checkHeads = Effect.forEach(
    heads,
    (head) => checkMutableRelation(database, head, "a rule"),
    { discard: true }
  );
  return checkHeads.pipe(
    Effect.andThen(() => {
      const next = effectiveRules(database, [
        ...writtenRules(database.rules),
        ...rules,
      ]);
      if (typeof next === "string") {
        return logicError(next);
      }
      const problem = checkProgram(next);
      if (problem !== undefined) {
        return logicError(problem);
      }
      const invariants = database.invariants;
      const keyed = kept.flatMap((invariant) => {
        const key = logicKey([invariant.assert, invariant.goal]);
        return invariants.some((each) => key !== undefined && each.key === key)
          ? []
          : [{ ...invariant, ...(key === undefined ? {} : { key }) }];
      });
      return changeDatabase(database, "Adding this rule", () => false, {
        invariants: [...invariants, ...keyed],
        rules: next,
      });
    })
  );
};

/** Adds the rule a `rule` form states, from the values of its head and body. A head that says two values are the same holds as an invariant too. */
export const addRule = (
  database: LogicDatabase,
  head: unknown,
  body: readonly unknown[]
) =>
  Effect.flatMap(compileRule(head, body), (rules) =>
    Effect.flatMap(
      Effect.forEach(equalityGoals(head, body), (goal) =>
        Effect.map(compileQuery(goal), (query) => ({
          assert: "none" as const,
          goal,
          query,
        }))
      ),
      (invariants) => addRules(database, rules, invariants)
    )
  );

/** What taking back some `rule` and `invariant` forms gives the database, by the keys of the forms that would add them: the rule a snapshot writes the same way, with the invariant a rule that says two values are the same holds as, and the invariant asserting the same of the same goal. Gives the rules and invariants that stay, and the forms taken back, or undefined when the database holds none of them. */
const takenBack = (database: LogicDatabase, forms: readonly LogicForm[]) =>
  Effect.gen(function* () {
    const rules = new Set<string | undefined>();
    const invariants = new Set<string | undefined>();
    for (const { form, parts } of forms) {
      const [first, ...rest] = parts;
      if (form === "invariant") {
        invariants.add(logicKey([rest[0], first]));
      } else {
        const [rule] = yield* compileRule(first, rest);
        rules.add(rule?.key);
        for (const goal of equalityGoals(first, rest)) {
          invariants.add(logicKey(["none", goal]));
        }
      }
    }
    const gone = (key: string | undefined, keys: ReadonlySet<unknown>) =>
      key !== undefined && keys.has(key);
    const written = writtenRules(database.rules);
    const taken = [
      ...new Set(
        written.flatMap((rule) => (gone(rule.key, rules) ? [rule.source] : []))
      ),
      ...database.invariants.flatMap(({ assert, goal, key }) =>
        gone(key, invariants) ? [["invariant", render(goal), { assert }]] : []
      ),
    ];
    if (taken.length === 0) {
      return;
    }
    const next = effectiveRules(
      database,
      written.filter((rule) => !gone(rule.key, rules))
    );
    if (typeof next === "string") {
      return yield* logicError(next);
    }
    const program: Program = {
      invariants: database.invariants.filter(
        (invariant) => !gone(invariant.key, invariants)
      ),
      rules: next,
    };
    return { program, taken };
  });

/** Takes back what a `retract` form names, in one change: facts, by their relation calls, and rules and invariants, held as `rule` and `invariant` forms with their parts' values. A change that fails, or breaks an invariant that stays, changes nothing. Gives the facts it removed and the forms it took back. */
const deleteFactEntries = (
  database: LogicDatabase,
  entries: readonly (readonly [Atom, Tuple])[],
  describe: string,
  program?: Program
): LogicEffect<readonly unknown[]> =>
  Effect.suspend(() => {
    const removed: unknown[] = [];
    return changeDatabase(
      database,
      describe,
      (facts, log) => {
        for (const [atom, tuple] of entries) {
          if (facts(atom.relation.name)?.delete(tuple, log)) {
            removed.push(render(atom));
          }
        }
        return removed.length > 0;
      },
      program
    ).pipe(Effect.as(removed));
  });

export const retract = (
  database: LogicDatabase,
  items: readonly unknown[]
): LogicEffect<readonly unknown[]> =>
  Effect.gen(function* () {
    const atoms = items.filter((item) => item instanceof Atom);
    const forms = items.filter((item) => item instanceof LogicForm);
    const back =
      forms.length === 0 ? undefined : yield* takenBack(database, forms);
    const tuples = yield* groundEntries(database, atoms);
    const removed = yield* deleteFactEntries(
      database,
      tuples,
      back === undefined
        ? `Retracting ${these(atoms)}`
        : "Retracting this rule",
      back?.program
    );
    return [...removed, ...(back?.taken ?? [])];
  });

const collectRetractMatches = (
  database: LogicDatabase,
  atom: Atom,
  whereGoal: unknown,
  scheduled: Map<string, readonly [Atom, Tuple]>
): LogicEffect<void> =>
  Effect.gen(function* () {
    const relationFacts = database.facts.get(atom.relation.name);
    if (relationFacts === undefined || relationFacts.size === 0) {
      return;
    }
    let anonCount = 0;
    const namedAtom = atom.map((arg) =>
      replaceVariables(arg, (v) => {
        if (!v.anonymous) {
          return undefined;
        }
        anonCount += 1;
        return new LogicVariable(`rw$${anonCount}`);
      })
    );
    const query = yield* compileQuery(whereTargetGoal(namedAtom, whereGoal));
    const tuples: Tuple[] = [];
    yield* reading(database, (model) =>
      Effect.forEach(query.bodies, (body) =>
        each(model, body, (answers) =>
          Effect.forEach(answers, (vars) =>
            Effect.map(tupleOf(model, namedAtom.args, vars), (tuple) => {
              tuples.push(tuple);
            })
          )
        )
      )
    );
    for (const tuple of tuples) {
      if (relationFacts.has(tuple)) {
        scheduled.set(`${atom.relation.name}\u0000${valueKey(tuple)}`, [
          new Atom(atom.relation, tuple),
          tuple,
        ] as const);
      }
    }
  });

/** Retracts every base fact matching any target pattern `atom` where `whereGoal` holds, in one atomic change. */
export const retractWhere = (
  database: LogicDatabase,
  atoms: readonly Atom[],
  whereGoal: unknown
): LogicEffect<readonly unknown[]> =>
  Effect.gen(function* () {
    yield* ensureSpinesHydrated(database);
    for (const atom of atoms) {
      yield* checkMutableRelation(database, atom, "a retract");
    }
    if (whereGoal === false) {
      return [];
    }
    const scheduled = new Map<string, readonly [Atom, Tuple]>();
    for (const atom of atoms) {
      yield* collectRetractMatches(database, atom, whereGoal, scheduled);
    }
    const entries = [...scheduled.values()].sort((a, b) =>
      compareValues(render(a[0]), render(b[0]))
    );
    if (entries.length === 0) {
      return [];
    }
    return yield* deleteFactEntries(
      database,
      entries,
      `Retracting ${these(entries.map(([atom]) => atom))}`
    );
  });

/** Creates a derived `LogicDatabase` in one of three modes: `"assume"` (default: shares untouched facts and rules, clones `changing` facts, omits invariants), `"clone"` (deep-clones all facts, rules, invariants, revision, and txLog), or `"shell"` (copies declarations, schemas, definitions, rules, excisions, and nextTxId with empty `TupleSet`s and empty `txLog`). Boolean `true`/`false` are accepted as aliases for `"clone"`/`"assume"`. */
export const copyOf = (
  database: LogicDatabase,
  changing: Iterable<string> = [],
  mode: DatabaseCopyMode | boolean = "assume"
): LogicDatabase => {
  const resolved: DatabaseCopyMode =
    mode === true ? "clone" : mode === false ? "assume" : mode;
  const copy = new LogicDatabase({ goalDirected: database.goalDirected });
  for (const [name, relation] of database.relations) {
    copy.relations.set(name, relation);
  }
  for (const [name, schema] of database.schemas) {
    copy.schemas.set(name, schema);
  }
  for (const [name, def] of database.definitions) {
    copy.definitions.set(name, def);
  }
  copyFactsForMode(database, copy, changing, resolved);
  copy.rules = resolved === "assume" ? database.rules : [...database.rules];
  if (resolved === "clone") {
    copy.invariants = [...database.invariants];
    copy.revision = database.revision;
  }
  if (resolved !== "shell") {
    copy.txLog = [...database.txLog];
  }
  copy.excisions = [...database.excisions];
  copy.nextTxId = database.nextTxId;
  return copy;
};

/** Makes a change as the form it is held as would make it: a `fact` form adds its facts, a `rule` form its rule, and a `retract` form takes back the facts, rules, and invariants it names. */
const makeChange = (database: LogicDatabase, change: LogicForm) => {
  const [head, ...body] = change.parts;
  if (change.form === "rule") {
    return Effect.flatMap(compileRule(head, body), (rules) =>
      addRules(database, rules)
    );
  }
  if (change.form === "fact") {
    return assertFacts(database, change.parts as readonly Atom[]);
  }
  const last = change.parts.at(-1);
  if (isForm(last, "where")) {
    return retractWhere(
      database,
      change.parts.slice(0, -1) as readonly Atom[],
      last.parts[0]
    );
  }
  return retract(database, change.parts);
};

/** What an expression gives in the database as it would be after some changes, each a `fact`, `retract`, or `rule` form with its parts' values, made in order as the form would make it, with keys and merges and no invariant to refuse it. The database itself does not change. */
const withBeforeModel = <A>(
  model: Model,
  before: Model | undefined,
  effect: LogicEffect<A>
): LogicEffect<A> => {
  if (before === undefined) {
    return effect;
  }
  const prior = model.before;
  model.before = before;
  return effect.pipe(
    Effect.ensuring(
      Effect.sync(() => {
        model.before = prior;
      })
    )
  );
};

const withAsker = <A>(model: Model, effect: LogicEffect<A>): LogicEffect<A> =>
  effect.pipe(
    Effect.provideService(LionAskerService, {
      answer: (question) => answer(model, question),
      since: madeNow(),
    })
  );

const assumeIn =
  (database: LogicDatabase) =>
  (changes: readonly LogicForm[], expression: unknown): LogicEffect<unknown> =>
    Effect.gen(function* () {
      yield* ensureSpinesHydrated(database);
      const copy = copyOf(
        database,
        changes.flatMap((change) =>
          change.form === "rule"
            ? []
            : change.parts.flatMap((part) =>
                part instanceof Atom ? [part.relation.name] : []
              )
        )
      );
      const prev = usesWas(expression)
        ? snapshotBeforeModel(database, database.rules)
        : undefined;
      for (const change of changes) {
        yield* makeChange(copy, change);
      }
      return yield* reading(copy, (model) =>
        withBeforeModel(model, prev, answer(model, expression))
      );
    });

/** A model of the database's facts and rules, which can ask what it assumes or why. */
const modelOf = (database: LogicDatabase) => {
  const model = new Model(database.facts, database.rules);
  model.assume = assumeIn(database);
  model.explain = explainIn(database, model);
  if (registeredModelProvers !== undefined) {
    const provers = registeredModelProvers;
    model.prove = (goal, vars, options) =>
      provers.prove(model, goal, vars, options);
    model.bounds = (target, goal, vars, optimizeDirection) =>
      provers.bounds(model, target, goal, vars, optimizeDirection);
    model.sensitivity = (goal, vars) =>
      provers.sensitivity(database, model, goal, vars);
  }
  model.query = (goal, options, vars) => queryIn(database, goal, options, vars);
  return model;
};

/** Evaluates a query form (with options and assertions) against `database`, substituting any bound outer variables in `vars`. */
export const queryIn = (
  database: LogicDatabase,
  goal: unknown,
  options: unknown,
  vars: Vars
): LogicEffect<unknown> =>
  Effect.gen(function* () {
    const resolved =
      vars.size > 0 ? replaceVariables(goal, (v) => vars.get(v.name)) : goal;
    const compiled = yield* compileQuery(resolved);
    const parsed = yield* parseQueryOptions(options, compiled.outputs);
    const rows = yield* queryDatabase(database, compiled);
    yield* checkAssertion(database, "query", parsed.assert, rows, resolved);
    return applyQueryOptions(rows, parsed);
  });

/** Reads the database's model. While `use` runs, the model also answers the questions that waiting forms ask when they run. */
export const reading = <A>(
  database: LogicDatabase,
  use: (model: Model) => LogicEffect<A>
): LogicEffect<A> =>
  ensureSpinesHydrated(database).pipe(
    Effect.andThen(
      Effect.suspend(() => {
        database.model ??= modelOf(database);
        return withAsker(database.model, use(database.model)).pipe(
          Effect.provideService(LionDatabaseService, database)
        );
      })
    )
  );

/** The model to answer some bodies with, and the bodies to run on it. A body that asks a rule-defined relation about known arguments derives only what it can reach, in a model of its own on top of the database's, and reads there what the database's model has already derived in full. */
const answering = (
  database: LogicDatabase,
  model: Model,
  bodies: readonly (readonly Literal[])[]
): Asked => {
  if (!database.goalDirected) {
    return { bodies, model };
  }
  const key = logicKey(bodies);
  const known = key === undefined ? undefined : database.goals.get(key);
  if (known !== undefined) {
    return known;
  }
  const program = rewriteQueries(
    database.rules,
    bodies,
    (relation) => (database.facts.get(relation)?.size ?? 0) > 0,
    (relation) => readable(model, relation)
  );
  if (program === undefined) {
    return { bodies, model };
  }
  const directed = new Model(database.facts, program.rules, model);
  for (const relation of program.facts) {
    directed.relations.set(
      factsName(relation),
      database.facts.get(relation) ?? EMPTY
    );
  }
  const answered = {
    bodies: program.bodies,
    facts: program.facts,
    model: directed,
  };
  if (key !== undefined) {
    database.goals.set(key, answered);
  }
  return answered;
};

/** Gives the answers of a goal's alternatives to what `taking` makes, a batch at a time, and returns it. A query that asks about an argument that is not data cannot be directed by it, so it is answered from every row instead, into something `taking` makes anew. */
const solve = <A>(
  database: LogicDatabase,
  base: Model,
  alternatives: readonly (readonly Literal[])[],
  taking: () => readonly [A, Sink],
  observer?: QueryObserver
) =>
  Effect.suspend(() => {
    const run = ({ bodies, model }: Asked) => {
      const [taken, sink] = taking();
      return Effect.forEach(
        bodies,
        (body) =>
          each(model, body, sink, undefined, undefined, false, observer),
        { discard: true }
      ).pipe(Effect.as(taken));
    };
    return run(answering(database, base, alternatives)).pipe(
      Effect.catchIf(
        (error) => error === UNDIRECTED,
        () => {
          if (observer !== undefined && observer.reset !== undefined) {
            observer.reset();
          }
          return run({ bodies: alternatives, model: base });
        }
      )
    );
  });

const projectRow = (outputs: readonly string[], vars: Vars) =>
  Object.fromEntries(
    outputs.flatMap((name) => (vars.has(name) ? [[name, vars.get(name)]] : []))
  );

const readingForBodies = <A>(
  database: LogicDatabase,
  bodies: readonly (readonly Literal[])[],
  use: (model: Model) => LogicEffect<A>
): LogicEffect<A> =>
  tryBuildSpilledPushdownModel(database, bodies).pipe(
    Effect.andThen((scopedModel) =>
      scopedModel === undefined
        ? reading(database, use)
        : withAsker(scopedModel, use(scopedModel))
    )
  );

const runQueryBodies = (
  database: LogicDatabase,
  model: Model,
  bodies: readonly (readonly Literal[])[],
  outputs: readonly string[],
  observer?: QueryObserver
) =>
  Effect.map(
    solve(
      database,
      model,
      bodies,
      () => {
        const rows = new Map<string, Record<string, unknown>>();
        const sink: Sink = (answers) => {
          for (const vars of answers) {
            const row = projectRow(outputs, vars);
            if (!isGroundValue(row)) {
              return logicError(producedNonData("The query", row));
            }
            rows.set(valueKey(row), row);
          }
          return Effect.void;
        };
        return [rows, sink] as const;
      },
      observer
    ),
    (rows) => [...rows.values()]
  );

/** Runs a query and returns one record per distinct answer, optionally notifying `observer` for per-clause profiling without altering the query execution plan. */
export const queryDatabase = (
  database: LogicDatabase,
  { bodies, outputs }: CompiledQuery,
  observer?: QueryObserver
) =>
  readingForBodies(database, bodies, (model) =>
    runQueryBodies(database, model, bodies, outputs, observer)
  );

/** Answers a question asked outside of any rule or query, where no variable has a value: whether a goal has a match, or what a find finds. */
export const askDatabase = (database: LogicDatabase, question: LogicValue) => {
  if (isHomeQuestion(question)) {
    return reading(database, (model) => term(model, question, new Map()));
  }
  return compiling(() => questionPlans(question, () => false)).pipe(
    Effect.andThen((plans) => {
      const bodies = plans.map(({ body }) => body);
      return readingForBodies<unknown>(database, bodies, (model) => {
        if (!isForm(question, "find")) {
          return Effect.map(
            solve(database, model, bodies, () => {
              const count = { answers: 0 };
              const sink: Sink = (answers) =>
                Effect.sync(() => {
                  count.answers += answers.length;
                });
              return [count, sink] as const;
            }),
            (foundCount) => foundCount.answers > 0
          );
        }
        return Effect.map(
          solve(database, model, bodies, () => {
            const values: unknown[] = [];
            const seen = new Set<string>();
            const sink: Sink = (answers) =>
              Effect.map(
                found(
                  model,
                  question,
                  plans.length > 1
                    ? answers.filter((vars) => {
                        const key = answerKey(vars);
                        return !seen.has(key) && seen.add(key).size > 0;
                      })
                    : answers
                ),
                (batch) => {
                  for (const value of batch) {
                    values.push(value);
                  }
                }
              );
            return [values, sink] as const;
          }),
          (values) => values.sort(compareValues)
        );
      });
    })
  );
};

/** The schema checks a goal says its answers fail: those under "not". */
const refuted = (goal: unknown): NonNullable<ReturnType<typeof checkOf>>[] => {
  if (isForm(goal, "and")) {
    return goal.parts.flatMap(refuted);
  }
  const check = isForm(goal, "not") ? checkOf(goal.parts[0]) : undefined;
  return check === undefined ? [] : [check];
};

/** Where an answer does not fit a schema that its goal says it fails, as a sentence to end a message with; empty when the goal checks no schema. */
const misfitOf = (
  database: LogicDatabase,
  goal: unknown,
  row: Record<string, unknown>
) =>
  reading(database, (model) =>
    Effect.gen(function* () {
      const vars: Vars = new Map(Object.entries(row));
      for (const check of refuted(goal)) {
        const schema = yield* term(model, check.schema, vars);
        const value = yield* term(model, check.value, vars);
        const message = yield* misfit(schema, value);
        if (message !== undefined) {
          return ` ${message}`;
        }
      }
      return "";
    })
  ).pipe(Effect.orElseSucceed(() => ""));

/** Fails when a goal's answers break an assertion, in the words every assertion uses. `subject` names what made the assertion, such as "query" or "invariant", and `context` starts the message. When the goal says an answer fails a schema, the message ends with where it does not fit. */
export const checkAssertion = (
  database: LogicDatabase,
  subject: string,
  assert: Assertion | undefined,
  rows: readonly Record<string, unknown>[],
  goal: unknown,
  context = ""
) => {
  const problem = assertionProblem(subject, assert, rows, goal);
  if (problem === undefined) {
    return Effect.void;
  }
  const where =
    rows.length === 0
      ? Effect.succeed("")
      : misfitOf(database, goal, exampleOf(rows));
  return Effect.flatMap(where, (suffix) =>
    logicError(`${context}${problem}${suffix}`)
  );
};

/** What an invariant reads, worked out once for each set of rules. */
const footprintOf = (database: LogicDatabase, invariant: Invariant) => {
  const known = FOOTPRINTS.get(invariant);
  if (known?.rules === database.rules) {
    return known.footprint;
  }
  const edges = dependencyEdges(database.rules);
  const direct = new Set<string>();
  const pending: RelationInfo[] = [];
  for (const literal of invariant.query.bodies.flat()) {
    const relation = literal instanceof Atom ? literal.relation : undefined;
    if (
      relation === undefined ||
      relation.computed !== undefined ||
      edges.has(relation.name)
    ) {
      pending.push(...mentioned(literal));
    } else {
      direct.add(relation.name);
      pending.push(...(literal as Atom).args.flatMap(mentioned));
    }
  }
  const others = reachableFrom(
    pending.flatMap(({ computed, name }) => [
      name,
      ...(computed?.dependencies ?? []),
    ]),
    edges
  );
  const opaque =
    invariant.query.bodies.flat().some(isOpaque) ||
    database.rules.some((rule) =>
      headsOf(rule).some(
        (head) =>
          others.has(head.relation.name) &&
          (rule.body.some(isOpaque) || head.args.some(isOpaque))
      )
    );
  const footprint = { direct, opaque, others };
  FOOTPRINTS.set(invariant, { footprint, rules: database.rules });
  return footprint;
};

/** True when a change to facts cannot have broken an invariant that held before it, so the invariant need not be asked again. - A change to relations the invariant does not read changes none of its answers. That takes knowing what it reads: an invariant that holds a function which may read anything is always asked. - For an invariant that expects no answers: when the change touched only relations whose rows a goal of the invariant matches, removing rows cannot give it an answer, and an answer that is new uses a row that is new. So it is enough to run the goal on the new rows. When they give answers, those are all the invariant has, and they are returned for its message instead of true or false. - A fact that holds an unknown says the unknown is given, which a key or an equality rule then cannot write as another value. So a change that adds or takes away such a fact can change rows of relations it does not name, and every invariant is asked. */
const unaffected = (
  database: LogicDatabase,
  invariant: Invariant,
  change: FactChange
) =>
  Effect.suspend(() => {
    const { net, touched } = change;
    const { direct, opaque, others } = footprintOf(database, invariant);
    const reaches = (names: ReadonlySet<string>) =>
      [...touched].some((name) => names.has(name));
    if (opaque || reaches(others) || regives(change)) {
      return Effect.succeed(false);
    }
    if (!reaches(direct)) {
      return Effect.succeed(true);
    }
    if (invariant.assert !== "none") {
      return Effect.succeed(false);
    }
    const rows = net().gained;
    const { bodies, outputs } = invariant.query;
    return reading(database, (model) =>
      Effect.gen(function* () {
        const found = new Map<string, Record<string, unknown>>();
        for (const body of bodies) {
          for (const vars of yield* changedAnswers(model, body, rows)) {
            const row = projectRow(outputs, vars);
            found.set(valueKey(row), row);
          }
        }
        const answers = [...found.values()];
        return (
          answers.length === 0 || (answers.every(isGroundValue) && answers)
        );
      })
    ).pipe(Effect.orElseSucceed(() => false));
  });

/** Runs a query with `model.before` bound to the pre-change state for `was` goals. */
const queryWithBefore = (
  database: LogicDatabase,
  { bodies, outputs }: CompiledQuery,
  before: Model
) =>
  reading(database, (model) =>
    withBeforeModel(
      model,
      before,
      runQueryBodies(database, model, bodies, outputs)
    )
  );

const checkInvariants = (
  database: LogicDatabase,
  invariants: readonly Invariant[],
  context: string,
  change?: FactChange,
  before?: Model
) =>
  Effect.gen(function* () {
    for (const invariant of invariants) {
      const { assert, goal, query } = invariant;
      const isAction = usesWas(goal);
      const found =
        !isAction &&
        change !== undefined &&
        (yield* unaffected(database, invariant, change));
      if (found === true) {
        continue;
      }
      const rows =
        found ||
        (isAction && before !== undefined
          ? yield* queryWithBefore(database, query, before)
          : yield* queryDatabase(database, query));
      yield* checkAssertion(
        database,
        "invariant",
        assert,
        rows,
        goal,
        `${context} `
      );
    }
  });

/** Adds an invariant that holds now. From then on, every change to facts or rules that would break it fails and is undone. An invariant the database already holds, one a snapshot would write the same way, is not added again. */
export const addInvariant = (database: LogicDatabase, invariant: Invariant) => {
  const key = logicKey([invariant.assert, invariant.goal]);
  if (
    key !== undefined &&
    database.invariants.some((held) => held.key === key)
  ) {
    return Effect.void;
  }
  const register = Effect.sync(() => {
    database.invariants = [
      ...database.invariants,
      { ...invariant, ...(key === undefined ? {} : { key }) },
    ];
    database.revision += 1;
  });
  if (database.restoringSnapshot) {
    return register;
  }
  return checkInvariants(database, [invariant], invariantRejectedMsg()).pipe(
    Effect.andThen(register)
  );
};

/** Explains how a ground relation call holds, or why it does not, in `model`. */
const explainIn =
  (database: LogicDatabase, model: Model) =>
  (atom: Atom): LogicEffect<unknown> => {
    if (atom.relation.computed !== undefined) {
      return atom.args.every(isGroundValue)
        ? why(model, atom)
        : logicError(whyGroundMsg(show(atom)));
    }
    return groundTuple(database, atom).pipe(
      Effect.andThen(() => why(model, atom))
    );
  };

/** Explains how a fact holds, or why it does not. */
export const explainFact = (database: LogicDatabase, atom: Atom) =>
  reading(database, (model) => explainIn(database, model)(atom));

const copyFactsForMode = (
  database: LogicDatabase,
  copy: LogicDatabase,
  changing: Iterable<string>,
  resolved: DatabaseCopyMode
): void => {
  if (resolved === "shell") {
    for (const name of database.relations.keys()) {
      copy.facts.set(name, new TupleSet());
    }
    return;
  }
  for (const [name, facts] of database.facts) {
    copy.facts.set(name, resolved === "clone" ? facts.clone() : facts);
  }
  if (resolved === "assume") {
    for (const name of changing) {
      const facts = database.facts.get(name);
      if (facts !== undefined) {
        copy.facts.set(name, facts.clone());
      }
    }
  }
};

/** The relations whose facts are candidates of a merge, not rows: those the rules give a rule that reads their facts, by a relation's declaration or by the rules that aggregate into it. */
export const candidateRelations: (
  rules: readonly CompiledRule[]
) => ReadonlySet<string> = memoWeak(
  (rules: readonly CompiledRule[]) =>
    new Set(
      rules.flatMap((rule) => (rule.given ? [rule.head.relation.name] : []))
    )
);

/** The rules a merge makes, kept for what they are made from, so a change to other rules leaves them the same rules, and a group of relations whose rules are the same keeps what it derived. */
const MERGED = new WeakMap<object, Map<string, CompiledRule>>();

const IMPLIED = new WeakMap<object, Map<string, CompiledRule>>();

/** How many goal-directed queries a database follows through a change. With more, following them all costs more than answering one again does. */
const MOST_GOALS = 32;

const LAST_SEPARATOR = /, ([^,]*)$/;

const LATTICE_NAMES = latticeNames("and");

const FOOTPRINTS = new WeakMap<
  Invariant,
  { readonly footprint: Footprint; readonly rules: readonly CompiledRule[] }
>();

/** True when a change adds or takes away a fact that holds an unknown. */
const regives = memoWeak((change: FactChange) => {
  const { gained, lost } = change.net();
  return [...gained.values(), ...lost.values()].some((rows) =>
    [...rows.values()].some(holdsUnknown)
  );
});
