// Generated from specs/analysis-lint.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Datalog-powered static lint engine evaluating Lion lint rules over program AST facts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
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

const quoted = (value: unknown) =>
  ["quote", value];

/** The facts a program is made of, as rows of relations. */
export const factsOf = (program: unknown): unknown[][] => {
  const rows: unknown[][] = [];
  const visitChildren = (at: string, path: StructuralPath, entries: Iterable<readonly [string | number, unknown]>) => {
  for (const [key, item] of entries) {
    const childPath: StructuralPath = [...(path), key];
    rows.push(["item", at, key, pathToPointer(childPath)]);
    visit(item, childPath, at);
  }
};
  const visit = (value: unknown, path: StructuralPath, parent: string) => {
  const at = pathToPointer(path);
  if (Array.isArray(value)) {
    rows.push(["term", at, parent, "array"], ["size", at, value.length]);
    if ((typeof value[0]) === "string") {
      rows.push(["head", at, value[0]]);
    }
    visitChildren(at, path, value.entries());
    return;
  }
  if ((typeof value) === "string") {
    rows.push(["term", at, parent, "string"], ["text", at, value]);
    return;
  }
  if (((typeof value) === "object") && (value !== null)) {
    rows.push(["term", at, parent, "record"]);
    visitChildren(at, path, Object.entries(value));
    return;
  }
  if ((typeof value) === "number") {
    rows.push(["term", at, parent, "other"], ["num", at, value]);
    return;
  }
  rows.push(["term", at, parent, "other"]);
};
  visit(program, [], "");
  return rows;
};

const rel = (name: string, ...cols: string[]) =>
  ["relation", name, cols];

const rule = (head: unknown, ...body: unknown[]) =>
  ["rule", head, ...(body)];

const detail = (name: string, ...extra: unknown[]) =>
  [name, "?r", "?agg", "?a", "?rel", ...(extra)];

const argOf = (atom: string, idx: string, slot: string) =>
  [["item", atom, idx, slot], ["number/greaterThan", idx, 0]];

const startsQ = (v: string) =>
  ["string/startsWith", v, q("?")];

const notQuoted = (at: string) =>
  ["not", ["quoted_term", at]];

const columnHasDuplicates = (tuples: ReadonlySet<readonly unknown[]>, index: number): boolean => {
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
    rel.columns.forEach(((col, i) => {
  rows.push(["rel_col", name, (i + 1), col]);
}));
    if (rel.key !== undefined) {
      for (const col of keyColumns(rel)) {
        if (col !== undefined) {
          rows.push(["rel_key", name, col]);
        }
      }
    }
    const tuples = database.facts.get(name);
    if ((tuples !== undefined) && (tuples.size >= 2)) {
      const tupleSet = new Set(tuples.values());
      rel.columns.forEach(((col, i) => {
  rows.push([(columnHasDuplicates(tupleSet, i) ? "col_repeats" : "col_unique"), name, col]);
}));
    }
  }
  return rows;
};

/** The program that asks all lints of a program read as data. */
export const lintProgram = (program: unknown, declared: readonly string[] = [], database?: LogicDatabase): unknown => {
  const rows = [...(factsOf(program)), ...(declared.map(((name) => ["declared", name]))), ...(profileFactsOf(database))];
  return ["begin", ...(LINT_RULES), ...((rows.length === 0 ? [] : [["fact", ...(rows.map((([relation, ...args]) => [relation, ...(args.map(quoted))])))]])), { "bareVarFact": ["find", ["array/make", "?p", "?v"], ["bare_var_in_fact", "?p", "?v"]], "joinFanout": ["find", ["array/make", "?at", "?agg_at", "?agg", "?m", "?da", "?d", "?c"], ["join_fanout", "?at", "?agg_at", "?agg", "?m", "?da", "?d", "?c"]], "listAsCall": ["find", ["array/make", "?p", "?v"], ["list_written_as_call", "?p", "?v"]], "multiGoal": ["find", ["array/make", "?p", "?f"], ["multi_goal_question", "?p", "?f"]], "mixedAgg": ["find", ["array/make", "?p", "?r"], ["mixed_aggregate_relation", "?p", "?r"]], "proxyLength": ["find", ["array/make", "?p", "?op"], ["proxy_length_rule", "?p", "?op"]], "proseClaim": ["find", ["array/make", "?p", "?w"], ["prose_claim", "?p", "?w"]], "unclosedResource": ["find", ["array/make", "?p", "?name"], ["unclosed_resource", "?p", "?name"]], "sharedRace": ["find", ["array/make", "?p", "?op"], ["shared_toctou_race", "?p", "?op"]], "strictBooleanGuard": ["find", ["array/make", "?p", "?op"], ["strict_boolean_guard", "?p", "?op"]], "markovCopyRisk": ["find", ["array/make", "?p", "?op"], ["markov_copy_risk", "?p", "?op"]], "linearDropInRule": ["find", ["array/make", "?p", "?op"], ["linear_drop_in_rule", "?p", "?op"]] }];
};

const walkHoles = (node: unknown, path: StructuralPath, holes: Array<{ readonly kind: "hole" | "pending" | "conflict"; readonly meta: unknown; readonly name: string; readonly pointer: string; readonly schema: unknown }>): void => {
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return;
    }
    if ((node[0] === "func/hole") && (node.length >= 2)) {
      const hName = (typeof node[1]) === "string" ? node[1] : JSON.stringify(node[1]);
      const hKind = (hName.startsWith("pending_") ? "pending" : (hName.startsWith("conflict_") ? "conflict" : "hole")) as "hole" | "pending" | "conflict";
      holes.push({ "kind": hKind, "meta": node[3] ?? null, "name": hName, "pointer": pathToPointer(path), "schema": node[2] ?? null });
      return;
    }
    for (let i = 0; i < node.length; i += 1) {
      walkHoles(node[i], [...(path), i], holes);
    }
    return;
  }
  if ((node !== null) && ((typeof node) === "object")) {
    for (const entry of Object.entries(node)) {
      walkHoles(entry[1], [...(path), entry[0]], holes);
    }
  }
};

/** Extracts every unfilled typed, pending-change, or merge-conflict func/hole call from a Lion JSON program with its JSON pointer, expected schema, and metadata. */
export const extractHoles = (program: unknown): readonly { readonly kind: "hole" | "pending" | "conflict"; readonly meta: unknown; readonly name: string; readonly pointer: string; readonly schema: unknown }[] => {
  const holes = [] as Array<{ readonly kind: "hole" | "pending" | "conflict"; readonly meta: unknown; readonly name: string; readonly pointer: string; readonly schema: unknown }>;
  walkHoles(program, [], holes);
  return holes;
};

const formatFanoutWarnings = (rows: readonly FanoutRow[]): Linted[] => {
  const grouped = new Map<string, {
      readonly agg: string;
      readonly at: string;
      readonly cols: Set<string>;
      readonly detail: string;
      readonly measured: Set<string>;
    }>();
  for (const [at, aggAt, agg, measured, detailAtom, detail, col] of rows) {
    const key = `${at}|${aggAt}|${detailAtom}`;
    const entry = grouped.get(key) ?? { agg, at, "cols": new Set<string>(), detail, "measured": new Set<string>() };
    entry.measured.add(measured);
    entry.cols.add(col);
    grouped.set(key, entry);
  }
  const emitted = new Set<string>();
  const out: Linted[] = [];
  for (const entry of grouped.values()) {
    const measuredName = (([...(entry.measured)]).sort()).join(", ");
    const sortedCols = ([...(entry.cols)]).sort();
    const dedupKey = `${entry.at}|${entry.agg}|${measuredName}|${entry.detail}|${sortedCols.join(",")}`;
    if (emitted.has(dedupKey)) {
      continue;
    }
    emitted.add(dedupKey);
    const colList = (sortedCols.map(((c) => `"${c}"`))).join(", ");
    out.push({ "at": entry.at, "warning": `${entry.agg} over "${measuredName}" may be inflated by joining "${entry.detail}" on non-unique column ${colList}: each "${measuredName}" row is counted once per matching "${entry.detail}" row. Pre-aggregate "${entry.detail}" in a separate rule grouped by ${colList} before joining, or use aggregate/countUnique.` });
  }
  return out;
};

/** What the lints find in a program, each with where it stands. */
export const lint = (program: unknown, declared: readonly string[] = [], database?: LogicDatabase, options?: { readonly claims?: boolean }): Effect.Effect<Linted[]> =>
  (run(lintProgram(program, declared, database), stdlib)).pipe(Effect.map(((raw) => {
  const found = raw as {
        readonly bareVarFact: [string, string][];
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
  const pairWarnings = (pairs: readonly [string, string][], format: (at: string, value: string) => string): Linted[] => ([...(new Map(pairs))]).map((([at, value]) => ({ at, "warning": format(at, value) })));
  return ([...(pairWarnings(found.listAsCall, ((at, variable) => {
  const items = valueAtPointer(program, at) as unknown[];
  return listWrittenAsCall(JSON.stringify(items), JSON.stringify(variable), items.map(((item) => JSON.stringify(item))));
}))), ...(pairWarnings(found.multiGoal, ((_at, form) => `${form} takes one goal, not multiple goals directly; wrap multiple goals in ["and", ...].`))), ...(pairWarnings(found.bareVarFact, ((_at, variable) => `Fact argument ${JSON.stringify(variable)} is an unquoted logic variable; to mean the string itself, write ["quote", ${JSON.stringify(variable)}].`))), ...(pairWarnings(found.mixedAgg, ((_at, rel) => `Relation "${rel}" mixes an aggregating rule with a non-aggregating rule; compute the aggregate in a separate helper relation.`))), ...(formatFanoutWarnings(found.joinFanout)), ...(pairWarnings(found.proxyLength, ((_at, op) => `proxy-length-rule: rule classifies solely via ${op} on string/length (>= 100) without checking string content; pair with a behavioral content predicate such as string/includes or string/matches?.`))), ...((options?.claims === true ? pairWarnings(found.proseClaim, ((_at, text) => `prose-claim: informal invariant in prose (${JSON.stringify(text)}); express it as a checked schema, invariant, or proof/prove.`)) : [])), ...(pairWarnings(found.unclosedResource, ((_at, name) => `unclosed-resource: resource binding "${name}" is closed on another branch but left unclosed on this path.`))), ...(pairWarnings(found.sharedRace, ((_at, op) => `shared-toctou-race: shared interface block performs a read-then-write or multiple writes (${op}); keep shared mutations to a single atomic step.`))), ...(pairWarnings(found.strictBooleanGuard, ((_at, op) => `strict-boolean-guard: ${op} evaluates all arguments eagerly alongside a file/collection guard and repo/read; use short-circuiting "and"/"or" instead.`))), ...(pairWarnings(found.markovCopyRisk, ((_at, op) => `markov-copy-risk: non-deterministic/Markov call "${op}" inside a Datalog rule body breaks copy-naturality under backtracking and re-evaluation; sample it outside the rule and pass the value as a fact.`))), ...(pairWarnings(found.linearDropInRule, ((_at, op) => `linear-drop-in-rule: side-channel drop or mutation "${op}" inside a Datalog rule body breaks discardability and order independence; move side effects outside the rule.`)))]).sort(((a, b) => Number((a.at > b.at)) - Number((a.at < b.at))));
})), Effect.orDie);

const SCOPES = ["rule", "find", "query", "invariant", "exists"];

const FANOUT_AGGREGATES = ["aggregate/collect", "aggregate/count", "aggregate/mean", "aggregate/median", "aggregate/sum"];

const PIN_OPS = ["=", "number/equals?", "string/equals?"];

const LENGTH_CMP_OPS = ["number/greaterThan", "number/greaterThanOrEqualTo", "number/lessThan", "number/lessThanOrEqualTo"];

const CONTENT_CHECK_OPS = ["string/includes", "string/matches?", "string/match", "string/matchAll", "string/startsWith", "string/endsWith", "string/equals?", "string/indexOf"];

const STRICT_BOOLEAN_OPS = ["boolean/and", "boolean/or"];

const STRICT_READ_OPS = ["repo/read", "repo/json"];

const STRICT_GUARD_OPS = ["repo/files", "array/length", "array/empty?", "array/includes?"];

const MARKOV_STOCHASTIC_OPS = ["ask", "time/now", "random", "math/random", "jev/ask", "jev/classify", "jev/score"];

const LINEAR_DROP_OPS = ["set!", "console/log", "console/warn", "console/error"];

const q = quoted;

/** The rules of the lints, over the relations `factsOf` and `profileFactsOf` give. */
export const LINT_RULES: readonly unknown[] = [rel("term", "at", "parent", "kind"), rel("item", "parent", "index", "at"), rel("text", "at", "word"), rel("size", "at", "n"), rel("head", "at", "word"), rel("inside", "at", "outer"), rule(["inside", "?a", "?o"], ["term", "?a", "?o", "?_"]), rule(["inside", "?a", "?o"], ["term", "?a", "?p", "?_"], ["inside", "?p", "?o"]), rel("quoted_term", "at"), rule(["quoted_term", "?t"], ["inside", "?t", "?q"], ["head", "?q", q("quote")]), rel("scope", "at"), rule(["scope", "?s"], ["head", "?s", "?w"], ["in", "?w", q(SCOPES)]), rel("declared", "name"), rule(["declared", "?n"], ["head", "?r", q("relation")], ["item", "?r", 1, "?q"], ["text", "?q", "?n"]), rel("rule_head", "at"), rule(["rule_head", "?h"], ["head", "?r", q("rule")], ["item", "?r", 1, "?h"]), rel("names_listed", "at"), rule(["names_listed", "?l"], ["head", "?e", q("exists")], ["item", "?e", 1, "?l"]), rule(["names_listed", "?pair"], ["head", "?e", q("exists")], ["item", "?e", 1, "?l"], ["item", "?l", "?_", "?pair"], ["term", "?pair", "?l", q("array")]), rel("binder", "at"), rule(["binder", "?a"], ["head", "?a", "?w"], ["declared", "?w"], ["not", ["rule_head", "?a"]]), rule(["binder", "?a"], ["head", "?a", "?w"], ["in", "?w", q(["in", "="])]), rel("bound", "scope", "variable"), rule(["bound", "?s", "?v"], ["binder", "?a"], ["inside", "?a", "?s"], ["scope", "?s"], ...(argOf("?a", "?i", "?q")), ["text", "?q", "?v"], startsQ("?v")), rule(["bound", "?e", "?v"], ["head", "?e", q("exists")], ["item", "?e", 1, "?l"], ["item", "?l", "?_", "?q"], ["text", "?q", "?v"], startsQ("?v")), rule(["bound", "?e", "?v"], ["head", "?e", q("exists")], ["item", "?e", 1, "?l"], ["item", "?l", "?_", "?pair"], ["item", "?pair", 0, "?q"], ["text", "?q", "?v"], startsQ("?v")), rel("unbound_in", "at", "variable"), rule(["unbound_in", "?p", "?w"], ["item", "?p", "?_", "?q"], ["text", "?q", "?w"], startsQ("?w"), ["not", ["and", ["inside", "?p", "?t"], ["scope", "?t"], ["bound", "?t", "?w"]]]), rel("list_written_as_call", "at", "variable"), rule(["list_written_as_call", "?p", "?v"], ["head", "?p", "?v"], startsQ("?v"), ["size", "?p", "?n"], ["number/greaterThan", "?n", 1], ["not", ["names_listed", "?p"]], notQuoted("?p"), ["inside", "?p", "?s"], ["scope", "?s"], ["unbound_in", "?p", "?_"]), rel("multi_goal_question", "at", "form"), rule(["multi_goal_question", "?p", "?f"], ["head", "?p", "?f"], ["in", "?f", q(["find", "query"])], notQuoted("?p"), ["size", "?p", "?n"], ["number/greaterThan", "?n", 3]), rule(["multi_goal_question", "?p", q("query")], ["head", "?p", q("query")], notQuoted("?p"), ["size", "?p", 3], ["item", "?p", 2, "?opt"], ["term", "?opt", "?p", q("array")]), rel("bare_var_in_fact", "at", "variable"), rule(["bare_var_in_fact", "?arg", "?v"], ["head", "?f", q("fact")], ["not", ["and", ["inside", "?f", "?outer"], ["head", "?outer", q("assuming")]]], notQuoted("?f"), ...(argOf("?f", "?i", "?call")), ["head", "?call", "?rel"], ["not", ["=", "?rel", q("exists")]], ...(argOf("?call", "?j", "?arg")), ["text", "?arg", "?v"], startsQ("?v")), rel("rel_decl", "at", "rel"), rel("rel_col", "rel", "idx", "col"), rel("rel_key", "rel", "col"), rel("col_repeats", "rel", "col"), rel("col_unique", "rel", "col"), rule(["rel_decl", "?d", "?rel"], ["head", "?d", q("relation")], notQuoted("?d"), ["item", "?d", 1, "?n"], ["text", "?n", "?rel"]), rule(["rel_col", "?rel", "?arg_i", "?col"], ["rel_decl", "?d", "?rel"], ["item", "?d", 2, "?cs"], ["item", "?cs", "?ci", "?c"], ["text", "?c", "?col"], ["=", "?arg_i", ["number/add", "?ci", 1]]), rule(["rel_key", "?rel", "?col"], ["rel_decl", "?d", "?rel"], ["item", "?d", 3, "?opts"], ["item", "?opts", q("key"), "?kv"], ["or", ["text", "?kv", "?col"], ["and", ["item", "?kv", "?_", "?k"], ["text", "?k", "?col"]]]), rel("logic_var", "at", "name"), rule(["logic_var", "?at", "?v"], ["text", "?at", "?v"], startsQ("?v"), ["not", ["string/startsWith", "?v", q("?_")]]), rel("ground_arg", "at"), rule(["ground_arg", "?at"], ["term", "?at", "?_", q("other")]), rule(["ground_arg", "?at"], ["text", "?at", "?w"], ["not", startsQ("?w")]), rule(["ground_arg", "?at"], ["head", "?at", q("quote")]), rel("var_in", "at", "name"), rule(["var_in", "?at", "?v"], ["logic_var", "?at", "?v"]), rule(["var_in", "?at", "?v"], ["inside", "?t", "?at"], ["logic_var", "?t", "?v"]), rel("body_goal", "rule", "goal"), rule(["body_goal", "?r", "?g"], ["head", "?r", q("rule")], notQuoted("?r"), ["item", "?r", "?i", "?g"], ["number/greaterThan", "?i", 1]), rule(["body_goal", "?r", "?g"], ["body_goal", "?r", "?a"], ["head", "?a", q("and")], ...(argOf("?a", "?i", "?g"))), rel("pinned_var", "rule", "name"), rule(["pinned_var", "?r", "?v"], ["body_goal", "?r", "?g"], ["head", "?g", "?op"], ["in", "?op", q(PIN_OPS)], ["size", "?g", 3], ["item", "?g", 1, "?x"], ["item", "?g", 2, "?y"], ["or", ["and", ["logic_var", "?x", "?v"], ["ground_arg", "?y"]], ["and", ["logic_var", "?y", "?v"], ["ground_arg", "?x"]]]), rel("rule_atom", "rule", "atom", "rel"), rule(["rule_atom", "?r", "?a", "?rel"], ["body_goal", "?r", "?a"], ["head", "?a", "?rel"], ["rel_col", "?rel", 1, "?_"]), rel("head_agg", "rule", "agg_at", "agg_name"), rel("rule_rel", "rule", "rel"), rule(["rule_rel", "?r", "?rel"], ["head", "?r", q("rule")], notQuoted("?r"), ["item", "?r", 1, "?h"], ["head", "?h", "?rel"]), rel("mixed_aggregate_relation", "at", "rel"), rule(["mixed_aggregate_relation", "?r2", "?rel"], ["rule_rel", "?r1", "?rel"], ["head_agg", "?r1", "?_", "?agg"], ["in", "?agg", q(["aggregate/count", "aggregate/countUnique"])], ["rule_rel", "?r2", "?rel"], ["not", ["head_agg", "?r2", "?_", "?_"]], ["not", ["=", "?r1", "?r2"]]), rule(["head_agg", "?r", "?agg", "?name"], ["head", "?r", q("rule")], notQuoted("?r"), ["item", "?r", 1, "?h"], ...(argOf("?h", "?i", "?agg")), ["head", "?agg", "?name"], ["in", "?name", q(FANOUT_AGGREGATES)]), rel("grouped_var", "rule", "name"), rule(["grouped_var", "?r", "?v"], ["head", "?r", q("rule")], ["item", "?r", 1, "?h"], ...(argOf("?h", "?i", "?arg")), ["not", ["head_agg", "?r", "?arg", "?_"]], ["var_in", "?arg", "?v"]), rel("measured_atom", "rule", "agg_at", "atom", "rel"), rule(detail("measured_atom"), ["head_agg", "?r", "?agg", "?_"], ["item", "?agg", 1, "?expr"], ["var_in", "?expr", "?v"], ["rule_atom", "?r", "?a", "?rel"], ...(argOf("?a", "?i", "?arg")), ["logic_var", "?arg", "?v"]), rel("measured_var", "rule", "agg_at", "name"), rule(["measured_var", "?r", "?agg", "?v"], ["measured_atom", "?r", "?agg", "?a", "?_"], ...(argOf("?a", "?i", "?arg")), ["logic_var", "?arg", "?v"]), rel("detail_joined_col", "rule", "agg_at", "atom", "rel", "col"), rule(detail("detail_joined_col", "?col"), ["head_agg", "?r", "?agg", "?_"], ["rule_atom", "?r", "?a", "?rel"], ["not", detail("measured_atom")], ["item", "?a", "?i", "?arg"], ["rel_col", "?rel", "?i", "?col"], ["logic_var", "?arg", "?v"], ["measured_var", "?r", "?agg", "?v"]), rel("detail_fixed_col", "rule", "agg_at", "atom", "rel", "col"), rule(detail("detail_fixed_col", "?col"), detail("detail_joined_col", "?col")), rule(detail("detail_fixed_col", "?col"), detail("detail_joined_col", "?_"), ["item", "?a", "?i", "?arg"], ["rel_col", "?rel", "?i", "?col"], ["or", ["ground_arg", "?arg"], ["and", ["logic_var", "?arg", "?v"], ["or", ["grouped_var", "?r", "?v"], ["pinned_var", "?r", "?v"]]]]), rel("rel_has_key", "rel"), rule(["rel_has_key", "?rel"], ["rel_key", "?rel", "?_"]), rel("detail_key_uncovered", "rule", "agg_at", "atom", "rel"), rule(detail("detail_key_uncovered"), detail("detail_joined_col", "?_"), ["rel_key", "?rel", "?kcol"], ["not", detail("detail_fixed_col", "?kcol")]), rel("detail_unique_covered", "rule", "agg_at", "atom", "rel"), rule(detail("detail_unique_covered"), detail("detail_fixed_col", "?ucol"), ["col_unique", "?rel", "?ucol"]), rel("detail_join_non_repeating", "rule", "agg_at", "atom", "rel"), rule(detail("detail_join_non_repeating"), detail("detail_joined_col", "?jcol"), ["not", ["col_repeats", "?rel", "?jcol"]]), rel("detail_fanout_col", "rule", "agg_at", "atom", "rel", "col"), rule(detail("detail_fanout_col", "?col"), detail("detail_joined_col", "?col"), ["not", detail("detail_unique_covered")], ["or", detail("detail_key_uncovered"), ["and", ["not", ["rel_has_key", "?rel"]], ["not", detail("detail_join_non_repeating")]]]), rel("join_fanout", "at", "agg_at", "agg", "measured", "detail_atom", "detail", "col"), rule(["join_fanout", "?r", "?agg", "?name", "?mrel", "?da", "?drel", "?col"], ["head_agg", "?r", "?agg", "?name"], ["measured_atom", "?r", "?agg", "?_", "?mrel"], ["detail_fanout_col", "?r", "?agg", "?da", "?drel", "?col"]), rel("num", "at", "n"), rel("rule_content_check", "rule"), rule(["rule_content_check", "?r"], ["inside", "?c", "?r"], ["head", "?c", "?op"], ["in", "?op", q(CONTENT_CHECK_OPS)]), rel("proxy_length_rule", "at", "op"), rule(["proxy_length_rule", "?r", "?op"], ["head", "?r", q("rule")], notQuoted("?r"), ["body_goal", "?r", "?cmp"], ["head", "?cmp", "?op"], ["in", "?op", q(LENGTH_CMP_OPS)], ["item", "?cmp", "?li", "?len"], ["head", "?len", q("string/length")], ["item", "?cmp", "?ni", "?num_at"], ["num", "?num_at", "?n"], ["number/greaterThanOrEqualTo", "?n", 100], ["not", ["rule_content_check", "?r"]]), rel("prose_claim", "at", "phrase"), rule(["prose_claim", "?val", "?w"], ["item", "?obj", "?k", "?val"], ["in", "?k", q(["description", "doc"])], ["text", "?val", "?w"], ["or", ["string/includes", "?w", q("always")], ["string/includes", "?w", q("never")], ["string/includes", "?w", q("every caller")], ["string/includes", "?w", q("guarantees")], ["string/includes", "?w", q("holds for all")], ["string/includes", "?w", q("cannot fail")], ["string/includes", "?w", q("invariant:")]]), rel("opened_resource", "scope", "name"), rule(["opened_resource", "?b", "?name"], ["head", "?b", q("begin")], notQuoted("?b"), ["item", "?b", "?_", "?def"], ["head", "?def", q("define")], ["item", "?def", 1, "?n_at"], ["text", "?n_at", "?name"], ["item", "?def", 2, "?init"], ["head", "?init", "?op"], ["or", ["string/startsWith", "?op", q("open")], ["string/startsWith", "?op", q("acquire")]]), rel("branch_closes", "branch", "name"), rule(["branch_closes", "?br", "?name"], ["inside", "?cl", "?br"], ["head", "?cl", "?op"], ["or", ["string/startsWith", "?op", q("close")], ["string/startsWith", "?op", q("release")]], ["item", "?cl", 1, "?arg"], ["text", "?arg", "?name"]), rel("unclosed_resource", "at", "name"), rule(["unclosed_resource", "?b2", "?name"], ["opened_resource", "?b", "?name"], ["item", "?b", "?_", "?c"], ["head", "?c", q("cond")], ["item", "?c", "?i1", "?b1"], ["number/greaterThan", "?i1", 0], ["branch_closes", "?b1", "?name"], ["item", "?c", "?i2", "?b2"], ["number/greaterThan", "?i2", 0], ["not", ["branch_closes", "?b2", "?name"]]), rel("shared_write", "scope", "idx", "target"), rule(["shared_write", "?b", "?idx", "?op"], ["head", "?b", q("begin")], notQuoted("?b"), ["item", "?b", "?idx", "?st"], ["number/greaterThan", "?idx", 0], ["head", "?st", "?op"], ["or", ["string/startsWith", "?op", q("shared/write")], ["string/startsWith", "?op", q("shared/update")]]), rel("shared_read", "scope", "idx", "target"), rule(["shared_read", "?b", "?idx", "?op"], ["head", "?b", q("begin")], notQuoted("?b"), ["item", "?b", "?idx", "?st"], ["number/greaterThan", "?idx", 0], ["head", "?st", "?op"], ["or", ["string/startsWith", "?op", q("shared/read")], ["string/startsWith", "?op", q("shared/select")]]), rule(["shared_read", "?b", "?idx", "?op"], ["head", "?b", q("begin")], notQuoted("?b"), ["item", "?b", "?idx", "?st"], ["number/greaterThan", "?idx", 0], ["inside", "?rd", "?st"], ["head", "?rd", "?op"], ["or", ["string/startsWith", "?op", q("shared/read")], ["string/startsWith", "?op", q("shared/select")]]), rel("shared_toctou_race", "at", "op"), rule(["shared_toctou_race", "?b", "?wop"], ["shared_read", "?b", "?i1", "?_"], ["shared_write", "?b", "?i2", "?wop"], ["number/lessThan", "?i1", "?i2"]), rule(["shared_toctou_race", "?b", "?wop"], ["shared_write", "?b", "?i1", "?_"], ["shared_write", "?b", "?i2", "?wop"], ["number/lessThan", "?i1", "?i2"]), rel("strict_boolean_guard", "at", "op"), rule(["strict_boolean_guard", "?b", "?op"], ["head", "?b", "?op"], ["in", "?op", q(STRICT_BOOLEAN_OPS)], notQuoted("?b"), ["inside", "?rd", "?b"], ["head", "?rd", "?read_op"], ["in", "?read_op", q(STRICT_READ_OPS)], ["inside", "?gd", "?b"], ["head", "?gd", "?guard_op"], ["in", "?guard_op", q(STRICT_GUARD_OPS)]), rel("markov_copy_risk", "at", "op"), rule(["markov_copy_risk", "?call", "?op"], ["head", "?r", q("rule")], notQuoted("?r"), ["inside", "?call", "?r"], notQuoted("?call"), ["head", "?call", "?op"], ["in", "?op", q(MARKOV_STOCHASTIC_OPS)]), rel("linear_drop_in_rule", "at", "op"), rule(["linear_drop_in_rule", "?call", "?op"], ["head", "?r", q("rule")], notQuoted("?r"), ["inside", "?call", "?r"], notQuoted("?call"), ["head", "?call", "?op"], ["in", "?op", q(LINEAR_DROP_OPS)])];
