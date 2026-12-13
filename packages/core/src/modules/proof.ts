/**
 * Lion standard library `proof/*` unified verification API (8 verbs):
 * `valid?`, `prove`, `liveness`, `bounds`, `optimize`, `sensitivity`, `facts`, `assumptions`.
 */

import { Effect, Schema } from "effect";
import { expects, expectsText, logicError, takes } from "@/errors/evaluation";
import { answer, isWriting } from "@/evaluation/asking";
import { proveBoundedModelCheck, proveInductiveInvariant } from "@/logic/bmc";
import { proveCalm } from "@/logic/calm";
import type { LogicDatabase } from "@/logic/database";
import {
  extractExplanationAssumptions,
  extractExplanationFacts,
  proveRules,
  verifyProofAt,
} from "@/logic/proof";
import { checkOptionKeys } from "@/logic/query-options";
import { solveSat } from "@/logic/sat";
import { solveSmt } from "@/logic/smt";
import { proveLiveness, proveRefinement } from "@/logic/temporal";
import {
  isGoal,
  isPlainObject,
  LogicForm,
  logicFunction,
  relationOf,
} from "@/logic/terms";
import { validateTrace } from "@/logic/trace";
import { proveLaws, verifyFunction } from "@/logic/verify";
import { over } from "@/modules/lib/shared";
import { LionDatabaseService } from "@/services/database";

const ExplanationRecord = Schema.Record(Schema.String, Schema.Unknown);

const specOf = (kind: string): string => `${kind} specification object`;

const withDb = <A, E, R>(
  fn: (database: LogicDatabase, spec: unknown) => Effect.Effect<A, E, R>,
  expected: string
) =>
  takes(
    1,
    (spec: unknown) =>
      Effect.flatMap(LionDatabaseService, (db) => fn(db, spec)),
    expected
  );

const withDatabase = <A, E, R>(
  fn: (database: LogicDatabase) => Effect.Effect<A, E, R>
) => Effect.flatMap(LionDatabaseService, fn);

const isCnfClauseList = (value: readonly unknown[]): boolean =>
  value.length > 0 &&
  value.every(
    (row) =>
      Array.isArray(row) &&
      row.every(
        (lit) => typeof lit === "number" && Number.isInteger(lit) && lit !== 0
      )
  );

const dispatchRules = (target: unknown, schema: unknown) =>
  withDatabase((db) => proveRules(db, target, schema));

type ModeHandler = (
  spec: Record<string, unknown>,
  optionsOrSchema: unknown
) => Effect.Effect<unknown, unknown, unknown>;

const calmRelationName = (value: unknown): string | undefined =>
  typeof value === "string" ? value : relationOf(value)?.name;

const calmSpecFromObject = (spec: Record<string, unknown>) => {
  const relation = calmRelationName(spec.relation);
  const relations = Array.isArray(spec.relations)
    ? spec.relations
        .map(calmRelationName)
        .filter((r): r is string => r !== undefined)
    : undefined;
  return {
    ...(relation === undefined ? {} : { relation }),
    ...(relations === undefined ? {} : { relations }),
  };
};

const CALM_OPTION_KEYS: readonly string[] = ["mode", "relation", "relations"];
const RULES_EXPLICIT_OPTION_KEYS: readonly string[] = [
  "mode",
  "target",
  "rules",
  "schema",
];
const ARRAY_TARGET_MODES = new Set(["sat", "smt", "trace"]);

const PROVE_MODE_HANDLERS: Readonly<Record<string, ModeHandler>> = {
  bmc: (spec) =>
    withDatabase((db) => proveBoundedModelCheck(db, spec)) as Effect.Effect<
      unknown,
      unknown,
      unknown
    >,
  calm: (spec) =>
    Effect.flatMap(
      checkOptionKeys("proof/prove (calm)", CALM_OPTION_KEYS, spec),
      () =>
        withDatabase((db) =>
          Effect.succeed(proveCalm(db, calmSpecFromObject(spec)))
        )
    ) as Effect.Effect<unknown, unknown, unknown>,
  invariant: (spec) =>
    withDatabase((db) => proveInductiveInvariant(db, spec)) as Effect.Effect<
      unknown,
      unknown,
      unknown
    >,
  laws: (spec) =>
    withDatabase((db) => proveLaws(db, spec)) as Effect.Effect<
      unknown,
      unknown,
      unknown
    >,
  liveness: (spec) =>
    withDatabase((db) => proveLiveness(db, spec)) as Effect.Effect<
      unknown,
      unknown,
      unknown
    >,
  refines: (spec) =>
    withDatabase((db) => proveRefinement(db, spec)) as Effect.Effect<
      unknown,
      unknown,
      unknown
    >,
  rules: (spec, optionsOrSchema) =>
    Effect.flatMap(
      spec.mode === "rules"
        ? checkOptionKeys(
            "proof/prove (rules)",
            RULES_EXPLICIT_OPTION_KEYS,
            spec
          )
        : Effect.succeed(spec),
      () =>
        dispatchRules(
          spec.target ?? spec.rules ?? spec,
          spec.schema ?? optionsOrSchema
        )
    ) as Effect.Effect<unknown, unknown, unknown>,
  sat: (spec) => solveSat(spec) as Effect.Effect<unknown, unknown, unknown>,
  smt: (spec) => solveSmt(spec) as Effect.Effect<unknown, unknown, unknown>,
  trace: (spec) =>
    validateTrace(spec) as Effect.Effect<unknown, unknown, unknown>,
  verify: (spec) =>
    withDatabase((db) => verifyFunction(db, spec)) as Effect.Effect<
      unknown,
      unknown,
      unknown
    >,
};

const VERIFY_SPEC_KEYS: readonly string[] = [
  "fn",
  "eqUpto",
  "certificate",
  "goal",
  "requires",
  "ensures",
  "domains",
  "fuzzCount",
  "crossCount",
  "require",
  "holes",
  "assumed",
  "allowAssumed",
  "allowIncomplete",
];

const hasAnyKey = (
  spec: Record<string, unknown>,
  keys: readonly string[]
): boolean => keys.some((k) => k in spec);

const isInvariantModeSpec = (spec: Record<string, unknown>): boolean =>
  "vars" in spec ||
  "strengthen" in spec ||
  typeof spec.init === "function" ||
  !hasAnyKey(spec, [
    "p",
    "q",
    "ltl",
    "always",
    "eventually",
    "wf",
    "sf",
    "variant",
  ]);

const INFER_MODE_RULES: readonly {
  readonly match: (spec: Record<string, unknown>) => boolean;
  readonly mode: string;
}[] = [
  { match: (s) => hasAnyKey(s, ["clauses", "dimacs"]), mode: "sat" },
  { match: (s) => "formula" in s, mode: "smt" },
  { match: (s) => "concrete" in s && "abstract" in s, mode: "refines" },
  { match: (s) => "trace" in s, mode: "trace" },
  { match: (s) => hasAnyKey(s, ["invariant", "inv"]), mode: "inv-or-liveness" },
  {
    match: (s) =>
      "property" in s && hasAnyKey(s, ["init", "step", "next", "actions"]),
    mode: "bmc",
  },
  { match: (s) => "op" in s && hasAnyKey(s, ["laws", "domain"]), mode: "laws" },
  { match: (s) => hasAnyKey(s, VERIFY_SPEC_KEYS), mode: "verify" },
];

const inferProveMode = (spec: Record<string, unknown>): string => {
  const hit = INFER_MODE_RULES.find((rule) => rule.match(spec))?.mode;
  if (hit === "inv-or-liveness") {
    return isInvariantModeSpec(spec) ? "invariant" : "liveness";
  }
  return hit ?? "rules";
};

const explicitModeOf = (
  spec: Record<string, unknown>,
  optionsOrSchema: unknown
): string | undefined => {
  if (typeof spec.mode === "string") {
    return spec.mode;
  }
  if (
    isPlainObject(optionsOrSchema) &&
    typeof optionsOrSchema.mode === "string"
  ) {
    return optionsOrSchema.mode;
  }
  return undefined;
};

const unknownProveModeError = (mode: unknown, allowed: readonly string[]) =>
  expects(
    "proof/prove",
    `one of ${allowed.map((k) => JSON.stringify(k)).join(", ")}`,
    mode
  );

const dispatchProveObject = (
  spec: Record<string, unknown>,
  optionsOrSchema: unknown
) => {
  if ("mode" in spec && typeof spec.mode !== "string") {
    return unknownProveModeError(spec.mode, Object.keys(PROVE_MODE_HANDLERS));
  }
  const explicit = explicitModeOf(spec, optionsOrSchema);
  if (explicit !== undefined && !Object.hasOwn(PROVE_MODE_HANDLERS, explicit)) {
    return unknownProveModeError(explicit, Object.keys(PROVE_MODE_HANDLERS));
  }
  const mode = explicit ?? inferProveMode(spec);
  if (
    mode === "trace" &&
    optionsOrSchema !== undefined &&
    (!isPlainObject(optionsOrSchema) ||
      Object.keys(optionsOrSchema).some((k) => k !== "mode") ||
      optionsOrSchema.mode !== "trace" ||
      "mode" in spec)
  ) {
    return expects("proof/prove", "one trace specification", optionsOrSchema);
  }
  const handler = PROVE_MODE_HANDLERS[mode];
  return handler
    ? handler(spec, optionsOrSchema)
    : dispatchRules(spec, optionsOrSchema);
};

const dispatchArrayTarget = (
  target: readonly unknown[],
  optionsOrSchema: unknown
) => {
  if (optionsOrSchema !== undefined && !isPlainObject(optionsOrSchema)) {
    return expects("proof/prove", "an options object", optionsOrSchema);
  }
  const optsObj = isPlainObject(optionsOrSchema) ? optionsOrSchema : undefined;
  const rawMode = optsObj?.mode;
  if (
    rawMode !== undefined &&
    (typeof rawMode !== "string" || !ARRAY_TARGET_MODES.has(rawMode))
  ) {
    return unknownProveModeError(rawMode, [...ARRAY_TARGET_MODES]);
  }
  if (rawMode === "trace") {
    return validateTrace({ ...optsObj, trace: target });
  }
  const useSat =
    rawMode === "sat" || (rawMode === undefined && isCnfClauseList(target));
  if (useSat) {
    const key = isCnfClauseList(target) ? "clauses" : "formula";
    return solveSat(
      optsObj === undefined ? target : { ...optsObj, [key]: target }
    );
  }
  return solveSmt(
    optsObj === undefined ? target : { ...optsObj, formula: target }
  );
};

const dispatchProveSpec = (target: unknown, optionsOrSchema?: unknown) => {
  if (relationOf(target) !== undefined) {
    return withDatabase((db) => proveRules(db, target, optionsOrSchema));
  }
  if (typeof target === "string") {
    return optionsOrSchema === undefined
      ? expects("proof/prove", "goal, formula, relation, or proof spec", target)
      : withDatabase((db) =>
          proveRules(db, db.relations.get(target) ?? target, optionsOrSchema)
        );
  }
  if (Array.isArray(target)) {
    return dispatchArrayTarget(target, optionsOrSchema);
  }
  if (isPlainObject(target)) {
    return dispatchProveObject(target, optionsOrSchema);
  }
  return expects(
    "proof/prove",
    "goal, formula, relation, or proof spec",
    target
  );
};

const goalProofForm = (
  formName: LogicForm["form"],
  arity: number | readonly [number, number],
  expected: string,
  goalKind: string,
  extract: (args: readonly unknown[]) => {
    readonly goal: unknown;
    readonly parts: readonly unknown[];
    readonly preError?: string;
  }
) =>
  logicFunction(
    takes(
      arity,
      (...args: unknown[]) => {
        const { goal, parts, preError } = extract(args);
        if (preError !== undefined) {
          return logicError(preError);
        }
        if (!isGoal(goal)) {
          return expects(formName, goalKind, goal);
        }
        const form = new LogicForm(formName, parts);
        return Effect.flatMap(isWriting, (writing) =>
          writing ? Effect.succeed(form) : answer(form)
        );
      },
      expected
    )
  );

/** Proofs (8 unified verbs): checking certificates (`proof/valid?`), proving or refuting closed goals, SMT/SAT formulas, inductive invariants, bounded model checks, refinements, trace validations, algebraic laws, rule induction, and graduated verification (`proof/prove`), checking finite/fair temporal liveness & Datalog state machines (`proof/liveness`), exact bounds (`proof/bounds`), optimization (`proof/optimize`), sensitivity (`proof/sensitivity`), and extracting ground facts and absences from `why` trees (`proof/facts`, `proof/assumptions`). */
export const module = {
  symbol: Symbol("proof"),
  "valid?": takes(
    [1, 2],
    (proof: unknown, claim?: unknown) =>
      withDatabase((db) => Effect.succeed(verifyProofAt(proof, claim, db))),
    "proof, [claim]"
  ),
  prove: logicFunction(
    takes(
      [1, 2],
      (target: unknown, optionsOrSchema?: unknown) => {
        if (isGoal(target)) {
          const parts =
            optionsOrSchema === undefined
              ? [target]
              : [target, optionsOrSchema];
          const form = new LogicForm("proof/prove", parts);
          return Effect.flatMap(isWriting, (writing) =>
            writing ? Effect.succeed(form) : answer(form)
          );
        }
        return dispatchProveSpec(target, optionsOrSchema);
      },
      "goalOrSpec, [optionsOrSchema]"
    )
  ),
  liveness: withDb(proveLiveness, specOf("a liveness")),
  bounds: goalProofForm(
    "proof/bounds",
    2,
    "objective, goal",
    "a goal",
    ([target, goal]) => ({ goal, parts: [target, goal] })
  ),
  optimize: goalProofForm(
    "proof/optimize",
    3,
    "direction, objective, goal",
    "a goal",
    ([direction, target, goal]) => ({
      goal,
      parts: [direction, target, goal],
      ...(direction !== "min" && direction !== "max"
        ? {
            preError: expectsText(
              "proof/optimize",
              '"min" or "max"',
              direction
            ),
          }
        : {}),
    })
  ),
  sensitivity: goalProofForm(
    "proof/sensitivity",
    1,
    "a goal",
    "goal or boolean",
    ([goal]) => ({ goal, parts: [goal] })
  ),
  facts: over([ExplanationRecord], extractExplanationFacts),
  assumptions: over([ExplanationRecord], extractExplanationAssumptions),
};
