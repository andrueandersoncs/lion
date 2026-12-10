/**
 * When an object function fails, its error says what went wrong, so the
 * editor, the docs, and the command line can show more than the error's name.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";

const quote = (value: unknown) => ["quote", value];

/** Runs a program that must fail, and returns its error. */
const failure = (program: unknown) =>
  run(program, stdlib).pipe(
    Effect.flip,
    Effect.map((error) => error as { _tag?: unknown; message?: unknown })
  );

const KEY = /^[a-z]{1,6}$/;

const RESERVED_LION_NAMES: ReadonlySet<string> = new Set([
  "and",
  "begin",
  "cond",
  "define",
  "else",
  "exists",
  "fact",
  "false",
  "find",
  "forall",
  "if",
  "implies",
  "in",
  "lambda",
  "let",
  "match",
  "not",
  "null",
  "or",
  "query",
  "quote",
  "rule",
  "schema",
  "true",
]);

const key = Arbitrary.schema(Schema.String.check(Schema.isPattern(KEY)));
const relKey = Arbitrary.filter(key, (name) => !RESERVED_LION_NAMES.has(name));

const keys = Arbitrary.filter(
  Arbitrary.array(key, { minLength: 1, maxLength: 4 }),
  (list) => new Set(list).size === list.length
);

const notAnObject = Arbitrary.schema(
  Schema.Union([Schema.Int, Schema.Boolean, Schema.Null, Schema.String])
);

describe("object function errors", () => {
  it.effect.prop(
    "name a missing key",
    { present: keys, missing: key },
    ({ present, missing }) =>
      Effect.gen(function* () {
        if (present.includes(missing)) {
          return;
        }
        const record = Object.fromEntries(present.map((k) => [k, 1]));
        const error = yield* failure([
          "object/get-path",
          quote(record),
          quote(`${present[0]}.${missing}`),
        ]);
        expect(error._tag).toBe("PathTraversalError");
        expect(String(error.message)).toContain(missing);
        const top = yield* failure([
          "object/get-path",
          quote(record),
          quote(missing),
        ]);
        expect(top._tag).toBe("KeyNotFoundError");
        expect(String(top.message)).toContain(`"${missing}"`);
      })
  );

  it.effect.prop(
    "give the index and length of an index past the end",
    { list: Arbitrary.array(key, { maxLength: 4 }), extra: key },
    ({ list, extra }) =>
      Effect.gen(function* () {
        const index = list.length + extra.length;
        const error = yield* failure([
          "object/get-path",
          quote({ items: list }),
          quote(`items.${index}`),
        ]);
        expect(error._tag).toBe("IndexOutOfBoundsError");
        expect(String(error.message)).toContain(String(index));
        expect(String(error.message)).toContain(String(list.length));
      })
  );

  it.effect.prop(
    "describe a value that is not an object, a method, or a class",
    { value: notAnObject, name: key },
    ({ value, name }) =>
      Effect.gen(function* () {
        const cases = [
          ["object/get", quote(value), quote(name)],
          ["object/call-method", quote({}), quote(name)],
          ["object/new", quote(value)],
        ];
        for (const program of cases) {
          const error = yield* failure(program);
          expect(String(error.message).length).toBeGreaterThan(0);
        }
        const method = yield* failure([
          "object/call-method",
          quote({}),
          quote(name),
        ]);
        expect(String(method.message)).toContain(`"${name}"`);
      })
  );

  it.effect.prop(
    "reject non-string keys across object/get, object/get-method, and object/call-method with catchable InvalidKeyError instead of crashing or coercing",
    {
      badKey: Arbitrary.schema(
        Schema.Union([Schema.Int, Schema.Boolean, Schema.Null])
      ),
      relName: relKey,
    },
    ({ badKey, relName }) =>
      Effect.gen(function* () {
        const coercedRecord = { [String(badKey)]: "coerced", [relName]: 1 };
        for (const call of [
          ["object/get", quote(coercedRecord), quote(badKey)],
          [
            "object/get",
            quote(coercedRecord),
            quote(badKey),
            quote("fallback"),
          ],
          ["object/get-method", quote(coercedRecord), quote(badKey)],
          ["object/call-method", quote(coercedRecord), quote(badKey)],
        ]) {
          const error = yield* failure(call);
          expect(error._tag).toBe("InvalidKeyError");
          expect(String(error.message)).toContain("A key must be a string");
        }

        const expectedHint = `the relation "${relName}". To mean the string itself, write ["quote", "${relName}"].`;
        for (const [call, expectedTag] of [
          [["object/get", "rec", relName], "InvalidKeyError"],
          [["object/get-method", "rec", relName], "InvalidKeyError"],
          [["object/call-method", "rec", relName], "InvalidKeyError"],
          [["object/get-path", "rec", relName], "InvalidPathError"],
          [["object/get-method-path", "rec", relName], "InvalidPathError"],
          [["object/call-method-path", "rec", relName], "InvalidPathError"],
          [["object/has?", "rec", relName], "LogicError"],
          [["object/set", "rec", relName, 2], "LogicError"],
          [["object/remove", "rec", relName], "LogicError"],
          [["string/concat", relName, quote("x")], "LogicError"],
        ] as const) {
          const error = yield* failure([
            "begin",
            ["relation", relName, ["col"]],
            ["define", "rec", quote(coercedRecord)],
            call,
          ]);
          expect(error._tag).toBe(expectedTag);
          expect(String(error.message)).toContain(expectedHint);
        }
      })
  );
});
