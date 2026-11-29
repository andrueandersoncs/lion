/**
 * Property-based & integration tests for:
 * - Apache Ossie 3-file YAML bundle export/import round-trip (`ossie.ts`)
 * - Format detection safety guard (`detectModelFormat`)
 * - MCP tools (`lion_check` fanout lint, `lion_eval` empty-result diagnostics,
 *   `lion_inspect` metadata + FKs, `lion_search`, `lion_answerable`)
 * - HTTP `/v1/ontology/*` routes (`search`, `answerable`, `fks`, `join-path`,
 *   `ossie`, `ossie/import`)
 */
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { LionClient } from "../client.ts";
import { handleMcpRequest } from "../mcp.ts";
import {
  detectModelFormat,
  exportOssieBundle,
  importOssieBundle,
  OSSIE_EXPORT_FILES,
  parseYaml,
} from "../ossie.ts";
import { startLionServer } from "../server.ts";

const boolArb = Arbitrary.schema(Schema.Boolean);
const tagNumArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
);

describe("Apache Ossie YAML interchange", () => {
  it.effect.prop(
    "round-trips relations, keys, descriptions, synonyms, certified flags, and references losslessly",
    { certified: boolArb, tag: tagNumArb },
    ({ certified, tag }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const desc = `Verified vendor table #${tag}: primary source`;
        yield* run(
          [
            "begin",
            [
              "relation",
              "supplier",
              ["id", "name", "region"],
              {
                certified,
                description: desc,
                key: ["id"],
                synonyms: ["vendor", "merchant"],
              },
            ],
            [
              "relation",
              "shipment",
              ["id", "supplier_id", "units"],
              {
                description: "Freight shipments",
                key: ["id"],
                references: { supplier_id: ["supplier", "id"] },
                synonyms: ["delivery"],
              },
            ],
          ],
          stdlib,
          { database: db }
        );

        const bundle = exportOssieBundle(db, { modelName: "supply_chain" });
        expect(Object.keys(bundle).sort()).toEqual(
          [...OSSIE_EXPORT_FILES].sort()
        );
        expect(
          detectModelFormat(parseYaml(bundle["semantic_model.yaml"]))
        ).toBe("ossie");
        expect(detectModelFormat({ data_layer: {} })).toBe("unknown");

        const imported = importOssieBundle(bundle);
        expect([...imported.relations].sort()).toEqual([
          "shipment",
          "supplier",
        ]);

        const restored = new LogicDatabase();
        yield* run(imported.program, stdlib, { database: restored });

        const supplier = restored.relations.get("supplier");
        const shipment = restored.relations.get("shipment");
        expect(supplier?.columns).toEqual(["id", "name", "region"]);
        expect(supplier?.key).toEqual([0]);
        expect(supplier?.description).toBe(desc);
        expect(supplier?.synonyms).toEqual(["vendor", "merchant"]);
        expect(supplier?.certified).toBe(certified);
        expect(shipment?.references).toEqual({
          supplier_id: ["supplier", "id"],
        });
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("MCP & HTTP semantic ontology and guardrail routes", () => {
  it.effect(
    "wires join-fanout lint, empty-result diagnostics, lion_search, lion_answerable, and Ossie HTTP endpoints end-to-end",
    () =>
      Effect.gen(function* () {
        const server = yield* Effect.promise(() =>
          startLionServer({ port: 0 })
        );
        try {
          const session = server.session;
          yield* session.commit([
            "begin",
            [
              "relation",
              "supplier",
              ["id", "name", "budget"],
              {
                certified: true,
                description: "Approved vendor accounts",
                key: ["id"],
                synonyms: ["vendor"],
              },
            ],
            [
              "relation",
              "shipment",
              ["id", "supplier_id", "status"],
              {
                description: "Outbound freight deliveries",
                key: ["id"],
                references: { supplier_id: ["supplier", "id"] },
                synonyms: ["delivery"],
              },
            ],
            [
              "fact",
              ["supplier", "s1", "Acme", 100],
              ["shipment", "sh1", "s1", "Shipped"],
              ["shipment", "sh2", "s1", "Pending"],
            ],
          ]);

          // 1. lion_check catches aggregate join-fanout against live database
          const checkResp = yield* handleMcpRequest(session, {
            id: 1,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                program: [
                  "begin",
                  ["relation", "bad_total", ["total"]],
                  [
                    "rule",
                    ["bad_total", ["aggregate/sum", "?b"]],
                    ["supplier", "?s", "?n", "?b"],
                    ["shipment", "?sh", "?s", "?st"],
                  ],
                ],
              },
              name: "lion_check",
            },
          });
          const checkData = (
            checkResp?.result as {
              readonly structuredContent: {
                readonly lints: readonly { readonly warning: string }[];
              };
            }
          ).structuredContent;
          expect(
            checkData.lints.some((l) => l.warning.includes("aggregate/sum"))
          ).toBe(true);

          // 2. lion_eval automatically attaches empty-result diagnostics on case mismatch
          const evalResp = yield* handleMcpRequest(session, {
            id: 2,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                program: ["find", "?id", ["shipment", "?id", "?s", "shipped"]],
              },
              name: "lion_eval",
            },
          });
          const evalData = (
            evalResp?.result as {
              readonly structuredContent: {
                readonly diagnostics: readonly {
                  readonly caseMatches?: readonly string[];
                }[];
                readonly value: unknown[];
              };
            }
          ).structuredContent;
          expect(evalData.value).toEqual([]);
          expect(evalData.diagnostics[0]?.caseMatches).toEqual(["Shipped"]);

          // 3. lion_search + lion_answerable MCP tools
          const searchResp = yield* handleMcpRequest(session, {
            id: 3,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                query: "delivery",
                seenRelations: ["supplier"],
              },
              name: "lion_search",
            },
          });
          const searchData = (
            searchResp?.result as {
              readonly structuredContent: {
                readonly hits: readonly {
                  readonly joinPaths?: readonly unknown[];
                  readonly name: string;
                }[];
              };
            }
          ).structuredContent;
          expect(searchData.hits[0]?.name).toBe("shipment");
          expect(searchData.hits[0]?.joinPaths?.length).toBe(1);

          const ansResp = yield* handleMcpRequest(session, {
            id: 4,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: { concepts: ["vendor", "delivery", "invoice_tax"] },
              name: "lion_answerable",
            },
          });
          const ansData = (
            ansResp?.result as {
              readonly structuredContent: {
                readonly answerable: boolean;
                readonly missing: readonly string[];
              };
            }
          ).structuredContent;
          expect(ansData.answerable).toBe(false);
          expect(ansData.missing).toEqual(["invoice_tax"]);

          // 4. HTTP /v1/ontology/* routes end-to-end
          const fksRes = yield* Effect.promise(() =>
            fetch(`${server.url}/v1/ontology/fks`).then((r) => r.json())
          );
          expect(
            (fksRes as { readonly foreignKeys: readonly unknown[] }).foreignKeys
              .length
          ).toBeGreaterThanOrEqual(1);

          const pathRes = yield* Effect.promise(() =>
            fetch(
              `${server.url}/v1/ontology/join-path?from=supplier&to=shipment`
            ).then((r) => r.json())
          );
          expect((pathRes as { readonly found: boolean }).found).toBe(true);

          const searchHttp = yield* Effect.promise(() =>
            fetch(`${server.url}/v1/ontology/search`, {
              body: JSON.stringify({ query: "vendor" }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }).then((r) => r.json())
          );
          expect(
            (searchHttp as { readonly hits: readonly { name: string }[] })
              .hits[0]?.name
          ).toBe("supplier");

          const ansHttp = yield* Effect.promise(() =>
            fetch(`${server.url}/v1/ontology/answerable`, {
              body: JSON.stringify({
                question: "Show vendor delivery counts",
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }).then((r) => r.json())
          );
          expect(
            (ansHttp as { readonly coverage: number }).coverage
          ).toBeGreaterThanOrEqual(0.5);

          const ossieRes = (yield* Effect.promise(() =>
            fetch(`${server.url}/v1/ontology/ossie`).then((r) => r.json())
          )) as { readonly files: Record<string, string> };
          expect(ossieRes.files["semantic_model.yaml"]).toContain("supplier");

          // 5. Typed LionClient SDK methods end-to-end
          const client = new LionClient({ baseUrl: server.url });
          const emptyEval = yield* Effect.promise(() =>
            client.eval(["find", "?id", ["shipment", "?id", "?s", "shipped"]])
          );
          expect(emptyEval.value).toEqual([]);
          expect(emptyEval.diagnostics?.[0]?.caseMatches).toEqual(["Shipped"]);

          const sdkFks = yield* Effect.promise(() =>
            client.discoverForeignKeys()
          );
          expect(sdkFks.foreignKeys.length).toBeGreaterThanOrEqual(1);

          const sdkPath = yield* Effect.promise(() =>
            client.findJoinPath("supplier", "shipment")
          );
          expect(sdkPath.found).toBe(true);

          const sdkSearch = yield* Effect.promise(() =>
            client.searchOntology("vendor", { seenRelations: ["shipment"] })
          );
          expect(sdkSearch.hits[0]?.name).toBe("supplier");

          const sdkAnswerable = yield* Effect.promise(() =>
            client.checkAnswerable(["vendor", "delivery"])
          );
          expect(sdkAnswerable.answerable).toBe(true);

          const sdkOssie = yield* Effect.promise(() =>
            client.exportOssie({ modelName: "sdk_model" })
          );
          expect(sdkOssie.files["semantic_model.yaml"]).toContain("sdk_model");

          // Import exported Ossie bundle into a fresh server via LionClient
          const fresh = yield* Effect.promise(() =>
            startLionServer({ port: 0 })
          );
          try {
            const freshClient = new LionClient({ baseUrl: fresh.url });
            const importRes = yield* Effect.promise(() =>
              freshClient.importOssie(sdkOssie.files)
            );
            expect([...importRes.importedRelations].sort()).toEqual([
              "shipment",
              "supplier",
            ]);
          } finally {
            yield* Effect.promise(() => fresh.close());
          }
        } finally {
          yield* Effect.promise(() => server.close());
        }
      })
  );
});
