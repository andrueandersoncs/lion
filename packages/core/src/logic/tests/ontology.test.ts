/**
 * Property-based tests for Lion's semantic ontology layer (`@lionlang/core/logic/ontology`):
 * - Lossless relation metadata (`description`, `synonyms`, `certified`, `references`)
 *   round-trip through snapshots (`saveDatabase`/`loadDatabase`) and Prolly trees.
 * - Foreign-key discovery (declared + data-confirmed value containment + dense
 *   0..16 small-domain false-positive guard).
 * - Shortest undirected join-path BFS across multi-hop relation chains.
 * - Semantic search ranking (synonyms, camelCase/snake_case, certified boost,
 *   join-path expansion) and pre-flight answerability coverage grading.
 * - Empty-result single-filter probing (case mismatch, type mismatch, numeric
 *   range bounds, and conjunction-only emptiness).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import {
  checkAnswerable,
  discoverForeignKeys,
  findJoinPath,
  probeEmptyQuery,
  profileRelationUniqueness,
  searchOntology,
} from "@/logic/ontology";
import {
  loadDatabaseFromProlly,
  MemoryBlockStore,
  snapshotDatabaseToProlly,
} from "@/logic/prolly";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { stdlib } from "@/modules";

const boolArb = Arbitrary.schema(Schema.Boolean);
const chainLenArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }))
);
const idStartArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 500 }))
);
const smallCodeArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
);

describe("relation ontology metadata persistence", () => {
  it.effect.prop(
    "round-trips description, synonyms, certified, and references through snapshots and Prolly trees",
    { certified: boolArb, idStart: idStartArb },
    ({ certified, idStart }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const desc = `Verified supplier directory #${idStart}`;
        const synonyms = ["vendor", "provider"];
        yield* run(
          [
            "begin",
            [
              "relation",
              "supplier",
              ["id", "name"],
              {
                certified,
                description: desc,
                key: ["id"],
                synonyms,
              },
            ],
            [
              "relation",
              "shipment",
              ["id", "supplier_id", "amount"],
              {
                description: "Outbound freight deliveries",
                key: ["id"],
                references: { supplier_id: ["supplier", "id"] },
                synonyms: ["delivery"],
              },
            ],
            [
              "fact",
              ["supplier", idStart, "Acme"],
              ["shipment", idStart + 1000, idStart, 42],
            ],
          ],
          stdlib,
          { database: db }
        );

        // Snapshot round-trip
        const saved = yield* saveDatabase(db);
        const fromSnapshot = yield* loadDatabase(saved, stdlib);
        const snapSupplier = fromSnapshot.relations.get("supplier");
        const snapShipment = fromSnapshot.relations.get("shipment");
        expect(snapSupplier?.description).toBe(desc);
        expect(snapSupplier?.synonyms).toEqual(synonyms);
        expect(snapSupplier?.certified).toBe(certified);
        expect(snapShipment?.references).toEqual({
          supplier_id: ["supplier", "id"],
        });

        // Prolly tree round-trip
        const blocks = new MemoryBlockStore();
        const root = yield* snapshotDatabaseToProlly(db, blocks);
        const fromProlly = yield* loadDatabaseFromProlly(root, blocks, stdlib);
        const prollySupplier = fromProlly.relations.get("supplier");
        const prollyShipment = fromProlly.relations.get("shipment");
        expect(prollySupplier?.description).toBe(desc);
        expect(prollySupplier?.synonyms).toEqual(synonyms);
        expect(prollySupplier?.certified).toBe(certified);
        expect(prollyShipment?.references).toEqual({
          supplier_id: ["supplier", "id"],
        });
      }),
    { fastCheck: { numRuns: 15 } }
  );
});

describe("foreign-key discovery and join-path routing", () => {
  it.effect.prop(
    "infers data-confirmed FKs on non-tiny domains and rejects un-named dense 0..16 collisions",
    { baseId: idStartArb, code: smallCodeArb },
    ({ baseId, code }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "customer", ["id", "name"], { key: ["id"] }],
            [
              "relation",
              "rating_level",
              ["level", "label"],
              { key: ["level"] },
            ],
            [
              "relation",
              "invoice",
              ["id", "buyer_ref", "score"],
              { key: ["id"] },
            ],
            [
              "fact",
              ["customer", baseId, "Alice"],
              ["customer", baseId + 1, "Bob"],
              ["rating_level", code, "Good"],
              ["rating_level", code + 1, "Great"],
              ["invoice", 9001, baseId, code],
              ["invoice", 9002, baseId + 1, code + 1],
            ],
          ],
          stdlib,
          { database: db }
        );

        const profile = profileRelationUniqueness(db, "customer");
        expect(profile?.rowCount).toBe(2);
        expect(profile?.columns[0]?.isUnique).toBe(true);

        const fks = discoverForeignKeys(db);
        // buyer_ref -> customer.id has values >= 100, so containment infers it
        expect(
          fks.some(
            (e) =>
              e.from === "invoice" &&
              e.fromColumn === "buyer_ref" &&
              e.to === "customer" &&
              e.toColumn === "id" &&
              e.source === "inferred"
          )
        ).toBe(true);
        // invoice.score has small integers in 1..6 and does NOT name rating_level,
        // so the dense 0..16 guard prevents a spurious FK!
        expect(
          fks.some(
            (e) =>
              e.from === "invoice" &&
              e.fromColumn === "score" &&
              e.to === "rating_level"
          )
        ).toBe(false);
      }),
    { fastCheck: { numRuns: 20 } }
  );

  it.effect.prop(
    "finds the shortest undirected join path across relation chains of length 2..4",
    { chainLen: chainLenArb },
    ({ chainLen }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const forms: unknown[] = [["relation", "r0", ["id"], { key: ["id"] }]];
        for (let i = 1; i < chainLen; i += 1) {
          forms.push([
            "relation",
            `r${i}`,
            ["id", `r${i - 1}_id`],
            {
              key: ["id"],
              references: { [`r${i - 1}_id`]: [`r${i - 1}`, "id"] },
            },
          ]);
        }
        yield* run(["begin", ...forms], stdlib, { database: db });

        const forward = findJoinPath(db, `r${chainLen - 1}`, "r0");
        const reverse = findJoinPath(db, "r0", `r${chainLen - 1}`);
        expect(forward).toHaveLength(chainLen - 1);
        expect(reverse).toHaveLength(chainLen - 1);
        expect(forward?.[0]?.from).toBe(`r${chainLen - 1}`);
        expect(forward?.at(-1)?.to).toBe("r0");
        expect(reverse?.[0]?.from).toBe("r0");
        expect(reverse?.at(-1)?.to).toBe(`r${chainLen - 1}`);
      }),
    { fastCheck: { numRuns: 15 } }
  );
});

describe("semantic ontology search and answerability", () => {
  it.effect.prop(
    "ranks certified relations above uncertified peers, resolves synonyms + join paths, and grades answerability coverage",
    { certifiedWins: boolArb },
    ({ certifiedWins }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            [
              "relation",
              "vendor_a",
              ["id", "name"],
              {
                certified: certifiedWins,
                description: "Supplier directory",
                key: ["id"],
                synonyms: ["supplier"],
              },
            ],
            [
              "relation",
              "vendor_b",
              ["id", "name"],
              {
                certified: !certifiedWins,
                description: "Supplier directory",
                key: ["id"],
                synonyms: ["supplier"],
              },
            ],
            [
              "relation",
              "order_line",
              ["id", "vendor_id", "grossRevenue"],
              {
                key: ["id"],
                references: { vendor_id: ["vendor_a", "id"] },
              },
            ],
          ],
          stdlib,
          { database: db }
        );

        const hits = searchOntology(db, "supplier");
        expect(hits.length).toBeGreaterThanOrEqual(2);
        expect(hits[0]?.name).toBe(certifiedWins ? "vendor_a" : "vendor_b");

        const expanded = searchOntology(db, "gross revenue", {
          seenRelations: ["vendor_a"],
        });
        expect(expanded[0]?.name).toBe("order_line");
        expect(expanded[0]?.joinPaths?.[0]?.length).toBe(1);

        const full = checkAnswerable(db, ["supplier", "revenue"]);
        expect(full.answerable).toBe(true);
        expect(full.coverage).toBe(1);
        expect(full.missing).toEqual([]);

        const partial = checkAnswerable(db, [
          "supplier",
          "quantum_flux_capacitor",
        ]);
        expect(partial.answerable).toBe(false);
        expect(partial.coverage).toBe(0.5);
        expect(partial.missing).toEqual(["quantum_flux_capacitor"]);
      }),
    { fastCheck: { numRuns: 10 } }
  );
});

describe("empty-result single-filter probing", () => {
  it.effect.prop(
    "diagnoses case mismatches, type mismatches, out-of-range bounds, and conjunction-only emptiness",
    { maxVal: idStartArb },
    ({ maxVal }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "order", ["id", "status", "region", "amount"]],
            [
              "fact",
              ["order", 101, "Shipped", "US", maxVal - 50],
              ["order", 102, "Pending", "EU", maxVal],
            ],
          ],
          stdlib,
          { database: db }
        );

        // Case mismatch: "shipped" vs "Shipped"
        const caseDiags = probeEmptyQuery(db, [
          "find",
          ["?id"],
          ["order", "?id", "shipped", "?r", "?a"],
        ]);
        expect(caseDiags).toHaveLength(1);
        expect(caseDiags[0]?.kind).toBe("empty-filter");
        expect(caseDiags[0]?.caseMatches).toEqual(["Shipped"]);

        // Type mismatch: "101" (string) vs 101 (number)
        const typeDiags = probeEmptyQuery(db, [
          "find",
          ["?s"],
          ["order", "101", "?s", "?r", "?a"],
        ]);
        expect(typeDiags).toHaveLength(1);
        expect(typeDiags[0]?.typeMismatches).toEqual([101]);

        // Numeric bound out of range
        const rangeDiags = probeEmptyQuery(db, [
          "find",
          ["?id"],
          [
            "and",
            ["order", "?id", "?s", "?r", "?a"],
            ["number/>", "?a", maxVal + 100],
          ],
        ]);
        expect(rangeDiags).toHaveLength(1);
        expect(rangeDiags[0]?.numericRange).toEqual({
          max: maxVal,
          min: maxVal - 50,
        });

        // Conjunction-only emptiness: "Shipped" exists and "EU" exists, just not together
        const conjDiags = probeEmptyQuery(db, [
          "find",
          ["?id"],
          ["order", "?id", "Shipped", "EU", "?a"],
        ]);
        expect(conjDiags.length).toBe(2);
        expect(conjDiags.every((d) => d.kind === "conjunction-empty")).toBe(
          true
        );
      }),
    { fastCheck: { numRuns: 15 } }
  );
});
