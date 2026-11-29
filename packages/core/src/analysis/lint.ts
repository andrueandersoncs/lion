/**
 * Lints written in Lion: rules over a program read as data, so a known
 * mistake is a question, and finding it again in other programs is asking
 * the same question of them.
 *
 * A program becomes facts about its terms, each named by its JSON pointer:
 * - `term(at, parent, kind)`: "array", "string", "record", or "other"; the
 *   program itself has the parent "".
 * - `item(parent, index, at)`: the item an array holds at an index, or the
 *   value a record holds under a key.
 * - `text(at, word)`: what a string says.
 * - `size(at, n)`: how many items an array holds.
 * - `head(at, word)`: an array whose first item is a string.
 *
 * The one lint so far finds a list written as a bare array inside a rule, a
 * find, a query, an invariant, or an exists: an array whose first item is a
 * logic variable and which holds a variable no goal around it binds, such
 * as `["?a", "?b"]` in `["in", ["?a", "?b"], pairs]`. Lion reads it as a call of `?a`. Agents
 * write it more than any other mistake.
 */
import { Effect } from "effect";
import { pathToPointer, type StructuralPath } from "@/analysis/analyze";
import { run } from "@/evaluation/evaluate";
import { listWrittenAsCall } from "@/logic/compile";
import type { LogicDatabase } from "@/logic/database";
import { keyColumns } from "@/logic/model";
import { valueKey } from "@/logic/terms";
import { stdlib } from "@/modules";

/** A part of a program a lint warns of, with where it stands. */
export interface Linted {
  readonly at: string;
  readonly warning: string;
}

const quoted = (value: unknown) => ["quote", value];

/** The facts a program is made of, as rows of relations. */
export const factsOf = (program: unknown): unknown[][] => {
  const rows: unknown[][] = [];
  const visit = (value: unknown, path: StructuralPath, parent: string) => {
    const at = pathToPointer(path);
    if (Array.isArray(value)) {
      rows.push(["term", at, parent, "array"], ["size", at, value.length]);
      if (typeof value[0] === "string") {
        rows.push(["head", at, value[0]]);
      }
      value.forEach((item, index) => {
        rows.push(["item", at, index, pathToPointer([...path, index])]);
        visit(item, [...path, index], at);
      });
      return;
    }
    if (typeof value === "string") {
      rows.push(["term", at, parent, "string"], ["text", at, value]);
      return;
    }
    if (typeof value === "object" && value !== null) {
      rows.push(["term", at, parent, "record"]);
      for (const [key, item] of Object.entries(value)) {
        rows.push(["item", at, key, pathToPointer([...path, key])]);
        visit(item, [...path, key], at);
      }
      return;
    }
    rows.push(["term", at, parent, "other"]);
  };
  visit(program, [], "");
  return rows;
};

const SCOPES = ["rule", "find", "query", "invariant", "exists"];

/** The rules of the lints, over the relations `factsOf` gives. */
export const LINT_RULES: readonly unknown[] = [
  ["relation", "term", ["at", "parent", "kind"]],
  ["relation", "item", ["parent", "index", "at"]],
  ["relation", "text", ["at", "word"]],
  ["relation", "size", ["at", "n"]],
  ["relation", "head", ["at", "word"]],

  ["relation", "inside", ["at", "outer"]],
  ["rule", ["inside", "?a", "?o"], ["term", "?a", "?o", "?_"]],
  [
    "rule",
    ["inside", "?a", "?o"],
    ["term", "?a", "?p", "?_"],
    ["inside", "?p", "?o"],
  ],

  ["relation", "scope", ["at"]],
  [
    "rule",
    ["scope", "?s"],
    ["head", "?s", "?w"],
    ["in", "?w", ["quote", SCOPES]],
  ],

  ["relation", "declared", ["name"]],
  [
    "rule",
    ["declared", "?n"],
    ["head", "?r", ["quote", "relation"]],
    ["item", "?r", 1, "?q"],
    ["text", "?q", "?n"],
  ],

  // A rule's head says what the rule gives; its body binds what it holds.
  ["relation", "rule_head", ["at"]],
  [
    "rule",
    ["rule_head", "?h"],
    ["head", "?r", ["quote", "rule"]],
    ["item", "?r", 1, "?h"],
  ],
  // The variables an exists lists are a list of names, not a call.
  ["relation", "names_listed", ["at"]],
  [
    "rule",
    ["names_listed", "?l"],
    ["head", "?e", ["quote", "exists"]],
    ["item", "?e", 1, "?l"],
  ],

  // Goals that bind the variables they hold as arguments of their own.
  ["relation", "binder", ["at"]],
  [
    "rule",
    ["binder", "?a"],
    ["head", "?a", "?w"],
    ["declared", "?w"],
    ["not", ["rule_head", "?a"]],
  ],
  [
    "rule",
    ["binder", "?a"],
    ["head", "?a", "?w"],
    ["in", "?w", ["quote", ["in", "="]]],
  ],

  ["relation", "bound", ["scope", "variable"]],
  [
    "rule",
    ["bound", "?s", "?v"],
    ["binder", "?a"],
    ["inside", "?a", "?s"],
    ["scope", "?s"],
    ["item", "?a", "?i", "?q"],
    ["number/greaterThan", "?i", 0],
    ["text", "?q", "?v"],
    ["string/startsWith", "?v", ["quote", "?"]],
  ],

  // A variable an array holds that no goal of any scope around it binds.
  ["relation", "unbound_in", ["at", "variable"]],
  [
    "rule",
    ["unbound_in", "?p", "?w"],
    ["item", "?p", "?_", "?q"],
    ["text", "?q", "?w"],
    ["string/startsWith", "?w", ["quote", "?"]],
    [
      "not",
      ["and", ["inside", "?p", "?t"], ["scope", "?t"], ["bound", "?t", "?w"]],
    ],
  ],

  // A list written as a bare array: an array inside a scope whose first item
  // is a logic variable and which holds a variable nothing around it binds.
  // Lion reads it as a call of the first, which cannot run.
  ["relation", "list_written_as_call", ["at", "variable"]],
  [
    "rule",
    ["list_written_as_call", "?p", "?v"],
    ["head", "?p", "?v"],
    ["string/startsWith", "?v", ["quote", "?"]],
    ["size", "?p", "?n"],
    ["number/greaterThan", "?n", 1],
    ["not", ["names_listed", "?p"]],
    ["inside", "?p", "?s"],
    ["scope", "?s"],
    ["unbound_in", "?p", "?_"],
  ],

  // `find` takes a template and one goal; `query` takes one goal and optional
  // options record. Passing multiple goals directly fails with a confusing error.
  ["relation", "multi_goal_question", ["at", "form"]],
  [
    "rule",
    ["multi_goal_question", "?p", ["quote", "find"]],
    ["head", "?p", ["quote", "find"]],
    ["size", "?p", "?n"],
    ["number/greaterThan", "?n", 3],
  ],
  [
    "rule",
    ["multi_goal_question", "?p", ["quote", "query"]],
    ["head", "?p", ["quote", "query"]],
    ["size", "?p", "?n"],
    ["number/greaterThan", "?n", 3],
  ],
  [
    "rule",
    ["multi_goal_question", "?p", ["quote", "query"]],
    ["head", "?p", ["quote", "query"]],
    ["size", "?p", 3],
    ["item", "?p", 2, "?opt"],
    ["term", "?opt", "?p", ["quote", "array"]],
  ],

  // An unquoted logic variable as a direct argument of a top-level `fact`
  // relation call (outside `assuming` and `quote`) always fails at runtime.
  ["relation", "bare_var_in_fact", ["at", "variable"]],
  [
    "rule",
    ["bare_var_in_fact", "?arg", "?v"],
    ["head", "?f", ["quote", "fact"]],
    [
      "not",
      [
        "and",
        ["inside", "?f", "?outer"],
        ["head", "?outer", ["quote", "assuming"]],
      ],
    ],
    [
      "not",
      [
        "and",
        ["inside", "?f", "?qouter"],
        ["head", "?qouter", ["quote", "quote"]],
      ],
    ],
    ["item", "?f", "?i", "?call"],
    ["number/greaterThan", "?i", 0],
    ["head", "?call", "?rel"],
    ["not", ["=", "?rel", ["quote", "exists"]]],
    ["item", "?call", "?j", "?arg"],
    ["number/greaterThan", "?j", 0],
    ["text", "?arg", "?v"],
    ["string/startsWith", "?v", ["quote", "?"]],
  ],
];

/** The program that asks the lints of a program read as data. */
export const lintProgram = (
  program: unknown,
  declared: readonly string[] = []
): unknown => {
  const rows = [
    ...factsOf(program),
    ...declared.map((name) => ["declared", name]),
  ];
  return [
    "begin",
    ...LINT_RULES,
    ...(rows.length === 0
      ? []
      : [
          [
            "fact",
            ...rows.map(([relation, ...args]) => [
              relation,
              ...args.map(quoted),
            ]),
          ],
        ]),
    {
      listAsCall: [
        "find",
        ["array/make", "?p", "?v"],
        ["list_written_as_call", "?p", "?v"],
      ],
      multiGoal: [
        "find",
        ["array/make", "?p", "?f"],
        ["multi_goal_question", "?p", "?f"],
      ],
      bareVarFact: [
        "find",
        ["array/make", "?p", "?v"],
        ["bare_var_in_fact", "?p", "?v"],
      ],
    },
  ];
};

/** The term a JSON pointer names in a program. */
const termAt = (program: unknown, pointer: string): unknown =>
  pointer
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .reduce<unknown>(
      (term, key) =>
        typeof term === "object" && term !== null
          ? (term as Record<string, unknown>)[key]
          : undefined,
      program
    );

const FANOUT_AGGREGATES = new Set([
  "aggregate/collect",
  "aggregate/count",
  "aggregate/mean",
  "aggregate/median",
  "aggregate/sum",
]);

interface RelationJoinProfile {
  readonly columns: readonly string[];
  readonly key: readonly string[] | undefined;
  readonly repeatingCols: ReadonlySet<string>;
  readonly uniqueCols: ReadonlySet<string>;
}

const isLogicVarName = (v: unknown): v is string =>
  typeof v === "string" && v.startsWith("?") && !v.startsWith("?_");

const collectVars = (expr: unknown, into: Set<string>): void => {
  if (isLogicVarName(expr)) {
    into.add(expr);
    return;
  }
  if (Array.isArray(expr)) {
    for (const item of expr) {
      collectVars(item, into);
    }
    return;
  }
  if (typeof expr === "object" && expr !== null) {
    for (const val of Object.values(expr)) {
      collectVars(val, into);
    }
  }
};

const isGroundLiteral = (v: unknown): boolean =>
  v === null ||
  typeof v === "boolean" ||
  typeof v === "number" ||
  (typeof v === "string" && !v.startsWith("?")) ||
  (Array.isArray(v) && v[0] === "quote");

const columnHasDuplicates = (
  tuples: ReadonlySet<readonly unknown[]>,
  index: number
): boolean => {
  const seen = new Set<string>();
  for (const tuple of tuples) {
    const k = valueKey(tuple[index]);
    if (seen.has(k)) {
      return true;
    }
    seen.add(k);
  }
  return false;
};

/** Profiles declared keys and live base-fact uniqueness from a `LogicDatabase`. */
const profilesFromDatabase = (
  database?: LogicDatabase
): Map<string, RelationJoinProfile> => {
  const out = new Map<string, RelationJoinProfile>();
  if (database === undefined) {
    return out;
  }
  for (const [name, rel] of database.relations) {
    const key =
      rel.key === undefined
        ? undefined
        : keyColumns(rel).filter((col): col is string => col !== undefined);
    const repeatingCols = new Set<string>();
    const uniqueCols = new Set<string>();
    const tuples = database.facts.get(name);
    if (tuples !== undefined && tuples.size >= 2) {
      const rows = new Set(tuples.values());
      for (let i = 0; i < rel.columns.length; i += 1) {
        const colName = rel.columns[i] as string;
        if (columnHasDuplicates(rows, i)) {
          repeatingCols.add(colName);
        } else {
          uniqueCols.add(colName);
        }
      }
    }
    out.set(name, { columns: rel.columns, key, repeatingCols, uniqueCols });
  }
  return out;
};

/** Walks `program` to collect inline `["relation", name, cols, opts?]` declarations. */
const collectProgramRelations = (
  program: unknown,
  profiles: Map<string, RelationJoinProfile>
): void => {
  if (!Array.isArray(program)) {
    return;
  }
  if (
    program[0] === "relation" &&
    typeof program[1] === "string" &&
    Array.isArray(program[2]) &&
    program[2].every((c) => typeof c === "string")
  ) {
    const name = program[1];
    const columns = program[2] as readonly string[];
    const opts =
      typeof program[3] === "object" &&
      program[3] !== null &&
      !Array.isArray(program[3])
        ? (program[3] as Record<string, unknown>)
        : undefined;
    const rawKey = opts?.key;
    let key: readonly string[] | undefined;
    if (typeof rawKey === "string") {
      key = [rawKey];
    } else if (
      Array.isArray(rawKey) &&
      rawKey.every((c) => typeof c === "string")
    ) {
      key = rawKey as readonly string[];
    }
    const existing = profiles.get(name);
    profiles.set(name, {
      columns,
      key: key ?? existing?.key,
      repeatingCols: existing?.repeatingCols ?? new Set(),
      uniqueCols: existing?.uniqueCols ?? new Set(),
    });
    return;
  }
  for (const item of program) {
    collectProgramRelations(item, profiles);
  }
};

interface BodyAtom {
  readonly args: readonly unknown[];
  readonly relName: string;
}

const flattenPositiveBody = (
  goals: readonly unknown[],
  profiles: ReadonlyMap<string, RelationJoinProfile>,
  atoms: BodyAtom[],
  pinnedVars: Set<string>
): void => {
  for (const goal of goals) {
    if (!Array.isArray(goal) || typeof goal[0] !== "string") {
      continue;
    }
    const head = goal[0];
    if (head === "and") {
      flattenPositiveBody(goal.slice(1), profiles, atoms, pinnedVars);
      continue;
    }
    if (
      (head === "=" ||
        head === "number/equals?" ||
        head === "string/equals?") &&
      goal.length === 3
    ) {
      if (isLogicVarName(goal[1]) && isGroundLiteral(goal[2])) {
        pinnedVars.add(goal[1]);
      } else if (isLogicVarName(goal[2]) && isGroundLiteral(goal[1])) {
        pinnedVars.add(goal[2]);
      }
      continue;
    }
    if (profiles.has(head)) {
      atoms.push({ args: goal.slice(1), relName: head });
    }
  }
};

const detailFanoutColumns = (
  detail: BodyAtom,
  spec: RelationJoinProfile,
  measuredVars: ReadonlySet<string>,
  groupedVars: ReadonlySet<string>,
  pinnedVars: ReadonlySet<string>
): readonly string[] => {
  const fixedCols = new Set<string>();
  const joinedCols: string[] = [];
  for (
    let i = 0;
    i < Math.min(detail.args.length, spec.columns.length);
    i += 1
  ) {
    const arg = detail.args[i];
    const col = spec.columns[i] as string;
    if (isLogicVarName(arg) && measuredVars.has(arg)) {
      fixedCols.add(col);
      joinedCols.push(col);
    } else if (
      isGroundLiteral(arg) ||
      (isLogicVarName(arg) && (groupedVars.has(arg) || pinnedVars.has(arg)))
    ) {
      fixedCols.add(col);
    }
  }
  if (joinedCols.length === 0) {
    return [];
  }
  const keyFixed =
    spec.key !== undefined &&
    spec.key.length > 0 &&
    spec.key.every((c) => fixedCols.has(c));
  const uniqueFixed = [...spec.uniqueCols].some((c) => fixedCols.has(c));
  if (keyFixed || uniqueFixed) {
    return [];
  }
  const hasUncoveredKey = spec.key !== undefined && spec.key.length > 0;
  const repeatsOnJoin = joinedCols.every((c) => spec.repeatingCols.has(c));
  return hasUncoveredKey || repeatsOnJoin ? joinedCols : [];
};

const collectAtomVars = (atoms: readonly BodyAtom[]): ReadonlySet<string> => {
  const vars = new Set<string>();
  for (const atom of atoms) {
    for (const arg of atom.args) {
      if (isLogicVarName(arg)) {
        vars.add(arg);
      }
    }
  }
  return vars;
};

const lintAggregateFanouts = (
  agg: { readonly expr: unknown; readonly name: string },
  at: string,
  atoms: readonly BodyAtom[],
  groupedVars: ReadonlySet<string>,
  pinnedVars: ReadonlySet<string>,
  profiles: ReadonlyMap<string, RelationJoinProfile>,
  emitted: Set<string>,
  out: Linted[]
): void => {
  const aggVars = new Set<string>();
  collectVars(agg.expr, aggVars);
  const measured = atoms.filter((atom) =>
    atom.args.some((a) => isLogicVarName(a) && aggVars.has(a))
  );
  if (measured.length === 0) {
    return;
  }
  const measuredSet = new Set(measured);
  const measuredVars = collectAtomVars(measured);
  const measuredName = measured.map((m) => m.relName).join(", ");
  for (const detail of atoms) {
    if (measuredSet.has(detail)) {
      continue;
    }
    const spec = profiles.get(detail.relName);
    if (spec === undefined) {
      continue;
    }
    const badCols = detailFanoutColumns(
      detail,
      spec,
      measuredVars,
      groupedVars,
      pinnedVars
    );
    const dedupKey = `${agg.name}|${measuredName}|${detail.relName}|${badCols.join(",")}`;
    if (badCols.length === 0 || emitted.has(dedupKey)) {
      continue;
    }
    emitted.add(dedupKey);
    const colList = badCols.map((c) => `"${c}"`).join(", ");
    out.push({
      at,
      warning: `${agg.name} over "${measuredName}" may be inflated by joining "${detail.relName}" on non-unique column ${colList}: each "${measuredName}" row is counted once per matching "${detail.relName}" row. Pre-aggregate "${detail.relName}" in a separate rule grouped by ${colList} before joining, or use aggregate/countUnique.`,
    });
  }
};

const lintRuleFanouts = (
  ruleForm: readonly unknown[],
  at: string,
  profiles: ReadonlyMap<string, RelationJoinProfile>,
  out: Linted[]
): void => {
  const head = ruleForm[1];
  if (!Array.isArray(head) || head.length < 2) {
    return;
  }
  const aggCalls: { readonly expr: unknown; readonly name: string }[] = [];
  const groupedVars = new Set<string>();
  for (const arg of head.slice(1)) {
    if (
      Array.isArray(arg) &&
      typeof arg[0] === "string" &&
      FANOUT_AGGREGATES.has(arg[0])
    ) {
      aggCalls.push({ expr: arg[1], name: arg[0] });
    } else {
      collectVars(arg, groupedVars);
    }
  }
  if (aggCalls.length === 0) {
    return;
  }
  const atoms: BodyAtom[] = [];
  const pinnedVars = new Set<string>();
  flattenPositiveBody(ruleForm.slice(2), profiles, atoms, pinnedVars);
  if (atoms.length < 2) {
    return;
  }
  const emitted = new Set<string>();
  for (const agg of aggCalls) {
    lintAggregateFanouts(
      agg,
      at,
      atoms,
      groupedVars,
      pinnedVars,
      profiles,
      emitted,
      out
    );
  }
};

/**
 * Deterministic aggregate join-fanout detector: finds rules whose row-sensitive
 * aggregate (`sum`, `mean`, `median`, `count`, `collect`) joins a detail
 * relation on a non-unique column (per declared `key` or live fact profile).
 */
export const findJoinFanouts = (
  program: unknown,
  database?: LogicDatabase
): Linted[] => {
  const profiles = profilesFromDatabase(database);
  collectProgramRelations(program, profiles);
  if (profiles.size < 2) {
    return [];
  }
  const out: Linted[] = [];
  const walk = (node: unknown, path: StructuralPath): void => {
    if (!Array.isArray(node)) {
      return;
    }
    if (node[0] === "rule") {
      lintRuleFanouts(node, pathToPointer(path), profiles, out);
      return;
    }
    if (node[0] === "quote") {
      return;
    }
    node.forEach((child, i) => {
      walk(child, [...path, i]);
    });
  };
  walk(program, []);
  return out;
};

/** What the lints find in a program, each with where it stands. */
export const lint = (
  program: unknown,
  declared: readonly string[] = [],
  database?: LogicDatabase
): Effect.Effect<Linted[]> =>
  run(lintProgram(program, declared), stdlib).pipe(
    Effect.map((raw) => {
      const found = raw as {
        readonly bareVarFact: [string, string][];
        readonly listAsCall: [string, string][];
        readonly multiGoal: [string, string][];
      };
      const out: Linted[] = [];
      for (const [at, variable] of new Map(found.listAsCall)) {
        const items = termAt(program, at) as unknown[];
        out.push({
          at,
          warning: listWrittenAsCall(
            JSON.stringify(items),
            JSON.stringify(variable),
            items.map((item) => JSON.stringify(item))
          ),
        });
      }
      for (const [at, form] of new Map(found.multiGoal)) {
        out.push({
          at,
          warning: `${form} takes one goal, not multiple goals directly; wrap multiple goals in ["and", ...].`,
        });
      }
      for (const [at, variable] of new Map(found.bareVarFact)) {
        out.push({
          at,
          warning: `Fact argument ${JSON.stringify(variable)} is an unquoted logic variable; to mean the string itself, write ["quote", ${JSON.stringify(variable)}].`,
        });
      }
      out.push(...findJoinFanouts(program, database));
      return out.sort((a, b) => Number(a.at > b.at) - Number(a.at < b.at));
    }),
    Effect.orDie
  );
