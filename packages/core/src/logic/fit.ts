/**
 * Runtime and symbolic Lion schema conformance checker (`schema/fits?`) for primitives, records, arrays, tuples, unions, and refinements.
 */

import { Effect, Option } from "effect";
import {
  atLeast,
  type Count,
  logicError,
  takes,
  UnboundNameError,
  WaitingError,
} from "@/errors/evaluation";
import { answer, known } from "@/evaluation/asking";
import { boundNames } from "@/evaluation/environment";
import { apply, call } from "@/evaluation/special-forms/function";
import { lambdaOf, suspendArguments } from "@/evaluation/special-forms/lambda";
import type { Vars } from "@/logic/model";
import { notRecord, schemaBeingDeclaredMsg } from "@/logic/reasons";
import {
  answerKey,
  buildOf,
  builtBy,
  compareValues,
  DeferredCall,
  expression,
  isArgumentsOnly,
  isForm,
  isListTerm,
  isPlainObject,
  isQuestion,
  type LionFunction,
  LogicForm,
  LogicValue,
  LogicVariable,
  lambdaInfo,
  logicFunction,
  memoWeak,
  nameFunctions,
  nameOf,
  patternParts,
  readsOnlyArguments,
  recordKeys,
  registerSchema,
  relationOf,
  render,
  ScalarsetAtom,
  type SchemaInfo,
  sameValue,
  scalarsetSpec,
  schemaBuilder,
  schemaOf,
  show,
  throughNames,
  valueChildren,
} from "@/logic/terms";
import { type Checking, LionCheckingService } from "@/services/checking";
import { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluateResult, EvaluationError } from "@/types/evaluation";

export interface Problem {
  readonly expected?: unknown;
  readonly found?: unknown;
  readonly path: Path;
}

interface Check {
  /**
   * True when the two sides must be equal, as for "=": a record matches a
   * record with the same keys, and a function is a value like any other.
   */
  readonly equal: boolean;
  /**
   * The named schemas being checked against this very value. A schema that
   * comes back to itself without moving into the value meets what it
   * assumes of that value, which is first that it does not fit, so a schema
   * defined by itself alone fits nothing, as a rule that derives a row only
   * from that row derives nothing.
   */
  readonly open: ReadonlySet<SchemaInfo>;
  readonly out: Problem[];
  readonly path: Path;
  /**
   * The value of a term for an answer, where a rule or query runs the
   * check. Without it, in plain code, no variable is left to bind.
   */
  readonly term?: (
    term: LogicValue,
    vars: Vars
  ) => Effect.Effect<unknown, WaitingError | Error, never>;
  /**
   * Writes a schema as the expression that makes it, for a problem to show.
   * Undefined when only the answers matter, and no problem is kept.
   */
  readonly write: ((schema: unknown) => unknown) | undefined;
}

export type Path = readonly (number | string)[];

type Step = number | string;

type Fitting = Effect.Effect<readonly Vars[], WaitingError | Error, never>;

type CheckBuilt = (
  parts: readonly unknown[],
  value: unknown,
  at: Check,
  schema: unknown,
  vars: Vars
) => Fitting;

/** Says the value does not fit, and keeps the problem at the place being checked, or one `step` further in, when problems are kept. A part with the wrong value shows the schema and the value; a part that is missing shows only the schema, and a part that should not be there shows only the value. */
const fail = (
  { out, path, write }: Check,
  { schema, value }: { readonly schema?: unknown; readonly value?: unknown },
  step?: Step
) => {
  if (write !== undefined) {
    out.push({
      path: step === undefined ? path : [...path, step],
      ...(schema === undefined ? {} : { expected: write(schema) }),
      ...(value === undefined ? {} : { found: render(value) }),
    });
  }
  return NONE;
};

/** One step further into the value. */
const inside = (at: Check, step: Step): Check => ({
  ...at,
  open: NOT_OPEN,
  path: at.write === undefined ? at.path : [...at.path, step],
});

/** Fits each part in turn, under every answer of the parts before it. When problems are kept, a part that does not fit does not stop the parts after it from being checked, so every problem is found. */
const every = <P>(
  parts: Iterable<P>,
  at: Check,
  vars: Vars,
  check: (part: P, vars: Vars) => Fitting
): Fitting =>
  Effect.gen(function* () {
    let answers: readonly Vars[] = [vars];
    let fits = true;
    for (const part of parts) {
      const next: Vars[] = [];
      for (const answered of answers) {
        next.push(...(yield* check(part, answered)));
      }
      if (next.length > 0) {
        answers = next;
      } else if (at.write === undefined) {
        return NONE;
      } else {
        fits = false;
      }
    }
    return fits ? answers : NONE;
  });

/** A predicate that fails on the value, or answers anything but true, is not fit. One that cannot answer yet, because it asks while a rule is being written, makes whatever checks the value wait. And one that names something nothing is bound to is not a predicate at all: that fails the check, since no value could fit a misspelled function. Where a rule or query runs the check, what the predicate answers may still wait for one of its variables, as the answer of a function made by `func/partial` from a variable does. It is then worked out for the answer the check runs under. */
const holds = (
  predicate: LionFunction,
  value: unknown,
  { term }: Check,
  vars: Vars
) =>
  (term === undefined
    ? call(predicate, value)
    : Effect.flatMap(apply(predicate, [value]), (result) =>
        result instanceof LogicValue
          ? term(result, vars)
          : Effect.succeed(result)
      )
  ).pipe(
    Effect.flatMap((result) =>
      result instanceof LogicValue
        ? Effect.fail(new WaitingError({ value: result }))
        : Effect.succeed(result === true)
    ),
    Effect.catchIf(
      (error) =>
        !(error instanceof WaitingError || error instanceof UnboundNameError),
      () => Effect.succeed(false)
    )
  ) as Effect.Effect<boolean, WaitingError | UnboundNameError, never>;

/** The schemas a schema is built from, when `by` builds it: for a schema that is built, also under a name, and for a call that waits to build one. */
const partsOf = (schema: unknown, by: LionFunction) => {
  if (schema instanceof DeferredCall) {
    return schema.fn === by ? schema.args : undefined;
  }
  const built = buildOf(throughNames(schema));
  return built?.by === by ? built.args : undefined;
};

/** The keys and the schemas of a record of schemas: a record, a schema that names one, or a record that waits. Undefined for anything else. */
const recordOf = (schema: unknown) => {
  if (schema instanceof DeferredCall) {
    const keys = recordKeys(schema.fn);
    return keys === undefined ? undefined : { keys, parts: schema.args };
  }
  const record = throughNames(schema);
  return isPlainObject(record)
    ? { keys: Object.keys(record), parts: Object.values(record) }
    : undefined;
};

/** Checks what a record or list leaves over against the schema of its rest. A part of the rest that does not fit is shown where it stands in the value, `shift` steps further on for a list, and the rest as a whole that does not fit is the whole value not fitting the schema `whole`. */
const checkRest = (
  rest: unknown,
  left: unknown,
  at: Check,
  vars: Vars,
  whole: { readonly schema: unknown; readonly value: unknown },
  shift = 0
): Fitting => {
  if (at.write === undefined) {
    return check(rest, left, { ...at, open: NOT_OPEN }, vars);
  }
  const out: Problem[] = [];
  return Effect.map(
    check(rest, left, { ...at, open: NOT_OPEN, out }, vars),
    (answers) => {
      let shown = false;
      for (const problem of out) {
        const [step, ...more] = problem.path.slice(at.path.length);
        if (step === undefined) {
          if (!shown) {
            fail(at, whole);
            shown = true;
          }
        } else {
          at.out.push({
            ...problem,
            path: [
              ...at.path,
              typeof step === "number" ? step + shift : step,
              ...more,
            ],
          });
        }
      }
      return answers;
    }
  );
};

/** Fits the parts a record or list names under every answer, then what it leaves over against the schema of its rest. Where problems are kept, the rest is checked once, so each of its problems is shown once. */
const andRest = (
  named: Fitting,
  differs: boolean,
  rest: unknown,
  left: unknown,
  at: Check,
  vars: Vars,
  whole: { readonly schema: unknown; readonly value: unknown },
  shift = 0
): Fitting =>
  Effect.gen(function* () {
    const answers = yield* named;
    if (rest === ANYTHING_LEFT) {
      return differs ? NONE : answers;
    }
    let under = answers;
    if (at.write !== undefined) {
      under = answers.length > 0 ? answers.slice(0, 1) : [vars];
    }
    const found: Vars[] = [];
    for (const answered of under) {
      found.push(...(yield* checkRest(rest, left, at, answered, whole, shift)));
    }
    if (differs || answers.length === 0 || found.length === 0) {
      return NONE;
    }
    return at.write === undefined ? found : answers;
  });

/** A record fits a record of schemas that names some of its keys, with values that fit, when the record of its other keys fits the schema of the rest: `{}` for a record of schemas on its own, so it has no other keys, and what `schema/open` was given. A key whose schema is optional can be left out, and a key the schema names never belongs to the rest. */
const checkRecord = (
  schema: unknown,
  value: unknown,
  at: Check,
  vars: Vars,
  rest: unknown = NOTHING_LEFT,
  whole: unknown = schema
): Fitting => {
  const record = recordOf(schema);
  if (record === undefined || !isPlainObject(value)) {
    return Effect.succeed(fail(at, { schema, value }));
  }
  const { keys, parts } = record;
  const present: (readonly [string, unknown])[] = [];
  let differs = false;
  for (const [index, key] of keys.entries()) {
    const part = parts[index];
    const optional = at.equal ? undefined : partsOf(part, builders.optional);
    if (Object.hasOwn(value, key)) {
      present.push([key, optional === undefined ? part : optional[0]]);
    } else if (optional === undefined) {
      fail(at, { schema: part }, key);
      differs = true;
    }
  }
  const others = Object.keys(value).filter((key) => !keys.includes(key));
  if (rest === NOTHING_LEFT) {
    for (const key of others) {
      fail(at, { value: value[key] }, key);
      differs = true;
    }
  }
  if (differs && at.write === undefined) {
    return Effect.succeed(NONE);
  }
  const named = every(present, at, vars, ([key, part], answered) =>
    check(part, value[key], inside(at, key), answered)
  );
  return rest === NOTHING_LEFT
    ? Effect.map(named, (answers) => (differs ? NONE : answers))
    : andRest(
        named,
        differs,
        rest,
        Object.fromEntries(others.map((key) => [key, value[key]])),
        at,
        vars,
        { schema: whole, value }
      );
};

/** A list fits a list of schemas item by item, when the list of the items after them fits the schema of the rest: `[]` for a list of schemas on its own, so the two have the same length, and what `schema/open` was given. */
const checkList = (
  parts: readonly unknown[],
  schema: unknown,
  value: unknown,
  at: Check,
  vars: Vars,
  rest: unknown = NOTHING_LEFT
): Fitting => {
  if (
    !Array.isArray(value) ||
    value.length < parts.length ||
    (rest === NOTHING_LEFT && value.length > parts.length)
  ) {
    return Effect.succeed(fail(at, { schema, value }));
  }
  const named = every(
    value.slice(0, parts.length).entries(),
    at,
    vars,
    ([index, item], answered) =>
      check(parts[index], item, inside(at, index), answered)
  );
  return rest === NOTHING_LEFT
    ? named
    : andRest(
        named,
        false,
        rest,
        value.slice(parts.length),
        at,
        vars,
        { schema, value },
        parts.length
      );
};

/** Whether a schema, through the names in it, holds a predicate that runs Lion code, such as a lambda or a relation, and so can ask about a schema again while a value is checked. Data, what the `schema` functions build, and library functions that read only their arguments ask nothing. */
const asks = (schema: unknown, seen: Set<SchemaInfo>): boolean => {
  if (schema instanceof LogicValue) {
    return true;
  }
  if (typeof schema === "function") {
    const named = schemaOf(schema);
    if (named !== undefined) {
      if (seen.has(named)) {
        return false;
      }
      seen.add(named);
      return asks(named.shape, seen);
    }
    const built = buildOf(schema);
    return built === undefined
      ? !isArgumentsOnly(schema)
      : built.args.some((part) => asks(part, seen));
  }
  return valueChildren(schema)?.some((part) => asks(part, seen)) ?? false;
};

/** How large a value is: one for each value in it, and one for each character of a string. A part of a value, such as a list's tail or a record's value, is smaller than the value, so a schema that asks about itself only about smaller values asks a finite number of times. */
const sizeOf = (value: unknown): number => {
  if (typeof value === "string") {
    return 1 + value.length;
  }
  return valueChildren(value) === undefined
    ? 1
    : containerSize(value as object);
};

/** Checks a value against the shape of a named schema that can ask about a schema again, as the schemas being checked. Until the shape is checked, asking about it again for the same value answers that the value does not fit. When the shape answers that it fits, that disagrees, and the shape is checked again assuming that it fits. If that disagrees too, whether the value fits has no answer. And if the schema was asked about a value that is no smaller, the check may never end, so it is refused. */
const settle = (
  named: SchemaInfo,
  value: unknown,
  at: Check,
  vars: Vars,
  checking: ReadonlyMap<SchemaInfo, Checking>
): Fitting =>
  Effect.gen(function* () {
    const entry: Checking = {
      assumed: false,
      refused: undefined,
      used: false,
      value,
    };
    const shape = check(
      named.shape,
      value,
      { ...at, open: new Set([...at.open, named]) },
      vars
    ).pipe(
      Effect.provideService(
        LionCheckingService,
        new Map(checking).set(named, entry)
      )
    );
    const kept = at.out.length;
    let answers = yield* shape;
    if (entry.refused === undefined && entry.used && answers.length > 0) {
      entry.assumed = true;
      entry.used = false;
      at.out.splice(kept);
      answers = yield* shape;
      if (entry.refused === undefined && answers.length === 0) {
        return yield* logicError(
          `Whether ${show(value)} fits "${named.name}" has no answer: checking it asks the same question again, and the value would fit exactly when it does not.`
        );
      }
    }
    if (entry.refused !== undefined) {
      return yield* logicError(
        `Schema "${named.name}" asks whether ${show(entry.refused.value)} fits it while checking ${show(value)}. A schema may ask about itself again only about a smaller value, so that its check ends.`
      );
    }
    return answers;
  });

/** A value against a named schema. A schema that asks about itself again, through its shape or a predicate in it, meets the check under way: about the same value it gets what that check assumes, about a smaller value it is checked as any schema is, and about any other value it is refused. */
const checkNamed = (
  schema: LionFunction,
  named: SchemaInfo,
  value: unknown,
  at: Check,
  vars: Vars
): Fitting => {
  const again = at.open.has(named);
  if (!asksBack(named)) {
    return again
      ? Effect.succeed(fail(at, { schema, value }))
      : check(
          named.shape,
          value,
          { ...at, open: new Set([...at.open, named]) },
          vars
        );
  }
  return Effect.flatMap(Effect.serviceOption(LionCheckingService), (found) => {
    const checking = Option.getOrElse(found, () => NOT_CHECKING);
    const earlier = checking.get(named);
    if (
      earlier === undefined ||
      (!again && sizeOf(value) < sizeOf(earlier.value))
    ) {
      return settle(named, value, at, vars, checking);
    }
    if (again || sameValue(value, earlier.value)) {
      earlier.used = true;
      return Effect.succeed(
        earlier.assumed ? [vars] : fail(at, { schema, value })
      );
    }
    earlier.refused ??= { value };
    return Effect.succeed(fail(at, { schema, value }));
  });
};

/** A function is a predicate: a named schema, a built one, or any other. */
const checkFunction = (
  schema: LionFunction,
  value: unknown,
  at: Check,
  vars: Vars
): Fitting => {
  const named = schemaOf(schema);
  if (named !== undefined) {
    if (named.definition === undefined) {
      return logicError(schemaBeingDeclaredMsg(named.name, true));
    }
    return checkNamed(schema, named, value, at, vars);
  }
  const built = buildOf(schema);
  const checkBuilt = built === undefined ? undefined : BUILT.get(built.by);
  if (built !== undefined && checkBuilt !== undefined) {
    return checkBuilt(built.args, value, at, schema, vars);
  }
  const relation = relationOf(schema);
  if (relation !== undefined && relation.columns.length !== 1) {
    return logicError(
      `"${relation.name}" has ${relation.columns.length} columns, so it cannot be the schema of one value: a relation is a schema when it has one column. To mean the string, write ["quote", "${relation.name}"].`
    );
  }
  return Effect.map(holds(schema, value, at, vars), (fit) =>
    fit ? [vars] : fail(at, { schema, value })
  );
};

/** A logic value in a schema. A variable is its value once it is bound, and until then any value fits it and binds it. A record or list that waits fits part by part, and so does what a `schema` function waits to build. Anything else is a value once its variables are bound: a call that waits runs, and a goal is asked. */
const checkTerm = (
  term: LogicValue,
  value: unknown,
  at: Check,
  vars: Vars
): Fitting => {
  if (term instanceof LogicVariable) {
    if (vars.has(term.name)) {
      return check(vars.get(term.name), value, at, vars);
    }
    return Effect.succeed([
      term.anonymous ? vars : new Map(vars).set(term.name, value),
    ]);
  }
  if (term instanceof DeferredCall) {
    if (recordKeys(term.fn) !== undefined) {
      return checkRecord(term, value, at, vars);
    }
    if (isListTerm(term)) {
      return checkList(term.args, term, value, at, vars);
    }
    const checkBuilt =
      patternParts(term, !at.equal) === undefined
        ? undefined
        : BUILT.get(term.fn as object);
    if (checkBuilt !== undefined) {
      return checkBuilt(term.args, value, at, term, vars);
    }
  }
  let valued: Effect.Effect<unknown, WaitingError | Error, never>;
  if (at.term === undefined) {
    valued = isQuestion(term)
      ? (answer(term) as Effect.Effect<unknown, WaitingError, never>)
      : Effect.fail(new WaitingError({ value: term }));
  } else {
    valued = at.term(term, vars);
  }
  return Effect.flatMap(valued, (schema) =>
    schema instanceof LogicValue
      ? Effect.fail(new WaitingError({ value: schema }))
      : check(schema, value, at, vars)
  );
};

/** The answers under which the value fits the schema. */
const check = (
  schema: unknown,
  value: unknown,
  at: Check,
  vars: Vars
): Fitting => {
  if (schema instanceof LogicValue) {
    return checkTerm(schema, value, at, vars);
  }
  if (!at.equal) {
    if (typeof schema === "function") {
      return checkFunction(schema as LionFunction, value, at, vars);
    }
    if (isPlainObject(schema)) {
      return checkRecord(schema, value, at, vars);
    }
    if (Array.isArray(schema)) {
      return checkList(schema, schema, value, at, vars);
    }
  }
  return Effect.succeed(
    sameValue(schema, value) ? [vars] : fail(at, { schema, value })
  );
};

const byPath = (a: Problem, b: Problem) =>
  compareValues(a.path, b.path) || compareValues(a, b);

const plain = (out: Problem[], write: Check["write"]): Check => ({
  equal: false,
  open: NOT_OPEN,
  out,
  path: [],
  write,
});

/** Every place where a value does not fit a schema, in the order of their paths; none when the value fits. */
export const problemsOf = (schema: unknown, value: unknown) =>
  Effect.flatMap(writer, (write) => {
    const out: Problem[] = [];
    return Effect.map(check(schema, value, plain(out, write), NO_VARS), () =>
      out.sort(byPath)
    );
  }) as EvaluateResult;

/** Whether a value fits a schema. */
export const fits = (schema: unknown, value: unknown) =>
  Effect.map(
    Effect.suspend(() => check(schema, value, plain([], undefined), NO_VARS)),
    (answers) => answers.length > 0
  ) as EvaluateResult;

/** The answers under which a value matches a pattern, for a rule or query: each is `vars` with the variables the match bound. `equal` asks for the two to be the same value, as "=" does, and otherwise the pattern is a schema. `term` gives the value of a term for an answer. */
export const matching = (
  pattern: unknown,
  value: unknown,
  vars: Vars,
  how: Pick<Check, "equal" | "term">
) => check(pattern, value, { ...plain([], undefined), ...how }, vars);

const text = (value: unknown) => JSON.stringify(value) ?? "nothing";

const describe = ({ expected, found, path }: Problem) => {
  const where = path.length === 0 ? "it" : JSON.stringify(path.join("."));
  if (expected === undefined) {
    return `${where} is ${text(found)}, where nothing is expected`;
  }
  return found === undefined
    ? `${where} must fit ${text(expected)} but is missing`
    : `${where} must fit ${text(expected)} but is ${text(found)}`;
};

/** Says that a value does not fit a schema, and where; undefined when the value fits. */
export const misfit = (schema: unknown, value: unknown) =>
  Effect.gen(function* () {
    const found = (yield* problemsOf(schema, value)) as Problem[];
    const [first] = found;
    if (first === undefined) {
      return undefined;
    }
    const written = text((yield* writer)(schema));
    const summary = `${show(value)} does not fit ${written}`;
    if (
      found.length === 1 &&
      first.path.length === 0 &&
      text(first.expected) === written
    ) {
      return `${summary}.`;
    }
    const more =
      found.length > MAX_SHOWN ? `; and ${found.length - MAX_SHOWN} more` : "";
    return `${summary}: ${(found.slice(0, MAX_SHOWN).map(describe)).join("; ")}${more}.`;
  });

/** A schema as a function: called with the one value to check. */
const checker = () => {
  const schema: LionFunction = takes(
    1,
    (value: unknown) => fits(schema, value),
    SCHEMA_ARGUMENT
  );
  return schema;
};

/** A schema with a name. Until it is declared it has no shape, so its own shape can hold it. */
export const makeSchema = (name: string) =>
  registerSchema(checker(), {
    definition: undefined,
    group: [name],
    name,
    shape: undefined,
    strings: new Set(),
  });

/** A function of the `schema` module that builds a schema from others, with how many it takes and how a value is checked against what it builds. What it builds is a predicate like any other, and remembers what it was built from, so a misfit can say where it is and a snapshot can write the schema. */
const builder = (
  name: string,
  count: Count,
  checkBuilt: CheckBuilt,
  {
    ofPattern = false,
    pattern = true,
    refuses,
    what = "a schema",
  }: {
    /** True when it looks at what its first schema is made of. */
    readonly ofPattern?: boolean;
    /** True when arguments are sub-schemas that can hold pattern variables. */
    readonly pattern?: boolean;
    readonly refuses?: (parts: readonly unknown[]) => string | undefined;
    readonly what?: string;
  } = {}
) => {
  const rawBuild: LionFunction = takes(
    count,
    (...parts: unknown[]) => {
      const wrong = refuses?.(parts);
      return wrong === undefined
        ? Effect.succeed(builtBy(checker(), build, parts))
        : logicError(`${name} ${wrong}.`);
    },
    what
  );
  const build: LionFunction = pattern
    ? schemaBuilder(rawBuild, ofPattern)
    : rawBuild;
  BUILT.set(build, checkBuilt);
  nameFunctions({ [name]: build });
  readsOnlyArguments({ build });
  return build;
};

/** The schemas of a list of schemas: a list, a schema that names one, or a list that waits. Undefined for anything else. */
const listOf = (schema: unknown): readonly unknown[] | undefined => {
  if (isListTerm(schema)) {
    return (schema as DeferredCall).args;
  }
  const list = throughNames(schema);
  return Array.isArray(list) ? list : undefined;
};

const checkEntries = (
  entries: Iterable<readonly [Step, unknown]>,
  item: unknown,
  at: Check,
  vars: Vars
): Fitting =>
  every(entries, at, vars, ([step, part], answered) =>
    check(item, part, inside(at, step), answered)
  );

/** A function of the `schema` module that checks a value against a schema. */
export const checking = <B, E, R>(
  check: (value: unknown, schema: unknown) => Effect.Effect<B, E, R>
) => takes(2, check, "value, schema");

const schemaSpecProblem = (subject: string, detail: string): string =>
  `invalid schema spec (${subject}): ${detail}`;

const refuseScalarset = (parts: readonly unknown[]): string | undefined => {
  const hasName = parts.length === 2;
  const domain = hasName ? parts[0] : "scalar";
  const size = hasName ? parts[1] : parts[0];
  if (typeof domain !== "string" || domain.length === 0) {
    return schemaSpecProblem("domain", show(domain));
  }
  if (
    typeof size !== "number" ||
    !Number.isInteger(size) ||
    size < 0 ||
    size > 100_000
  ) {
    return schemaSpecProblem("size", show(size));
  }
  return undefined;
};

const returnsSchemaExpr = (expr: unknown): boolean => {
  if (isPlainObject(expr)) {
    return true;
  }
  if (typeof expr === "string") {
    return (
      expr.startsWith("schema/") ||
      (expr.startsWith("value/") && expr.endsWith("?"))
    );
  }
  if (!Array.isArray(expr)) {
    return false;
  }
  const head = expr[0];
  if (head === "lambda") {
    return true;
  }
  return typeof head === "string" && head.startsWith("schema/");
};

/** True when `returnSchema` is a dependent codomain lambda mapping input arguments to a return schema. */
export const isDependentReturnLambda = (
  returnSchema: unknown,
  arity: number
): boolean => {
  const info = lambdaInfo(returnSchema);
  if (info === undefined) {
    return false;
  }
  if (typeof info.written === "string") {
    return false;
  }
  if (info.parameters.length !== arity) {
    return false;
  }
  return arity !== 1 || returnsSchemaExpr(info.body);
};

const refuseFn = (parts: readonly unknown[]): string | undefined =>
  Array.isArray(parts[0])
    ? undefined
    : schemaSpecProblem("params", show(parts[0]));

const refuseDependent = (parts: readonly unknown[]): string | undefined => {
  const field = parts[0];
  if (typeof field !== "string" || field.length === 0) {
    return schemaSpecProblem("field", show(field));
  }
  if (typeof parts[2] !== "function") {
    return schemaSpecProblem("rest", show(parts[2]));
  }
  return undefined;
};

const checkFnValue = (
  parts: readonly unknown[],
  value: unknown,
  at: Check,
  schema: unknown,
  vars: Vars
): Fitting => {
  if (typeof value !== "function") {
    return Effect.succeed(fail(at, { schema, value }));
  }
  const paramSchemas = parts[0] as readonly unknown[];
  const lam = lambdaOf(value);
  if (
    lam !== undefined &&
    !lam.rest &&
    lam.parameters.length !== paramSchemas.length
  ) {
    return Effect.succeed(fail(at, { schema, value }));
  }
  return Effect.succeed([vars]);
};

const checkDependentValue = (
  parts: readonly unknown[],
  value: unknown,
  at: Check,
  schema: unknown,
  vars: Vars
): Fitting =>
  Effect.gen(function* () {
    const field = parts[0] as string;
    const headSchema = parts[1];
    const tailFn = parts[2];
    if (!(isPlainObject(value) && Object.hasOwn(value, field))) {
      return fail(at, { schema, value });
    }
    const headVal = value[field];
    const headAnswers = yield* check(
      headSchema,
      headVal,
      inside(at, field),
      vars
    );
    if (headAnswers.length === 0) {
      return NONE;
    }
    const tailTerm = at.term;
    const tailSchema = yield* (
      tailTerm === undefined
        ? call(tailFn, headVal)
        : Effect.flatMap(apply(tailFn, [headVal]), (res) =>
            res instanceof LogicValue
              ? tailTerm(res, vars)
              : Effect.succeed(res)
          )
    ) as Effect.Effect<unknown, WaitingError | Error, never>;
    if (tailSchema instanceof LogicValue) {
      return yield* Effect.fail(new WaitingError({ value: tailSchema }));
    }
    const restEntries = Object.entries(value).filter(
      (entry) => entry[0] !== field
    );
    const restRecord = Object.fromEntries(restEntries);
    const found = new Map<string, Vars>();
    for (const answered of headAnswers) {
      const tailAnswers = yield* check(tailSchema, restRecord, at, answered);
      for (const t of tailAnswers) {
        found.set(answerKey(t), t);
      }
    }
    return [...found.values()];
  });

/** Wraps a function with dynamic `schema/fn` argument and (optionally dependent) return contract enforcement. */
export const wrapFnContract = (
  fn: unknown,
  schema: unknown,
  assertFn: unknown
): unknown => {
  const built = buildOf(schema);
  if (built === undefined || nameOf(built.by) !== "schema/fn") {
    return fn;
  }
  const paramSchemas = built.args[0] as readonly unknown[];
  const returnSchema = built.args[1];
  const depRet = isDependentReturnLambda(returnSchema, paramSchemas.length);
  return takes(paramSchemas.length, (...args: unknown[]) =>
    Effect.gen(function* () {
      const checkedArgs: unknown[] = [];
      for (const [i, pSchema] of paramSchemas.entries()) {
        checkedArgs.push(yield* call(assertFn, args[i], pSchema));
      }
      const out = yield* apply(fn, checkedArgs);
      const effRet = depRet
        ? yield* apply(returnSchema, checkedArgs)
        : returnSchema;
      return yield* call(assertFn, out, effRet);
    })
  );
};

/** True when `shape` mentions the inductive self-reference sentinel `name`. */
export const mentionsInductiveName = (
  shape: unknown,
  name: string
): boolean => {
  if (shape === name) {
    return true;
  }
  const built = buildOf(shape);
  if (built !== undefined) {
    return built.args.some((a) => mentionsInductiveName(a, name));
  }
  const children = valueChildren(shape);
  return (
    !(children === undefined) &&
    children.some((c) => mentionsInductiveName(c, name))
  );
};

const hasNegativeOccurrence = (shape: unknown, name: string): boolean => {
  const built = buildOf(shape);
  if (built !== undefined) {
    if (nameOf(built.by) === "schema/fn") {
      return (
        mentionsInductiveName(built.args[0], name) ||
        hasNegativeOccurrence(built.args[1], name)
      );
    }
    return built.args.some((a) => hasNegativeOccurrence(a, name));
  }
  const children = valueChildren(shape);
  return (
    !(children === undefined) &&
    children.some((c) => hasNegativeOccurrence(c, name))
  );
};

/** True when any constructor of a `schema/inductive` descriptor mentions its own `name`. */
export const isRecursiveInductive = (
  name: string,
  ctors: Record<string, unknown>
): boolean =>
  Object.values(ctors).some((fields) => mentionsInductiveName(fields, name));

const refuseInductive = (parts: readonly unknown[]): string | undefined => {
  const name = parts[0];
  const ctors = parts[1];
  if (typeof name !== "string" || name.length === 0) {
    return schemaSpecProblem("name", show(name));
  }
  if (!isPlainObject(ctors) || Object.keys(ctors).length === 0) {
    return schemaSpecProblem("ctors", show(ctors));
  }
  let hasBase = false;
  for (const [ctorName, fields] of Object.entries(ctors)) {
    if (!isPlainObject(fields)) {
      return schemaSpecProblem(ctorName, "field map");
    }
    if (hasNegativeOccurrence(fields, name)) {
      return schemaSpecProblem(ctorName, "strict positivity");
    }
    if (!mentionsInductiveName(fields, name)) {
      hasBase = true;
    }
  }
  if (!hasBase) {
    return schemaSpecProblem(name, "base constructor");
  }
  return undefined;
};

const substituteInductiveRef = (
  shape: unknown,
  name: string,
  selfSchema: unknown
): unknown => {
  if (shape === name) {
    return selfSchema;
  }
  const built = buildOf(shape);
  if (built !== undefined && mentionsInductiveName(built.args, name)) {
    return builtBy(
      checker(),
      built.by,
      built.args.map((a) => substituteInductiveRef(a, name, selfSchema))
    );
  }
  if (Array.isArray(shape)) {
    return shape.map((x) => substituteInductiveRef(x, name, selfSchema));
  }
  if (isPlainObject(shape)) {
    return Object.fromEntries(
      Object.entries(shape).map((entry) => [
        entry[0],
        substituteInductiveRef(entry[1], name, selfSchema),
      ])
    );
  }
  return shape;
};

const checkInductiveValue = (
  parts: readonly unknown[],
  value: unknown,
  at: Check,
  schema: unknown,
  vars: Vars
): Fitting => {
  const name = parts[0] as string;
  const ctors = parts[1] as Record<string, Record<string, unknown>>;
  if (!isPlainObject(value)) {
    return Effect.succeed(fail(at, { schema, value }));
  }
  const tag = value["tag"];
  if (typeof tag !== "string" || !Object.hasOwn(ctors, tag)) {
    return Effect.succeed(fail(at, { schema, value }));
  }
  const rawFields = ctors[tag];
  const expectedShape = {
    tag,
    ...(substituteInductiveRef(rawFields, name, schema) as Record<
      string,
      unknown
    >),
  };
  return checkRecord(expectedShape, value, at, vars, NOTHING_LEFT, schema);
};

const mapElimField = (
  fieldVal: unknown,
  fieldSchema: unknown,
  name: string,
  elimSelf: (
    v: unknown
  ) => Effect.Effect<unknown, EvaluationError, LionEnvironmentService>
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> => {
  if (fieldSchema === name) {
    return elimSelf(fieldVal);
  }
  const built = buildOf(fieldSchema);
  if (
    built !== undefined &&
    nameOf(built.by) === "schema/arrayOf" &&
    built.args[0] === name &&
    Array.isArray(fieldVal)
  ) {
    return Effect.forEach(fieldVal, elimSelf);
  }
  return Effect.succeed(fieldVal);
};

const validateElimHandlers = (
  name: string,
  ctors: Record<string, Record<string, unknown>>,
  handlers: unknown
): string | undefined => {
  if (!isPlainObject(handlers)) {
    return schemaSpecProblem("schema/elim", show(handlers));
  }
  const ctorNames = Object.keys(ctors);
  for (const c of ctorNames) {
    if (!Object.hasOwn(handlers, c)) {
      return schemaSpecProblem("missing handler", c);
    }
    if (typeof handlers[c] !== "function") {
      return schemaSpecProblem("handler function", c);
    }
  }
  for (const h of Object.keys(handlers)) {
    if (!Object.hasOwn(ctors, h)) {
      return schemaSpecProblem("unknown handler", h);
    }
  }
  return undefined;
};

const elimStep = (
  val: unknown,
  name: string,
  ctors: Record<string, Record<string, unknown>>,
  hMap: Record<string, unknown>
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const tag = (val as Record<string, unknown>)["tag"] as string;
    const fieldSchemas = ctors[tag];
    if (fieldSchemas === undefined) {
      return yield* logicError(schemaSpecProblem("unknown tag", tag));
    }
    const mapped: Record<string, unknown> = {};
    for (const [fName, fSchema] of Object.entries(fieldSchemas)) {
      mapped[fName] = yield* mapElimField(
        (val as Record<string, unknown>)[fName],
        fSchema,
        name,
        (sub: unknown) => elimStep(sub, name, ctors, hMap)
      );
    }
    return yield* call(hMap[tag], mapped);
  });

/** Constructs a total structural recursor (catamorphism with ι-reduction) over a `schema/inductive` descriptor. */
export const makeInductiveElim = (
  inductiveSchema: unknown,
  handlers: unknown
): Effect.Effect<unknown, EvaluationError> => {
  const built = buildOf(throughNames(inductiveSchema));
  if (built === undefined || nameOf(built.by) !== "schema/inductive") {
    return logicError(schemaSpecProblem("schema/elim", show(inductiveSchema)));
  }
  const name = built.args[0] as string;
  const ctors = built.args[1] as Record<string, Record<string, unknown>>;
  const err = validateElimHandlers(name, ctors, handlers);
  if (err !== undefined) {
    return logicError(err);
  }
  const hMap = handlers as Record<string, unknown>;
  const recursor = takes(
    1,
    (value: unknown) =>
      Effect.gen(function* () {
        const bad = yield* misfit(inductiveSchema, value);
        if (bad !== undefined) {
          return yield* logicError(bad);
        }
        return yield* elimStep(value, name, ctors, hMap);
      }),
    "inductive value"
  );
  return Effect.succeed(
    builtBy(recursor, elimValue, [inductiveSchema, handlers])
  );
};

/** The schema and the value that a goal checks, when the goal is a schema check: `schema/fits?`, or a call of a schema. */
export const checkOf = (goal: unknown) => {
  if (isForm(goal, "schema/fits?")) {
    const [value, schema] = goal.parts;
    return { schema, value };
  }
  if (!(goal instanceof DeferredCall)) {
    return undefined;
  }
  const built = buildOf(goal.fn);
  const isSchema =
    schemaOf(goal.fn) !== undefined || (built && BUILT.has(built.by));
  return isSchema && goal.args.length === 1
    ? { schema: goal.fn, value: goal.args[0] }
    : undefined;
};

/** Canonical summary when a value fails to fit a schema. */
export const doesNotFitMsg = (
  shownValue: string,
  writtenSchema: string
): string => `${shownValue} does not fit ${writtenSchema}`;

/** Canonical message when a schema shape queries the database during declaration. */
export const schemaShapeNoQuestionMsg = (
  name: string,
  shownQuestion: string
): string =>
  `The shape of schema "${name}" asks ${shownQuestion} while it is declared, so it would depend on the facts of the moment. Ask inside a lambda, or use the relation itself as a schema.`;

/** Canonical message when a schema shape waits for a logic variable at declaration time. */
export const schemaShapeKnownMsg = (name: string, shownShape: string): string =>
  `The shape of schema "${name}" must be known when it is declared, but ${shownShape} waits for a logic variable.`;

/** Canonical message when recursive schema inclusion cycles without descending. */
export const includesCycleMsg = (): string =>
  "recursive schemas cycled without descending into a sub-value";

/** Canonical message when recursive schema inclusion exceeds step budget. */
export const includesStepLimitMsg = (maxSteps: number): string =>
  `recursive schemas did not settle within ${maxSteps} steps`;

/** Canonical wrapper message when schema/includes? cannot decide inclusion. */
export const includesUndecidedMsg = (
  shownInner: string,
  shownOuter: string,
  detail: string
): string =>
  `schema/includes? cannot say whether every value ${shownInner} allows fits ${shownOuter}: ${detail}`;

/** Canonical message when a schema part has no value in inclusion checking. */
export const inclusionNoValueMsg = (shownPart: string): string =>
  `${shownPart} has no value here.`;

const NOT_OPEN: ReadonlySet<SchemaInfo> = new Set();

const NO_VARS: Vars = new Map();

const NONE: readonly Vars[] = [];

const BUILT = new WeakMap<object, CheckBuilt>();

/** What a record or a list leaves to the schema of its rest: nothing, which is what a record or list of schemas leaves on its own, or anything, which is what `schema/open` leaves with no schema for the rest. */
const NOTHING_LEFT: unknown = Symbol("nothing left");

const ANYTHING_LEFT: unknown = Symbol("anything left");

/** Whether a named schema's shape can ask about a schema while it checks. */
const asksBack = memoWeak((named: SchemaInfo) =>
  asks(named.shape, new Set([named]))
);

const containerSize = memoWeak((value: object): number => {
  let size = 1;
  for (const part of valueChildren(value) ?? []) {
    size += sizeOf(part);
  }
  return size;
});

const NOT_CHECKING: ReadonlyMap<SchemaInfo, Checking> = new Map();

/** Writes a schema as the expression that makes it where the check runs: a string that is a name there, and is meant as data, goes inside `quote`. */
const writer = Effect.gen(function* () {
  const names = boundNames(yield* LionEnvironmentService);
  return (schema: unknown) => expression(schema, (text) => names.has(text));
});

const MAX_SHOWN = 5;

/** What a schema's one argument is called in arity messages. */
export const SCHEMA_ARGUMENT = "a value";

const ANY = atLeast(0);

export const builders = {
  allOf: builder("schema/allOf", ANY, (parts, value, at, _, vars) =>
    every(parts, at, vars, (part, answered) => check(part, value, at, answered))
  ),
  anyOf: builder("schema/anyOf", ANY, (parts, value, at, schema, vars) =>
    Effect.gen(function* () {
      const quiet = { ...at, out: [], write: undefined };
      const found = new Map<string, Vars>();
      for (const part of parts) {
        const answers = yield* check(part, value, quiet, vars);
        if (answers.length > 0 && at.term === undefined) {
          return answers;
        }
        for (const answered of answers) {
          found.set(answerKey(answered), answered);
        }
      }
      return found.size === 0
        ? fail(at, { schema, value })
        : [...found.values()];
    })
  ),
  arrayOf: builder(
    "schema/arrayOf",
    [1, 2],
    ([item, most], value, at, schema, vars) =>
      Array.isArray(value) &&
      (most === undefined || value.length <= (most as number))
        ? checkEntries(value.entries(), item, at, vars)
        : Effect.succeed(fail(at, { schema, value })),
    {
      refuses: ([, most]) =>
        most === undefined ||
        (typeof most === "number" && Number.isInteger(most) && most >= 0)
          ? undefined
          : schemaSpecProblem("maxItems", show(most)),
      what: "item schema, max",
    }
  ),
  recordOf: builder("schema/recordOf", 1, ([item], value, at, schema, vars) =>
    isPlainObject(value)
      ? checkEntries(Object.entries(value), item, at, vars)
      : Effect.succeed(fail(at, { schema, value }))
  ),
  optional: builder("schema/optional", 1, ([inner], value, at, _, vars) =>
    check(inner, value, at, vars)
  ),
  open: builder(
    "schema/open",
    [1, 2],
    ([shape, ...rest], value, at, schema, vars) => {
      const left = rest.length === 0 ? ANYTHING_LEFT : rest[0];
      const items = listOf(shape);
      if (items !== undefined) {
        return checkList(items, schema, value, at, vars, left);
      }
      return recordOf(shape) === undefined
        ? logicError(`schema/open ${notRecord(shape)}.`)
        : checkRecord(shape, value, at, vars, left, schema);
    },
    {
      ofPattern: true,
      refuses: ([shape]) => {
        const named = schemaOf(shape);
        return (named !== undefined && named.definition === undefined) ||
          recordOf(shape) !== undefined ||
          listOf(shape) !== undefined
          ? undefined
          : notRecord(shape);
      },
      what: "schemas, rest",
    }
  ),
  scalarset: builder(
    "schema/scalarset",
    [1, 2],
    (parts, value, at, schema, vars) => {
      const spec = scalarsetSpec(parts);
      return Effect.succeed(
        value instanceof ScalarsetAtom &&
          value.domain === spec.domain &&
          value.size === spec.size &&
          value.index >= 0 &&
          value.index < spec.size
          ? [vars]
          : fail(at, { schema, value })
      );
    },
    { pattern: false, refuses: refuseScalarset, what: "[name], size" }
  ),
  fn: builder("schema/fn", 2, checkFnValue, {
    pattern: false,
    refuses: refuseFn,
    what: "params, return schema",
  }),
  dependent: builder("schema/dependent", 3, checkDependentValue, {
    pattern: false,
    refuses: refuseDependent,
    what: "field, schema, fn",
  }),
  inductive: builder("schema/inductive", 2, checkInductiveValue, {
    pattern: false,
    refuses: refuseInductive,
    what: "name, constructors",
  }),
};

/** `["schema/elim", inductiveSchema, handlers]`: constructs a total structural recursor over a `schema/inductive` descriptor. */
export const elimValue: LionFunction = takes(
  2,
  makeInductiveElim,
  "schema, handlers"
);

/** `["schema/fits?", value, schema]`: whether the value fits the schema. Like "=" and "in", it is a goal when a logic variable is in it: in a rule or query it tests the value, and binds the variables that stand in the schema. */
export const fitsValue: LionFunction = logicFunction(
  checking((...args) =>
    Effect.gen(function* () {
      const goal = () =>
        Effect.map(
          suspendArguments(args),
          (parts) => new LogicForm("schema/fits?", parts)
        );
      const values = yield* known(args);
      return values === undefined
        ? yield* goal()
        : yield* fits(values[1], values[0]).pipe(
            Effect.catchTag("WaitingError", goal)
          );
    })
  )
);

nameFunctions({ "schema/fits?": fitsValue, "schema/elim": elimValue });

readsOnlyArguments({ fitsValue });
