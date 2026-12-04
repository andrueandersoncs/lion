// Generated from specs/snapshot-write.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure database snapshot serialization and formatting (leaf module with zero dependency on evaluation/evaluate).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] assembleSnapshotProgram omits empty fact batches and puts facts before invariants when non-empty (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { errorMessage, LogicError } from "@/errors/evaluation";
import { ensureSpinesHydrated, LogicDatabase, relationDeclarationForm, writtenRules } from "@/logic/database";
import { quoted, type RelationInfo, schemaOf, show, Unwritable, write, type Writer } from "@/logic/terms";

export interface SnapshotOptions {
  /**
   * Names bound where the snapshot will be evaluated. A string equal to one
   * of them is written inside `quote`, so it stays a string when loaded.
   */
  readonly isBound?: (name: string) => boolean;
}

/** Combines ordered declaration forms, optional batched facts, and invariants into a single `begin` snapshot program. */
const assembleSnapshotProgram = (headerForms: readonly unknown[], facts: readonly unknown[], invariants: readonly unknown[]): unknown[] =>
  (facts).length > 0 ? ["begin", ...(headerForms), ["fact", ...(facts)], ...(invariants)] : ["begin", ...(headerForms), ...(invariants)];

/** Builds a `Writer` that quotes strings bound by the database or host environment and rejects unwritable values. */
export const snapshotWriter = (database: LogicDatabase, options: SnapshotOptions = {  }, onOpaque?: (item: unknown, callee?: unknown) => never): Writer => {
  const isBound = options.isBound ?? (() => false);
  return { "data": quoted(((text) => (database.relations).has(text) || (database.schemas).has(text) || (database.definitions).has(text) || isBound(text))), "opaque": (onOpaque ?? ((item, callee) => {
  throw new Unwritable(((typeof item) === "function" ? `${show((callee ?? item))} is a function a snapshot cannot write. It can write the functions the environment names, and lambdas` : `${show(item)} is not data`));
})) };
};

/** The `relation` form that declares a relation again: its key, merge, and metadata. */
export const relationForm = (relation: RelationInfo, goal: (item: unknown) => unknown): unknown[] =>
  relationDeclarationForm(relation, ((kind) => goal((kind.closed ?? kind.fn))));

/** A `schema` form for each mutually recursive schema group in declaration order. */
export const schemaGroupForms = (database: LogicDatabase, goal: (item: unknown) => unknown): { readonly form: unknown[]; readonly group: readonly string[] }[] => {
  const written = new Set<string>();
  const forms: { readonly form: unknown[]; readonly group: readonly string[] }[] = [];
  for (const sch of database.schemas.values()) {
    const group = (schemaOf(sch))?.group ?? [];
    if (((group).length > 0) && !((group).some(((name) => (written).has(name))))) {
      (forms).push({ "form": ["schema", ...((group).flatMap(((name) => {
  (written).add(name);
  return [name, goal((schemaOf((database.schemas).get(name)))?.definition)];
})))], group });
    }
  }
  return forms;
};

/** True when a relation declares at least one custom function merge. */
export const hasCustomMerge = (relation: RelationInfo): boolean =>
  relation.merge?.some((entry) => typeof entry[1] !== "string") ?? false;

/** Structured snapshot forms shared by `saveDatabase` and Prolly checkpoints. */
export const databaseSnapshotParts = (database: LogicDatabase, goal: (item: unknown) => unknown): { readonly definitions: readonly { readonly form: readonly ["define", string, unknown, { readonly persist: true }]; readonly name: string }[]; readonly invariants: readonly (readonly ["invariant", unknown, { readonly assert: "none" | "some" }])[]; readonly relations: readonly { readonly custom: boolean; readonly form: unknown[]; readonly name: string }[]; readonly rules: unknown[][]; readonly schemas: { readonly form: unknown[]; readonly group: readonly string[] }[] } => {
  const relations = ([...(database.relations).values()]).map(((relation) => ({ "custom": hasCustomMerge(relation), "form": relationForm(relation, goal), "name": relation.name })));
  const schemas = schemaGroupForms(database, goal);
  const definitions = ([...(database.definitions)]).map(((pair) => {
  const name = pair[0];
  const entry = pair[1];
  return { "form": (["define", name, goal(entry.definition), { "persist": true }] as const), name };
}));
  const seen = new Set<unknown>();
  const rules: unknown[][] = [];
  for (const r of writtenRules(database.rules)) {
    if (!(((seen).has(r.source) || r.given))) {
      (seen).add(r.source);
      (rules).push(["rule", ...(((r.definition ?? [])).map(goal))]);
    }
  }
  const invariants = (database.invariants).map(((inv) => ["invariant", goal(inv.goal), { "assert": inv.assert }] as const));
  return { definitions, invariants, relations, rules, schemas };
};

/** Writes a database as a Lion program that rebuilds it. */
export const saveDatabase = (database: LogicDatabase, options: SnapshotOptions = {  }): Effect.Effect<unknown[], LogicError> =>
  Effect.gen(function* () {
  yield* ensureSpinesHydrated(database);
  return yield* Effect.try({ catch: ((error) => new LogicError({ "message": `Cannot snapshot the database: ${errorMessage(error)}.` })), try: (() => {
  const written = snapshotWriter(database, options);
  const goal = (item: unknown) => write(item, written);
  const parts = databaseSnapshotParts(database, goal);
  const headerForms: unknown[] = [...(((parts.relations).filter(((r) => !(r.custom)))).map(((r) => r.form))), ...((parts.schemas).map(((s) => s.form))), ...((parts.definitions).map(((d) => d.form))), ...(((parts.relations).filter(((r) => r.custom))).map(((r) => r.form))), ...(parts.rules)];
  const facts: unknown[] = [];
  for (const [name, rows] of database.facts) {
    for (const tuple of rows.values()) {
      (facts).push([name, ...((tuple).map(goal))]);
    }
  }
  return assembleSnapshotProgram(headerForms, facts, parts.invariants);
}) });
});

/** Formats a Lion database snapshot program as readable deterministic JSON with one fact per line. */
export const formatSnapshot = (program: readonly unknown[]): string => {
  const head = program[0];
  const forms = program.slice(1);
  const lines = forms.map(((form) => Array.isArray(form) && (form[0] === "fact") ? `["fact",\n    ${((form.slice(1)).map(((fact) => JSON.stringify(fact)))).join(",\n    ")}]` : JSON.stringify(form)));
  return `[${JSON.stringify(head)}${(lines.map(((line) => `,\n  ${line}`))).join("")}]\n`;
};
