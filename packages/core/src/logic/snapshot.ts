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
import { errorMessage, LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import {
  LogicDatabase,
  relationDeclarationForm,
  writtenRules,
} from "@/logic/database";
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
export const snapshotWriter = (
  database: LogicDatabase,
  { isBound = () => false }: SnapshotOptions = {},
  onOpaque?: (item: unknown, callee?: unknown) => never
): Writer => ({
  data: quoted(
    (text) =>
      database.relations.has(text) ||
      database.schemas.has(text) ||
      database.definitions.has(text) ||
      isBound(text)
  ),
  opaque:
    onOpaque ??
    ((item, callee) => {
      throw new Unwritable(
        typeof item === "function"
          ? `${show(callee ?? item)} is a function a snapshot cannot write. It can write the functions the environment names, and lambdas`
          : `${show(item)} is not data`
      );
    }),
});

/** The `relation` form that declares a relation again: its key, merge, and metadata. */
export const relationForm = (
  relation: RelationInfo,
  goal: (item: unknown) => unknown
) => relationDeclarationForm(relation, (kind) => goal(kind.closed ?? kind.fn));

/**
 * A `schema` form for each mutually recursive schema group in declaration order.
 */
export const schemaGroupForms = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown
): { readonly form: unknown[]; readonly group: readonly string[] }[] => {
  const written = new Set<string>();
  const forms: {
    readonly form: unknown[];
    readonly group: readonly string[];
  }[] = [];
  for (const schema of database.schemas.values()) {
    const group = schemaOf(schema)?.group ?? [];
    if (group.length > 0 && !group.some((name) => written.has(name))) {
      forms.push({
        form: [
          "schema",
          ...group.flatMap((name) => {
            written.add(name);
            return [
              name,
              goal(schemaOf(database.schemas.get(name))?.definition),
            ];
          }),
        ],
        group,
      });
    }
  }
  return forms;
};

export const hasCustomMerge = (relation: RelationInfo) =>
  relation.merge?.some(([, kind]) => typeof kind !== "string") ?? false;

/** Structured snapshot forms shared by `saveDatabase` and Prolly checkpoints. */
export const databaseSnapshotParts = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown
) => {
  const relations = [...database.relations.values()].map((relation) => ({
    custom: hasCustomMerge(relation),
    form: relationForm(relation, goal),
    name: relation.name,
  }));
  const schemas = schemaGroupForms(database, goal);
  const definitions = [...database.definitions].map(([name, entry]) => ({
    form: ["define", name, goal(entry.definition), { persist: true }] as const,
    name,
  }));
  // Alternatives of one `or` share their source, so each rule form is written once.
  const seen = new Set<unknown>();
  const rules: unknown[][] = [];
  for (const rule of writtenRules(database.rules)) {
    // A relation's declaration makes the rule that merges its facts.
    if (!(seen.has(rule.source) || rule.given)) {
      seen.add(rule.source);
      rules.push(["rule", ...(rule.definition ?? []).map(goal)]);
    }
  }
  const invariants = database.invariants.map(
    (invariant) =>
      ["invariant", goal(invariant.goal), { assert: invariant.assert }] as const
  );
  return { definitions, invariants, relations, rules, schemas };
};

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
      const written = snapshotWriter(database, options);
      const goal = (item: unknown) => write(item, written);
      const parts = databaseSnapshotParts(database, goal);
      const forms: unknown[] = [
        ...parts.relations.filter((r) => !r.custom).map((r) => r.form),
        ...parts.schemas.map((s) => s.form),
        ...parts.definitions.map((d) => d.form),
        ...parts.relations.filter((r) => r.custom).map((r) => r.form),
        ...parts.rules,
      ];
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
      forms.push(...parts.invariants);
      return ["begin", ...forms];
    },
    catch: (error) =>
      new LogicError({
        message: `Cannot snapshot the database: ${errorMessage(error)}.`,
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
