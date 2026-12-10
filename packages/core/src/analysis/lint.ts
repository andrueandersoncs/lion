/**
 * Datalog-powered static lint engine evaluating Lion lint rules over program AST facts.
 */

import { Effect } from "effect";
import { pathToPointer, type StructuralPath } from "@/analysis/analyze";
import { valueAtPointer } from "@/analysis/autofix-patch";
import { walkLionAst } from "@/evaluation/ast-walk";
import { run } from "@/evaluation/evaluate";
import { describeExtractedHole } from "@/evaluation/incomplete";
import {
  COUNT_AGGREGATE_OPS,
  FANOUT_AGGREGATE_OPS,
} from "@/logic/aggregate-kernel";
import {
  aggregateJoinFanoutMsg,
  aggregateMixedRelationMsg,
} from "@/logic/aggregates";
import { LINEAR_EFFECT_OPS, MARKOV_EFFECT_OPS } from "@/logic/calm-kernel";
import { listWrittenAsCall } from "@/logic/compile";
import type { LogicDatabase } from "@/logic/database";
import { keyColumns } from "@/logic/model";
import { NUMERIC_ORDER_OPS } from "@/logic/range-index-kernel";
import { valueKey } from "@/logic/terms";
import { stdlib } from "@/modules";

export interface Linted {
  readonly at: string;
  readonly warning: string;
}

type FanoutRow = readonly [
  at: string,
  aggAt: string,
  agg: string,
  measured: string,
  detailAtom: string,
  detail: string,
  col: string,
];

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
    if (typeof value === "number") {
      rows.push(["term", at, parent, "other"], ["num", at, value]);
      return;
    }
    if (typeof value === "boolean") {
      rows.push(["term", at, parent, "other"], ["bool", at, value]);
      return;
    }
    rows.push(["term", at, parent, "other"]);
  };
  visit(program, [], "");
  return rows;
};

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
  database?: LogicDatabase,
  assumeSafe: readonly string[] = []
): unknown => {
  const rows = [
    ...factsOf(program),
    ...declared.map((name) => ["declared", name]),
    ...assumeSafe.map((name) => ["assume_safe_name", name]),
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
      mixedAgg: [
        "find",
        ["array/make", "?p", "?r"],
        ["mixed_aggregate_relation", "?p", "?r"],
      ],
      proxyLength: [
        "find",
        ["array/make", "?p", "?op"],
        ["proxy_length_rule", "?p", "?op"],
      ],
      proseClaim: [
        "find",
        ["array/make", "?p", "?w"],
        ["prose_claim", "?p", "?w"],
      ],
      unclosedResource: [
        "find",
        ["array/make", "?p", "?name"],
        ["unclosed_resource", "?p", "?name"],
      ],
      sharedRace: [
        "find",
        ["array/make", "?p", "?op"],
        ["shared_toctou_race", "?p", "?op"],
      ],
      strictBooleanGuard: [
        "find",
        ["array/make", "?p", "?op"],
        ["strict_boolean_guard", "?p", "?op"],
      ],
      markovCopyRisk: [
        "find",
        ["array/make", "?p", "?op"],
        ["markov_copy_risk", "?p", "?op"],
      ],
      linearDropInRule: [
        "find",
        ["array/make", "?p", "?op"],
        ["linear_drop_in_rule", "?p", "?op"],
      ],
      escapedCapability: [
        "find",
        ["array/make", "?p", "?cap"],
        ["escaped_capability", "?p", "?cap"],
      ],
      delayCaptureEscape: [
        "find",
        ["array/make", "?p", "?op"],
        ["delay_capture_escape", "?p", "?op"],
      ],
      impureTransitionCapture: [
        "find",
        ["array/make", "?p", "?op"],
        ["impure_transition_capture", "?p", "?op"],
      ],
    },
  ];
};

/** Extracts every unfilled typed, pending-change, or merge-conflict func/hole call from a Lion JSON program with its JSON pointer, expected schema, and metadata. */
export const extractHoles = (
  program: unknown
): readonly {
  readonly kind: "hole" | "pending" | "conflict";
  readonly meta: unknown;
  readonly name: string;
  readonly pointer: string;
  readonly schema: unknown;
}[] => {
  const holes = [] as Array<{
    readonly kind: "hole" | "pending" | "conflict";
    readonly meta: unknown;
    readonly name: string;
    readonly pointer: string;
    readonly schema: unknown;
  }>;
  walkLionAst(
    program,
    (node, ctx) => {
      const desc = describeExtractedHole(node, pathToPointer(ctx.path));
      if (desc !== null) {
        holes.push(desc);
        return false;
      }
    },
    { trackPath: true, trackScope: false }
  );
  return holes;
};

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
      warning: aggregateJoinFanoutMsg(
        entry.agg,
        measuredName,
        entry.detail,
        colList
      ),
    });
  }
  return out;
};

/** What the lints find in a program, each with where it stands. */
export const lint = (
  program: unknown,
  declared: readonly string[] = [],
  database?: LogicDatabase,
  options?: {
    readonly claims?: boolean;
    readonly assumeSafe?: readonly string[];
  }
): Effect.Effect<Linted[]> =>
  run(
    lintProgram(program, declared, database, options?.assumeSafe ?? []),
    stdlib
  ).pipe(
    Effect.map((raw) => {
      const found = raw as {
        readonly bareVarFact: [string, string][];
        readonly delayCaptureEscape: [string, string][];
        readonly escapedCapability: [string, string][];
        readonly impureTransitionCapture: [string, string][];
        readonly joinFanout: FanoutRow[];
        readonly linearDropInRule: [string, string][];
        readonly listAsCall: [string, string][];
        readonly markovCopyRisk: [string, string][];
        readonly mixedAgg: [string, string][];
        readonly multiGoal: [string, string][];
        readonly proseClaim: [string, string][];
        readonly proxyLength: [string, string][];
        readonly sharedRace: [string, string][];
        readonly strictBooleanGuard: [string, string][];
        readonly unclosedResource: [string, string][];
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
        ...pairWarnings(found.multiGoal, (_at, form) =>
          lintWarningMsg(
            "multi-goal",
            `${form} takes one goal; wrap multiple goals in ["and", ...]`
          )
        ),
        ...pairWarnings(found.bareVarFact, (_at, variable) =>
          lintWarningMsg(
            "bare-var-fact",
            `fact argument ${JSON.stringify(variable)} is unquoted; write ["quote", ${JSON.stringify(variable)}]`
          )
        ),
        ...pairWarnings(found.mixedAgg, (_at, rel) =>
          aggregateMixedRelationMsg(rel)
        ),
        ...formatFanoutWarnings(found.joinFanout),
        ...pairWarnings(found.proxyLength, (_at, op) =>
          lintWarningMsg(
            "proxy-length-rule",
            `classifies via ${op} on string/length (>= 100) without content check`
          )
        ),
        ...(options?.claims === true
          ? pairWarnings(found.proseClaim, (_at, text) =>
              lintWarningMsg(
                "prose-claim",
                `informal invariant in prose (${JSON.stringify(text)}); use a schema, invariant, or proof/prove`
              )
            )
          : []),
        ...pairWarnings(found.unclosedResource, (_at, name) =>
          lintWarningMsg(
            "unclosed-resource",
            `resource binding "${name}" is closed on another branch but not here`
          )
        ),
        ...pairWarnings(found.sharedRace, (_at, op) =>
          lintWarningMsg(
            "shared-toctou-race",
            `shared block performs read-then-write or multiple writes (${op})`
          )
        ),
        ...pairWarnings(found.strictBooleanGuard, (_at, op) =>
          lintWarningMsg(
            "strict-boolean-guard",
            `${op} evaluates eagerly alongside guard and repo/read; use "and"/"or"`
          )
        ),
        ...pairWarnings(found.markovCopyRisk, (_at, op) =>
          lintWarningMsg(
            "markov-copy-risk",
            `non-deterministic call "${op}" inside rule body breaks copy-naturality`
          )
        ),
        ...pairWarnings(found.linearDropInRule, (_at, op) =>
          lintWarningMsg(
            "linear-drop-in-rule",
            `side-channel drop or mutation "${op}" inside rule body breaks discardability`
          )
        ),
        ...pairWarnings(found.escapedCapability, (_at, cap) =>
          lintWarningMsg(
            "escaped-capability",
            capabilityLintDetail("escapes capability", cap)
          )
        ),
        ...pairWarnings(found.delayCaptureEscape, (_at, op) =>
          lintWarningMsg(
            "delay-capture-escape",
            capabilityLintDetail("delay captures", op)
          )
        ),
        ...pairWarnings(found.impureTransitionCapture, (_at, op) =>
          lintWarningMsg(
            "impure-transition-capture",
            capabilityLintDetail("impure transition", op)
          )
        ),
      ].sort((a, b) => Number(a.at > b.at) - Number(a.at < b.at));
    }),
    Effect.orDie
  );

/** Canonical lint warning formatter (`<code>: <detail>.`). */
const lintWarningMsg = (code: string, detail: string): string =>
  `${code}: ${detail}.`;

/** Compact formatter for capability-escape, delay-capture, and transition-purity lint details. */
const capabilityLintDetail = (kind: string, target: string): string =>
  `${kind} "${target}" (assume_safe)`;

const SCOPES = ["rule", "find", "query", "invariant", "exists", "forall"];

const PIN_OPS = ["=", "number/equals?", "string/equals?"];

const CONTENT_CHECK_OPS = [
  "string/includes",
  "string/matches?",
  "string/match",
  "string/matchAll",
  "string/startsWith",
  "string/endsWith",
  "string/equals?",
  "string/indexOf",
];

const STRICT_BOOLEAN_OPS = ["boolean/and", "boolean/or"];

const STRICT_READ_OPS = ["repo/read", "repo/json"];

const STRICT_GUARD_OPS = [
  "repo/files",
  "array/length",
  "array/empty?",
  "array/includes?",
];

const DELAY_SCOPED_OPS = [
  "set!",
  "func/shift",
  "shared/write",
  "shared/update",
  "writer/write",
  "state/set",
  "state/update",
  "abort/fail",
];

const q = quoted;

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
  rel("rule_head", "at"),
  rule(["rule_head", "?h"], ["head", "?r", q("rule")], ["item", "?r", 1, "?h"]),
  rel("names_listed", "at"),
  rule(
    ["names_listed", "?l"],
    ["head", "?e", "?qf"],
    ["in", "?qf", q(["exists", "forall"])],
    ["item", "?e", 1, "?l"]
  ),
  rule(
    ["names_listed", "?pair"],
    ["head", "?e", "?qf"],
    ["in", "?qf", q(["exists", "forall"])],
    ["item", "?e", 1, "?l"],
    ["item", "?l", "?_", "?pair"],
    ["term", "?pair", "?l", q("array")]
  ),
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
    ["head", "?e", "?qf"],
    ["in", "?qf", q(["exists", "forall"])],
    ["item", "?e", 1, "?l"],
    ["item", "?l", "?_", "?q"],
    ["text", "?q", "?v"],
    startsQ("?v")
  ),
  rule(
    ["bound", "?e", "?v"],
    ["head", "?e", "?qf"],
    ["in", "?qf", q(["exists", "forall"])],
    ["item", "?e", 1, "?l"],
    ["item", "?l", "?_", "?pair"],
    ["item", "?pair", 0, "?q"],
    ["text", "?q", "?v"],
    startsQ("?v")
  ),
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
  rel("rule_rel", "rule", "rel"),
  rule(
    ["rule_rel", "?r", "?rel"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["item", "?r", 1, "?h"],
    ["head", "?h", "?rel"]
  ),
  rel("mixed_aggregate_relation", "at", "rel"),
  rule(
    ["mixed_aggregate_relation", "?r2", "?rel"],
    ["rule_rel", "?r1", "?rel"],
    ["head_agg", "?r1", "?_", "?agg"],
    ["in", "?agg", q(COUNT_AGGREGATE_OPS)],
    ["rule_rel", "?r2", "?rel"],
    ["not", ["head_agg", "?r2", "?_", "?_"]],
    ["not", ["=", "?r1", "?r2"]]
  ),
  rule(
    ["head_agg", "?r", "?agg", "?name"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["item", "?r", 1, "?h"],
    ...argOf("?h", "?i", "?agg"),
    ["head", "?agg", "?name"],
    ["in", "?name", q(FANOUT_AGGREGATE_OPS)]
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
  rel("num", "at", "n"),
  rel("rule_content_check", "rule"),
  rule(
    ["rule_content_check", "?r"],
    ["inside", "?c", "?r"],
    ["head", "?c", "?op"],
    ["in", "?op", q(CONTENT_CHECK_OPS)]
  ),
  rel("proxy_length_rule", "at", "op"),
  rule(
    ["proxy_length_rule", "?r", "?op"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["body_goal", "?r", "?cmp"],
    ["head", "?cmp", "?op"],
    ["in", "?op", q(NUMERIC_ORDER_OPS)],
    ["item", "?cmp", "?li", "?len"],
    ["head", "?len", q("string/length")],
    ["item", "?cmp", "?ni", "?num_at"],
    ["num", "?num_at", "?n"],
    ["number/greaterThanOrEqualTo", "?n", 100],
    ["not", ["rule_content_check", "?r"]]
  ),
  rel("prose_claim", "at", "phrase"),
  rule(
    ["prose_claim", "?val", "?w"],
    ["item", "?obj", "?k", "?val"],
    ["in", "?k", q(["description", "doc"])],
    ["text", "?val", "?w"],
    [
      "or",
      ["string/includes", "?w", q("always")],
      ["string/includes", "?w", q("never")],
      ["string/includes", "?w", q("every caller")],
      ["string/includes", "?w", q("guarantees")],
      ["string/includes", "?w", q("holds for all")],
      ["string/includes", "?w", q("cannot fail")],
      ["string/includes", "?w", q("invariant:")],
    ]
  ),
  rel("opened_resource", "scope", "name"),
  rule(
    ["opened_resource", "?b", "?name"],
    ["head", "?b", q("begin")],
    notQuoted("?b"),
    ["item", "?b", "?_", "?def"],
    ["head", "?def", q("define")],
    ["item", "?def", 1, "?n_at"],
    ["text", "?n_at", "?name"],
    ["item", "?def", 2, "?init"],
    ["head", "?init", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("open")],
      ["string/startsWith", "?op", q("acquire")],
    ]
  ),
  rel("branch_closes", "branch", "name"),
  rule(
    ["branch_closes", "?br", "?name"],
    ["inside", "?cl", "?br"],
    ["head", "?cl", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("close")],
      ["string/startsWith", "?op", q("release")],
    ],
    ["item", "?cl", 1, "?arg"],
    ["text", "?arg", "?name"]
  ),
  rel("unclosed_resource", "at", "name"),
  rule(
    ["unclosed_resource", "?b2", "?name"],
    ["opened_resource", "?b", "?name"],
    ["item", "?b", "?_", "?c"],
    ["head", "?c", q("cond")],
    ["item", "?c", "?i1", "?b1"],
    ["number/greaterThan", "?i1", 0],
    ["branch_closes", "?b1", "?name"],
    ["item", "?c", "?i2", "?b2"],
    ["number/greaterThan", "?i2", 0],
    ["not", ["branch_closes", "?b2", "?name"]]
  ),
  rel("shared_write", "scope", "idx", "target"),
  rule(
    ["shared_write", "?b", "?idx", "?op"],
    ["head", "?b", q("begin")],
    notQuoted("?b"),
    ["item", "?b", "?idx", "?st"],
    ["number/greaterThan", "?idx", 0],
    ["head", "?st", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("shared/write")],
      ["string/startsWith", "?op", q("shared/update")],
    ]
  ),
  rel("shared_read", "scope", "idx", "target"),
  rule(
    ["shared_read", "?b", "?idx", "?op"],
    ["head", "?b", q("begin")],
    notQuoted("?b"),
    ["item", "?b", "?idx", "?st"],
    ["number/greaterThan", "?idx", 0],
    ["head", "?st", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("shared/read")],
      ["string/startsWith", "?op", q("shared/select")],
    ]
  ),
  rule(
    ["shared_read", "?b", "?idx", "?op"],
    ["head", "?b", q("begin")],
    notQuoted("?b"),
    ["item", "?b", "?idx", "?st"],
    ["number/greaterThan", "?idx", 0],
    ["inside", "?rd", "?st"],
    ["head", "?rd", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("shared/read")],
      ["string/startsWith", "?op", q("shared/select")],
    ]
  ),
  rel("shared_toctou_race", "at", "op"),
  rule(
    ["shared_toctou_race", "?b", "?wop"],
    ["shared_read", "?b", "?i1", "?_"],
    ["shared_write", "?b", "?i2", "?wop"],
    ["number/lessThan", "?i1", "?i2"]
  ),
  rule(
    ["shared_toctou_race", "?b", "?wop"],
    ["shared_write", "?b", "?i1", "?_"],
    ["shared_write", "?b", "?i2", "?wop"],
    ["number/lessThan", "?i1", "?i2"]
  ),
  rel("strict_boolean_guard", "at", "op"),
  rule(
    ["strict_boolean_guard", "?b", "?op"],
    ["head", "?b", "?op"],
    ["in", "?op", q(STRICT_BOOLEAN_OPS)],
    notQuoted("?b"),
    ["inside", "?rd", "?b"],
    ["head", "?rd", "?read_op"],
    ["in", "?read_op", q(STRICT_READ_OPS)],
    ["inside", "?gd", "?b"],
    ["head", "?gd", "?guard_op"],
    ["in", "?guard_op", q(STRICT_GUARD_OPS)]
  ),
  rel("markov_copy_risk", "at", "op"),
  rule(
    ["markov_copy_risk", "?call", "?op"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["inside", "?call", "?r"],
    notQuoted("?call"),
    ["head", "?call", "?op"],
    ["in", "?op", q(MARKOV_EFFECT_OPS)]
  ),
  rel("linear_drop_in_rule", "at", "op"),
  rule(
    ["linear_drop_in_rule", "?call", "?op"],
    ["head", "?r", q("rule")],
    notQuoted("?r"),
    ["inside", "?call", "?r"],
    notQuoted("?call"),
    ["head", "?call", "?op"],
    ["in", "?op", q(LINEAR_EFFECT_OPS)]
  ),
  rel("bool", "at", "val"),
  rel("assume_safe_node", "at"),
  rule(
    ["assume_safe_node", "?rec"],
    ["bool", "?bv", true],
    ["item", "?rec", "?k", "?bv"],
    ["in", "?k", q(["assume_safe", "assume-safe"])],
    ["term", "?rec", "?_", q("record")],
    notQuoted("?rec")
  ),
  rel("assume_safe_name", "name"),
  rule(
    ["assume_safe_name", "?name"],
    ["head", "?call", q("assume_safe")],
    ["item", "?call", 1, "?arg"],
    ["head", "?arg", q("quote")],
    ["item", "?arg", 1, "?inner"],
    ["text", "?inner", "?name"],
    ["head", "?f", q("fact")],
    notQuoted("?f"),
    ...argOf("?f", "?i", "?call")
  ),
  rule(
    ["assume_safe_name", "?name"],
    ["head", "?call", q("assume_safe")],
    ["item", "?call", 1, "?arg"],
    ["text", "?arg", "?name"],
    ["head", "?f", q("fact")],
    notQuoted("?f"),
    ...argOf("?f", "?i", "?call")
  ),
  rule(
    ["assume_safe_name", "?name"],
    ["assume_safe_node", "?rec"],
    ["item", "?rec", "?k", "?val"],
    ["in", "?k", q(["target", "name"])],
    ["text", "?val", "?name"]
  ),
  rel("scoped_cap", "scope", "name"),
  rule(
    ["scoped_cap", "?b", "?name"],
    ["head", "?def", q("define")],
    ["item", "?def", 2, "?init"],
    ["head", "?init", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("open")],
      ["string/startsWith", "?op", q("acquire")],
      ["string/startsWith", "?op", q("writer/")],
      ["string/startsWith", "?op", q("state/")],
      ["string/startsWith", "?op", q("reader/")],
      ["string/startsWith", "?op", q("abort/")],
      ["string/startsWith", "?op", q("event-sourcing/")],
      ["string/startsWith", "?op", q("capability/")],
    ],
    ["item", "?def", 1, "?n_at"],
    ["text", "?n_at", "?name"],
    ["item", "?b", "?_", "?def"],
    ["head", "?b", q("begin")],
    notQuoted("?b")
  ),
  rule(
    ["scoped_cap", "?b", "?name"],
    ["head", "?st", q("set!")],
    notQuoted("?st"),
    ["item", "?st", 1, "?t_at"],
    ["text", "?t_at", "?name"],
    ["inside", "?st", "?b"],
    ["head", "?b", q("begin")],
    notQuoted("?b"),
    ["item", "?b", "?_", "?def"],
    ["head", "?def", q("define")],
    ["item", "?def", 1, "?n_at"],
    ["text", "?n_at", "?name"]
  ),
  rel("deferred_form", "at", "kind"),
  rule(
    ["deferred_form", "?at", q("closure")],
    ["head", "?at", q("lambda")],
    notQuoted("?at")
  ),
  rule(
    ["deferred_form", "?at", q("delay")],
    ["head", "?at", q("delay")],
    notQuoted("?at")
  ),
  rule(
    ["deferred_form", "?at", q("lazy_iterator")],
    ["head", "?at", "?op"],
    [
      "or",
      ["string/startsWith", "?op", q("lazy/")],
      ["string/startsWith", "?op", q("iterator/")],
    ],
    notQuoted("?at")
  ),
  rel("lambda_param", "lam", "name"),
  rule(
    ["lambda_param", "?lam", "?name"],
    ["head", "?lam", q("lambda")],
    notQuoted("?lam"),
    ["item", "?lam", 1, "?ps"],
    ["item", "?ps", "?_", "?p"],
    ["text", "?p", "?name"]
  ),
  rule(
    ["lambda_param", "?lam", "?name"],
    ["head", "?lam", q("lambda")],
    notQuoted("?lam"),
    ["item", "?lam", 1, "?ps"],
    ["item", "?ps", "?_", "?pair"],
    ["item", "?pair", 0, "?p"],
    ["text", "?p", "?name"]
  ),
  rel("local_redefined", "form", "name"),
  rule(
    ["local_redefined", "?v", "?name"],
    ["head", "?def", q("define")],
    notQuoted("?def"),
    ["item", "?def", 1, "?n_at"],
    ["text", "?n_at", "?name"],
    ["inside", "?def", "?v"],
    ["deferred_form", "?v", "?_"]
  ),
  rel("define_target_slot", "at"),
  rule(
    ["define_target_slot", "?n_at"],
    ["head", "?def", q("define")],
    ["item", "?def", 1, "?n_at"]
  ),
  rel("bound_deferred", "scope", "name", "val"),
  rule(
    ["bound_deferred", "?b", "?name", "?val"],
    ["deferred_form", "?val", "?_"],
    ["item", "?def", 2, "?val"],
    ["head", "?def", q("define")],
    ["item", "?def", 1, "?n_at"],
    ["text", "?n_at", "?name"],
    ["item", "?b", "?_", "?def"],
    ["head", "?b", q("begin")],
    notQuoted("?b")
  ),
  rel("val_captures", "val", "cap"),
  rule(
    ["val_captures", "?v", "?cap"],
    ["scoped_cap", "?s", "?cap"],
    ["deferred_form", "?v", "?_"],
    ["inside", "?v", "?s"],
    ["text", "?ref", "?cap"],
    ["inside", "?ref", "?v"],
    notQuoted("?ref"),
    ["not", ["define_target_slot", "?ref"]],
    ["not", ["lambda_param", "?v", "?cap"]],
    ["not", ["local_redefined", "?v", "?cap"]]
  ),
  rel("val_holds", "outer", "inner"),
  rule(
    ["val_holds", "?outer", "?inner"],
    ["deferred_form", "?outer", "?_"],
    ["deferred_form", "?inner", "?_"],
    ["inside", "?inner", "?outer"]
  ),
  rule(
    ["val_holds", "?outer", "?inner"],
    ["bound_deferred", "?s", "?name", "?inner"],
    ["deferred_form", "?outer", "?_"],
    ["inside", "?outer", "?s"],
    ["not", ["=", "?outer", "?inner"]],
    ["text", "?ref", "?name"],
    ["inside", "?ref", "?outer"],
    notQuoted("?ref"),
    ["not", ["define_target_slot", "?ref"]],
    ["not", ["lambda_param", "?outer", "?name"]]
  ),
  rel("val_reaches_cap", "val", "cap"),
  rule(["val_reaches_cap", "?v", "?cap"], ["val_captures", "?v", "?cap"]),
  rule(
    ["val_reaches_cap", "?v1", "?cap"],
    ["val_holds", "?v1", "?v2"],
    ["val_reaches_cap", "?v2", "?cap"]
  ),
  rel("ret_container", "scope", "at"),
  rule(
    ["ret_container", "?b", "?c"],
    ["scoped_cap", "?b", "?_"],
    ["size", "?b", "?n"],
    ["number/greaterThan", "?n", 1],
    ["=", "?last", ["number/subtract", "?n", 1]],
    ["item", "?b", "?last", "?c"],
    ["or", ["term", "?c", "?b", q("record")], ["head", "?c", q("array/make")]]
  ),
  rel("returned_val", "scope", "val", "kind"),
  rule(
    ["returned_val", "?b", "?v", "?k"],
    ["scoped_cap", "?b", "?_"],
    ["size", "?b", "?n"],
    ["number/greaterThan", "?n", 1],
    ["=", "?last", ["number/subtract", "?n", 1]],
    ["item", "?b", "?last", "?v"],
    ["deferred_form", "?v", "?k"]
  ),
  rule(
    ["returned_val", "?b", "?v", "?k"],
    ["scoped_cap", "?b", "?_"],
    ["size", "?b", "?n"],
    ["number/greaterThan", "?n", 1],
    ["=", "?last", ["number/subtract", "?n", 1]],
    ["item", "?b", "?last", "?ref"],
    ["text", "?ref", "?name"],
    ["bound_deferred", "?b", "?name", "?v"],
    ["deferred_form", "?v", "?k"]
  ),
  rule(
    ["returned_val", "?b", "?v", "?k"],
    ["ret_container", "?b", "?c"],
    ["item", "?c", "?_", "?v"],
    ["deferred_form", "?v", "?k"]
  ),
  rule(
    ["returned_val", "?b", "?v", "?k"],
    ["ret_container", "?b", "?c"],
    ["item", "?c", "?_", "?ref"],
    ["text", "?ref", "?name"],
    ["bound_deferred", "?b", "?name", "?v"],
    ["deferred_form", "?v", "?k"]
  ),
  rel("waived_escape", "val", "cap"),
  rule(
    ["waived_escape", "?v", "?cap"],
    ["val_reaches_cap", "?v", "?cap"],
    ["assume_safe_name", "?cap"]
  ),
  rule(
    ["waived_escape", "?v", "?cap"],
    ["val_reaches_cap", "?v", "?cap"],
    ["bound_deferred", "?_", "?name", "?v"],
    ["assume_safe_name", "?name"]
  ),
  rule(
    ["waived_escape", "?v", "?cap"],
    ["val_reaches_cap", "?v", "?cap"],
    ["assume_safe_node", "?rec"],
    ["inside", "?v", "?rec"]
  ),
  rel("delay_effect_op", "val", "op"),
  rule(
    ["delay_effect_op", "?v", "?op"],
    ["head", "?call", "?op"],
    ["in", "?op", q(DELAY_SCOPED_OPS)],
    notQuoted("?call"),
    ["inside", "?call", "?v"],
    ["deferred_form", "?v", "?_"]
  ),
  rule(
    ["delay_effect_op", "?v1", "?op"],
    ["delay_effect_op", "?v2", "?op"],
    ["val_holds", "?v1", "?v2"]
  ),
  rel("waived_delay_op", "val", "op"),
  rule(
    ["waived_delay_op", "?d", "?op"],
    ["delay_effect_op", "?d", "?op"],
    ["assume_safe_name", "?op"]
  ),
  rule(
    ["waived_delay_op", "?d", "?op"],
    ["delay_effect_op", "?d", "?op"],
    ["bound_deferred", "?_", "?name", "?d"],
    ["assume_safe_name", "?name"]
  ),
  rule(
    ["waived_delay_op", "?d", "?op"],
    ["delay_effect_op", "?d", "?op"],
    ["assume_safe_node", "?rec"],
    ["inside", "?d", "?rec"]
  ),
  rule(
    ["waived_delay_op", "?d", "?op"],
    ["delay_effect_op", "?d", "?op"],
    ["val_reaches_cap", "?d", "?cap"],
    ["assume_safe_name", "?cap"]
  ),
  rel("transition_lambda", "lam", "name"),
  rule(
    ["transition_lambda", "?lam", "?name"],
    ["head", "?def", q("define")],
    notQuoted("?def"),
    ["item", "?def", 1, "?n_at"],
    ["text", "?n_at", "?name"],
    [
      "or",
      ["string/endsWith", "?name", q("Transition")],
      ["string/startsWith", "?name", q("transition/")],
    ],
    ["item", "?def", 2, "?lam"],
    ["head", "?lam", q("lambda")],
    notQuoted("?lam")
  ),
  rule(
    ["transition_lambda", "?lam", q("transition")],
    ["item", "?rec", q("transition"), "?lam"],
    ["head", "?lam", q("lambda")],
    notQuoted("?lam"),
    ["term", "?rec", "?_", q("record")],
    notQuoted("?rec")
  ),
  rel("waived_transition", "lam"),
  rule(
    ["waived_transition", "?lam"],
    ["transition_lambda", "?lam", "?name"],
    ["assume_safe_name", "?name"]
  ),
  rule(
    ["waived_transition", "?lam"],
    ["transition_lambda", "?lam", "?_"],
    ["assume_safe_node", "?rec"],
    ["inside", "?lam", "?rec"]
  ),
  rel("escaped_capability", "at", "cap"),
  rule(
    ["escaped_capability", "?v", "?cap"],
    ["val_reaches_cap", "?v", "?cap"],
    ["scoped_cap", "?s", "?cap"],
    ["returned_val", "?s", "?v", "?_"],
    ["not", ["waived_escape", "?v", "?cap"]]
  ),
  rel("delay_capture_escape", "at", "op"),
  rule(
    ["delay_capture_escape", "?d", "?op"],
    ["delay_effect_op", "?d", "?op"],
    ["head", "?d", q("delay")],
    notQuoted("?d"),
    ["not", ["waived_delay_op", "?d", "?op"]]
  ),
  rel("impure_transition_capture", "at", "op"),
  rule(
    ["impure_transition_capture", "?call", "?op"],
    ["transition_lambda", "?lam", "?_"],
    ["head", "?call", "?op"],
    ["in", "?op", q(MARKOV_EFFECT_OPS)],
    ["inside", "?call", "?lam"],
    notQuoted("?call"),
    ["not", ["waived_transition", "?lam"]]
  ),
  rule(
    ["impure_transition_capture", "?lam", "?cap"],
    ["transition_lambda", "?lam", "?_"],
    ["val_reaches_cap", "?lam", "?cap"],
    ["not", ["waived_transition", "?lam"]],
    ["not", ["waived_escape", "?lam", "?cap"]]
  ),
];
