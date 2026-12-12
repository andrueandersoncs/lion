import { commitRoots, partialViews } from "./planning-view.ts";
/**
 * Demand-paged lazy `ProllyRows` and `DistributedSnapshot` opening DIS commits in O(1) and hydrating only queried relations and Prolly blocks.
 */

import { Effect } from "effect";
import { errorMessage, type LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire } from "@/evaluation/wire";
import type { Literal } from "@/logic/compile";
import { copyOf, type LogicDatabase } from "@/logic/database";
import type { CommitRecord } from "@/logic/distributed-types";
import { type Rows, type Tuple, TupleSet } from "@/logic/model";
import {
  type BlockStore,
  countProllyRange,
  getProllyEntry,
  type ProllyEntry,
  type ProllyNode,
  type ProllyRoot,
  type ProllyWarmOptions,
  type ProllyWarmReport,
  prollyOpError,
  scanProllyRange,
  verifyProllyBlock,
  warmProllyRoots,
} from "@/logic/prolly";
import { loadDatabase } from "@/logic/snapshot";
import { Atom, DeferredCall, LogicForm, valueKey } from "@/logic/terms";
import { safeStdlib } from "@/modules/index";
import type { EvaluationError } from "@/types/evaluation";

/** Demand-paged `Rows` backed by a hydrated `TupleSet` populated lazily from a relation's `ProllyRoot`. */
export class ProllyRows implements Rows {
  readonly relationName: string;

  readonly root: ProllyRoot;

  private readonly hydrated: TupleSet;

  constructor(relationName: string, root: ProllyRoot, hydrated: TupleSet) {
    this.relationName = relationName;
    this.root = root;
    this.hydrated = hydrated;
  }

  get size(): number {
    return this.hydrated.size;
  }

  values(): IterableIterator<Tuple> {
    return this.hydrated.values();
  }

  lookup(
    positions: readonly number[],
    values: readonly unknown[]
  ): Iterable<Tuple> {
    return this.hydrated.lookup(positions, values);
  }

  has(tuple: Tuple): boolean {
    return this.hydrated.has(tuple);
  }

  count(positions: readonly number[], values: readonly unknown[]): number {
    return positions.length === 0
      ? this.root.count
      : this.hydrated.count(positions, values);
  }

  having(tuples: readonly Tuple[]): Tuple[] {
    return this.hydrated.having(tuples);
  }
}

export const decodeProllyTuple = (
  entry: ProllyEntry
): Effect.Effect<Tuple, LogicError> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      catch: (error) => prollyOpError("decode", errorMessage(error)),
      try: () => JSON.parse(entry.value) as unknown,
    });
    const decoded = yield* decodeWire(parsed);
    if (!Array.isArray(decoded)) {
      return yield* prollyOpError("decode", "expected tuple array");
    }
    return decoded as Tuple;
  });

export const encodeProllyTupleKey = (tuple: Tuple): string => valueKey(tuple);

const collectRawMentionedRelations = (
  expr: unknown,
  known: ReadonlySet<string>,
  out: Set<string>
): void => {
  if (expr instanceof Atom) {
    out.add(expr.relation.name);
    return;
  }
  if (Array.isArray(expr)) {
    if (expr.length === 0 || expr[0] === "quote") {
      return;
    }
    if (typeof expr[0] === "string" && known.has(expr[0])) {
      out.add(expr[0]);
    }
    for (const part of expr) {
      collectRawMentionedRelations(part, known, out);
    }
    return;
  }
  if (typeof expr === "object" && expr !== null) {
    for (const val of Object.values(expr)) {
      collectRawMentionedRelations(val, known, out);
    }
  }
};

const collectMentionedInTerm = (term: unknown, out: Set<string>): void => {
  if (term instanceof Atom) {
    out.add(term.relation.name);
    for (const arg of term.args) {
      collectMentionedInTerm(arg, out);
    }
    return;
  }
  if (term instanceof LogicForm) {
    for (const part of term.parts) {
      collectMentionedInTerm(part, out);
    }
    return;
  }
  if (term instanceof DeferredCall) {
    for (const arg of term.args) {
      collectMentionedInTerm(arg, out);
    }
    return;
  }
  if (Array.isArray(term)) {
    for (const item of term) {
      collectMentionedInTerm(item, out);
    }
    return;
  }
  if (typeof term === "object" && term !== null) {
    for (const val of Object.values(term)) {
      collectMentionedInTerm(val, out);
    }
  }
};

const collectMentionedRelations = (
  literals: readonly Literal[],
  out: Set<string>
): void => {
  for (const lit of literals) {
    collectMentionedInTerm(lit, out);
  }
};

const expandRuleDependencies = (
  database: LogicDatabase,
  initial: ReadonlySet<string>
): ReadonlySet<string> => {
  const needed = new Set<string>(initial);
  const queue = [...initial];
  while (queue.length > 0) {
    const relName = queue.pop() as string;
    for (const rule of database.rules) {
      if (rule.head.relation.name !== relName) {
        continue;
      }
      const bodyRels = new Set<string>();
      collectMentionedRelations(rule.body, bodyRels);
      for (const dep of bodyRels) {
        if (!needed.has(dep)) {
          needed.add(dep);
          queue.push(dep);
        }
      }
    }
  }
  return needed;
};

/** Immutable O(1)-opened snapshot of a DIS commit. Untouched relations load ZERO Prolly blocks; queried relations demand-page through `blockStore`. */
export class DistributedSnapshot {
  readonly commit: CommitRecord;

  readonly blockStore: BlockStore;

  private readonly environment: Record<string, unknown>;

  private shellDb: LogicDatabase | undefined;

  private readonly hydratedRelations = new Map<string, ProllyRows>();

  constructor(
    commit: CommitRecord,
    blockStore: BlockStore,
    environment: Record<string, unknown> = safeStdlib
  ) {
    this.commit = commit;
    const fused = commit.fusedRoots;
    this.blockStore =
      fused === undefined
        ? blockStore
        : {
            get: (hash: string) =>
              Object.hasOwn(fused, hash)
                ? verifyProllyBlock(hash, fused[hash])
                : blockStore.get(hash),
            has: (hash: string) =>
              Object.hasOwn(fused, hash)
                ? Effect.succeed(true)
                : blockStore.has(hash),
            put: (hash: string, node: ProllyNode) => blockStore.put(hash, node),
          };
    this.environment = environment;
  }

  /** Names of all relations hydrated into memory so far (diagnostic for proving lazy demand-paging). */
  hydratedRelationNames(): readonly string[] {
    return [...this.hydratedRelations.keys()].sort();
  }

  /** O(1) exact row count for `relationName` directly from the commit's `ProllyRoot.count` (zero block reads). */
  countRelation(relationName: string): number {
    return this.commit.relationRoots[relationName]?.count ?? 0;
  }

  /** O(log N) exact key-range count on a relation's Prolly tree without scanning enclosed subtrees. */
  countRelationRange(
    relationName: string,
    options?: {
      readonly endKey?: string;
      readonly prefix?: string;
      readonly startKey?: string;
    }
  ): Effect.Effect<number, LogicError> {
    const root = this.commit.relationRoots[relationName];
    if (root === undefined) {
      return Effect.succeed(0);
    }
    return countProllyRange(root, this.blockStore, options);
  }

  /** O(log N) direct point lookup for a tuple key in `relationName` reading only O(height) blocks. */
  getTupleByKey(
    relationName: string,
    tupleKey: string
  ): Effect.Effect<Tuple | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const root = this.commit.relationRoots[relationName];
      if (root === undefined) {
        return undefined;
      }
      const raw = yield* getProllyEntry(root, tupleKey, this.blockStore);
      if (raw === undefined) {
        return undefined;
      }
      return yield* decodeProllyTuple({ key: tupleKey, value: raw });
    });
  }

  /** Ensures only the lightweight schema/rules/definitions shell (`structureRoot`) is loaded (ZERO fact blocks). */
  ensureShell(): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (this.shellDb !== undefined) {
        return this.shellDb;
      }
      const entries = yield* scanProllyRange(
        this.commit.structureRoot,
        this.blockStore
      );
      const prelude: unknown[] = [];
      const invariants: unknown[] = [];
      for (const entry of entries) {
        const parsed = yield* Effect.try({
          catch: (error) => prollyOpError("decode", errorMessage(error)),
          try: () => JSON.parse(entry.value) as unknown,
        });
        const decoded = yield* decodeWire(parsed);
        if (entry.key.startsWith("5:inv:")) {
          invariants.push(decoded);
        } else {
          prelude.push(decoded);
        }
      }
      const db = yield* loadDatabase(["begin", ...prelude], this.environment);
      if (invariants.length > 0) {
        db.restoringSnapshot = true;
        yield* run(["begin", ...invariants], this.environment, {
          database: db,
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              db.restoringSnapshot = false;
            })
          )
        );
      }
      const derivedHeads = new Set(db.rules.map((r) => r.head.relation.name));
      db.externalView = (name: string) =>
        derivedHeads.has(name) ? undefined : this.hydratedRelations.get(name);
      this.shellDb = db;
      return db;
    });
  }

  /** Demand-pages ONLY `relationName`'s Prolly tree blocks into memory and attaches its `ProllyRows` view. */
  hydrateRelation(
    relationName: string
  ): Effect.Effect<ProllyRows | undefined, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const existing = this.hydratedRelations.get(relationName);
      if (existing !== undefined) {
        return existing;
      }
      const root = this.commit.relationRoots[relationName];
      if (root === undefined) {
        return undefined;
      }
      const entries = yield* scanProllyRange(root, this.blockStore);
      const set = new TupleSet();
      for (const entry of entries) {
        const tuple = yield* decodeProllyTuple(entry);
        set.addKeyed(entry.key, tuple);
      }
      const rows = new ProllyRows(relationName, root, set);
      this.hydratedRelations.set(relationName, rows);
      const shell = yield* this.ensureShell();
      shell.facts.set(relationName, set);
      shell.model = undefined;
      return rows;
    });
  }

  /** Executes any Lion Datalog query against this snapshot, demand-paging ONLY the relations referenced by the query and its transitive rules. */
  query(
    goal: unknown,
    options?: Readonly<Record<string, unknown>>
  ): Effect.Effect<unknown, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const shell = yield* this.ensureShell();
      const direct = new Set<string>();
      collectRawMentionedRelations(
        goal,
        new Set(shell.relations.keys()),
        direct
      );
      const needed = expandRuleDependencies(shell, direct);
      for (const relName of needed) {
        if (this.commit.relationRoots[relName] !== undefined) {
          yield* this.hydrateRelation(relName);
        }
      }
      return yield* run(
        options === undefined ? ["query", goal] : ["query", goal, options],
        this.environment,
        { database: shell }
      );
    });
  }

  /** Evaluates any full Lion expression (including `why`, `assuming`, `proof/prove`, `db/pull`) after hydrating specified relations (or all if omitted). */
  eval(
    program: unknown,
    relations?: readonly string[]
  ): Effect.Effect<unknown, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const db =
        relations === undefined
          ? yield* this.materializeDatabase()
          : yield* Effect.gen({ self: this }, function* () {
              const shell = yield* this.ensureShell();
              for (const relName of relations) {
                yield* this.hydrateRelation(relName);
              }
              return copyOf(shell, [], "clone");
            });
      return yield* run(program, this.environment, { database: db });
    });
  }

  /** BFS-warms this commit's structure and relation Prolly trees into `blockStore`. */
  warm(
    options: ProllyWarmOptions & { readonly relations?: readonly string[] } = {}
  ): Effect.Effect<ProllyWarmReport, LogicError> {
    const roots: ProllyRoot[] = [this.commit.structureRoot];
    const rels = options.relations ?? Object.keys(this.commit.relationRoots);
    for (const name of rels) {
      const r = this.commit.relationRoots[name];
      if (r !== undefined) {
        roots.push(r);
      }
    }
    return warmProllyRoots(roots, this.blockStore, options);
  }

  /** Materializes an isolated mutable `LogicDatabase` containing every relation, schema, rule, and invariant from this commit. */
  materializeDatabase(): Effect.Effect<LogicDatabase, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const shell = yield* this.ensureShell();
      for (const relName of Object.keys(this.commit.relationRoots)) {
        yield* this.hydrateRelation(relName);
      }
      const full = copyOf(shell, [], "clone");
      partialViews.delete(full);
      commitRoots.set(full, this.commit.commitId);
      return full;
    });
  }
}
