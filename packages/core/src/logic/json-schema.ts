/**
 * Compiles Lion schemas and `LogicDatabase` ontologies into standard JSON
 * Schema (Draft 2020-12) suitable for OpenAI/Anthropic/Gemini structured
 * outputs and grammar-constrained decoding.
 *
 * Handles primitive predicates (`value/*`), literal data schemas, exact and
 * open records/tuples (`schema/open`), optional fields (`schema/optional`),
 * unions (`schema/anyOf`), intersections (`schema/allOf`), bounded arrays
 * (`schema/arrayOf`), dictionary records (`schema/recordOf`), and recursive
 * or mutually recursive named schemas via `$defs` / `$ref`.
 */
import type { LogicDatabase } from "@/logic/database";
import { buildOf, isPlainObject, nameOf, schemaOf } from "@/logic/terms";
import { decimalDigits, Exact } from "@/numbers/exact";
import { SPECIAL_FORM_NAMES } from "@/schemas/evaluation";

export type JsonSchema = Readonly<Record<string, unknown>>;

export interface ToJsonSchemaOptions {
  /** Include `"$schema": "https://json-schema.org/draft/2020-12/schema"`. */
  readonly includeDraftHeader?: boolean;
}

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

const isOptionalSchema = (
  schema: unknown
): { readonly inner: unknown } | undefined => {
  const built = buildOf(schema);
  if (built !== undefined && nameOf(built.by) === "schema/optional") {
    return { inner: built.args[0] };
  }
  return undefined;
};

interface Context {
  readonly defs: Record<string, JsonSchema>;
  readonly visiting: Set<string>;
}

const isLiteralConstant = (schema: JsonSchema): boolean =>
  Object.keys(schema).length === 1 && "const" in schema;

const compileRecordSchema = (
  record: Record<string, unknown>,
  ctx: Context,
  additionalProperties: boolean | JsonSchema
): JsonSchema => {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const [key, fieldSchema] of Object.entries(record)) {
    const opt = isOptionalSchema(fieldSchema);
    if (opt === undefined) {
      properties[key] = compileSchema(fieldSchema, ctx);
      required.push(key);
    } else {
      properties[key] = compileSchema(opt.inner, ctx);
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
  if (rest === false) {
    return {
      items: false,
      maxItems: items.length,
      minItems: items.length,
      ...(prefixItems.length > 0 ? { prefixItems } : {}),
      type: "array",
    };
  }
  return {
    items: rest,
    minItems: items.length,
    ...(prefixItems.length > 0 ? { prefixItems } : {}),
    type: "array",
  };
};

const compileOpen = (args: readonly unknown[], ctx: Context): JsonSchema => {
  const [head, rest] = args;
  const resolvedHead = schemaOf(head)?.shape ?? head;
  const restSchema: boolean | JsonSchema =
    rest === undefined ? true : compileSchema(rest, ctx);
  if (Array.isArray(resolvedHead)) {
    return compileTupleSchema(resolvedHead, ctx, restSchema);
  }
  if (isPlainObject(resolvedHead)) {
    // If `rest` is itself a record schema, merge both records cleanly.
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
    default:
      return {};
  }
};

const compileSchema = (schema: unknown, ctx: Context): JsonSchema => {
  const named = schemaOf(schema);
  if (named !== undefined) {
    if (!(ctx.visiting.has(named.name) || named.name in ctx.defs)) {
      ctx.visiting.add(named.name);
      ctx.defs[named.name] = compileSchema(named.shape, ctx);
      ctx.visiting.delete(named.name);
    }
    return { $ref: `#/$defs/${named.name}` };
  }

  const built = buildOf(schema);
  if (built !== undefined) {
    const fnName = nameOf(built.by);
    if (fnName !== undefined) {
      return compileBuiltSchema(fnName, built.args, ctx);
    }
  }

  if (typeof schema === "function") {
    const fnName = nameOf(schema);
    if (fnName !== undefined && fnName in VALUE_PREDICATE_MAP) {
      return VALUE_PREDICATE_MAP[fnName] as JsonSchema;
    }
    return {};
  }

  if (Array.isArray(schema)) {
    return compileTupleSchema(schema, ctx, false);
  }

  if (isPlainObject(schema)) {
    return compileRecordSchema(schema, ctx, false);
  }

  return { const: toJsonLiteral(schema) };
};

/**
 * Compiles any Lion schema value (predicate, record/list shape, `schema/*`
 * combinator, or named schema) to a standard JSON Schema object.
 */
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

export interface DatabaseJsonSchemas {
  readonly $defs: Readonly<Record<string, JsonSchema>>;
  readonly $schema: string;
  /** JSON Schema for asserting a fact tuple of each declared relation. */
  readonly relations: Readonly<Record<string, JsonSchema>>;
}

/**
 * Exports all named schemas and relation fact-tuple schemas from `database` as
 * JSON Schema Draft 2020-12 definitions for LLM structured outputs.
 */
export const databaseToJsonSchema = (
  database: LogicDatabase
): DatabaseJsonSchemas => {
  const ctx: Context = { defs: {}, visiting: new Set() };
  for (const schema of database.schemas.values()) {
    compileSchema(schema, ctx);
  }
  const relations: Record<string, JsonSchema> = {};
  for (const [name, info] of database.relations) {
    const prefixItems: JsonSchema[] = [
      { const: name },
      ...info.columns.map((column) => ({ description: column })),
    ];
    relations[name] = {
      description: `Fact tuple for relation "${name}" (${info.columns.join(", ")})`,
      items: false,
      maxItems: info.columns.length + 1,
      minItems: info.columns.length + 1,
      prefixItems,
      type: "array",
    };
  }
  return {
    $defs: ctx.defs,
    $schema: DRAFT_2020_12,
    relations,
  };
};

export type ProgramSchemaMode = "full" | "mutation" | "query";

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

const EXPR_REF: JsonSchema = { $ref: "#/$defs/Expression" };
const IDENT_REF: JsonSchema = { $ref: "#/$defs/Identifier" };
const LOGIC_VAR_REF: JsonSchema = { $ref: "#/$defs/LogicVariable" };

const tupleForm = (
  head: string,
  rest: readonly JsonSchema[],
  variadic?: JsonSchema
): JsonSchema => {
  const prefixItems: JsonSchema[] = [{ const: head }, ...rest];
  return variadic === undefined
    ? {
        items: false,
        maxItems: prefixItems.length,
        minItems: prefixItems.length,
        prefixItems,
        type: "array",
      }
    : {
        items: variadic,
        minItems: prefixItems.length,
        prefixItems,
        type: "array",
      };
};

const READ_ONLY_FORMS: readonly string[] = [
  "begin",
  "define",
  "eval",
  "quote",
  "lambda",
  "cond",
  "match",
  "query",
  "find",
  "assuming",
  "exists",
  "some",
  "why",
  "was",
  "not",
  "and",
  "or",
  "=",
  "in",
  "snapshot",
  "set!",
  "delay",
];

const MUTATION_FORMS: readonly string[] = [
  "begin",
  "define",
  "relation",
  "schema",
  "rule",
  "fact",
  "retract",
  "invariant",
  "quote",
  "lambda",
  "cond",
  "match",
  "exists",
  "some",
  "was",
  "not",
  "and",
  "or",
  "=",
  "in",
];

const buildSpecialFormDefs = (): Record<string, JsonSchema> => ({
  FormAnd: tupleForm("and", [], EXPR_REF),
  FormAssuming: tupleForm("assuming", [EXPR_REF, EXPR_REF], EXPR_REF),
  FormBegin: tupleForm("begin", [], EXPR_REF),
  FormCond: tupleForm("cond", [{ $ref: "#/$defs/Pair" }], {
    $ref: "#/$defs/Pair",
  }),
  FormDefine: {
    anyOf: [
      tupleForm("define", [IDENT_REF, EXPR_REF]),
      tupleForm("define", [
        IDENT_REF,
        EXPR_REF,
        {
          additionalProperties: false,
          properties: { persist: { type: "boolean" } },
          required: ["persist"],
          type: "object",
        },
      ]),
    ],
  },
  FormDelay: tupleForm("delay", [EXPR_REF]),
  FormEval: tupleForm("eval", [EXPR_REF]),
  FormExists: tupleForm("exists", [
    { items: LOGIC_VAR_REF, minItems: 1, type: "array" },
    EXPR_REF,
  ]),
  FormFact: tupleForm("fact", [EXPR_REF], EXPR_REF),
  FormFind: tupleForm("find", [EXPR_REF, EXPR_REF]),
  FormIn: tupleForm("in", [EXPR_REF, EXPR_REF]),
  FormInvariant: tupleForm("invariant", [
    EXPR_REF,
    {
      additionalProperties: false,
      properties: { assert: { enum: ["none", "some"] } },
      required: ["assert"],
      type: "object",
    },
  ]),
  FormLambda: {
    anyOf: [
      tupleForm("lambda", [{ $ref: "#/$defs/LambdaParams" }, EXPR_REF]),
      tupleForm("lambda", [
        { $ref: "#/$defs/LambdaParams" },
        EXPR_REF,
        EXPR_REF,
      ]),
    ],
  },
  FormMatch: tupleForm("match", [EXPR_REF, { $ref: "#/$defs/Pair" }], EXPR_REF),
  FormNot: tupleForm("not", [EXPR_REF]),
  FormOr: tupleForm("or", [], EXPR_REF),
  FormQuery: {
    anyOf: [
      tupleForm("query", [EXPR_REF]),
      tupleForm("query", [EXPR_REF, { $ref: "#/$defs/QueryOptions" }]),
    ],
  },
  FormQuote: tupleForm("quote", [{}]),
  FormRelation: {
    anyOf: [
      tupleForm("relation", [
        IDENT_REF,
        { items: { type: "string" }, type: "array" },
      ]),
      tupleForm("relation", [
        IDENT_REF,
        { items: { type: "string" }, type: "array" },
        { $ref: "#/$defs/RelationOptions" },
      ]),
    ],
  },
  FormRetract: tupleForm("retract", [EXPR_REF], EXPR_REF),
  FormRule: tupleForm("rule", [EXPR_REF, EXPR_REF], EXPR_REF),
  FormSchema: tupleForm("schema", [IDENT_REF, EXPR_REF], EXPR_REF),
  FormSet: tupleForm("set!", [IDENT_REF, EXPR_REF]),
  FormSnapshot: tupleForm("snapshot", []),
  FormSome: tupleForm("some", [LOGIC_VAR_REF, EXPR_REF]),
  FormUnify: tupleForm("=", [EXPR_REF, EXPR_REF]),
  FormWas: tupleForm("was", [EXPR_REF]),
  FormWhy: tupleForm("why", [EXPR_REF]),
});

const FORM_DEF_BY_NAME: Readonly<Record<string, string>> = {
  "=": "FormUnify",
  and: "FormAnd",
  assuming: "FormAssuming",
  begin: "FormBegin",
  cond: "FormCond",
  define: "FormDefine",
  delay: "FormDelay",
  eval: "FormEval",
  exists: "FormExists",
  fact: "FormFact",
  find: "FormFind",
  in: "FormIn",
  invariant: "FormInvariant",
  lambda: "FormLambda",
  match: "FormMatch",
  not: "FormNot",
  or: "FormOr",
  query: "FormQuery",
  quote: "FormQuote",
  relation: "FormRelation",
  retract: "FormRetract",
  rule: "FormRule",
  schema: "FormSchema",
  "set!": "FormSet",
  snapshot: "FormSnapshot",
  some: "FormSome",
  was: "FormWas",
  why: "FormWhy",
};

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
  return {
    items: EXPR_REF,
    minItems: 1,
    prefixItems: [
      {
        anyOf: [
          stringHead,
          { $ref: "#/$defs/FormLambda" },
          { $ref: "#/$defs/CallExpression" },
        ],
      },
    ],
    type: "array",
  };
};

/**
 * Generates a Draft 2020-12 JSON Schema for valid Lion programs suitable for
 * LLM grammar-constrained decoding (OpenAI/Anthropic/Gemini structured outputs,
 * vLLM, SGLang, llguidance).
 *
 * Enforces exact special-form arities, enumerates valid library function names
 * (preventing hallucinated `module/fn` names), and—when `database` is given—
 * emits exact-arity tuple schemas for every declared relation and schema.
 */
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
      info.columns.map((column) => ({
        ...EXPR_REF,
        description: column,
      }))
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

const formsForMode = (
  mode: "full" | "mutation" | "query"
): readonly string[] => {
  if (mode === "query") {
    return READ_ONLY_FORMS;
  }
  return mode === "mutation" ? MUTATION_FORMS : SPECIAL_FORM_NAMES;
};

export const lionProgramJsonSchema = (
  options: LionProgramJsonSchemaOptions = {}
): JsonSchema => {
  const mode = options.mode ?? "full";
  const includeDraftHeader = options.includeDraftHeader ?? true;
  const strictCalls = options.strictCalls ?? mode !== "full";
  const defs: Record<string, JsonSchema> = {
    Identifier: { minLength: 1, not: { const: "__proto__" }, type: "string" },
    LambdaParam: {
      anyOf: [
        IDENT_REF,
        {
          items: false,
          maxItems: 2,
          minItems: 2,
          prefixItems: [IDENT_REF, EXPR_REF],
          type: "array",
        },
      ],
    },
    LambdaParams: {
      anyOf: [
        IDENT_REF,
        { items: { $ref: "#/$defs/LambdaParam" }, type: "array" },
      ],
    },
    LogicVariable: { pattern: "^\\?[A-Za-z_][A-Za-z0-9_-]*$", type: "string" },
    Pair: {
      items: false,
      maxItems: 2,
      minItems: 2,
      prefixItems: [EXPR_REF, EXPR_REF],
      type: "array",
    },
    QueryOptions: {
      additionalProperties: false,
      properties: {
        assert: { enum: ["none", "some"] },
        limit: { minimum: 0, type: "integer" },
        offset: { minimum: 0, type: "integer" },
        order: {
          anyOf: [
            { type: "string" },
            { items: { type: "string" }, type: "array" },
          ],
        },
      },
      type: "object",
    },
    RelationOptions: {
      additionalProperties: false,
      properties: {
        key: {
          anyOf: [
            { type: "string" },
            { items: { type: "string" }, type: "array" },
          ],
        },
        merge: {
          additionalProperties: {
            anyOf: [
              { pattern: "^aggregate/", type: "string" },
              { $ref: "#/$defs/FormLambda" },
            ],
          },
          type: "object",
        },
        schema: { type: "string" },
      },
      type: "object",
    },
    ...buildSpecialFormDefs(),
  };

  const allowedFormNames = formsForMode(mode);

  const callBranches: JsonSchema[] = allowedFormNames.map((name) => ({
    $ref: `#/$defs/${FORM_DEF_BY_NAME[name]}`,
  }));

  const reservedNames: string[] = options.allowShadowing
    ? []
    : [...SPECIAL_FORM_NAMES];
  const fnNames = options.functions
    ? [...new Set(options.functions)].sort()
    : undefined;
  if (fnNames !== undefined && fnNames.length > 0) {
    defs.LibraryCall = {
      items: EXPR_REF,
      minItems: 1,
      prefixItems: [{ enum: fnNames }],
      type: "array",
    };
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
    description: `Draft 2020-12 JSON Schema for Lion programs (mode: ${mode})`,
  };
};
