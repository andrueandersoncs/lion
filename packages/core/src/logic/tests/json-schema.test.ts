import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { BUILTIN_AGGREGATE_OPS } from "@/logic/aggregate-kernel";
import { LogicDatabase } from "@/logic/database";
import {
  databaseToJsonSchema,
  type JsonSchema,
  lionProgramJsonSchema,
  toJsonSchema,
} from "@/logic/json-schema";
import { FORM_OPTIONS } from "@/logic/query-options";
import { safeStdlib, stdlib } from "@/modules";
import { SPECIAL_FORM_NAMES } from "@/schemas/evaluation";

/** Minimal Draft 2020-12 JSON Schema validator used to verify constrained-decoding schemas. */
const matchesJsonSchema = (
  value: unknown,
  schema: JsonSchema | boolean,
  defs: Readonly<Record<string, JsonSchema>>
): boolean => {
  if (typeof schema === "boolean") {
    return schema;
  }
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/$defs/")) {
    const target = defs[schema.$ref.slice("#/$defs/".length)];
    return target !== undefined && matchesJsonSchema(value, target, defs);
  }
  if ("const" in schema && value !== schema.const) {
    return false;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return false;
  }
  if (
    schema.not !== undefined &&
    matchesJsonSchema(value, schema.not as JsonSchema, defs)
  ) {
    return false;
  }
  if (
    Array.isArray(schema.allOf) &&
    !schema.allOf.every((s) => matchesJsonSchema(value, s as JsonSchema, defs))
  ) {
    return false;
  }
  if (
    Array.isArray(schema.anyOf) &&
    !schema.anyOf.some((s) => matchesJsonSchema(value, s as JsonSchema, defs))
  ) {
    return false;
  }
  if (typeof schema.type === "string") {
    if (schema.type === "null" && value !== null) {
      return false;
    }
    if (schema.type === "boolean" && typeof value !== "boolean") {
      return false;
    }
    if (schema.type === "number" && typeof value !== "number") {
      return false;
    }
    if (
      schema.type === "integer" &&
      (typeof value !== "number" || !Number.isInteger(value))
    ) {
      return false;
    }
    if (schema.type === "string" && typeof value !== "string") {
      return false;
    }
    if (schema.type === "array" && !Array.isArray(value)) {
      return false;
    }
    if (
      schema.type === "object" &&
      (typeof value !== "object" || value === null || Array.isArray(value))
    ) {
      return false;
    }
  }
  if (typeof value === "string") {
    if (
      typeof schema.minLength === "number" &&
      value.length < schema.minLength
    ) {
      return false;
    }
    if (
      typeof schema.pattern === "string" &&
      !new RegExp(schema.pattern).test(value)
    ) {
      return false;
    }
  }
  if (
    typeof value === "number" &&
    typeof schema.minimum === "number" &&
    value < schema.minimum
  ) {
    return false;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      return false;
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      return false;
    }
    const prefix = Array.isArray(schema.prefixItems)
      ? (schema.prefixItems as JsonSchema[])
      : [];
    for (let i = 0; i < Math.min(value.length, prefix.length); i += 1) {
      if (!matchesJsonSchema(value[i], prefix[i] as JsonSchema, defs)) {
        return false;
      }
    }
    if (schema.items !== undefined) {
      for (let i = prefix.length; i < value.length; i += 1) {
        if (
          !matchesJsonSchema(
            value[i],
            schema.items as JsonSchema | boolean,
            defs
          )
        ) {
          return false;
        }
      }
    }
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (
      Array.isArray(schema.required) &&
      !schema.required.every((k) => k in rec)
    ) {
      return false;
    }
    const props =
      typeof schema.properties === "object" && schema.properties !== null
        ? (schema.properties as Record<string, JsonSchema>)
        : {};
    for (const [k, v] of Object.entries(rec)) {
      if (k in props) {
        if (!matchesJsonSchema(v, props[k] as JsonSchema, defs)) {
          return false;
        }
      } else if (
        schema.additionalProperties !== undefined &&
        !matchesJsonSchema(
          v,
          schema.additionalProperties as JsonSchema | boolean,
          defs
        )
      ) {
        return false;
      }
    }
  }
  return true;
};

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))
);
const choiceWord = Arbitrary.schema(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8))
);

describe("JSON Schema compiler", () => {
  it.effect.prop(
    "compiles records, optional fields, arrays, enums, and open records accurately",
    {
      choices: Arbitrary.array(choiceWord, { maxLength: 4, minLength: 2 }),
      maxItems: smallPos,
    },
    ({ choices, maxItems }) =>
      Effect.gen(function* () {
        const database = new LogicDatabase();
        const unique = [...new Set(choices)];
        yield* run(
          [
            "begin",
            [
              "schema",
              "Order",
              {
                id: "value/integer?",
                note: ["schema/optional", "value/string?"],
                status: ["schema/anyOf", ...unique.map((c) => ["quote", c])],
                tags: ["schema/arrayOf", "value/string?", maxItems],
              },
            ],
            ["relation", "order", ["id", "status"]],
          ],
          safeStdlib,
          { database }
        );

        const exported = databaseToJsonSchema(database);
        expect(exported.$schema).toContain("2020-12");
        const orderDef = exported.$defs.Order as {
          readonly additionalProperties: boolean;
          readonly properties: Record<string, Record<string, unknown>>;
          readonly required: readonly string[];
          readonly type: string;
        };
        expect(orderDef.type).toBe("object");
        expect(orderDef.additionalProperties).toBe(false);
        expect(orderDef.required).toEqual(["id", "status", "tags"]);
        expect(orderDef.properties.id).toEqual({ type: "integer" });
        expect(orderDef.properties.note).toEqual({ type: "string" });
        expect(orderDef.properties.status).toEqual({ enum: unique });
        expect(orderDef.properties.tags).toEqual({
          items: { type: "string" },
          maxItems,
          type: "array",
        });

        const relSchema = exported.relations.order as {
          readonly maxItems: number;
          readonly minItems: number;
          readonly prefixItems: readonly Record<string, unknown>[];
        };
        expect(relSchema.minItems).toBe(3);
        expect(relSchema.maxItems).toBe(3);
        expect(relSchema.prefixItems[0]).toEqual({ const: "order" });
      })
  );

  it.effect.prop(
    "terminates and emits $defs/$ref for recursive named schemas",
    { label: choiceWord },
    ({ label }) =>
      Effect.gen(function* () {
        const database = new LogicDatabase();
        const treeSchema = yield* run(
          [
            "schema",
            "Tree",
            {
              children: ["schema/arrayOf", "Tree"],
              kind: ["quote", label],
              value: "value/number?",
            },
          ],
          safeStdlib,
          { database }
        );
        const compiled = toJsonSchema(treeSchema, { includeDraftHeader: true });
        expect(compiled.$ref).toBe("#/$defs/Tree");
        const defs = compiled.$defs as Record<string, Record<string, unknown>>;
        const props = defs.Tree?.properties as Record<
          string,
          Record<string, unknown>
        >;
        expect(props.kind).toEqual({ const: label });
        expect(props.value).toEqual({ type: "number" });
        expect(props.children).toEqual({
          items: { $ref: "#/$defs/Tree" },
          type: "array",
        });
      })
  );

  it.effect.prop(
    "lionProgramJsonSchema accepts valid programs and rejects hallucinated stdlib names, malformed forms, wrong-arity relations, and mutations in query mode",
    {
      n: smallPos,
      hallucinated: Arbitrary.schema(
        Schema.Literals([
          "array/first",
          "list/head",
          "math/add",
          "string/append",
        ])
      ),
    },
    ({ n, hallucinated }) =>
      Effect.gen(function* () {
        const database = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["schema", "Pos", "value/integer?"],
            ["relation", "edge", ["from", "to"]],
          ],
          safeStdlib,
          { database }
        );
        const full = lionProgramJsonSchema({
          database,
          functions: Object.keys(stdlib),
          mode: "full",
        });
        const fullDefs = full.$defs as Record<string, JsonSchema>;
        const query = lionProgramJsonSchema({
          database,
          functions: Object.keys(safeStdlib),
          mode: "query",
        });
        const queryDefs = query.$defs as Record<string, JsonSchema>;

        // Valid Lion programs (including return contracts, custom merges, was, local defines, and exact-arity relation calls) pass.
        const validFull = [
          "begin",
          [
            "define",
            "inc",
            [
              "lambda",
              [["x", "value/integer?"]],
              ["number/add", "x", n],
              "Pos",
            ],
          ],
          ["fact", ["edge", "a", "b"]],
          [
            "invariant",
            [
              "and",
              ["was", ["edge", "?x", "?y"]],
              ["not", ["edge", "?x", "?y"]],
            ],
            { assert: "none" },
          ],
          ["inc", n],
        ];
        expect(matchesJsonSchema(validFull, full, fullDefs)).toBe(true);

        // Hallucinated namespaced stdlib call is rejected even in full mode!
        expect(matchesJsonSchema([hallucinated, n], full, fullDefs)).toBe(
          false
        );

        // Malformed special forms are rejected!
        expect(matchesJsonSchema(["lambda", n], full, fullDefs)).toBe(false);
        expect(
          matchesJsonSchema(["invariant", ["edge", "?x", "?y"]], full, fullDefs)
        ).toBe(false);

        // Wrong-arity call to a declared database relation is rejected!
        expect(matchesJsonSchema(["edge", "a"], full, fullDefs)).toBe(false);
        expect(matchesJsonSchema(["edge", "a", "b", "c"], full, fullDefs)).toBe(
          false
        );
        expect(matchesJsonSchema(["edge", "a", "b"], full, fullDefs)).toBe(
          true
        );

        // Query mode allows read-only queries and forbids mutations (`fact`).
        expect(
          matchesJsonSchema(
            ["find", "?y", ["edge", "a", "?y"]],
            query,
            queryDefs
          )
        ).toBe(true);
        expect(
          matchesJsonSchema(["fact", ["edge", "a", "b"]], query, queryDefs)
        ).toBe(false);
      })
  );

  it.prop(
    "resolves every $ref across all modes, covers every SPECIAL_FORM_NAMES entry in full mode, and validates binary != expressions",
    {
      left: smallPos,
      mode: Arbitrary.schema(Schema.Literals(["full", "mutation", "query"])),
      right: smallPos,
    },
    ({ left, mode, right }) => {
      const schema = lionProgramJsonSchema({ mode });
      const defs = schema.$defs as Record<string, JsonSchema>;

      const collectRefs = (node: unknown, out: string[]): void => {
        if (Array.isArray(node)) {
          for (const item of node) {
            collectRefs(item, out);
          }
          return;
        }
        if (typeof node === "object" && node !== null) {
          const rec = node as Record<string, unknown>;
          if (typeof rec.$ref === "string") {
            out.push(rec.$ref);
          }
          for (const value of Object.values(rec)) {
            collectRefs(value, out);
          }
        }
      };

      const refs: string[] = [];
      collectRefs(schema, refs);
      for (const ref of refs) {
        expect(ref.startsWith("#/$defs/")).toBe(true);
        const key = ref.slice("#/$defs/".length);
        expect(defs[key]).toBeDefined();
      }

      if (mode === "full") {
        const branches = (defs.CallExpression?.anyOf ?? []) as readonly {
          readonly $ref?: string;
        }[];
        const definedHeads = new Set<string>();
        for (const branch of branches) {
          const key = branch.$ref?.slice("#/$defs/".length);
          const def = key ? defs[key] : undefined;
          let variants: readonly JsonSchema[] = [];
          if (Array.isArray(def?.anyOf)) {
            variants = def.anyOf as readonly JsonSchema[];
          } else if (def !== undefined) {
            variants = [def];
          }
          for (const variant of variants) {
            const head = (
              variant.prefixItems as
                | readonly { readonly const?: string }[]
                | undefined
            )?.[0]?.const;
            if (head !== undefined) {
              definedHeads.add(head);
            }
          }
        }
        for (const formName of SPECIAL_FORM_NAMES) {
          expect(definedHeads.has(formName)).toBe(true);
        }
      }

      // Binary `!=` is valid in full, query, and mutation modes; unary `!=` is rejected.
      expect(matchesJsonSchema(["!=", left, right], schema, defs)).toBe(true);
      expect(matchesJsonSchema(["!=", left], schema, defs)).toBe(false);
    }
  );

  it.prop(
    "derives QueryOptions, RelationOptions, and merge aggregate ops directly from FORM_OPTIONS and BUILTIN_AGGREGATE_OPS",
    {
      aggIdx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            minimum: 0,
            maximum: BUILTIN_AGGREGATE_OPS.length - 1,
          })
        )
      ),
      stats: Arbitrary.schema(Schema.Boolean),
    },
    ({ aggIdx, stats }) => {
      const schema = lionProgramJsonSchema({ mode: "full" });
      const defs = schema.$defs as Record<string, JsonSchema>;
      const queryProps = Object.keys(
        (defs.QueryOptions?.properties ?? {}) as Record<string, unknown>
      ).sort();
      const relProps = Object.keys(
        (defs.RelationOptions?.properties ?? {}) as Record<string, unknown>
      ).sort();
      expect(queryProps).toEqual([...FORM_OPTIONS.query.names].sort());
      expect(relProps).toEqual([...FORM_OPTIONS.relation.names].sort());

      const aggOp = BUILTIN_AGGREGATE_OPS[aggIdx] as string;
      expect(
        matchesJsonSchema(
          ["query", ["edge", "?a", "?b"], { stats }],
          schema,
          defs
        )
      ).toBe(true);
      expect(
        matchesJsonSchema(
          [
            "relation",
            "item",
            ["id", "score", "body"],
            {
              backfill: { score: 0 },
              certified: true,
              description: "Item table",
              fulltext: ["body"],
              history: false,
              key: ["id"],
              merge: { score: aggOp },
              references: { id: ["other", "id"] },
              synonyms: ["entry"],
            },
          ],
          schema,
          defs
        )
      ).toBe(true);
      expect(
        matchesJsonSchema(
          [
            "relation",
            "item",
            ["id", "score"],
            { key: ["id"], merge: { score: "aggregate/notReal" } },
          ],
          schema,
          defs
        )
      ).toBe(false);
    }
  );
});
