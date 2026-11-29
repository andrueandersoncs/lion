/**
 * Snapshots write a logic database out as a Lion program: its relations,
 * schemas, facts, rules, and invariants as `relation`, `schema`, `fact`,
 * `rule`, and `invariant` forms. Evaluating the program into an empty
 * database rebuilds it, so a snapshot is both the save format and ordinary
 * Lion that can be read, edited, and run. The rules come before the facts,
 * which are written in one `fact` form, and the invariants come last, so
 * loading checks the facts and the invariants once, against the whole
 * program, as the database they were taken from was checked.
 */
import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase, writtenRules } from "@/logic/database";
import { keyColumns } from "@/logic/model";
import {
  quoted,
  type RelationInfo,
  schemaOf,
  show,
  Unwritable,
  type Writer,
  write,
} from "@/logic/terms";

export interface SnapshotOptions {
  /**
   * Names bound where the snapshot will be evaluated. A string equal to one
   * of them is written inside `quote`, so it stays a string when loaded.
   */
  readonly isBound?: (name: string) => boolean;
}

// Strings that evaluate to something else are quoted: besides variable and
// namespaced names, the relations' names and names bound in the environment.
const writer = (
  database: LogicDatabase,
  { isBound = () => false }: SnapshotOptions
): Writer => ({
  data: quoted(
    (text) =>
      database.relations.has(text) ||
      database.schemas.has(text) ||
      database.definitions.has(text) ||
      isBound(text)
  ),
  opaque: (item, callee) => {
    throw new Unwritable(
      typeof item === "function"
        ? `${show(callee ?? item)} is a function a snapshot cannot write. It can write the functions the environment names, and lambdas`
        : `${show(item)} is not data`
    );
  },
});

/** The `relation` form that declares a relation again: its key and merge. */
const relationForm = (
  relation: RelationInfo,
  goal: (item: unknown) => unknown
) => {
  if (relation.key === undefined) {
    return ["relation", relation.name, relation.columns];
  }
  const merge =
    relation.merge === undefined
      ? undefined
      : Object.fromEntries(
          relation.merge.map(([position, kind]) => [
            relation.columns[position],
            typeof kind === "string"
              ? `aggregate/${kind}`
              : goal(kind.closed ?? kind.fn),
          ])
        );
  return [
    "relation",
    relation.name,
    relation.columns,
    { key: keyColumns(relation), ...(merge === undefined ? {} : { merge }) },
  ];
};

/**
 * A `schema` form for the schemas of each form that declared them. A shape
 * can name relations, the schemas declared before it, and the schemas
 * declared with it, so those are written together.
 */
const schemaForms = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown
) => {
  const written = new Set<string>();
  const forms: unknown[] = [];
  for (const schema of database.schemas.values()) {
    const group = schemaOf(schema)?.group ?? [];
    if (!group.some((name) => written.has(name))) {
      forms.push([
        "schema",
        ...group.flatMap((name) => {
          written.add(name);
          return [name, goal(schemaOf(database.schemas.get(name))?.definition)];
        }),
      ]);
    }
  }
  return forms;
};

const hasCustomMerge = (relation: RelationInfo) =>
  relation.merge?.some(([, kind]) => typeof kind !== "string") ?? false;

const relationForms = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown,
  custom: boolean
) =>
  [...database.relations.values()]
    .filter((relation) => hasCustomMerge(relation) === custom)
    .map((relation) => relationForm(relation, goal));

/**
 * Writes a database as a Lion program that rebuilds it. Fails when a rule or
 * invariant holds a value with no written form, such as a function the
 * environment does not name.
 */
export const saveDatabase = (
  database: LogicDatabase,
  options: SnapshotOptions = {}
): Effect.Effect<unknown[], LogicError> =>
  Effect.try({
    try: () => {
      const written = writer(database, options);
      const goal = (item: unknown) => write(item, written);
      const forms: unknown[] = [
        ...relationForms(database, goal, false),
        ...schemaForms(database, goal),
        ...[...database.definitions].map(([name, entry]) => [
          "define",
          name,
          goal(entry.definition),
          { persist: true },
        ]),
        ...relationForms(database, goal, true),
      ];
      // Alternatives of one `or` share their source, so each rule form is
      // written once.
      const seen = new Set<unknown>();
      for (const rule of writtenRules(database.rules)) {
        // A relation's declaration makes the rule that merges its facts.
        if (!(seen.has(rule.source) || rule.given)) {
          seen.add(rule.source);
          forms.push(["rule", ...(rule.definition ?? []).map(goal)]);
        }
      }
      // Facts that hold only together, or only beside every rule, are one
      // change, as one `fact` form is.
      const facts: unknown[] = [];
      for (const [name, rows] of database.facts) {
        for (const tuple of rows.values()) {
          facts.push([name, ...tuple.map(goal)]);
        }
      }
      if (facts.length > 0) {
        forms.push(["fact", ...facts]);
      }
      for (const invariant of database.invariants) {
        forms.push([
          "invariant",
          goal(invariant.goal),
          { assert: invariant.assert },
        ]);
      }
      return ["begin", ...forms];
    },
    catch: (error) =>
      new LogicError({
        message: `Cannot snapshot the database: ${error instanceof Unwritable ? error.message : String(error)}.`,
      }),
  });

/** Evaluates a snapshot, or any Lion program, into a new database. */
export const loadDatabase = (
  program: unknown,
  environment: Record<string, unknown>
) => {
  const database = new LogicDatabase();
  return run(program, environment, { database }).pipe(Effect.as(database));
};
