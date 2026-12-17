import { expect, it } from "@effect/vitest";
import { createKernel } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  checkDirectionalSchemaCompat,
  diffContracts,
  ingestContractSpecDocument,
} from "../index.ts";

const intBound = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 500 }))
);

it.prop(
  "compares HTTP method and path, preserves numeric and length boundaries, and fails closed on unmodeled keywords",
  { n: intBound },
  ({ n }) => {
    const paths = {
      "/orders": { get: { responses: { 200: { description: "ok" } } } },
    };
    const doc = (field: object) => ({
      openapi: "3.1.0",
      info: { title: "orders", version: "1" },
      paths,
      components: {
        schemas: {
          Order: {
            type: "object",
            properties: { id: { type: "integer", ...field } },
            required: ["id"],
          },
        },
      },
    });
    const initial = doc({});
    for (const after of [
      { ...initial, paths: {} },
      { ...initial, paths: { "/orders": { post: paths["/orders"].get } } },
      doc({ minimum: n }),
    ]) {
      const diff = diffContracts(initial, after, { strategy: "FULL" });
      expect(diff.ok).toBe(false);
      expect(diff.breakingCount).toBeGreaterThan(0);
      expect(diff.impacts.length).toBeGreaterThan(0);
      expect(diff.impacts[0]?.why.kind).toBe("derived");
    }

    const unresolved = diffContracts(
      initial,
      doc({ $ref: `#/components/schemas/Missing${n}` })
    );
    expect(unresolved.ok).toBe(false);
    expect(unresolved.findings.length).toBeGreaterThan(0);

    const accepted = (v: number, min: number) => v >= min;
    for (const v of [n - 1, n, n + 1]) {
      if (accepted(v, n)) {
        expect(accepted(v, n - 1)).toBe(true);
      }
    }
    expect(
      diffContracts(doc({ minimum: n }), doc({ minimum: n - 1 }), {
        strategy: "BACKWARD",
      }).ok
    ).toBe(true);

    // String and array length bounds are checked directionally.
    const len = Math.abs(n) % 20;
    const strTight = { type: "string", minLength: len + 2, maxLength: len + 5 };
    const strWide = { type: "string", minLength: len + 1, maxLength: len + 8 };
    expect(
      checkDirectionalSchemaCompat(strTight, strWide, "BACKWARD").verdict
    ).toBe("compatible");
    expect(
      checkDirectionalSchemaCompat(strTight, strWide, "FORWARD").verdict
    ).toBe("breaking");

    const arrTight = {
      type: "array",
      items: { type: "integer" },
      minItems: len + 2,
      maxItems: len + 5,
    };
    const arrWide = {
      type: "array",
      items: { type: "number" },
      minItems: len + 1,
      maxItems: len + 8,
    };
    expect(
      checkDirectionalSchemaCompat(arrTight, arrWide, "BACKWARD").verdict
    ).toBe("compatible");
    expect(
      checkDirectionalSchemaCompat(arrTight, arrWide, "FORWARD").verdict
    ).toBe("breaking");

    // Unmodeled keywords and HTTP operation mutations fail closed as unknown.
    for (const after of [
      doc({ multipleOf: 2 }),
      {
        ...initial,
        paths: {
          "/orders": { get: { responses: { 200: { content: {} } } } },
        },
      },
    ]) {
      const result = diffContracts(initial, after, { strategy: "FULL" });
      expect(result.ok).toBe(false);
      expect(result.unknownSchemaCount).toBeGreaterThan(0);
    }

    expect(diffContracts(initial, initial, { strategy: "FULL" }).ok).toBe(true);

    // Exact integer exclusiveMinimum equivalence & numeric widening (integer -> number).
    expect(
      checkDirectionalSchemaCompat(
        { type: "integer", exclusiveMinimum: n - 1 },
        { type: "integer", minimum: n },
        "FULL"
      ).verdict
    ).toBe("compatible");
    expect(
      checkDirectionalSchemaCompat(
        { type: "integer", minimum: n },
        { type: "number", minimum: n - 1 },
        "BACKWARD"
      ).verdict
    ).toBe("compatible");
    expect(
      checkDirectionalSchemaCompat(
        { type: "integer", minimum: n },
        { type: "number", minimum: n - 1 },
        "FORWARD"
      ).verdict
    ).toBe("breaking");

    // OpenAPI 3.1 nullable type arrays & wire-tag-safe property keys ($rat).
    expect(
      checkDirectionalSchemaCompat(
        { type: "string" },
        { type: ["string", "null"] },
        "BACKWARD"
      ).verdict
    ).toBe("compatible");
    expect(
      checkDirectionalSchemaCompat(
        { type: "string" },
        { type: ["string", "null"] },
        "FORWARD"
      ).verdict
    ).toBe("breaking");
    const wireCollisionDoc = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "WireSafe",
      type: "object",
      properties: { $rat: { type: "string" } },
      required: ["$rat"],
    };
    const wireReport = ingestContractSpecDocument(wireCollisionDoc);
    expect(wireReport.kind).toBe("json-schema");
    expect(createKernel().eval(wireReport.lionProgram).tag).toBe("ok");
    expect(
      checkDirectionalSchemaCompat(wireCollisionDoc, wireCollisionDoc, "FULL")
        .verdict
    ).toBe("compatible");
  },
  { arbitrary: { runs: 10 } }
);
