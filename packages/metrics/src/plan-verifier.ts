/**
 * DuckDB LogicalPlanVerifier and ClientContext::StatementVerification adapted to Lion: per-pass verification across rule compilation, Tarjan SCC stratification, Magic Sets adornment/guard rewrites, and wire/wire-DAG statement round-trip equivalence.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { explainPlan } from "@lionlang/core/evaluation/profile";
import {
  decodeWire,
  encodeWire,
  parseWire,
  parseWireDag,
  stringifyWire,
  stringifyWireDag,
} from "@lionlang/core/evaluation/wire";
import {
  bindVariables,
  type CompiledRule,
  headsOf,
  type Literal,
  planLiterals,
} from "@lionlang/core/logic/compile";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { rewriteQueries } from "@lionlang/core/logic/magic";
import {
  MAGIC_TAG,
  originalName,
  REWRITTEN_PREFIX,
} from "@lionlang/core/logic/magic-kernel";
import { dependencyEdges, strataOf } from "@lionlang/core/logic/strata";
import { Atom, LogicVariable, termVariables } from "@lionlang/core/logic/terms";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Exit } from "effect";
import { canonical } from "./lion.ts";
import { isPlanPassSound } from "./verification-overlays-kernel.ts";

export interface PlanDefect {
  readonly detail: string;
  readonly pass:
    | "compile-rules"
    | "strata-scc"
    | "magic-sets"
    | "wire-roundtrip";
  readonly subject: string;
}

export interface PassVerificationReport {
  readonly checkedCount: number;
  readonly defects: readonly PlanDefect[];
  readonly ok: boolean;
  readonly pass:
    | "compile-rules"
    | "strata-scc"
    | "magic-sets"
    | "wire-roundtrip";
}

export interface FullPlanVerificationReport {
  readonly ok: boolean;
  readonly passes: readonly PassVerificationReport[];
  readonly totalDefects: number;
}

const pushDefect = (
  defects: PlanDefect[],
  pass: PlanDefect["pass"],
  subject: string,
  detail: string
): void => {
  defects.push({ detail, pass, subject });
};

const verifySingleCompiledRule = (
  database: LogicDatabase,
  rule: CompiledRule,
  defects: PlanDefect[]
): void => {
  const ruleName = rule.head.relation.name;
  for (const head of headsOf(rule)) {
    const hName = head.relation.name;
    const relInfo = database.relations.get(hName);
    if (relInfo === undefined) {
      pushDefect(
        defects,
        "compile-rules",
        hName,
        "rule head references undeclared relation"
      );
    } else if (head.args.length !== relInfo.columns.length) {
      pushDefect(
        defects,
        "compile-rules",
        hName,
        "rule head arity does not match declared relation columns"
      );
    }
  }
  const planned = planLiterals(rule.body);
  if (planned.length !== rule.body.length) {
    pushDefect(
      defects,
      "compile-rules",
      ruleName,
      "planLiterals changed body literal cardinality"
    );
  }
  const bound = new Set<string>();
  for (const lit of rule.body) {
    if (lit instanceof Atom) {
      const bRel = database.relations.get(lit.relation.name);
      if (bRel !== undefined && lit.args.length !== bRel.columns.length) {
        pushDefect(
          defects,
          "compile-rules",
          lit.relation.name,
          "body atom arity does not match declared relation columns"
        );
      }
    }
    bindVariables(lit, bound);
  }
  if (
    rule.invents === undefined &&
    rule.aggregates.length === 0 &&
    !rule.equates
  ) {
    for (const arg of rule.head.args) {
      for (const vName of termVariables(arg)) {
        if (!bound.has(vName)) {
          pushDefect(
            defects,
            "compile-rules",
            ruleName,
            `head variable ${vName} is not bound by rule body`
          );
        }
      }
    }
  }
};

/** Pass 1: Structurally verifies every compiled rule in database.rules for declared head/body arities, planLiterals cardinality preservation, and range-restricted head variable bindings. */
export const verifyCompileRulesPass = (
  database: LogicDatabase
): PassVerificationReport => {
  const defects = [] as PlanDefect[];
  for (const rule of database.rules) {
    verifySingleCompiledRule(database, rule, defects);
  }
  return {
    checkedCount: database.rules.length,
    defects,
    ok: defects.length === 0,
    pass: "compile-rules",
  };
};

/** Pass 2: Structurally verifies Tarjan SCC stratification, explainPlan relation coverage, topological dependency ordering, and recursive SCC tagging. */
export const verifyStrataSccPass = (
  database: LogicDatabase
): PassVerificationReport => {
  const defects = [] as PlanDefect[];
  const plan = explainPlan(database);
  const edges = dependencyEdges(database.rules);
  const strataMap = strataOf(database.rules);
  const stratumIndex = new Map<string, number>();
  for (let idx = 0; idx < plan.strata.length; idx += 1) {
    const stratum = plan.strata[idx];
    if (stratum === undefined) {
      continue;
    }
    if (stratum.relations.length > 1 && !stratum.recursive) {
      pushDefect(
        defects,
        "strata-scc",
        stratum.relations.join(","),
        "multi-relation SCC missing recursive flag"
      );
    }
    for (const relName of stratum.relations) {
      if (stratumIndex.has(relName)) {
        pushDefect(
          defects,
          "strata-scc",
          relName,
          "relation appears in multiple strata"
        );
      }
      stratumIndex.set(relName, idx);
      const selfEdges = edges.get(relName);
      if (
        selfEdges !== undefined &&
        selfEdges.has(relName) &&
        !stratum.recursive
      ) {
        pushDefect(
          defects,
          "strata-scc",
          relName,
          "self-recursive relation missing recursive flag"
        );
      }
    }
  }
  for (const relName of database.relations.keys()) {
    if (!stratumIndex.has(relName)) {
      pushDefect(
        defects,
        "strata-scc",
        relName,
        "declared relation missing from explainPlan strata"
      );
    }
  }
  for (const edgeEntry of edges.entries()) {
    const fromRel = edgeEntry[0];
    const targets = edgeEntry[1];
    const fromIdx = stratumIndex.get(fromRel);
    if (fromIdx === undefined) {
      continue;
    }
    for (const toRel of targets) {
      const toIdx = stratumIndex.get(toRel);
      if (toIdx !== undefined && toIdx > fromIdx) {
        pushDefect(
          defects,
          "strata-scc",
          fromRel,
          `stratum order violated: depends on later stratum relation ${toRel}`
        );
      }
    }
  }
  for (const stEntry of strataMap.entries()) {
    const stRel = stEntry[0];
    const stVal = stEntry[1];
    if (stVal.rules.length === 0) {
      pushDefect(
        defects,
        "strata-scc",
        stRel,
        "strataOf entry contains zero rules"
      );
    }
  }
  return {
    checkedCount: plan.strata.length,
    defects,
    ok: defects.length === 0,
    pass: "strata-scc",
  };
};

const buildMagicProbeBody = (
  database: LogicDatabase
): readonly Literal[] | undefined => {
  for (const rule of database.rules) {
    if (
      rule.aggregates.length > 0 ||
      rule.invents !== undefined ||
      rule.equates
    ) {
      continue;
    }
    const rel = rule.head.relation;
    if (rel.columns.length === 0) {
      continue;
    }
    const args = ["__magic_probe__"] as unknown[];
    for (let i = 1; i < rel.columns.length; i += 1) {
      args.push(new LogicVariable(`?p${i}`));
    }
    return [new Atom(rel, args)];
  }
  return undefined;
};

/** Pass 3: Structurally verifies Magic Sets query rewriting (adorned head recovery, magic guard presence on adorned rules, and base-fact shadow relation validity). */
export const verifyMagicSetsPass = (
  database: LogicDatabase,
  probeBody: readonly Literal[] | undefined = undefined
): PassVerificationReport => {
  const defects = [] as PlanDefect[];
  const body = probeBody ?? buildMagicProbeBody(database);
  if (body === undefined) {
    return { checkedCount: 0, defects, ok: true, pass: "magic-sets" };
  }
  const magic = rewriteQueries(
    database.rules,
    [body],
    (rel: string) => {
      const factSet = database.facts.get(rel);
      return factSet !== undefined && factSet.size > 0;
    },
    (_rel: string) => false
  );
  if (magic === undefined) {
    return { checkedCount: 0, defects, ok: true, pass: "magic-sets" };
  }
  if (magic.bodies.length !== 1) {
    pushDefect(
      defects,
      "magic-sets",
      "bodies",
      "magic rewrite changed query body count"
    );
  }
  for (const factRel of magic.facts) {
    if (!database.relations.has(factRel)) {
      pushDefect(
        defects,
        "magic-sets",
        factRel,
        "magic.facts references undeclared relation"
      );
    }
  }
  const magicPrefix = `${REWRITTEN_PREFIX}${MAGIC_TAG}`;
  for (const mRule of magic.rules) {
    const hName = mRule.head.relation.name;
    const orig = originalName(hName);
    if (!database.relations.has(orig)) {
      pushDefect(
        defects,
        "magic-sets",
        hName,
        `originalName(${orig}) is not a declared relation`
      );
    }
    if (
      !mRule.demand &&
      hName.startsWith(REWRITTEN_PREFIX) &&
      !hName.startsWith(magicPrefix)
    ) {
      const hasGuard = mRule.body.some(
        (lit: Literal) =>
          lit instanceof Atom && lit.relation.name.startsWith(magicPrefix)
      );
      if (!hasGuard) {
        pushDefect(
          defects,
          "magic-sets",
          orig,
          "adorned magic rule is missing its magic demand guard atom"
        );
      }
    }
  }
  return {
    checkedCount: magic.rules.length,
    defects,
    ok: defects.length === 0,
    pass: "magic-sets",
  };
};

/** Pass 4: Round-trips both the statement AST and its evaluated result through encodeWire/decodeWire, stringifyWire/parseWire, and stringifyWireDag/parseWireDag, asserting exact structural and semantic equivalence. */
export const verifyWireStatementRoundTrip = (
  program: unknown,
  environment: Readonly<Record<string, unknown>> = {}
): Effect.Effect<PassVerificationReport> =>
  Effect.gen(function* () {
    const defects = [] as PlanDefect[];
    const origAstCanon = canonical(program);
    const decodedDirect = yield* decodeWire(encodeWire(program)).pipe(
      Effect.catch((err) =>
        Effect.succeed({ __wireErr: String.call(null, err) })
      )
    );
    if (canonical(decodedDirect) !== origAstCanon) {
      pushDefect(
        defects,
        "wire-roundtrip",
        "ast-encode-decode",
        "encodeWire/decodeWire altered statement AST"
      );
    }
    const wireAstText = stringifyWire(program);
    const parsedAst = yield* parseWire(wireAstText).pipe(
      Effect.catch((err) =>
        Effect.succeed({ __wireErr: String.call(null, err) })
      )
    );
    if (canonical(parsedAst) !== origAstCanon) {
      pushDefect(
        defects,
        "wire-roundtrip",
        "ast-wire-string",
        "stringifyWire/parseWire altered statement AST"
      );
    }
    const dagAstText = stringifyWireDag(program);
    const parsedDagAst = yield* parseWireDag(dagAstText).pipe(
      Effect.catch((err) =>
        Effect.succeed({ __wireErr: String.call(null, err) })
      )
    );
    if (canonical(parsedDagAst) !== origAstCanon) {
      pushDefect(
        defects,
        "wire-roundtrip",
        "ast-wire-dag",
        "stringifyWireDag/parseWireDag altered statement AST"
      );
    }
    const env = { ...stdlib, ...environment };
    const origEval = yield* Effect.exit(
      run(program, env, { database: new LogicDatabase() })
    );
    const rtEval = yield* Effect.exit(
      run(parsedAst, env, { database: new LogicDatabase() })
    );
    if (Exit.isSuccess(origEval) !== Exit.isSuccess(rtEval)) {
      pushDefect(
        defects,
        "wire-roundtrip",
        "eval-exit",
        "round-tripped statement diverged in success/failure status"
      );
    } else if (Exit.isSuccess(origEval) && Exit.isSuccess(rtEval)) {
      const v1 = origEval.value;
      const v2 = rtEval.value;
      if (canonical(v1) !== canonical(v2)) {
        pushDefect(
          defects,
          "wire-roundtrip",
          "eval-value",
          "round-tripped statement produced different evaluated value"
        );
      }
      const valWire = yield* parseWire(stringifyWire(v1)).pipe(
        Effect.catch((err) =>
          Effect.succeed({ __wireErr: String.call(null, err) })
        )
      );
      if (canonical(valWire) !== canonical(v1)) {
        pushDefect(
          defects,
          "wire-roundtrip",
          "value-wire",
          "stringifyWire/parseWire altered evaluated value"
        );
      }
      const valDag = yield* parseWireDag(stringifyWireDag(v1)).pipe(
        Effect.catch((err) =>
          Effect.succeed({ __wireErr: String.call(null, err) })
        )
      );
      if (canonical(valDag) !== canonical(v1)) {
        pushDefect(
          defects,
          "wire-roundtrip",
          "value-wire-dag",
          "stringifyWireDag/parseWireDag altered evaluated value"
        );
      }
    }
    return {
      checkedCount: 5,
      defects,
      ok: defects.length === 0,
      pass: "wire-roundtrip",
    };
  });

/** Evaluates a Lion program into a fresh LogicDatabase and executes all four per-pass verification stages (compile-rules, strata-scc, magic-sets, wire-roundtrip), gating overall soundness on isPlanPassSound. */
export const verifyAllPlanPasses = (
  program: unknown,
  environment: Readonly<Record<string, unknown>> = {}
): Effect.Effect<FullPlanVerificationReport> =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    const env = { ...stdlib, ...environment };
    yield* Effect.exit(run(program, env, { database: db }));
    const p1 = verifyCompileRulesPass(db);
    const p2 = verifyStrataSccPass(db);
    const p3 = verifyMagicSetsPass(db);
    const p4 = yield* verifyWireStatementRoundTrip(program, environment);
    const passes = [p1, p2, p3, p4];
    const totalDefects =
      p1.defects.length +
      p2.defects.length +
      (p3.defects.length + p4.defects.length);
    const ok = isPlanPassSound(
      p1.defects.length,
      p2.defects.length,
      p3.defects.length,
      p4.defects.length
    );
    return { ok, passes, totalDefects };
  });
