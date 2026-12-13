/**
 * Pure database snapshot serialization and formatting (leaf module with zero dependency on evaluation/evaluate).
 */

import { Effect } from "effect";
import { errorMessage, LogicError } from "@/errors/evaluation";
import {
  type LogicDatabase,
  relationDeclarationForm,
  writtenRules,
} from "@/logic/database";
import {
  isPlainObject,
  quoted,
  type RelationInfo,
  schemaOf,
  show,
  Unwritable,
  valueKey,
  type Writer,
  write,
} from "@/logic/terms";

export interface FormatLionProgramOptions {
  /** Layout mode: `"snapshot"` (compact header, default) or `"canonical"` (diff-friendly multiline `begin` block for `lion fmt`). */
  readonly mode?: "canonical" | "snapshot";
}

export interface SnapshotOptions {
  /**
   * Names bound where the snapshot will be evaluated. A string equal to one
   * of them is written inside `quote`, so it stays a string when loaded.
   */
  readonly isBound?: (name: string) => boolean;
  /** Preserve transaction boundaries for historical observations or refuse a lossy replay. */
  readonly preserveHistory?: boolean;
}

/** Combines ordered declaration forms, optional batched facts, and invariants into a single `begin` snapshot program. */
const assembleSnapshotProgram = (
  headerForms: readonly unknown[],
  facts: readonly unknown[],
  invariants: readonly unknown[]
): unknown[] =>
  facts.length > 0
    ? ["begin", ...headerForms, ["fact", ...facts], ...invariants]
    : ["begin", ...headerForms, ...invariants];

/** Builds a `Writer` that quotes strings bound by the database or host environment and rejects unwritable values. */
export const snapshotWriter = (
  database: LogicDatabase,
  options: SnapshotOptions = {},
  onOpaque?: (item: unknown, callee?: unknown) => never
): Writer => {
  const isBound = options.isBound ?? (() => false);
  return {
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
  };
};

/** The `relation` form that declares a relation again: its key, merge, and metadata. */
export const relationForm = (
  relation: RelationInfo,
  goal: (item: unknown) => unknown
): unknown[] =>
  relationDeclarationForm(relation, (kind) => goal(kind.closed ?? kind.fn));

/** A `schema` form for each mutually recursive schema group in declaration order. */
export const schemaGroupForms = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown
): { readonly form: unknown[]; readonly group: readonly string[] }[] => {
  const written = new Set<string>();
  const forms: {
    readonly form: unknown[];
    readonly group: readonly string[];
  }[] = [];
  for (const sch of database.schemas.values()) {
    const group = schemaOf(sch)?.group ?? [];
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

/** True when a relation declares at least one custom function merge. */
export const hasCustomMerge = (relation: RelationInfo): boolean =>
  relation.merge?.some((entry) => typeof entry[1] !== "string") ?? false;

/** Structured snapshot forms shared by `saveDatabase` and Prolly checkpoints. */
export const databaseSnapshotParts = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown
): {
  readonly definitions: readonly {
    readonly form: readonly [
      "define",
      string,
      unknown,
      { readonly persist: true },
    ];
    readonly name: string;
  }[];
  readonly invariants: readonly (readonly [
    "invariant",
    unknown,
    { readonly assert: "none" | "some" },
  ])[];
  readonly relations: readonly {
    readonly custom: boolean;
    readonly form: unknown[];
    readonly name: string;
  }[];
  readonly rules: unknown[][];
  readonly schemas: {
    readonly form: unknown[];
    readonly group: readonly string[];
  }[];
} => {
  const relations = [...database.relations.values()].map((relation) => ({
    custom: hasCustomMerge(relation),
    form: relationForm(relation, goal),
    name: relation.name,
  }));
  const schemas = schemaGroupForms(database, goal);
  const definitions = [...database.definitions].map((pair) => {
    const name = pair[0];
    const entry = pair[1];
    return {
      form: [
        "define",
        name,
        goal(entry.definition),
        { persist: true },
      ] as const,
      name,
    };
  });
  const seen = new Set<unknown>();
  const rules: unknown[][] = [];
  for (const r of writtenRules(database.rules)) {
    if (!(seen.has(r.source) || r.given)) {
      seen.add(r.source);
      rules.push(["rule", ...(r.definition ?? []).map(goal)]);
    }
  }
  const invariants = database.invariants.map(
    (inv) => ["invariant", goal(inv.goal), { assert: inv.assert }] as const
  );
  return { definitions, invariants, relations, rules, schemas };
};

const requireCondition = (ok: unknown, message: string) => {
  if (!ok) {
    throw new Error(message);
  }
};
// Transaction IDs can be reconstructed with ordinary fact and retract forms.
// Wall-clock time and metadata cannot. Quoted data does not execute.
const historyReads = (form: unknown): boolean => {
  if (isPlainObject(form)) {
    return Object.values(form).map(historyReads).includes(true);
  }
  if (!Array.isArray(form) || form[0] === "quote" || form[0] === "fact") {
    return false;
  }
  const name = form[0];
  const byId = name === "db/as-of" || name === "db/since";
  if (typeof name === "string" && name.startsWith("db/")) {
    requireCondition(
      !(
        (byId && !Number.isSafeInteger(form[1])) ||
        [
          "db/tx-log",
          "db/tx-range",
          "db/history-view",
          "db/excisions",
          "db/valid-at",
          "db/valid-between",
          "db/valid-during",
        ].includes(name)
      ),
      "Planning cannot replay time or metadata dependent observations"
    );
  }
  const nested = form.map(historyReads).includes(true);
  return nested || byId || name === "db/tx-data" || name === "db/history";
};

const withHistory = (
  view: LogicDatabase,
  snapshot: unknown[],
  options: SnapshotOptions
) => {
  const history = historyReads(snapshot);
  if (!history) {
    return snapshot;
  }
  const writer = snapshotWriter(view, options);
  const forms: unknown[] = [];
  // Reconstruct transaction boundaries before the invariants are installed.
  // A log gap, a partial projection, or an unrepresentable transaction must
  // never silently become a single present-day write.
  const rows = new Map<string, unknown>();
  requireCondition(
    view.txLog.length + 1 === view.nextTxId && view.excisions.length === 0,
    "Incomplete planning history"
  );
  for (const [i, record] of view.txLog.entries()) {
    const first = record.txData[0];
    requireCondition(
      first !== undefined &&
        record.tx === i + 1 &&
        record.meta === undefined &&
        record.txData.every(
          (d) => d.added === first.added && view.relations.has(d.relation)
        ),
      "Cannot replay this transaction history"
    );
    const atoms = record.txData.map((d) => {
      const atom = [d.relation, ...d.tuple.map((v) => write(v, writer))];
      if (d.added) {
        rows.set(valueKey(atom), atom);
      } else {
        rows.delete(valueKey(atom));
      }
      return atom;
    });
    forms.push([first?.added ? "fact" : "retract", ...atoms]);
  }
  const header = snapshot.filter(
    (f) => !(Array.isArray(f) && (f[0] === "fact" || f[0] === "invariant"))
  );
  const facts = snapshot.flatMap((f) =>
    Array.isArray(f) && f[0] === "fact" ? f.slice(1) : []
  );
  requireCondition(
    rows.size === facts.length && facts.every((a) => rows.has(valueKey(a))),
    "Planning history does not reconstruct current facts"
  );
  return [
    ...header,
    ...forms,
    ...snapshot.filter((f) => Array.isArray(f) && f[0] === "invariant"),
  ];
};

/** Writes a database as a Lion program that rebuilds it. */
export const saveDatabase = (
  database: LogicDatabase,
  options: SnapshotOptions = {}
): Effect.Effect<unknown[], LogicError> =>
  Effect.try({
    catch: (error) =>
      new LogicError({
        message: `Cannot snapshot the database: ${errorMessage(error)}.`,
      }),
    try: () => {
      const written = snapshotWriter(database, options);
      const goal = (item: unknown) => write(item, written);
      const parts = databaseSnapshotParts(database, goal);
      const headerForms: unknown[] = [
        ...parts.relations.filter((r) => !r.custom).map((r) => r.form),
        ...parts.schemas.map((s) => s.form),
        ...parts.definitions.map((d) => d.form),
        ...parts.relations.filter((r) => r.custom).map((r) => r.form),
        ...parts.rules,
      ];
      const facts: unknown[] = [];
      for (const [name, rows] of database.facts) {
        for (const tuple of rows.values()) {
          facts.push([name, ...tuple.map(goal)]);
        }
      }
      const snapshot = assembleSnapshotProgram(
        headerForms,
        facts,
        parts.invariants
      );
      return options.preserveHistory
        ? withHistory(database, snapshot, options)
        : snapshot;
    },
  });

const formatCanonicalFactLines = (
  factForm: readonly unknown[],
  comma: string,
  lines: string[]
): void => {
  lines.push('  ["fact",');
  for (let j = 1; j < factForm.length; j += 1) {
    const fc = j + 1 < factForm.length ? "," : "";
    lines.push(`    ${JSON.stringify(factForm[j])}${fc}`);
  }
  lines.push(`  ]${comma}`);
};

const formatCanonicalBeginProgram = (forms: readonly unknown[]): string => {
  const lines = ["[", forms.length === 0 ? '  "begin"' : '  "begin",'];
  for (let i = 0; i < forms.length; i += 1) {
    const f = forms[i];
    const comma = i + 1 < forms.length ? "," : "";
    if (Array.isArray(f) && f[0] === "fact" && f.length > 2) {
      formatCanonicalFactLines(f, comma, lines);
    } else {
      lines.push(`  ${JSON.stringify(f)}${comma}`);
    }
  }
  lines.push("]");
  return `${lines.join("\n")}\n`;
};

/** Formats a Lion JSON program deterministically with one fact per line in either compact `snapshot` mode or diff-friendly `canonical` mode. */
export const formatLionProgram = (
  program: unknown,
  options: FormatLionProgramOptions = {}
): string => {
  if (options.mode === "canonical") {
    if (Array.isArray(program) && program[0] === "begin") {
      return formatCanonicalBeginProgram(program.slice(1));
    }
    return `${JSON.stringify(program, null, 2)}\n`;
  }
  if (!Array.isArray(program)) {
    return `${JSON.stringify(program)}\n`;
  }
  const head = program[0];
  const forms = program.slice(1);
  const lines = forms.map((form) =>
    Array.isArray(form) && form[0] === "fact"
      ? `["fact",\n    ${(form.slice(1).map((fact) => JSON.stringify(fact))).join(",\n    ")}]`
      : JSON.stringify(form)
  );
  return `[${JSON.stringify(head)}${(lines.map((line) => `,\n  ${line}`)).join("")}]\n`;
};

/** Formats a Lion database snapshot program as readable deterministic JSON with one fact per line. */
export const formatSnapshot = (program: readonly unknown[]): string =>
  formatLionProgram(program, { mode: "snapshot" });
