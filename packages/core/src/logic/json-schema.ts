/**
 * JSON Schema Draft 2020-12 compiler for Lion schemas, databases, and constrained Lion program grammars.
 */

import { BUILTIN_AGGREGATE_OPS } from "@/logic/aggregate-kernel";
import type { LogicDatabase } from "@/logic/database";
import { FORM_OPTIONS } from "@/logic/query-options";
import {
  describeSchema,
  isPlainObject,
  optionalInner,
  scalarsetSpec,
  schemaOf,
} from "@/logic/terms";
import { decimalDigits, Exact } from "@/numbers/exact";
import { SPECIAL_FORM_NAMES } from "@/schemas/evaluation";

export interface ToJsonSchemaOptions {
  /** Include `"$schema": "https://json-schema.org/draft/2020-12/schema"`. */
  readonly includeDraftHeader?: boolean;
}

interface Context {
  readonly defs: Record<string, JsonSchema>;
  readonly visiting: Set<string>;
}

export interface DatabaseJsonSchemas {
  readonly $defs: Readonly<Record<string, JsonSchema>>;
  readonly $schema: string;
  /** JSON Schema for asserting a fact tuple of each declared relation. */
  readonly relations: Readonly<Record<string, JsonSchema>>;
}

export interface LionProgramJsonSchemaOptions {
  /**
   * When true (with `strictCalls: false`), allows calls whose head is a
   * shadowed special-form name (e.g. a lambda parameter named `"rule"`).
   * Defaults to `false` so constrained LLM decoding rejects malformed special forms.
   */
  readonly allowShadowing?: boolean;
  /** Optional database whose declared relations and schemas get exact-arity call branches. */
  readonly database?: LogicDatabase;
  /** Allowed namespaced library function names (e.g. `Object.keys(safeStdlib)`). */
  readonly functions?: readonly string[];
  /** Include `"$schema": "https://json-schema.org/draft/2020-12/schema"` (default: true). */
  readonly includeDraftHeader?: boolean;
  /**
   * Program mode:
   * - `"full"` (default): any valid Lion program (all 28 special forms, library calls, local calls).
   * - `"query"`: read-only expressions, queries, `find`, `why`, `proof/*`, and `assuming`.
   * - `"mutation"`: database mutations (`begin`, `fact`, `retract`, `relation`, `schema`, `rule`, `invariant`, `define`).
   */
  readonly mode?: ProgramSchemaMode;
  /**
   * When true, array call heads must be a known special form, library function,
   * declared relation, or declared schema. Defaults to `false` in `"full"` mode
   * and `true` in `"query"` / `"mutation"` modes.
   */
  readonly strictCalls?: boolean;
}

export type JsonSchema = Readonly<Record<string, unknown>>;

export type ProgramSchemaMode = "full" | "mutation" | "query";

const DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema";

const VALUE_PREDICATE_MAP: Readonly<Record<string, JsonSchema>> = {
  "value/any?": {},
  "value/array?": { type: "array" },
  "value/boolean?": { type: "boolean" },
  "value/integer?": { type: "integer" },
  "value/null?": { type: "null" },
  "value/number?": { type: "number" },
  "value/object?": { type: "object" },
  "value/string?": { type: "string" },
};

const toJsonLiteral = (value: unknown): unknown => {
  if (value instanceof Exact) {
    const digits = decimalDigits(value);
    return digits === undefined
      ? Number(value.n) / Number(value.d)
      : Number(digits);
  }
  if (Array.isArray(value)) {
    return value.map(toJsonLiteral);
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, toJsonLiteral(v)])
    );
  }
  return value;
};

const isLiteralConstant = (schema: JsonSchema): boolean =>
  Object.keys(schema).length === 1 && "const" in schema;

const compileRecordSchema = (
  record: Record<string, unknown>,
  ctx: Context,
  additionalProperties: boolean | JsonSchema
): JsonSchema => {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const entry of Object.entries(record)) {
    const key = entry[0];
    const fieldSchema = entry[1];
    const opt = optionalInner(fieldSchema);
    const isOpt = opt !== undefined;
    properties[key] = compileSchema(isOpt ? opt : fieldSchema, ctx);
    if (!isOpt) {
      required.push(key);
    }
  }
  return {
    additionalProperties,
    properties,
    ...(required.length > 0 ? { required } : {}),
    type: "object",
  };
};

const compileTupleSchema = (
  items: readonly unknown[],
  ctx: Context,
  rest: boolean | JsonSchema
): JsonSchema => {
  const prefixItems = items.map((item) => compileSchema(item, ctx));
  return {
    items: rest,
    ...(rest === false ? { maxItems: items.length } : {}),
    minItems: items.length,
    ...(prefixItems.length > 0 ? { prefixItems } : {}),
    type: "array",
  };
};

const compileOpen = (args: readonly unknown[], ctx: Context): JsonSchema => {
  const [head, rest] = args;
  const resolvedHead = schemaOf(head)?.shape ?? head;
  const restSchema: boolean | JsonSchema =
    rest === undefined || compileSchema(rest, ctx);
  if (Array.isArray(resolvedHead)) {
    return compileTupleSchema(resolvedHead, ctx, restSchema);
  }
  if (isPlainObject(resolvedHead)) {
    const resolvedRest = schemaOf(rest)?.shape ?? rest;
    if (isPlainObject(resolvedRest)) {
      return compileRecordSchema(
        { ...resolvedRest, ...resolvedHead },
        ctx,
        false
      );
    }
    return compileRecordSchema(resolvedHead, ctx, restSchema);
  }
  return {};
};

const compileInductiveSchema = (
  args: readonly unknown[],
  ctx: Context
): JsonSchema => {
  const name = args[0] as string;
  const ctors = args[1] as Record<string, Record<string, unknown>>;
  const variants = Object.entries(ctors).map((entry) => {
    const ctorName = entry[0];
    const fields = entry[1];
    const props: Record<string, JsonSchema> = { tag: { const: ctorName } };
    const req: string[] = ["tag"];
    for (const [fName, fSchema] of Object.entries(fields)) {
      props[fName] =
        fSchema === name
          ? { $ref: `#/$defs/${name}` }
          : compileSchema(fSchema, ctx);
      req.push(fName);
    }
    return {
      additionalProperties: false,
      properties: props,
      required: req,
      type: "object",
    };
  });
  ctx.defs[name] = { anyOf: variants };
  return { $ref: `#/$defs/${name}` };
};

const compileBuiltSchema = (
  fnName: string,
  args: readonly unknown[],
  ctx: Context
): JsonSchema => {
  switch (fnName) {
    case "schema/anyOf": {
      const variants = args.map((part) => compileSchema(part, ctx));
      if (variants.length > 0 && variants.every(isLiteralConstant)) {
        return { enum: variants.map((v) => v.const) };
      }
      return { anyOf: variants };
    }
    case "schema/allOf":
      return { allOf: args.map((part) => compileSchema(part, ctx)) };
    case "schema/arrayOf": {
      const [item, maxItems] = args;
      return {
        items: compileSchema(item, ctx),
        ...(typeof maxItems === "number" ? { maxItems } : {}),
        type: "array",
      };
    }
    case "schema/recordOf":
      return {
        additionalProperties: compileSchema(args[0], ctx),
        type: "object",
      };
    case "schema/optional":
      return compileSchema(args[0], ctx);
    case "schema/open":
      return compileOpen(args, ctx);
    case "schema/scalarset":
      return {
        properties: {
          "$lion/scalarset": {
            type: "array",
            prefixItems: [{ const: scalarsetSpec(args).domain }],
          },
        },
        required: ["$lion/scalarset"],
        type: "object",
      };
    case "schema/fn":
      return {};
    case "schema/dependent": {
      const field = args[0] as string;
      return {
        properties: Object.fromEntries([[field, compileSchema(args[1], ctx)]]),
        required: [field],
        type: "object",
      };
    }
    case "schema/inductive":
      return compileInductiveSchema(args, ctx);
    default:
      return {};
  }
};

const compileSchema = (schema: unknown, ctx: Context): JsonSchema => {
  const desc = describeSchema(schema);
  switch (desc.kind) {
    case "named": {
      const named = desc.info;
      if (!(ctx.visiting.has(named.name) || named.name in ctx.defs)) {
        ctx.visiting.add(named.name);
        ctx.defs[named.name] = compileSchema(named.shape, ctx);
        ctx.visiting.delete(named.name);
      }
      return { $ref: `#/$defs/${named.name}` };
    }
    case "combinator":
      return compileBuiltSchema(desc.name, desc.args, ctx);
    case "predicate":
      return desc.name !== undefined && desc.name in VALUE_PREDICATE_MAP
        ? (VALUE_PREDICATE_MAP[desc.name] as JsonSchema)
        : {};
    case "tuple":
      return compileTupleSchema(desc.items, ctx, false);
    case "record":
      return compileRecordSchema(desc.fields, ctx, false);
    case "literal":
      return { const: toJsonLiteral(desc.value) };
    default:
      return {};
  }
};

/** Compiles any Lion schema value (predicate, record/list shape, `schema/*` combinator, or named schema) to a standard JSON Schema object. */
export const toJsonSchema = (
  schema: unknown,
  options: ToJsonSchemaOptions = {}
): JsonSchema => {
  const ctx: Context = { defs: {}, visiting: new Set() };
  const root = compileSchema(schema, ctx);
  const hasDefs = Object.keys(ctx.defs).length > 0;
  return {
    ...(options.includeDraftHeader ? { $schema: DRAFT_2020_12 } : {}),
    ...(hasDefs ? { $defs: ctx.defs } : {}),
    ...root,
  };
};

/** Exports all named schemas and relation fact-tuple schemas from `database` as JSON Schema Draft 2020-12 definitions for LLM structured outputs. */
export const databaseToJsonSchema = (
  database: LogicDatabase
): DatabaseJsonSchemas => {
  const ctx: Context = { defs: {}, visiting: new Set() };
  for (const schema of database.schemas.values()) {
    compileSchema(schema, ctx);
  }
  const relations: Record<string, JsonSchema> = {};
  for (const [name, info] of database.relations) {
    relations[name] = {
      ...fixedTuple([
        { const: name },
        ...info.columns.map((column) => ({ description: column })),
      ]),
      description: `Relation "${name}" (${info.columns.join(", ")})`,
    };
  }
  return { $defs: ctx.defs, $schema: DRAFT_2020_12, relations };
};

const fixedTuple = (prefixItems: readonly JsonSchema[]): JsonSchema => ({
  items: false,
  maxItems: prefixItems.length,
  minItems: prefixItems.length,
  prefixItems,
  type: "array",
});

const variadicTuple = (
  prefixItems: readonly JsonSchema[],
  items: JsonSchema
): JsonSchema => ({
  items,
  minItems: prefixItems.length,
  prefixItems,
  type: "array",
});

const strictObject = (
  properties: Readonly<Record<string, JsonSchema>>,
  required?: readonly string[]
): JsonSchema => ({
  additionalProperties: false,
  properties,
  ...(required === undefined ? {} : { required }),
  type: "object",
});

/** Derives a strict JSON Schema object directly from a `FORM_OPTIONS.<form>.names` list. */
const optionsSchemaFor = (
  names: readonly string[],
  required?: readonly string[]
): JsonSchema =>
  strictObject(
    Object.fromEntries(names.map((name) => [name, OPTION_SCHEMAS[name] ?? {}])),
    required
  );

const tupleForm = (
  head: string,
  rest: readonly JsonSchema[],
  variadic?: JsonSchema
): JsonSchema => {
  const prefixItems: JsonSchema[] = [{ const: head }, ...rest];
  return variadic === undefined
    ? fixedTuple(prefixItems)
    : variadicTuple(prefixItems, variadic);
};

const tupleFormOptional = (
  head: string,
  required: readonly JsonSchema[],
  optional: JsonSchema
): JsonSchema => ({
  anyOf: [tupleForm(head, required), tupleForm(head, [...required, optional])],
});

const formDefName = (name: string): string =>
  SPECIAL_FORM_DEF_NAMES[name] ??
  `Form${(name.slice(0, 1)).toUpperCase()}${name.slice(1)}`;

const formsWith = (
  names: readonly string[],
  rest: readonly JsonSchema[],
  variadic?: JsonSchema
): Record<string, JsonSchema> =>
  Object.fromEntries(
    names.map((n) => [formDefName(n), tupleForm(n, rest, variadic)])
  );

const buildDynamicCallDef = (
  reservedNames: readonly string[],
  constrainNamespaces: boolean
): JsonSchema => {
  const stringHead: JsonSchema = {
    allOf: [
      { type: "string" },
      { not: { enum: reservedNames } },
      ...(constrainNamespaces ? [{ not: { pattern: "/" } }] : []),
    ],
  };
  return variadicTuple(
    [
      {
        anyOf: [
          stringHead,
          { $ref: "#/$defs/FormLambda" },
          { $ref: "#/$defs/CallExpression" },
        ],
      },
    ],
    EXPR_REF
  );
};

/** Generates a Draft 2020-12 JSON Schema for valid Lion programs suitable for LLM grammar-constrained decoding (OpenAI/Anthropic/Gemini structured outputs, vLLM, SGLang, llguidance). Enforces exact special-form arities, enumerates valid library function names (preventing hallucinated `module/fn` names), and—when `database` is given— emits exact-arity tuple schemas for every declared relation and schema. */
const appendDatabaseDefs = (
  database: LogicDatabase | undefined,
  defs: Record<string, JsonSchema>,
  callBranches: JsonSchema[],
  reservedNames: string[]
): void => {
  if (database === undefined) {
    return;
  }
  for (const [name, info] of database.relations) {
    const defName = `Rel_${name}`;
    reservedNames.push(name);
    defs[defName] = tupleForm(
      name,
      info.columns.map((column) => ({ ...EXPR_REF, description: column }))
    );
    callBranches.push({ $ref: `#/$defs/${defName}` });
  }
  for (const name of database.schemas.keys()) {
    const defName = `Schema_${name}`;
    reservedNames.push(name);
    defs[defName] = tupleForm(name, [EXPR_REF]);
    callBranches.push({ $ref: `#/$defs/${defName}` });
  }
};

export const lionProgramJsonSchema = (
  options: LionProgramJsonSchemaOptions = {}
): JsonSchema => {
  const mode = options.mode ?? "full";
  const includeDraftHeader = options.includeDraftHeader ?? true;
  const strictCalls = options.strictCalls ?? mode !== "full";
  const defs: Record<string, JsonSchema> = {
    Identifier: { minLength: 1, not: { const: "__proto__" }, type: "string" },
    LambdaParam: { anyOf: [IDENT_REF, fixedTuple([IDENT_REF, EXPR_REF])] },
    LambdaParams: {
      anyOf: [
        IDENT_REF,
        { items: { $ref: "#/$defs/LambdaParam" }, type: "array" },
      ],
    },
    LogicVariable: { pattern: "^\\?[A-Za-z_][A-Za-z0-9_-]*$", type: "string" },
    Pair: fixedTuple([EXPR_REF, EXPR_REF]),
    QueryOptions: optionsSchemaFor(FORM_OPTIONS.query.names),
    RelationOptions: optionsSchemaFor(FORM_OPTIONS.relation.names),
    ...SPECIAL_FORM_DEFS,
  };
  const allowedFormNames = FORMS_BY_MODE[mode];
  const callBranches: JsonSchema[] = allowedFormNames.map((name) => ({
    $ref: `#/$defs/${formDefName(name)}`,
  }));
  const reservedNames: string[] = options.allowShadowing
    ? []
    : [...SPECIAL_FORM_NAMES];
  const fnNames = options.functions
    ? [...new Set(options.functions)].sort()
    : undefined;
  if (fnNames !== undefined && fnNames.length > 0) {
    defs.LibraryCall = variadicTuple([{ enum: fnNames }], EXPR_REF);
    callBranches.push({ $ref: "#/$defs/LibraryCall" });
  }
  appendDatabaseDefs(options.database, defs, callBranches, reservedNames);
  if (!strictCalls) {
    defs.DynamicCall = buildDynamicCallDef(
      reservedNames,
      fnNames !== undefined && fnNames.length > 0
    );
    callBranches.push({ $ref: "#/$defs/DynamicCall" });
  }
  defs.CallExpression = { anyOf: callBranches };
  defs.Expression = {
    anyOf: [
      { type: "string" },
      { type: "number" },
      { type: "boolean" },
      { type: "null" },
      { items: false, maxItems: 0, type: "array" },
      { additionalProperties: EXPR_REF, type: "object" },
      { $ref: "#/$defs/CallExpression" },
    ],
  };
  return {
    ...(includeDraftHeader ? { $schema: DRAFT_2020_12 } : {}),
    $defs: defs,
    $ref: "#/$defs/Expression",
    description: `Lion Schema (${mode})`,
  };
};

const EXPR_REF: JsonSchema = { $ref: "#/$defs/Expression" };

const IDENT_REF: JsonSchema = { $ref: "#/$defs/Identifier" };

const LOGIC_VAR_REF: JsonSchema = { $ref: "#/$defs/LogicVariable" };

const STRING_OR_ARRAY: JsonSchema = {
  anyOf: [{ type: "string" }, { items: { type: "string" }, type: "array" }],
};

const SPECIAL_FORM_DEF_NAMES: Readonly<Record<string, string>> = {
  "=": "FormUnify",
  "!=": "FormNotEqual",
  "set!": "FormSet",
};

/** Per-option JSON Schemas keyed by canonical option name from `FORM_OPTIONS`. */
const OPTION_SCHEMAS: Readonly<Record<string, JsonSchema>> = {
  assert: { enum: ["none", "some"] },
  backfill: { type: "object" },
  certified: { type: "boolean" },
  description: { type: "string" },
  history: { type: "boolean" },
  key: STRING_OR_ARRAY,
  limit: { minimum: 0, type: "integer" },
  merge: {
    additionalProperties: {
      anyOf: [{ enum: BUILTIN_AGGREGATE_OPS }, { $ref: "#/$defs/FormLambda" }],
    },
    type: "object",
  },
  offset: { minimum: 0, type: "integer" },
  order: STRING_OR_ARRAY,
  persist: { type: "boolean" },
  references: {
    additionalProperties: fixedTuple([
      { minLength: 1, type: "string" },
      { minLength: 1, type: "string" },
    ]),
    type: "object",
  },
  schema: { type: "string" },
  stats: { type: "boolean" },
  synonyms: { items: { minLength: 1, type: "string" }, type: "array" },
  where: EXPR_REF,
};

const MUTATION_ONLY_FORMS = new Set([
  "relation",
  "schema",
  "rule",
  "fact",
  "retract",
  "invariant",
]);

const QUERY_ONLY_FORMS = new Set([
  "eval",
  "query",
  "find",
  "assuming",
  "why",
  "snapshot",
  "set!",
  "delay",
]);

const READ_ONLY_FORMS: readonly string[] = SPECIAL_FORM_NAMES.filter(
  (name) => !MUTATION_ONLY_FORMS.has(name)
);

const MUTATION_FORMS: readonly string[] = SPECIAL_FORM_NAMES.filter(
  (name) => !QUERY_ONLY_FORMS.has(name)
);

const SPECIAL_FORM_DEFS: Readonly<Record<string, JsonSchema>> = {
  ...formsWith(["and", "begin", "or"], [], EXPR_REF),
  ...formsWith(["delay", "eval", "not", "was", "why"], [EXPR_REF]),
  ...formsWith(["find", "implies", "in", "=", "!="], [EXPR_REF, EXPR_REF]),
  ...formsWith(["fact", "retract"], [EXPR_REF], EXPR_REF),
  ...formsWith(["assuming", "rule"], [EXPR_REF, EXPR_REF], EXPR_REF),
  FormCond: tupleForm("cond", [{ $ref: "#/$defs/Pair" }], {
    $ref: "#/$defs/Pair",
  }),
  FormDefine: tupleFormOptional(
    "define",
    [IDENT_REF, EXPR_REF],
    optionsSchemaFor(FORM_OPTIONS.define.names, FORM_OPTIONS.define.names)
  ),
  FormExists: tupleForm("exists", [
    {
      items: { anyOf: [LOGIC_VAR_REF, fixedTuple([LOGIC_VAR_REF, EXPR_REF])] },
      minItems: 1,
      type: "array",
    },
    EXPR_REF,
  ]),
  FormForall: tupleForm("forall", [
    {
      items: { anyOf: [LOGIC_VAR_REF, fixedTuple([LOGIC_VAR_REF, EXPR_REF])] },
      minItems: 1,
      type: "array",
    },
    EXPR_REF,
  ]),
  FormInvariant: tupleForm("invariant", [
    EXPR_REF,
    optionsSchemaFor(
      FORM_OPTIONS.invariant.names,
      FORM_OPTIONS.invariant.names
    ),
  ]),
  FormLambda: tupleFormOptional(
    "lambda",
    [{ $ref: "#/$defs/LambdaParams" }, EXPR_REF],
    EXPR_REF
  ),
  FormMatch: tupleForm("match", [EXPR_REF, { $ref: "#/$defs/Pair" }], EXPR_REF),
  FormQuery: tupleFormOptional("query", [EXPR_REF], {
    $ref: "#/$defs/QueryOptions",
  }),
  FormQuote: tupleForm("quote", [{}]),
  FormRelation: tupleFormOptional(
    "relation",
    [IDENT_REF, { items: { type: "string" }, type: "array" }],
    { $ref: "#/$defs/RelationOptions" }
  ),
  FormSchema: tupleForm("schema", [IDENT_REF, EXPR_REF], EXPR_REF),
  FormSet: tupleForm("set!", [IDENT_REF, EXPR_REF]),
  FormSnapshot: tupleForm("snapshot", []),
  FormSome: tupleForm("some", [LOGIC_VAR_REF, EXPR_REF]),
};

const FORMS_BY_MODE: Readonly<Record<ProgramSchemaMode, readonly string[]>> = {
  full: SPECIAL_FORM_NAMES,
  mutation: MUTATION_FORMS,
  query: READ_ONLY_FORMS,
};
