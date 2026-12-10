import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  type ContractIngestFinding,
  checkContractSchemaCompat,
  classifyRefDiagnostic,
  contractReportToCatalogSnapshot,
  diffArchitectureCatalogs,
  diffContracts,
  ingestContractSpecDocument as ingestContractSpec,
  ingestContractSpecFile as ingestContractSpecFromFile,
  ingestContractSpecText,
  isPathContainedInRoot,
  isSafeLocalRefPath,
  renderArchitectureBlastRadiusMarkdown,
} from "../index.ts";

const IDENT_RE = /^[a-z][a-z0-9_]{2,10}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);

describe("EventCatalog v5 Stage-1 Outer-Package Adoptions", () => {
  describe("Adoption 1: Declarative Contract-Spec Discovery & Ingestor", () => {
    it.effect.prop(
      "ingests AsyncAPI 3.0 contracts into executable Lion Datalog relations with inferred edges, SHA-256 provenance, and SSRF $ref blocking",
      {
        channelSlug: identArb,
        domainSlug: identArb,
        serviceSlug: identArb,
      },
      ({ channelSlug, domainSlug, serviceSlug }) =>
        Effect.gen(function* () {
          const doc = {
            asyncapi: "3.0.0",
            channels: {
              [channelSlug]: {
                messages: {
                  orderCreated: {
                    payload: {
                      properties: {
                        amount: { type: "number" },
                        id: { type: "string" },
                      },
                      required: ["id"],
                      type: "object",
                    },
                  },
                },
              },
            },
            components: {
              schemas: {
                BlockedRef: {
                  $ref: "https://169.254.169.254/latest/meta-data",
                },
              },
            },
            info: {
              title: serviceSlug,
              version: "2.1.0",
              "x-domain": domainSlug,
              "x-owner": "team-checkout",
            },
            operations: {
              publishOrder: {
                action: "send",
                channel: { $ref: `#/channels/${channelSlug}` },
              },
            },
          };

          const report = ingestContractSpec(doc, `repo://${serviceSlug}.json`);
          expect(report.kind).toBe("asyncapi");
          expect(report.sha256).toMatch(SHA256_HEX_RE);
          expect(report.services).toHaveLength(1);
          expect(report.services[0]?.domain).toBe(domainSlug);
          expect(report.edges).toHaveLength(1);
          expect(report.edges[0]?.presence).toBe("inferred");
          expect(
            report.findings.some(
              (f: ContractIngestFinding) => f.kind === "external_ref_blocked"
            )
          ).toBe(true);
          expect(
            report.findings.some(
              (f: ContractIngestFinding) =>
                f.kind === "vendor_extension_preserved"
            )
          ).toBe(true);

          // Execute the emitted Lion Datalog program and verify relations + schemas.
          const queried = (yield* run(
            [
              "begin",
              ...report.lionProgram.slice(1),
              {
                blocked: [
                  "find",
                  "?p",
                  ["ingest_finding", "?_", "external_ref_blocked", "?p", "?_"],
                ],
                edges: [
                  "find",
                  ["array/make", "?from", "?to", "?pres"],
                  ["contract_edge", "?from", "?to", "?_", "?_", "?pres"],
                ],
                services: [
                  "find",
                  ["array/make", "?id", "?dom"],
                  ["contract_service", "?id", "?dom", "?_", "?_", "asyncapi"],
                ],
                validPayload: [
                  "schema/fits?",
                  { amount: 42, id: "ord_1" },
                  "Contract_orderCreated",
                ],
              },
            ],
            safeStdlib
          )) as {
            readonly blocked: readonly string[];
            readonly edges: readonly (readonly [string, string, string])[];
            readonly services: readonly (readonly [string, string])[];
            readonly validPayload: boolean;
          };

          expect(queried.services).toEqual([[serviceSlug, domainSlug]]);
          expect(queried.edges).toEqual([
            [serviceSlug, channelSlug, "inferred"],
          ]);
          expect(queried.blocked.length).toBeGreaterThan(0);
          expect(queried.validPayload).toBe(true);
        })
    );

    it.effect.prop(
      "ingests OpenAPI 3.1 and Apache Avro 1.12 contracts into validatable Lion schemas",
      { fieldName: identArb, recordName: identArb },
      ({ fieldName, recordName }) =>
        Effect.gen(function* () {
          const avro = {
            fields: [
              { name: fieldName, type: "string" },
              { default: 0, name: "count", type: ["null", "int"] },
            ],
            name: recordName,
            namespace: "analytics",
            type: "record",
          };
          const avroReport = ingestContractSpec(
            avro,
            `repo://${recordName}.avsc`
          );
          expect(avroReport.kind).toBe("avro");
          expect(avroReport.services[0]?.domain).toBe("analytics");

          const openapi = {
            components: {
              schemas: {
                [recordName]: {
                  properties: { [fieldName]: { type: "string" } },
                  required: [fieldName],
                  type: "object",
                },
              },
            },
            info: { title: `${recordName}-api`, version: "1.0.0" },
            openapi: "3.1.0",
            paths: {
              "/orders": {
                post: { operationId: "createOrder" },
              },
            },
          };
          const oaReport = ingestContractSpec(
            openapi,
            `repo://${recordName}.openapi.json`
          );
          expect(oaReport.kind).toBe("openapi");
          expect(oaReport.edges[0]?.role).toBe("http_operation");

          const fits = (yield* run(
            [
              "begin",
              ...oaReport.lionProgram.slice(1),
              {
                bad: [
                  "schema/fits?",
                  { [fieldName]: 123 },
                  `Contract_${recordName}`,
                ],
                good: [
                  "schema/fits?",
                  { [fieldName]: "ok" },
                  `Contract_${recordName}`,
                ],
              },
            ],
            safeStdlib
          )) as { readonly bad: boolean; readonly good: boolean };
          expect(fits.good).toBe(true);
          expect(fits.bad).toBe(false);
        })
    );

    it.prop(
      "SSRF $ref guard rejects every remote scheme and traversal path",
      { host: identArb, pathSeg: identArb },
      ({ host, pathSeg }) => {
        expect(
          isSafeLocalRefPath(`https://${host}.example/${pathSeg}.json`)
        ).toBe(false);
        expect(isSafeLocalRefPath(`http://${host}/${pathSeg}`)).toBe(false);
        expect(isSafeLocalRefPath(`file:///${pathSeg}`)).toBe(false);
        expect(isSafeLocalRefPath(`../${pathSeg}.json`)).toBe(false);
        expect(classifyRefDiagnostic(`https://${host}.example/a.json`)).toBe(
          "external_blocked"
        );
        expect(classifyRefDiagnostic(`#/components/schemas/${pathSeg}`)).toBe(
          "internal"
        );
        expect(
          isPathContainedInRoot(`/${host}`, `/${host}/${pathSeg}.yaml`)
        ).toBe(true);
        expect(
          isPathContainedInRoot(`/${host}`, `/${host}-evil/${pathSeg}.yaml`)
        ).toBe(false);
      }
    );

    it.effect.prop(
      "ingests YAML AsyncAPI/OpenAPI contracts, resolves root-contained local $refs, blocks symlink escapes, and stops cyclic $refs",
      { fieldName: identArb, svcName: identArb },
      ({ fieldName, svcName }) =>
        Effect.gen(function* () {
          // Inline YAML with flow array, flow object, and inline comment.
          const yamlText = [
            "asyncapi: 3.0.0 # spec version",
            "info:",
            `  title: ${svcName}`,
            "  version: 1.2.0",
            "  x-domain: orders",
            "  x-owner: team-orders",
            "channels:",
            "  ordersCreated:",
            "    messages:",
            "      OrderEvent:",
            "        payload:",
            "          type: object",
            `          required: [${fieldName}]`,
            "          properties:",
            `            ${fieldName}: { type: string }`,
            "operations:",
            "  sendOrder:",
            "    action: send",
            "    channel: { $ref: '#/channels/ordersCreated' }",
          ].join("\n");

          const inlineReport = ingestContractSpecText(
            yamlText,
            `repo://${svcName}.yaml`
          );
          expect(inlineReport.kind).toBe("asyncapi");
          expect(inlineReport.services[0]?.id).toBe(svcName);
          expect(inlineReport.edges[0]?.channel).toBe("ordersCreated");
          expect(inlineReport.edges[0]?.presence).toBe("inferred");

          // File-based YAML + safe local $ref + symlink escape block + cycle stop.
          const baseDir = mkdtempSync(join(tmpdir(), "lion-contract-yaml-"));
          const rootDir = join(baseDir, "repo");
          const outsideDir = join(baseDir, "outside");
          try {
            mkdirSync(join(rootDir, "schemas"), { recursive: true });
            mkdirSync(outsideDir, { recursive: true });
            writeFileSync(
              join(outsideDir, "secret.yaml"),
              "type: object\nproperties:\n  secret:\n    type: string\n",
              "utf8"
            );
            symlinkSync(
              join(outsideDir, "secret.yaml"),
              join(rootDir, "schemas", "escape.yaml")
            );
            writeFileSync(
              join(rootDir, "schemas", "order.yaml"),
              [
                "definitions:",
                "  OrderPayload:",
                "    type: object",
                `    required: [${fieldName}]`,
                "    properties:",
                `      ${fieldName}:`,
                "        type: string",
              ].join("\n"),
              "utf8"
            );
            writeFileSync(
              join(rootDir, "schemas", "cyc-a.yaml"),
              "$ref: ./cyc-b.yaml\n",
              "utf8"
            );
            writeFileSync(
              join(rootDir, "schemas", "cyc-b.yaml"),
              "$ref: ./cyc-a.yaml\n",
              "utf8"
            );
            const entryYaml = join(rootDir, "api.yaml");
            writeFileSync(
              entryYaml,
              [
                "openapi: 3.1.0",
                "info:",
                `  title: ${svcName}-api`,
                "  version: 1.0.0",
                "components:",
                "  schemas:",
                "    Order:",
                "      $ref: ./schemas/order.yaml#/definitions/OrderPayload",
                "    BlockedEscape:",
                "      $ref: ./schemas/escape.yaml",
                "    Cyclic:",
                "      $ref: ./schemas/cyc-a.yaml",
              ].join("\n"),
              "utf8"
            );

            const fileReport = ingestContractSpecFromFile(entryYaml, rootDir);
            expect(fileReport.kind).toBe("openapi");
            expect(
              fileReport.findings.some(
                (f: ContractIngestFinding) => f.kind === "external_ref_blocked"
              )
            ).toBe(true);
            expect(
              fileReport.findings.some(
                (f: ContractIngestFinding) => f.kind === "unresolved_local_ref"
              )
            ).toBe(true);

            // Resolved Order schema validates live in Lion!
            const fits = (yield* run(
              [
                "begin",
                ...fileReport.lionProgram.slice(1),
                {
                  bad: ["schema/fits?", { [fieldName]: 999 }, "Contract_Order"],
                  good: [
                    "schema/fits?",
                    { [fieldName]: "ok" },
                    "Contract_Order",
                  ],
                },
              ],
              safeStdlib
            )) as { readonly bad: boolean; readonly good: boolean };
            expect(fits.good).toBe(true);
            expect(fits.bad).toBe(false);

            // contractReportToCatalogSnapshot feeds diffArchitectureCatalogs cleanly.
            const baseSnap = contractReportToCatalogSnapshot(fileReport);
            expect(baseSnap.messages.some((m) => m.id === "Order")).toBe(true);
          } finally {
            rmSync(baseDir, { force: true, recursive: true });
          }
        })
    );
  });

  describe("Adoption 2: Directional Semantic ArchitectureDiff & Blast Radius", () => {
    it.prop(
      "enforces BACKWARD vs FORWARD vs FULL asymmetry and reader-default relaxation via @lionlang/core schema/includes?",
      { extraField: identArb, msgId: identArb },
      ({ extraField, msgId }) => {
        const fieldA = `a_${extraField}`;
        const fieldB = `b_${extraField}`;
        const oldSchema = {
          properties: { [fieldA]: { type: "string" } },
          required: [fieldA],
          type: "object",
        };
        const newSchemaOptional = {
          properties: {
            [fieldA]: { type: "string" },
            [fieldB]: { type: "integer" },
          },
          required: [fieldA],
          type: "object",
        };
        const newSchemaRequiredWithDefault = {
          properties: {
            [fieldA]: { type: "string" },
            [fieldB]: { default: 1, type: "integer" },
          },
          required: [fieldA, fieldB],
          type: "object",
        };
        const newSchemaRequiredNoDefault = {
          properties: {
            [fieldA]: { type: "string" },
            [fieldB]: { type: "integer" },
          },
          required: [fieldA, fieldB],
          type: "object",
        };

        // Optional field added: Old <= New is true, New <= Old is false -> BACKWARD ok, FORWARD breaking, FULL breaking.
        const bwOpt = checkContractSchemaCompat(
          oldSchema,
          newSchemaOptional,
          "BACKWARD"
        );
        const fwOpt = checkContractSchemaCompat(
          oldSchema,
          newSchemaOptional,
          "FORWARD"
        );
        const fullOpt = checkContractSchemaCompat(
          oldSchema,
          newSchemaOptional,
          "FULL"
        );
        expect(bwOpt.verdict).toBe("compatible");
        expect(bwOpt.breaking).toBe(false);
        expect(fwOpt.verdict).toBe("breaking");
        expect(fwOpt.breaking).toBe(true);
        expect(fullOpt.verdict).toBe("breaking");

        // Reader default relaxation vs strict required field addition.
        const bwDefault = checkContractSchemaCompat(
          oldSchema,
          newSchemaRequiredWithDefault,
          "BACKWARD"
        );
        const bwStrict = checkContractSchemaCompat(
          oldSchema,
          newSchemaRequiredNoDefault,
          "BACKWARD"
        );
        expect(bwDefault.verdict).toBe("compatible");
        expect(bwStrict.verdict).toBe("breaking");

        // Unparseable schema surfaces explicitly as unknown (breaking=null), never silently compatible.
        const unk = checkContractSchemaCompat(
          oldSchema,
          { opaque: true },
          "BACKWARD"
        );
        expect(unk.schemaUnknown).toBe(true);
        expect(unk.breaking).toBeNull();
        expect(unk.verdict).toBe("unknown");

        // Full baseline-graph blast radius report maps impacted consumers & owning teams.
        const diff = diffArchitectureCatalogs(
          {
            messages: [
              {
                consumers: ["billing-svc", "analytics-svc"],
                id: msgId,
                producers: ["orders-svc"],
                rawSchema: oldSchema,
              },
              {
                consumers: ["shipping-svc"],
                id: `${msgId}_legacy`,
                producers: ["orders-svc"],
              },
            ],
            serviceOwners: {
              "analytics-svc": "team-data",
              "billing-svc": "team-finance",
              "shipping-svc": "team-fulfillment",
            },
          },
          {
            messages: [
              {
                consumers: ["billing-svc", "analytics-svc"],
                id: msgId,
                producers: ["orders-svc"],
                rawSchema: newSchemaRequiredNoDefault,
              },
            ],
          },
          "BACKWARD"
        );
        expect(diff.breakingCount).toBe(2);
        expect(diff.changes.map((c) => c.kind).sort()).toEqual([
          "message_removed",
          "schema_breaking_change",
        ]);
        expect(diff.impactedConsumers).toEqual([
          "analytics-svc",
          "billing-svc",
          "shipping-svc",
        ]);
        expect(diff.impactedTeams).toEqual([
          "team-data",
          "team-finance",
          "team-fulfillment",
        ]);

        const md = renderArchitectureBlastRadiusMarkdown(diff);
        expect(md).toContain("schema_breaking_change");
        expect(md).toContain("message_removed");
        expect(md).toContain("team-finance".length > 0 ? msgId : "");
      }
    );

    it.effect.prop(
      "diffContracts classifies OpenAPI/AsyncAPI schema breaks and attaches Datalog why provenance for impacted services",
      {
        fieldName: identArb,
        newField: identArb,
        svcName: identArb,
      },
      ({ fieldName, newField, svcName }) =>
        Effect.gen(function* () {
          if (fieldName === newField) {
            return;
          }
          const consumerSvc = `${svcName}-billing`;
          const baseSpec = {
            info: { title: `${svcName}-api`, version: "1.0.0" },
            openapi: "3.1.0",
            components: {
              schemas: {
                EventPayload: {
                  type: "object",
                  properties: { [fieldName]: { type: "string" } },
                  required: [fieldName],
                },
              },
            },
          };
          const compatSpec = {
            info: { title: `${svcName}-api`, version: "1.1.0" },
            openapi: "3.1.0",
            components: {
              schemas: {
                EventPayload: {
                  type: "object",
                  properties: {
                    [fieldName]: { type: "string" },
                    [newField]: { type: "string", default: "ok" },
                  },
                  required: [fieldName, newField],
                },
              },
            },
          };
          const breakingSpec = {
            info: { title: `${svcName}-api`, version: "2.0.0" },
            openapi: "3.1.0",
            components: {
              schemas: {
                EventPayload: {
                  type: "object",
                  properties: {
                    [fieldName]: { type: "string" },
                    [newField]: { type: "integer" },
                  },
                  required: [fieldName, newField],
                },
              },
            },
          };
          const compat = yield* diffContracts(baseSpec, compatSpec, {
            afterSnapshot: {
              messages: [
                {
                  consumers: [consumerSvc],
                  id: "EventPayload",
                  producers: [svcName],
                  rawSchema: compatSpec.components.schemas.EventPayload,
                },
              ],
              serviceOwners: { [consumerSvc]: "team-billing" },
            },
            beforeSnapshot: {
              messages: [
                {
                  consumers: [consumerSvc],
                  id: "EventPayload",
                  producers: [svcName],
                  rawSchema: baseSpec.components.schemas.EventPayload,
                },
              ],
              serviceOwners: { [consumerSvc]: "team-billing" },
            },
          });
          expect(compat.ok).toBe(true);
          expect(compat.breakingCount).toBe(0);

          const broken = yield* diffContracts(baseSpec, breakingSpec, {
            afterSnapshot: {
              messages: [
                {
                  consumers: [consumerSvc],
                  id: "EventPayload",
                  producers: [svcName],
                  rawSchema: breakingSpec.components.schemas.EventPayload,
                },
              ],
              serviceOwners: { [consumerSvc]: "team-billing" },
            },
            beforeSnapshot: {
              messages: [
                {
                  consumers: [consumerSvc],
                  id: "EventPayload",
                  producers: [svcName],
                  rawSchema: baseSpec.components.schemas.EventPayload,
                },
              ],
              serviceOwners: { [consumerSvc]: "team-billing" },
            },
          });
          expect(broken.ok).toBe(false);
          expect(broken.breakingCount).toBeGreaterThanOrEqual(1);
          expect(broken.impacts.length).toBeGreaterThanOrEqual(1);
          const impact = broken.impacts[0];
          expect(impact?.service).toBe(consumerSvc);
          expect(impact?.team).toBe("team-billing");
          expect(JSON.stringify(impact?.why)).toContain("contract_change");
        }),
      { arbitrary: { runs: 10 } }
    );
  });
});
