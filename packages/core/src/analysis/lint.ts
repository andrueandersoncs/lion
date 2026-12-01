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
 * All four lints run inside this one Lion Datalog program:
 * - `list_written_as_call`: a bare array starting with a logic variable
 * - `multi_goal_question`: multiple goals passed directly to `find`/`query`
 * - `bare_var_in_fact`: an unquoted logic variable inside a top-level `fact`
 * - `join_fanout`: a row-duplication-sensitive aggregate joining a detail
 *   relation on a non-unique column (per declared `key` or live DB profile)
 */
import { Effect } from "effect";
import { pathToPointer, type StructuralPath } from "@/analysis/analyze";
import { valueAtPointer } from "@/analysis/autofix-patch";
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
  const visitChildren = (
    at: string,
    path: StructuralPath,
    entries: Iterable<readonly [string | number, unknown]>
  ) => {
    for (const [key, item] of entries) {
      const childPath: StructuralPath = [...path, key];
      rows.push(["item", at, key, pathToPointer(childPath)]);
      visit(item, childPath, at);
    }
  };
  const visit = (value: unknown, path: StructuralPath, parent: string) => {
    const at = pathToPointer(path);
    if (Array.isArray(value)) {
      rows.push(["term", at, parent, "array"], ["size", at, value.length]);
      if (typeof value[0] === "string") {
        rows.push(["head", at, value[0]]);
      }
      visitChildren(at, path, value.entries());
      return;
    }
    if (typeof value === "string") {
      rows.push(["term", at, parent, "string"], ["text", at, value]);
      return;
    }
    if (typeof value === "object" && value !== null) {
      rows.push(["term", at, parent, "record"]);
      visitChildren(at, path, Object.entries(value));
      return;
    }
    rows.push(["term", at, parent, "other"]);
  };
  visit(program, [], "");
  return rows;
};

const SCOPES = ["rule", "find", "query", "invariant", "exists"];
const FANOUT_AGGREGATES = [
  "aggregate/collect",
  "aggregate/count",
  "aggregate/mean",
  "aggregate/median",
  "aggregate/sum",
];
const PIN_OPS = ["=", "number/equals?", "string/equals?"];

const q = quoted;
const rel = (name: string, ...cols: string[]) => ["relation", name, cols];
const rule = (head: unknown, ...body: unknown[]) => ["rule", head, ...body];
const detail = (name: string, ...extra: unknown[]) => [
  name,
  "?r",
  "?agg",
  "?a",
  "?rel",
  ...extra,
];
const argOf = (atom: string, idx: string, slot: string) => [
  ["item", atom, idx, slot],
  ["number/greaterThan", idx, 0],
];
const startsQ = (v: string) => ["string/startsWith", v, q("?")];
const notQuoted = (at: string) => ["not", ["quoted_term", at]];

/** The rules of the lints, over the relations `factsOf` and `profileFactsOf` give. */
export const LINT_RULES: readonly unknown[] = [
  rel("term", "at", "parent", "kind"),
  rel("item", "parent", "index", "at"),
  rel("text", "at", "word"),
  rel("size", "at", "n"),
  rel("head", "at", "word"),

  rel("inside", "at", "outer"),
  rule(["inside", "?a", "?o"], ["term", "?a", "?o", "?_"]),
  rule(
    ["inside", "?a", "?o"],
    ["term", "?a", "?p", "?_"],
    ["inside", "?p", "?o"]
  ),

  rel("quoted_term", "at"),
  rule(
    ["quoted_term", "?t"],
    ["inside", "?t", "?q"],
    ["head", "?q", q("quote")]
  ),

  rel("scope", "at"),
  rule(["scope", "?s"], ["head", "?s", "?w"], ["in", "?w", q(SCOPES)]),

  rel("declared", "name"),
  rule(
    ["declared", "?n"],
    ["head", "?r", q("relation")],
    ["item", "?r", 1, "?q"],
    ["text", "?q", "?n"]
  ),

  // A rule's head says what the rule gives; its body binds what it holds.
  rel("rule_head", "at"),
  rule(["rule_head", "?h"], ["head", "?r", q("rule")], ["item", "?r", 1, "?h"]),
  // The variables an exists lists are a list of names, not a call.
  rel("names_listed", "at"),
  rule(
    ["names_listed", "?l"],
    ["head", "?e", q("exists")],
    ["item", "?e", 1, "?l"]
  ),

  // Goals that bind the variables they hold as arguments of their own.
  rel("binder", "at"),
  rule(
    ["binder", "?a"],
    ["head", "?a", "?w"],
    ["declared", "?w"],
    ["not", ["rule_head", "?a"]]
  ),
  rule(["binder", "?a"], ["head", "?a", "?w"], ["in", "?w", q(["in", "="])]),

  rel("bound", "scope", "variable"),
  rule(
    ["bound", "?s", "?v"],
    ["binder", "?a"],
    ["inside", "?a", "?s"],
    ["scope", "?s"],
    ...argOf("?a", "?i", "?q"),
    ["text", "?q", "?v"],
    startsQ("?v")
  ),
  rule(
    ["bound", "?e", "?v"],
    ["head", "?e", q("exists")],
    ["item", "?e", 1, "?l"],
    ["item", "?l", "?_", "?q"],
    ["text", "?q", "?v"],
    startsQ("?v")
  ),

  // A variable an array holds that no goal of any scope around it binds.
  rel("unbound_in", "at", "variable"),
  rule(
    ["unbound_in", "?p", "?w"],
    ["item", "?p", "?_", "?q"],
    ["text", "?q", "?w"],
    startsQ("?w"),
    [
      "not",
      ["and", ["inside", "?p", "?t"], ["scope", "?t"], ["bound", "?t", "?w"]],
    ]
  ),

  // A list written as a bare array: an array inside a scope whose first item
  // is a logic variable and which holds a variable nothing around it binds.
  // Lion reads it as a call of the first, which cannot run.
  rel("list_written_as_call", "at", "variable"),
  rule(
    ["list_written_as_call", "?p", "?v"],
    ["head", "?p", "?v"],
    startsQ("?v"),
    ["size", "?p", "?n"],
    ["number/greaterThan", "?n", 1],
    ["not", ["names_listed", "?p"]],
    notQuoted("?p"),
    ["inside", "?p", "?s"],
    ["scope", "?s"],
    ["unbound_in", "?p", "?_"]
  ),

  // `find` takes a template and one goal; `query` takes one goal and optional
  // options record. Passing multiple goals directly fails with a confusing error.
  rel("multi_goal_question", "at", "form"),
  rule(
    ["multi_goal_question", "?p", "?f"],
    ["head", "?p", "?f"],
    ["in", "?f", q(["find", "query"])],
    notQuoted("?p"),
    ["size", "?p", "?n"],
    ["number/greaterThan", "?n", 3]
  ),
  rule(
    ["multi_goal_question", "?p", q("query")],
    ["head", "?p", q("query")],
    notQuoted("?p"),
    ["size", "?p", 3],
    ["item", "?p", 2, "?opt"],
    ["term", "?opt", "?p", q("array")]
  ),

  // An unquoted logic variable as a direct argument of a top-level `fact`
  // relation call (outside `assuming` and `quote`) always fails at runtime.
  rel("bare_var_in_fact", "at", "variable"),
  rule(
    ["bare_var_in_fact", "?arg", "?v"],
    ["head", "?f", q("fact")],
    [
      "not",
      ["and", ["inside", "?f", "?outer"], ["head", "?outer", q("assuming")]],
    ],
    notQuoted("?f"),
    ...argOf("?f", "?i", "?call"),
    ["head", "?call", "?rel"],
    ["not", ["=", "?rel", q("exists")]],
    ...argOf("?call", "?j", "?arg"),
    ["text", "?arg", "?v"],
    startsQ("?v")
  ),

  // --- Declarative aggregate join-fanout lint ---
  // Relation schemas & uniqueness profiles (from inline declarations + live DB).
  rel("rel_decl", "at", "rel"),
  rel("rel_col", "rel", "idx", "col"),
  rel("rel_key", "rel", "col"),
  rel("col_repeats", "rel", "col"),
  rel("col_unique", "rel", "col"),
  rule(
    ["rel_decl", "?d", "?rel"],
    ["head", "?d", q("relation")],
    notQuoted("?d"),
    ["item", "?d", 1, "?n"],
    ["text", "?n", "?rel"]
  ),
  rule(
    ["rel_col", "?rel", "?arg_i", "?col"],
    ["rel_decl", "?d", "?rel"],
    ["item", "?d", 2, "?cs"],
    ["item", "?cs", "?ci", "?c"],
    ["text", "?c", "?col"],
    ["=", "?arg_i", ["number/add", "?ci", 1]]
  ),
  rule(
    ["rel_key", "?rel", "?col"],
    ["rel_decl", "?d", "?rel"],
    ["item", "?d", 3, "?opts"],
    ["item", "?opts", q("key"), "?kv"],
    [
      "or",
      ["text", "?kv", "?col"],
      ["and", ["item", "?kv", "?_", "?k"], ["text", "?k", "?col"]],
    ]
  ),

  rel("logic_var", "at", "name"),
  rule(["logic_var", "?at", "?v"], ["text", "?at", "?v"], startsQ("?v"), [
    "not",
    ["string/startsWith", "?v", q("?_")],
  ]),

  rel("ground_arg", "at"),
  rule(["ground_arg", "?at"], ["term", "?at", "?_", q("other")]),
  rule(["ground_arg", "?at"], ["text", "?at", "?w"], ["not", startsQ("?w")]),
  rule(["ground_arg", "?at"], ["head", "?at", q("quote")]),

  rel("var_in", "at", "name"),
  rule(["var_in", "?at", "?v"], ["logic_var", "?at", "?v"]),
  rule(
    ["var_in", "?at", "?v"],
    ["inside", "?t", "?at"],
    ["logic_var", "?t", "?v"]
  ),

  rel("body_goal", "rule", "goal"),
  rule(
    ["body_goal", "?r", "?g"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["item", "?r", "?i", "?g"],
    ["number/greaterThan", "?i", 1]
  ),
  rule(
    ["body_goal", "?r", "?g"],
    ["body_goal", "?r", "?a"],
    ["head", "?a", q("and")],
    ...argOf("?a", "?i", "?g")
  ),

  rel("pinned_var", "rule", "name"),
  rule(
    ["pinned_var", "?r", "?v"],
    ["body_goal", "?r", "?g"],
    ["head", "?g", "?op"],
    ["in", "?op", q(PIN_OPS)],
    ["size", "?g", 3],
    ["item", "?g", 1, "?x"],
    ["item", "?g", 2, "?y"],
    [
      "or",
      ["and", ["logic_var", "?x", "?v"], ["ground_arg", "?y"]],
      ["and", ["logic_var", "?y", "?v"], ["ground_arg", "?x"]],
    ]
  ),

  rel("rule_atom", "rule", "atom", "rel"),
  rule(
    ["rule_atom", "?r", "?a", "?rel"],
    ["body_goal", "?r", "?a"],
    ["head", "?a", "?rel"],
    ["rel_col", "?rel", 1, "?_"]
  ),

  rel("head_agg", "rule", "agg_at", "agg_name"),
  rule(
    ["head_agg", "?r", "?agg", "?name"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["item", "?r", 1, "?h"],
    ...argOf("?h", "?i", "?agg"),
    ["head", "?agg", "?name"],
    ["in", "?name", q(FANOUT_AGGREGATES)]
  ),

  rel("grouped_var", "rule", "name"),
  rule(
    ["grouped_var", "?r", "?v"],
    ["head", "?r", q("rule")],
    ["item", "?r", 1, "?h"],
    ...argOf("?h", "?i", "?arg"),
    ["not", ["head_agg", "?r", "?arg", "?_"]],
    ["var_in", "?arg", "?v"]
  ),

  rel("measured_atom", "rule", "agg_at", "atom", "rel"),
  rule(
    detail("measured_atom"),
    ["head_agg", "?r", "?agg", "?_"],
    ["item", "?agg", 1, "?expr"],
    ["var_in", "?expr", "?v"],
    ["rule_atom", "?r", "?a", "?rel"],
    ...argOf("?a", "?i", "?arg"),
    ["logic_var", "?arg", "?v"]
  ),

  rel("measured_var", "rule", "agg_at", "name"),
  rule(
    ["measured_var", "?r", "?agg", "?v"],
    ["measured_atom", "?r", "?agg", "?a", "?_"],
    ...argOf("?a", "?i", "?arg"),
    ["logic_var", "?arg", "?v"]
  ),

  rel("detail_joined_col", "rule", "agg_at", "atom", "rel", "col"),
  rule(
    detail("detail_joined_col", "?col"),
    ["head_agg", "?r", "?agg", "?_"],
    ["rule_atom", "?r", "?a", "?rel"],
    ["not", detail("measured_atom")],
    ["item", "?a", "?i", "?arg"],
    ["rel_col", "?rel", "?i", "?col"],
    ["logic_var", "?arg", "?v"],
    ["measured_var", "?r", "?agg", "?v"]
  ),

  rel("detail_fixed_col", "rule", "agg_at", "atom", "rel", "col"),
  rule(detail("detail_fixed_col", "?col"), detail("detail_joined_col", "?col")),
  rule(
    detail("detail_fixed_col", "?col"),
    detail("detail_joined_col", "?_"),
    ["item", "?a", "?i", "?arg"],
    ["rel_col", "?rel", "?i", "?col"],
    [
      "or",
      ["ground_arg", "?arg"],
      [
        "and",
        ["logic_var", "?arg", "?v"],
        ["or", ["grouped_var", "?r", "?v"], ["pinned_var", "?r", "?v"]],
      ],
    ]
  ),

  rel("rel_has_key", "rel"),
  rule(["rel_has_key", "?rel"], ["rel_key", "?rel", "?_"]),

  rel("detail_key_uncovered", "rule", "agg_at", "atom", "rel"),
  rule(
    detail("detail_key_uncovered"),
    detail("detail_joined_col", "?_"),
    ["rel_key", "?rel", "?kcol"],
    ["not", detail("detail_fixed_col", "?kcol")]
  ),

  rel("detail_unique_covered", "rule", "agg_at", "atom", "rel"),
  rule(detail("detail_unique_covered"), detail("detail_fixed_col", "?ucol"), [
    "col_unique",
    "?rel",
    "?ucol",
  ]),

  rel("detail_join_non_repeating", "rule", "agg_at", "atom", "rel"),
  rule(
    detail("detail_join_non_repeating"),
    detail("detail_joined_col", "?jcol"),
    ["not", ["col_repeats", "?rel", "?jcol"]]
  ),

  rel("detail_fanout_col", "rule", "agg_at", "atom", "rel", "col"),
  rule(
    detail("detail_fanout_col", "?col"),
    detail("detail_joined_col", "?col"),
    ["not", detail("detail_unique_covered")],
    [
      "or",
      detail("detail_key_uncovered"),
      [
        "and",
        ["not", ["rel_has_key", "?rel"]],
        ["not", detail("detail_join_non_repeating")],
      ],
    ]
  ),

  rel(
    "join_fanout",
    "at",
    "agg_at",
    "agg",
    "measured",
    "detail_atom",
    "detail",
    "col"
  ),
  rule(
    ["join_fanout", "?r", "?agg", "?name", "?mrel", "?da", "?drel", "?col"],
    ["head_agg", "?r", "?agg", "?name"],
    ["measured_atom", "?r", "?agg", "?_", "?mrel"],
    ["detail_fanout_col", "?r", "?agg", "?da", "?drel", "?col"]
  ),
];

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

/** Encodes declared relation schemas and live base-fact uniqueness as lint facts. */
const profileFactsOf = (database?: LogicDatabase): unknown[][] => {
  const rows: unknown[][] = [];
  if (database === undefined) {
    return rows;
  }
  for (const [name, rel] of database.relations) {
    rel.columns.forEach((col, i) => {
      rows.push(["rel_col", name, i + 1, col]);
    });
    if (rel.key !== undefined) {
      for (const col of keyColumns(rel)) {
        if (col !== undefined) {
          rows.push(["rel_key", name, col]);
        }
      }
    }
    const tuples = database.facts.get(name);
    if (tuples !== undefined && tuples.size >= 2) {
      const tupleSet = new Set(tuples.values());
      rel.columns.forEach((col, i) => {
        rows.push([
          columnHasDuplicates(tupleSet, i) ? "col_repeats" : "col_unique",
          name,
          col,
        ]);
      });
    }
  }
  return rows;
};

/** The program that asks all lints of a program read as data. */
export const lintProgram = (
  program: unknown,
  declared: readonly string[] = [],
  database?: LogicDatabase
): unknown => {
  const rows = [
    ...factsOf(program),
    ...declared.map((name) => ["declared", name]),
    ...profileFactsOf(database),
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
      bareVarFact: [
        "find",
        ["array/make", "?p", "?v"],
        ["bare_var_in_fact", "?p", "?v"],
      ],
      joinFanout: [
        "find",
        ["array/make", "?at", "?agg_at", "?agg", "?m", "?da", "?d", "?c"],
        ["join_fanout", "?at", "?agg_at", "?agg", "?m", "?da", "?d", "?c"],
      ],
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
    },
  ];
};

type FanoutRow = readonly [
  at: string,
  aggAt: string,
  agg: string,
  measured: string,
  detailAtom: string,
  detail: string,
  col: string,
];

const formatFanoutWarnings = (rows: readonly FanoutRow[]): Linted[] => {
  const grouped = new Map<
    string,
    {
      readonly agg: string;
      readonly at: string;
      readonly cols: Set<string>;
      readonly detail: string;
      readonly measured: Set<string>;
    }
  >();
  for (const [at, aggAt, agg, measured, detailAtom, detail, col] of rows) {
    const key = `${at}|${aggAt}|${detailAtom}`;
    const entry = grouped.get(key) ?? {
      agg,
      at,
      cols: new Set<string>(),
      detail,
      measured: new Set<string>(),
    };
    entry.measured.add(measured);
    entry.cols.add(col);
    grouped.set(key, entry);
  }
  const emitted = new Set<string>();
  const out: Linted[] = [];
  for (const entry of grouped.values()) {
    const measuredName = [...entry.measured].sort().join(", ");
    const sortedCols = [...entry.cols].sort();
    const dedupKey = `${entry.at}|${entry.agg}|${measuredName}|${entry.detail}|${sortedCols.join(",")}`;
    if (emitted.has(dedupKey)) {
      continue;
    }
    emitted.add(dedupKey);
    const colList = sortedCols.map((c) => `"${c}"`).join(", ");
    out.push({
      at: entry.at,
      warning: `${entry.agg} over "${measuredName}" may be inflated by joining "${entry.detail}" on non-unique column ${colList}: each "${measuredName}" row is counted once per matching "${entry.detail}" row. Pre-aggregate "${entry.detail}" in a separate rule grouped by ${colList} before joining, or use aggregate/countUnique.`,
    });
  }
  return out;
};

/** What the lints find in a program, each with where it stands. */
export const lint = (
  program: unknown,
  declared: readonly string[] = [],
  database?: LogicDatabase
): Effect.Effect<Linted[]> =>
  run(lintProgram(program, declared, database), stdlib).pipe(
    Effect.map((raw) => {
      const found = raw as {
        readonly bareVarFact: [string, string][];
        readonly joinFanout: FanoutRow[];
        readonly listAsCall: [string, string][];
        readonly multiGoal: [string, string][];
      };
      const pairWarnings = (
        pairs: readonly [string, string][],
        format: (at: string, value: string) => string
      ): Linted[] =>
        [...new Map(pairs)].map(([at, value]) => ({
          at,
          warning: format(at, value),
        }));
      return [
        ...pairWarnings(found.listAsCall, (at, variable) => {
          const items = valueAtPointer(program, at) as unknown[];
          return listWrittenAsCall(
            JSON.stringify(items),
            JSON.stringify(variable),
            items.map((item) => JSON.stringify(item))
          );
        }),
        ...pairWarnings(
          found.multiGoal,
          (_at, form) =>
            `${form} takes one goal, not multiple goals directly; wrap multiple goals in ["and", ...].`
        ),
        ...pairWarnings(
          found.bareVarFact,
          (_at, variable) =>
            `Fact argument ${JSON.stringify(variable)} is an unquoted logic variable; to mean the string itself, write ["quote", ${JSON.stringify(variable)}].`
        ),
        ...formatFanoutWarnings(found.joinFanout),
      ].sort((a, b) => Number(a.at > b.at) - Number(a.at < b.at));
    }),
    Effect.orDie
  );
