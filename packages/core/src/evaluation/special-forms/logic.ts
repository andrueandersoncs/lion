/**
 * Lion logic special forms: `relation`, `fact`, `rule`, `retract`, `query`, `find`, `count`, `exists`, `every`, `explain`, and `watch`.
 */

import { Effect, Schema } from "effect";
import {
  expects,
  logicError,
  MalformedFormError,
  notList,
  ownedVarGoalMsg,
  ownedVarShapeMsg,
} from "@/errors/evaluation";
import {
  answer,
  database,
  isWriting,
  known,
  writing,
} from "@/evaluation/asking";
import {
  andThen,
  type Compiled,
  compile,
  compileAll,
  evaluate,
  Pending,
  runAll,
  toEffect,
} from "@/evaluation/compiled";
import {
  boundNames,
  declares,
  type Environment,
  lookup,
  madeNow,
  makeEnvironment,
  type Scope,
  scopeWith,
  setGlobalBinding,
  UNBOUND,
} from "@/evaluation/environment";
import {
  dataStrings,
  lambdaOf,
  suspend,
} from "@/evaluation/special-forms/lambda";
import { compileQuery } from "@/logic/compile";
import {
  addInvariant,
  addRule,
  assertFacts,
  checkAssertion,
  declareRelation,
  declareSchemas,
  type LogicDatabase,
  queryDatabase,
  queryIn,
  relationValue,
  retract,
  retractWhere,
  type SchemaDeclaration,
} from "@/logic/database";
import { createQueryStatsObserver } from "@/logic/datomic";
import {
  makeSchema,
  schemaShapeKnownMsg,
  schemaShapeNoQuestionMsg,
} from "@/logic/fit";
import { plainValue } from "@/logic/model";
import {
  applyQueryOptions,
  invalidDeclNameMsg,
  isMergeLambdaForm,
  parseInvariantOptions,
  parseQueryOptions,
  parseRelationOptions,
  parseRetractOptions,
  schemaNotDeclaredForRelationMsg,
  validateRelationParts,
} from "@/logic/query-options";
import { saveDatabase } from "@/logic/snapshot-write";
import {
  Atom,
  type CustomMerge,
  callsOf,
  DeferredCall,
  type Goal,
  invoke,
  isForm,
  isGoal,
  isLogicVariableName,
  isPlainObject,
  isQuestion,
  isWaitingForm,
  type LionFunction,
  LogicForm,
  LogicValue,
  LogicVariable,
  lambdaInfo,
  type RelationInfo,
  render,
  replaceVariables,
  sameValue,
  schemaOf,
  show,
  termVariables,
} from "@/logic/terms";
import { certifyMergeAci } from "@/logic/verify";
import { tellWatchers } from "@/logic/watch";
import {
  type AndFormSchema,
  type AssumingFormSchema,
  type ExistsFormSchema,
  type FactFormSchema,
  type FindFormSchema,
  type ForallFormSchema,
  fitsForm,
  type ImpliesFormSchema,
  type InFormSchema,
  type InvariantFormSchema,
  type NotEqualFormSchema,
  type NotFormSchema,
  type OrFormSchema,
  type QueryFormSchema,
  type RelationFormSchema,
  type RetractFormSchema,
  type RuleFormSchema,
  type SchemaFormSchema,
  type SomeFormSchema,
  type UnifyFormSchema,
  USAGE,
  ValidIdentifierSchema,
  type WasFormSchema,
  type WhyFormSchema,
} from "@/schemas/evaluation";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { LionAskerService } from "@/services/asker";
import { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluateResult } from "@/types/evaluation";

export type Part = (expression: LionExpressionType) => EvaluateResult;

/** Evaluates the parts of a logic form compiled in `scope`, the scope the form is written in, so a string means in them what it means in plain code there. A part is compiled each time the form runs, as most run once, such as the facts of a `fact` form. */
export const partIn =
  (scope: Scope | undefined): Part =>
  (expression) =>
    Effect.flatMap(Effect.service(LionEnvironmentService), (environment) =>
      toEffect(compile(expression, scope ?? environment)(environment, 0))
    );

const evaluateAll = (
  expressions: readonly LionExpressionType[],
  part: Part = evaluate
) => Effect.all(expressions.map(part));

/** A relation call with each question among its arguments asked. */
const asked = (call: Atom) =>
  call.args.some(isQuestion)
    ? Effect.map(
        Effect.forEach(call.args, answer),
        (args) => new Atom(call.relation, args)
      )
    : Effect.succeed(call);

/** What `some` describes, or what `exists` says holds, written in plain code, with the questions among its arguments asked. */
const notDescribed = (form: string, goal: unknown) =>
  expects(form, 'a relation call, or an "and" of them', goal);

/** The variable `some` or `exists` owns is one its goal mentions. */
const notMentioned = (form: string, name: string, goal: unknown) =>
  logicError(ownedVarGoalMsg(form, name, show(goal)));

/** What a form that takes relation calls is told of a value that is not one. */
const notCalls = (form: unknown, value: unknown) =>
  expects(form, "relation calls", value);

const described = (form: string, goal: unknown) =>
  Effect.gen(function* () {
    const calls = callsOf(goal);
    if (calls === undefined) {
      return yield* notDescribed(form, goal);
    }
    const answered = yield* Effect.forEach(calls, asked);
    return answered.length === 1
      ? (answered[0] as Atom)
      : new LogicForm("and", answered);
  });

/** The rows that `exists` says hold: each relation call of what it describes, with a `some` term in place of each variable it lists, which stands for the unknown value the variable has. */
const heldRows = (exists: LogicForm, description: unknown) => {
  const [names] = exists.parts as [readonly string[], unknown];
  const unknown = (variable: LogicVariable) =>
    names.includes(variable.name)
      ? new LogicForm("some", [variable, description])
      : undefined;
  return (callsOf(description) ?? []).map(
    (call) =>
      new Atom(
        call.relation,
        call.args.map((arg) => replaceVariables(arg, unknown))
      )
  );
};

/** The rows that `exists` says hold, in plain code: each with the unknown that `some` names in place of each variable it lists. */
const rowsOf = (exists: LogicForm) =>
  Effect.gen(function* () {
    const description = yield* described("exists", exists.parts[1]);
    return yield* Effect.forEach(heldRows(exists, description), (row) =>
      Effect.map(
        Effect.forEach(row.args, plainValue),
        (args) => new Atom(row.relation, args)
      )
    );
  });

/** True for a `rule` or `invariant` form, where `retract` and `assuming` hold one rather than make it: one that no scope around it declares. */
const isHeld = (scope: Scope) => (item: unknown) =>
  Array.isArray(item) &&
  (item[0] === "rule" || item[0] === "invariant") &&
  !declares(scope, item[0]);

/** The facts a form names. A fact holds values, so a question among its arguments is asked, and `exists` names the rows it says hold. A rule or invariant form among them is refused before any is evaluated, since evaluating it would add it. */
const atoms = (
  form: string,
  facts: readonly LionExpressionType[],
  part: Part = evaluate,
  scope?: Scope
) =>
  Effect.gen(function* () {
    const isTaken = isHeld(scope ?? (yield* LionEnvironmentService));
    const held = facts.find(isTaken);
    if (held !== undefined) {
      return yield* notCalls(form, held);
    }
    const result: Atom[] = [];
    for (const value of yield* evaluateAll(facts, part)) {
      if (isForm(value, "exists")) {
        result.push(...(yield* rowsOf(value)));
      } else if (value instanceof Atom) {
        result.push(yield* asked(value));
      } else {
        return yield* notCalls(form, value);
      }
    }
    return result;
  });

/** A variable for each column: its name when that can be a variable's name, and otherwise, for every column, its position. */
const columnVariables = (columns: readonly string[]) =>
  columns.every((column) => VARIABLE_NAME.test(column))
    ? columns.map((column) => `?${column}`)
    : columns.map((_, at) => `?column-${at + 1}`);

/** Says that every row of a relation must fit a schema, as the invariant a program would write: no row, taken as a record of its columns, fails the schema. So a relation's schema is kept, reported, and saved like any other invariant. */
const rowsMustFit = (
  relation: RelationInfo,
  value: LionFunction,
  schemaName: string,
  schema: LionFunction
) => {
  const variables = columnVariables(relation.columns);
  const row = Object.fromEntries(
    relation.columns.map((column, at) => [column, variables[at]])
  );
  const form = [
    "invariant",
    ["and", [relation.name, ...variables], ["not", [schemaName, row]]],
    { assert: "none" },
  ];
  return evaluateInvariant(form as never).pipe(
    Effect.provideService(
      LionEnvironmentService,
      makeEnvironment({ [relation.name]: value, [schemaName]: schema })
    )
  );
};

/** Evaluates one inline merge lambda and certifies its ACI lattice laws. */
const resolveOneMerge = (
  column: string,
  kind: string | CustomMerge | readonly unknown[],
  rowShape: unknown,
  fallbacks: readonly unknown[],
  part: Part,
  environment: Environment
) =>
  Effect.gen(function* () {
    if (typeof kind === "string" || !isMergeLambdaForm(kind)) {
      return [column, kind as string | CustomMerge] as const;
    }
    const fn = yield* part(kind as LionExpressionType);
    const closed = yield* suspend(kind as LionExpressionType, environment);
    const info = lambdaInfo(fn);
    const checks = lambdaOf(fn)?.contract?.checks;
    const paramDomain =
      checks?.[0] !== undefined &&
      checks[1] !== undefined &&
      sameValue(checks[0], checks[1])
        ? checks[0]
        : undefined;
    const columnDomain =
      isPlainObject(rowShape) && column in rowShape
        ? rowShape[column]
        : undefined;
    const aci =
      !(info === undefined) &&
      (yield* certifyMergeAci(
        fn,
        info.body,
        paramDomain ?? columnDomain,
        fallbacks
      ));
    return [
      column,
      { aci, closed, fn, id: `custom:${JSON.stringify(kind)}`, written: kind },
    ] as const;
  });

/** Resolves a bound 2-argument lambda name in a relation merge option into its lambda form so named and inline merge lambdas behave identically. */
const expandNamedMerge = (
  kind: string | CustomMerge | readonly unknown[],
  environment: Environment
): string | CustomMerge | readonly unknown[] => {
  if (typeof kind !== "string" || kind.startsWith("aggregate/")) {
    return kind;
  }
  const bound = lookup(environment, kind);
  if (bound === UNBOUND) {
    return kind;
  }
  const lam = lambdaOf(bound);
  if (lam === undefined || lam.rest || lam.parameters.length !== 2) {
    return kind;
  }
  const params = lam.contract?.written ?? lam.parameters;
  return ["lambda", params, lam.body];
};

/** Evaluates any inline or named merge lambdas and certifies their ACI lattice laws. */
const resolveMerges = (
  name: string,
  columns: readonly string[],
  key: readonly string[] | undefined,
  merge:
    | readonly (readonly [string, string | CustomMerge | readonly unknown[]])[]
    | undefined,
  rowSchema: unknown,
  part: Part,
  environment: Environment
) =>
  Effect.gen(function* () {
    if (merge === undefined) {
      return undefined;
    }
    const expanded = merge.map(
      (entry: readonly [string, string | CustomMerge | readonly unknown[]]) =>
        [entry[0], expandNamedMerge(entry[1], environment)] as readonly [
          string,
          string | CustomMerge | readonly unknown[],
        ]
    );
    const problem = validateRelationParts(name, columns, key, expanded);
    if (problem !== undefined) {
      return yield* logicError(problem);
    }
    const rowShape =
      rowSchema === undefined ? undefined : schemaOf(rowSchema)?.shape;
    const fallbacks = [
      lookup(environment, "value/number?"),
      lookup(environment, "value/boolean?"),
      lookup(environment, "value/string?"),
    ].filter((value) => value !== UNBOUND);
    const resolved: (readonly [string, string | CustomMerge])[] = [];
    for (const [column, kind] of expanded) {
      resolved.push(
        yield* resolveOneMerge(
          column,
          kind,
          rowShape,
          fallbacks,
          part,
          environment
        )
      );
    }
    return resolved;
  });

/** ["relation", "dep", ["from", "to"]] declares a relation and binds it. ["relation", "order", ["id", "status"], {"key": ["id"]}] gives it a key, {"schema": "Order"} says that its rows must fit a declared schema, and {"merge": {"price": "aggregate/min"}} (or a 2-argument merge lambda) that the values a key gets join. */
const requirePermissions = (
  meter: Environment["meter"],
  action: "declare-schema" | "write-fact",
  names: readonly string[]
) =>
  meter === undefined
    ? Effect.void
    : Effect.forEach(names, (name) => meter.requirePermission(action, name), {
        discard: true,
      });

const mutateDatabase = <A, E, R>(
  effect: (db: LogicDatabase) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* () {
    const db = yield* database;
    const revBefore = db.revision;
    const made = yield* effect(db);
    if (db.revision !== revBefore) {
      yield* tellWatchers(db, db.lastTouched);
    }
    return made;
  });

const isWhereRetractParts = (items: readonly unknown[]): boolean =>
  items.length >= 2 && isPlainObject(items.at(-1));

const emitQuestion = (question: LogicForm) =>
  Effect.flatMap(isWriting, (w) =>
    w ? Effect.succeed(question) : answer(question)
  );

export const evaluateRelation = (
  [_, name, columns, options]: typeof RelationFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    const environment = yield* LionEnvironmentService;
    if (environment.meter !== undefined) {
      yield* environment.meter.requirePermission("declare-relation", name);
    }
    const store = yield* database;
    const { backfill, key, merge, metadata, schema } =
      yield* parseRelationOptions(name, options);
    const rowSchema =
      schema === undefined ? undefined : store.schemas.get(schema);
    if (schema !== undefined && rowSchema === undefined) {
      return yield* logicError(schemaNotDeclaredForRelationMsg(name, schema));
    }
    const resolvedMerge = yield* resolveMerges(
      name,
      columns,
      key,
      merge,
      rowSchema,
      part,
      environment
    );
    const relation = yield* declareRelation(
      store,
      name,
      columns,
      key,
      resolvedMerge,
      metadata,
      backfill
    );
    const value = relationValue(relation);
    setGlobalBinding(environment, name, value);
    if (schema !== undefined && rowSchema !== undefined) {
      yield* rowsMustFit(relation, value, schema, rowSchema);
    }
    return value;
  });

/** What a form that was closed over its names evaluates to, with the values those names had. */
const resolve = (value: unknown): EvaluateResult =>
  value instanceof DeferredCall && isWaitingForm(value)
    ? Effect.flatMap(
        Effect.forEach(value.args, resolve),
        (args) => invoke(value.fn as LionFunction, args) as EvaluateResult
      )
    : Effect.succeed(value);

/** A shape is what a snapshot writes, so it has to evaluate to the same schema whenever it is loaded. A shape that asks the database while it is declared would not. */
const declaring = (name: string) =>
  Effect.provideService(LionAskerService, {
    answer: (question) =>
      logicError(schemaShapeNoQuestionMsg(name, show(question))),
    since: madeNow(),
  });

/** ["schema", "Order", shape] declares a schema and binds it: a predicate on one value, which fits when it fits the shape. The shape is evaluated once, with the values its names have now, and can name the schema itself. More names and shapes in the same form declare schemas that can name each other: ["schema", "Order", shape, "Line", shape]. */
export const evaluateSchema = (
  [_, ...parts]: typeof SchemaFormSchema.Type,
  _part?: Part,
  written?: Scope
) =>
  Effect.gen(function* () {
    const store = yield* database;
    const environment = yield* LionEnvironmentService;
    const names = parts.filter((__, at) => at % 2 === 0);
    const shapes = parts.filter((__, at) => at % 2 === 1);
    const misnamed = names.find((name) => !isIdentifier(name));
    if (misnamed !== undefined || shapes.length !== names.length) {
      return yield* logicError(
        misnamed === undefined
          ? `The schema form takes a name and a shape for each schema, but ${show(names.at(-1))} has no shape.`
          : invalidDeclNameMsg("schema", show(misnamed))
      );
    }
    yield* requirePermissions(
      environment.meter,
      "declare-schema",
      names as string[]
    );
    const schemas = (names as string[]).map(
      (name) => store.schemas.get(name) ?? makeSchema(name)
    );
    const inner = makeEnvironment(
      Object.fromEntries(schemas.map((schema, at) => [names[at], schema])),
      environment
    );
    const scope = scopeWith(names as string[], written ?? environment);
    const declarations: SchemaDeclaration[] = [];
    for (const [at, schema] of schemas.entries()) {
      const name = names[at] as string;
      const form = shapes[at] as LionExpressionType;
      const definition = yield* suspend(form, inner, undefined, scope);
      const strings = dataStrings(form, inner, scope);
      const shape = yield* resolve(definition).pipe(declaring(name));
      if (shape instanceof LogicValue) {
        return yield* logicError(schemaShapeKnownMsg(name, show(shape)));
      }
      declarations.push({ definition, schema, shape, strings });
    }
    const declared = yield* declareSchemas(store, declarations);
    for (const [at, schema] of declared.entries()) {
      setGlobalBinding(environment, names[at] as string, schema);
    }
    return declared[0];
  });

export const evaluateRule = (
  [_, head, ...body]: typeof RuleFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    const { meter } = yield* LionEnvironmentService;
    if (meter !== undefined) {
      yield* meter.requirePermission("mutate-rule");
    }
    const [headValue, ...bodyValues] = yield* writing(
      evaluateAll([head, ...body], part)
    );
    yield* mutateDatabase((db) => addRule(db, headValue, bodyValues));
    return ["rule", render(headValue), ...bodyValues.map(render)];
  });

export const evaluateFact = (
  [_, ...facts]: typeof FactFormSchema.Type,
  part: Part = evaluate,
  scope?: Scope
) =>
  Effect.gen(function* () {
    const values = yield* atoms("fact", facts, part, scope);
    const { meter } = yield* LionEnvironmentService;
    yield* requirePermissions(
      meter,
      "write-fact",
      values.map((atom) => atom.relation.name)
    );
    return yield* mutateDatabase((db) =>
      assertFacts(
        db,
        values,
        meter === undefined ? undefined : () => meter.checkFactLimit(db)
      )
    );
  });

/** A `rule` or `invariant` form that `retract` takes back or `assuming` makes, held as a logic form of its parts' values: they are evaluated as the form would evaluate them, and nothing is added. */
const heldForm = (form: readonly LionExpressionType[], part: Part) =>
  Effect.gen(function* () {
    const name = form[0] as "rule" | "invariant";
    if (!fitsForm(name, form)) {
      return yield* new MalformedFormError({
        expression: form,
        form: name,
        usage: USAGE[name],
      });
    }
    if (name === "invariant") {
      const [__, goal, options] = form;
      const { assert, goalValue } = yield* invariantOf(
        goal as LionExpressionType,
        options,
        part
      );
      return new LogicForm("invariant", [goalValue, assert]);
    }
    const parts = yield* writing(
      evaluateAll(form.slice(1) as LionExpressionType[], part)
    );
    return new LogicForm("rule", parts);
  });

const retractWhereParts = (
  items: readonly LionExpressionType[],
  options: unknown,
  part: Part,
  scope: Scope | undefined
) =>
  Effect.gen(function* () {
    const whereExpr = yield* parseRetractOptions(options);
    const isTaken = isHeld(scope ?? (yield* LionEnvironmentService));
    const held = items.find(isTaken);
    if (held !== undefined) {
      return yield* notCalls("retract", held);
    }
    const targetAtoms: Atom[] = [];
    for (const item of items) {
      const value = yield* writing(part(item));
      if (!(value instanceof Atom)) {
        return yield* notCalls("retract", value);
      }
      targetAtoms.push(value);
    }
    const whereGoal = yield* writing(part(whereExpr as LionExpressionType));
    if (!isGoal(whereGoal)) {
      return yield* expects('retract "where"', "goals or booleans", whereGoal);
    }
    return { targetAtoms, whereGoal };
  });

const requireRetractPermissions = (
  meter: Environment["meter"],
  atomsToRetract: readonly Atom[],
  forms: readonly LogicForm[] = []
) =>
  Effect.gen(function* () {
    if (meter === undefined) {
      return;
    }
    yield* requirePermissions(
      meter,
      "write-fact",
      atomsToRetract.map((atom) => atom.relation.name)
    );
    for (const form of forms) {
      yield* meter.requirePermission(
        form.form === "invariant" ? "mutate-invariant" : "mutate-rule"
      );
    }
  });

/** ["retract", goal, ...] takes facts back. A `rule` or `invariant` form among them, written as it was added, takes that rule or invariant back. With `{"where": goal}` as the last item, retracts every base fact matching the target relation patterns where `goal` holds. */
export const evaluateRetract = (
  [_, ...parts]: typeof RetractFormSchema.Type,
  part: Part = evaluate,
  scope?: Scope
) =>
  Effect.gen(function* () {
    const environment = yield* LionEnvironmentService;
    const { meter } = environment;
    if (isWhereRetractParts(parts)) {
      const { targetAtoms, whereGoal } = yield* retractWhereParts(
        parts.slice(0, -1),
        parts.at(-1),
        part,
        scope
      );
      yield* requireRetractPermissions(meter, targetAtoms);
      return yield* mutateDatabase((db) =>
        retractWhere(db, targetAtoms, whereGoal)
      );
    }
    const isTaken = isHeld(scope ?? environment);
    const values = yield* atoms(
      "retract",
      parts.filter((item) => !isTaken(item)),
      part
    );
    const forms = yield* Effect.forEach(
      parts.filter(isTaken) as LionExpressionType[][],
      (form) => heldForm(form, part)
    );
    yield* requireRetractPermissions(meter, values, forms);
    return yield* mutateDatabase((db) => retract(db, [...values, ...forms]));
  });

/** ["query", goal, options?]; options stay unevaluated, not evaluated. Outside of rules/assuming it runs right away; inside rules, find, or assuming it evaluates against the active (or hypothetical) database. */
export const evaluateQuery = (
  [_, goal, options]: typeof QueryFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    const goalValue = yield* writing(part(goal));
    if (yield* isWriting) {
      return new LogicForm("query", [goalValue, options]);
    }
    const store = yield* database;
    if (isPlainObject(options) && options.stats === true) {
      const query = yield* compileQuery(goalValue);
      const parsed = yield* parseQueryOptions(options, query.outputs);
      const observer = createQueryStatsObserver();
      const rows = yield* queryDatabase(store, query, observer);
      const stats = observer.finish(rows.length);
      yield* checkAssertion(store, "query", parsed.assert, rows, goalValue);
      return { rows: applyQueryOptions(rows, parsed), stats };
    }
    return yield* queryIn(store, goalValue, options, new Map());
  });

/** ["find", template, goal] is the template's value for every match of the goal, as a sorted list. Outside of rules it is asked right away. In a rule, query, or other find it is part of what is written: it is asked for each answer of the rule, with the variables the rule has bound. */
export const evaluateFind = (
  [_, template, goal]: typeof FindFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.flatMap(writing(evaluateAll([template, goal], part)), (parts) =>
    emitQuestion(new LogicForm("find", parts))
  );

/** A change of an `assuming`, held as a logic form of its parts' values: a `fact` form's relation calls, a `retract` form's relation calls and the `rule` and `invariant` forms it takes back, or a `rule` form's head and body. Nothing is changed yet. */
const changeOf = (change: unknown, part: Part, scope: Scope | undefined) =>
  Effect.gen(function* () {
    const [form, ...items] = Array.isArray(change) ? change : [];
    const notACall = (value: unknown) => notCalls(form, value);
    if (form === "rule") {
      return yield* heldForm(change as LionExpressionType[], part);
    }
    if (!(form === "fact" || form === "retract")) {
      return yield* logicError(
        `assuming takes fact, retract, and rule forms before its expression, but found ${show(change)}.`
      );
    }
    const kind: "fact" | "retract" = form;
    if (!fitsForm(kind, change)) {
      return yield* new MalformedFormError({
        expression: change as LionExpressionType,
        form: kind,
        usage: USAGE[kind],
      });
    }
    if (form === "retract" && isWhereRetractParts(items)) {
      const { targetAtoms, whereGoal } = yield* retractWhereParts(
        items.slice(0, -1) as LionExpressionType[],
        items.at(-1),
        part,
        scope
      );
      return new LogicForm("retract", [
        ...targetAtoms,
        new LogicForm("where", [whereGoal]),
      ]);
    }
    const isTaken = isHeld(scope ?? (yield* LionEnvironmentService));
    const values = yield* Effect.forEach(
      items as LionExpressionType[],
      (item): EvaluateResult => {
        if (isTaken(item)) {
          return form === "retract"
            ? heldForm(item as LionExpressionType[], part)
            : notACall(item);
        }
        return Effect.flatMap(writing(part(item)), (value) => {
          if (value instanceof Atom) {
            return Effect.succeed([value]);
          }
          const goal = isForm(value, "exists") ? value.parts[1] : undefined;
          return goal !== undefined && callsOf(goal) !== undefined
            ? Effect.succeed(heldRows(value as LogicForm, goal))
            : notACall(value);
        });
      }
    );
    return new LogicForm(form, values.flat());
  });

/** ["assuming", change, ..., expression] is what the expression gives in the database as it would be after the changes, made in order, each as its form would make it: `["fact", goal, ...]` adds facts, `["retract", goal, ...]` takes back facts and the rules and invariants it names, and `["rule", head, goal, ...]` adds a rule, with keys, merges, and recursion included. The database itself does not change. It is a question, as a find is: outside of rules it is asked right away, and in a rule, query, or find it is asked for each answer, with the variables the rule has bound. */
export const evaluateAssuming = (
  [_, ...parts]: typeof AssumingFormSchema.Type,
  part: Part = evaluate,
  scope?: Scope
) =>
  Effect.gen(function* () {
    const expression = parts.at(-1) as LionExpressionType;
    const changes = parts.slice(0, -1);
    const made = yield* Effect.forEach(changes, (change) =>
      changeOf(change, part, scope)
    );
    const value = yield* writing(part(expression as LionExpressionType));
    return yield* emitQuestion(new LogicForm("assuming", [...made, value]));
  });

const combineExistsBody = (
  guards: readonly LogicForm[],
  value: LogicValue
): LogicValue => {
  if (guards.length === 0) {
    return value;
  }
  if (isForm(value, "and")) {
    return new LogicForm("and", [...guards, ...value.parts]);
  }
  return new LogicForm("and", [...guards, value]);
};

const evaluateExistsGuards = (
  binders: readonly (string | readonly [string, LionExpressionType])[],
  part: Part
) =>
  Effect.forEach(
    binders.filter((entry) => Array.isArray(entry)) as readonly (readonly [
      string,
      LionExpressionType,
    ])[],
    (entry) =>
      Effect.map(
        part(entry[1]),
        (schemaVal) =>
          new LogicForm("schema/fits?", [
            new LogicVariable(entry[0].slice(1)),
            schemaVal,
          ])
      )
  );

const existsBinderName = (
  entry: string | readonly [string, LionExpressionType]
): string => (typeof entry === "string" ? entry : entry[0]);

/** ["exists", ["?m"], goal] holds when the goal holds for some value of each variable it lists, which are its own. In a rule's head it says the head holds for values nobody has given, which the rule invents. In a fact it states the rows of the goal with those values unknown. */
export const evaluateExists = (
  [_, names, goal]: typeof ExistsFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    const varNames = names.map(existsBinderName);
    const wrong = varNames.find(
      (name) => !isLogicVariableName(name) || name.startsWith("?_")
    );
    if (wrong !== undefined || new Set(varNames).size !== varNames.length) {
      return yield* logicError(
        ownedVarShapeMsg("exists", true, JSON.stringify(names))
      );
    }
    const guards = yield* evaluateExistsGuards(names, part);
    const value = yield* goalOrBoolean("exists", goal, part);
    const own = varNames.map((name) => name.slice(1));
    if (typeof value === "boolean") {
      if (!value || guards.length === 0) {
        return value;
      }
      const guardGoal =
        guards.length === 1 ? guards[0] : new LogicForm("and", guards);
      return new LogicForm("exists", [own, guardGoal]);
    }
    const combined = combineExistsBody(guards, value);
    const missing = own.find((name) => !combined.variables.includes(name));
    if (missing !== undefined) {
      return yield* notMentioned("exists", `?${missing}`, value);
    }
    return new LogicForm("exists", [own, combined]);
  });

const combineForallBody = (guards: readonly LogicForm[], value: Goal): Goal => {
  if (guards.length === 0) {
    return value;
  }
  const guardGoal =
    guards.length === 1
      ? (guards[0] as LogicForm)
      : new LogicForm("and", guards);
  if (isForm(value, "implies")) {
    const [premise, conclusion] = value.parts;
    if (premise === true) {
      return new LogicForm("implies", [guardGoal, conclusion]);
    }
    const mergedPremise = isForm(premise, "and")
      ? new LogicForm("and", [...guards, ...premise.parts])
      : new LogicForm("and", [...guards, premise]);
    return new LogicForm("implies", [mergedPremise, conclusion]);
  }
  return new LogicForm("implies", [guardGoal, value]);
};

/** ["forall", ["?x"], goal] or ["forall", [["?x", schema]], goal] holds when the goal holds for every value of each variable it lists, which are its own. Typed binders add their schema guards to the implication antecedent so `proof/prove` verifies antecedent satisfiability directly. */
export const evaluateForall = (
  [_, names, goal]: typeof ForallFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    const varNames = names.map(existsBinderName);
    const wrong = varNames.find(
      (name) => !isLogicVariableName(name) || name.startsWith("?_")
    );
    if (wrong !== undefined || new Set(varNames).size !== varNames.length) {
      return yield* logicError(
        ownedVarShapeMsg("forall", true, JSON.stringify(names))
      );
    }
    const guards = yield* evaluateExistsGuards(names, part);
    const value = yield* goalOrBoolean("forall", goal, part);
    const own = varNames.map((name) => name.slice(1));
    if (typeof value === "boolean" && guards.length === 0) {
      return value;
    }
    const combined = combineForallBody(guards, value);
    const missing = own.find(
      (name) =>
        !(combined instanceof LogicValue && combined.variables.includes(name))
    );
    if (missing !== undefined) {
      return yield* notMentioned("forall", `?${missing}`, value);
    }
    return new LogicForm("forall", [own, combined]);
  });

/** ["some", "?m", goal] is the unknown value that ?m stands for in what the goal describes: the value a rule invents for ?m when its head says ["exists", ["?m"], goal]. Every other variable of the goal that a rule or query around it does not bind is its own too. */
export const evaluateSome = (
  [_, name, goal]: typeof SomeFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    if (!isLogicVariableName(name) || name.startsWith("?_")) {
      return yield* logicError(
        ownedVarShapeMsg("some", false, JSON.stringify(name))
      );
    }
    const value = yield* part(goal);
    const variable = name.slice(1);
    if (!termVariables(value).includes(variable)) {
      return yield* notMentioned("some", name, value);
    }
    if (yield* isWriting) {
      if (callsOf(value) === undefined) {
        return yield* notDescribed("some", value);
      }
      return new LogicForm("some", [new LogicVariable(variable), value]);
    }
    return yield* plainValue(
      new LogicForm("some", [
        new LogicVariable(variable),
        yield* described("some", value),
      ])
    );
  });

/** The parts of an invariant form, checked as the form checks them: its goal, then its options. */
const invariantOf = (goal: LionExpressionType, options: unknown, part: Part) =>
  Effect.gen(function* () {
    const goalValue = yield* writing(part(goal));
    const query = yield* compileQuery(goalValue);
    const assert = yield* parseInvariantOptions(options);
    return { assert, goalValue, query };
  });

export const evaluateInvariant = (
  [_, goal, options]: typeof InvariantFormSchema.Type,
  part: Part = evaluate
) =>
  Effect.gen(function* () {
    const { meter } = yield* LionEnvironmentService;
    if (meter !== undefined) {
      yield* meter.requirePermission("mutate-invariant");
    }
    const { assert, goalValue, query } = yield* invariantOf(
      goal,
      options,
      part
    );
    yield* mutateDatabase((db) =>
      addInvariant(db, { assert, goal: goalValue, query })
    );
    return ["invariant", render(goalValue), { assert }];
  });

export const evaluateWhy = (
  [_, fact]: typeof WhyFormSchema.Type,
  part: Part = evaluate,
  scope?: Scope
) =>
  Effect.gen(function* () {
    if (yield* isWriting) {
      const isTaken = isHeld(scope ?? (yield* LionEnvironmentService));
      if (isTaken(fact)) {
        return yield* notCalls("why", fact);
      }
      const value = yield* writing(part(fact));
      if (!(value instanceof Atom)) {
        return yield* notCalls("why", value);
      }
      return new LogicForm("why", [value]);
    }
    const [atom] = yield* atoms("why", [fact], part, scope);
    return yield* answer(new LogicForm("why", [atom as Atom]));
  });

/** What `not`, `and`, and `or` give a value that is no goal or boolean. */
const notGoal = (form: string, value: unknown) =>
  new Pending(expects(form, "goals or booleans", value));

const goalOrBoolean = (
  form: string,
  expression: LionExpressionType,
  part: Part
) =>
  Effect.flatMap(part(expression), (value) =>
    isGoal(value)
      ? Effect.succeed(value)
      : expects(form, "goals or booleans", value)
  );

const unaryGoal =
  (form: "not" | "was") =>
  (
    [_, goal]: typeof NotFormSchema.Type | typeof WasFormSchema.Type,
    scope: Scope | undefined
  ): Compiled => {
    const value = compile(goal, scope);
    const wrap = (made: unknown) => {
      if (!isGoal(made)) {
        return notGoal(form, made);
      }
      if (typeof made === "boolean") {
        return form === "not" ? !made : made;
      }
      return new LogicForm(form, [made]);
    };
    return (environment, depth) =>
      andThen(value(environment, depth), depth, wrap);
  };

/** `and` and `or` read their arguments in order. On booleans they stop at the first one that decides the result, false for `and` and true for `or`, as in Scheme. Once an argument is a goal, they combine goals. */
const connective =
  (form: "and" | "or") =>
  (
    [_, ...items]: typeof AndFormSchema.Type | typeof OrFormSchema.Type,
    scope: Scope | undefined
  ): Compiled => {
    const decides = form === "or";
    const nodes = compileAll(items, scope);
    const from = (
      at: number,
      goals: readonly Goal[],
      environment: Environment,
      depth: number
    ): unknown => {
      if (at === nodes.length) {
        return goals.length === 0 ? !decides : new LogicForm(form, goals);
      }
      return andThen(
        (nodes[at] as Compiled)(environment, depth),
        depth,
        (value, now) => {
          if (!isGoal(value)) {
            return notGoal(form, value);
          }
          if (value === decides && goals.length === 0) {
            return decides;
          }
          const kept = value === !decides ? goals : [...goals, value];
          return from(at + 1, kept, environment, now);
        }
      );
    };
    return (environment, depth) => from(0, [], environment, depth);
  };

/** The values of the operands of a form that binds or tests, or a goal of the form when it is one: see `known`. */
const binding = (
  form: "=" | "in",
  operands: readonly unknown[],
  test: (values: readonly unknown[]) => unknown
): unknown => {
  if (!operands.some((operand) => operand instanceof LogicValue)) {
    return test(operands);
  }
  return new Pending(
    Effect.flatMap(known(operands), (values) =>
      values === undefined
        ? Effect.succeed(new LogicForm(form, operands))
        : toEffect(test(values))
    )
  );
};

const binaryBinding = (
  form: "=" | "in",
  parts: readonly LionExpressionType[],
  scope: Scope | undefined,
  test: (values: readonly unknown[]) => unknown
): Compiled => {
  const operands = compileAll(parts, scope);
  return (environment, depth) =>
    andThen(runAll(operands, environment, depth), depth, (made) =>
      binding(form, made as readonly unknown[], test)
    );
};

/** Unifies two terms; without logic variables it is plain equality. */
export const compileUnify = (
  [_, left, right]: typeof UnifyFormSchema.Type,
  scope: Scope | undefined
): Compiled =>
  binaryBinding("=", [left, right], scope, ([a, b]) => sameValue(a, b));

/** Tests disequality of two terms; without logic variables it is plain !sameValue, and with logic variables it desugars to not(=(left, right)). */
export const compileNotEqual = (
  [_, left, right]: typeof NotEqualFormSchema.Type,
  scope: Scope | undefined
): Compiled => compileNot(["not", ["=", left, right]], scope);

/** ["in", element, list] binds the element to each item of the list, or tests that it is one. Without logic variables it is plain membership. */
export const compileIn = (
  [_, element, list]: typeof InFormSchema.Type,
  scope: Scope | undefined
): Compiled =>
  binaryBinding("in", [element, list], scope, ([elementValue, listValue]) =>
    Array.isArray(listValue)
      ? listValue.some((item) => sameValue(item, elementValue))
      : new Pending(logicError(notList(list, listValue)))
  );

/** ["snapshot"] returns a Lion program that rebuilds the current database. Strings bound in the environment are quoted so they load as strings. */
export const evaluateSnapshot = () =>
  Effect.gen(function* () {
    const names = boundNames(yield* LionEnvironmentService);
    return yield* saveDatabase(yield* database, {
      isBound: (name) => names.has(name),
    });
  });

const VARIABLE_NAME = /^[A-Za-z][\w-]*$/;

const isIdentifier = Schema.is(ValidIdentifierSchema);

/** Negates a goal, or a boolean outside of logic. */
export const compileNot = unaryGoal("not");

/** Reads a goal in the state before a change (TLA+ two-state action invariant). */
export const compileWas = unaryGoal("was");

/** Material implication: on booleans short-circuits `false` to `true`, and otherwise builds a structured `implies` goal separating premise from conclusion. */
export const compileImplies = (
  [_, premise, conclusion]: typeof ImpliesFormSchema.Type,
  scope: Scope | undefined
): Compiled => {
  const premiseNode = compile(premise, scope);
  const conclusionNode = compile(conclusion, scope);
  return (environment, depth) =>
    andThen(premiseNode(environment, depth), depth, (prem, now) => {
      if (!isGoal(prem)) {
        return notGoal("implies", prem);
      }
      if (prem === false) {
        return true;
      }
      return andThen(conclusionNode(environment, now), now, (concl) => {
        if (!isGoal(concl)) {
          return notGoal("implies", concl);
        }
        if (typeof prem === "boolean" && typeof concl === "boolean") {
          return concl;
        }
        return new LogicForm("implies", [prem, concl]);
      });
    });
};

export const compileAnd = connective("and");

export const compileOr = connective("or");
