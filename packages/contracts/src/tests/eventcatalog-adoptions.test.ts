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
import {
  createKernel,
  type JsonExpr,
  type Val,
  valToJson,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  type ContractIngestFinding,
  checkDirectionalSchemaCompat,
  classifyRefDiagnostic,
  computeArchitectureDiffBlastRadius,
  contractReportToCatalogSnapshot,
  diffContracts,
  ingestContractSpecDocument,
  ingestContractSpecFile,
  ingestContractSpecText,
  isPathContainedInRoot,
  isSafeLocalRefPath,
  renderArchitectureDiffMarkdown,
} from "../index.ts";

const IDENT_RE = /^[a-z][a-z0-9_]{2,10}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);

const evalOkJson = (
  kernel: ReturnType<typeof createKernel>,
  expr: JsonExpr
): unknown => {
  const res = kernel.eval(expr);
  expect(res.tag).toBe("ok");
  if (res.tag !== "ok") {
    throw new Error(`Kernel evaluation failed: ${res.tag}`);
  }
  return valToJson(res.value as Val);
};

describe("Contract Ingestion & Semantic Architecture Diff on Unified 5-in-1 Kernel", () => {
  describe("Contract-Spec Discovery & Ingestor", () => {
    it.prop(
      "ingests AsyncAPI 3.0 contracts into executable 5-in-1 Lion Datalog relations with inferred edges, SHA-256 provenance, and SSRF $ref blocking",
      {
        channelSlug: identArb,
        domainSlug: identArb,
        serviceSlug: identArb,
      },
      ({ channelSlug, domainSlug, serviceSlug }) => {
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

        const report = ingestContractSpecDocument(
          doc,
          `repo://${serviceSlug}.json`
        );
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

        // Execute the emitted Lion Datalog program directly in the 5-in-1 kernel.
        const kernel = createKernel();
        expect(kernel.eval(report.lionProgram).tag).toBe("ok");

        const services = evalOkJson(kernel, [
          "query",
          [
            "contract_service",
            "?id",
            "?dom",
            "?_",
            "?_",
            ["quote", "asyncapi"],
          ],
        ]) as readonly Record<string, unknown>[];
        expect(services).toEqual([{ "?dom": domainSlug, "?id": serviceSlug }]);

        const edges = evalOkJson(kernel, [
          "query",
          ["contract_edge", "?from", "?to", "?_", "?_", "?pres"],
        ]) as readonly Record<string, unknown>[];
        expect(edges).toEqual([
          { "?from": serviceSlug, "?pres": "inferred", "?to": channelSlug },
        ]);

        const blocked = evalOkJson(kernel, [
          "query",
          [
            "ingest_finding",
            "?_",
            ["quote", "external_ref_blocked"],
            "?p",
            "?_",
          ],
        ]) as readonly Record<string, unknown>[];
        expect(blocked.length).toBeGreaterThan(0);

        const validPayload = evalOkJson(kernel, [
          "let",
          [
            [
              "rows",
              ["query", ["contract_schema", ["quote", "orderCreated"], "?s"]],
            ],
          ],
          [
            "fits?",
            ["quote", { amount: 42, id: "ord_1" }],
            ["get", ["nth", "rows", 0], ["quote", "?s"]],
          ],
        ]);
        expect(validPayload).toBe(true);
      },
      { arbitrary: { runs: 15 } }
    );

    it.prop(
      "ingests OpenAPI 3.1 and Apache Avro 1.12 contracts into canonical validatable Lion schemas",
      { fieldName: identArb, recordName: identArb },
      ({ fieldName, recordName }) => {
        const avro = {
          fields: [
            { name: fieldName, type: "string" },
            { default: 0, name: "count", type: ["null", "int"] },
          ],
          name: recordName,
          namespace: "analytics",
          type: "record",
        };
        const avroReport = ingestContractSpecDocument(
          avro,
          `repo://${recordName}.avsc`
        );
        expect(avroReport.kind).toBe("avro");
        expect(avroReport.services[0]?.domain).toBe("analytics");

        // Validate Avro schema directly in the 5-in-1 kernel (omitted default, null union, int, invalid).
        const avroKernel = createKernel();
        expect(avroKernel.eval(avroReport.lionProgram).tag).toBe("ok");
        const avroFits = (payload: JsonExpr) =>
          evalOkJson(avroKernel, [
            "let",
            [
              [
                "rows",
                ["query", ["contract_schema", ["quote", recordName], "?s"]],
              ],
            ],
            [
              "fits?",
              ["quote", payload],
              ["get", ["nth", "rows", 0], ["quote", "?s"]],
            ],
          ]);
        expect(avroFits({ [fieldName]: "ok" })).toBe(true);
        expect(avroFits({ [fieldName]: "ok", count: null })).toBe(true);
        expect(avroFits({ [fieldName]: "ok", count: 7 })).toBe(true);
        expect(avroFits({ [fieldName]: "ok", count: "bad" })).toBe(false);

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
        const oaReport = ingestContractSpecDocument(
          openapi,
          `repo://${recordName}.openapi.json`
        );
        expect(oaReport.kind).toBe("openapi");
        expect(oaReport.edges[0]?.role).toBe("http_operation");

        const oaKernel = createKernel();
        expect(oaKernel.eval(oaReport.lionProgram).tag).toBe("ok");
        const oaGood = evalOkJson(oaKernel, [
          "let",
          [
            [
              "rows",
              ["query", ["contract_schema", ["quote", recordName], "?s"]],
            ],
          ],
          [
            "fits?",
            ["quote", { [fieldName]: "ok" }],
            ["get", ["nth", "rows", 0], ["quote", "?s"]],
          ],
        ]);
        const oaBad = evalOkJson(oaKernel, [
          "let",
          [
            [
              "rows",
              ["query", ["contract_schema", ["quote", recordName], "?s"]],
            ],
          ],
          [
            "fits?",
            ["quote", { [fieldName]: 123 }],
            ["get", ["nth", "rows", 0], ["quote", "?s"]],
          ],
        ]);
        expect(oaGood).toBe(true);
        expect(oaBad).toBe(false);
      },
      { arbitrary: { runs: 15 } }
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
      },
      { arbitrary: { runs: 25 } }
    );

    it.prop(
      "ingests YAML AsyncAPI/OpenAPI contracts, resolves root-contained local $refs, blocks symlink escapes, and stops cyclic $refs",
      { fieldName: identArb, svcName: identArb },
      ({ fieldName, svcName }) => {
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

          const fileReport = ingestContractSpecFile(entryYaml, rootDir);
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

          // Execute resolved program and validate Order schema live in the 5-in-1 kernel!
          const kernel = createKernel();
          expect(kernel.eval(fileReport.lionProgram).tag).toBe("ok");
          const good = evalOkJson(kernel, [
            "let",
            [
              [
                "rows",
                ["query", ["contract_schema", ["quote", "Order"], "?s"]],
              ],
            ],
            [
              "fits?",
              ["quote", { [fieldName]: "ok" }],
              ["get", ["nth", "rows", 0], ["quote", "?s"]],
            ],
          ]);
          const bad = evalOkJson(kernel, [
            "let",
            [
              [
                "rows",
                ["query", ["contract_schema", ["quote", "Order"], "?s"]],
              ],
            ],
            [
              "fits?",
              ["quote", { [fieldName]: 999 }],
              ["get", ["nth", "rows", 0], ["quote", "?s"]],
            ],
          ]);
          expect(good).toBe(true);
          expect(bad).toBe(false);

          const baseSnap = contractReportToCatalogSnapshot(fileReport);
          expect(baseSnap.messages.some((m) => m.id === "Order")).toBe(true);
        } finally {
          rmSync(baseDir, { force: true, recursive: true });
        }
      },
      { arbitrary: { runs: 10 } }
    );
  });

  describe("Directional Semantic ArchitectureDiff & Blast Radius", () => {
    it.prop(
      "enforces BACKWARD vs FORWARD vs FULL asymmetry, reader-default relaxation, Avro/enum evolution, and unknown-schema fail-closed via @lionlang/core schemaIncludes",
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
        const bwOpt = checkDirectionalSchemaCompat(
          oldSchema,
          newSchemaOptional,
          "BACKWARD"
        );
        const fwOpt = checkDirectionalSchemaCompat(
          oldSchema,
          newSchemaOptional,
          "FORWARD"
        );
        const fullOpt = checkDirectionalSchemaCompat(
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
        const bwDefault = checkDirectionalSchemaCompat(
          oldSchema,
          newSchemaRequiredWithDefault,
          "BACKWARD"
        );
        const bwStrict = checkDirectionalSchemaCompat(
          oldSchema,
          newSchemaRequiredNoDefault,
          "BACKWARD"
        );
        expect(bwDefault.verdict).toBe("compatible");
        expect(bwStrict.verdict).toBe("breaking");

        // Avro record evolution: adding nullable field with default is BACKWARD ok, without default is breaking.
        const avroOld = {
          type: "record",
          name: "Evt",
          fields: [{ name: fieldA, type: "string" }],
        };
        const avroNewWithDefault = {
          type: "record",
          name: "Evt",
          fields: [
            { name: fieldA, type: "string" },
            { name: fieldB, type: ["null", "int"], default: null },
          ],
        };
        const avroNewNoDefault = {
          type: "record",
          name: "Evt",
          fields: [
            { name: fieldA, type: "string" },
            { name: fieldB, type: ["null", "int"] },
          ],
        };
        expect(
          checkDirectionalSchemaCompat(avroOld, avroNewWithDefault, "BACKWARD")
            .verdict
        ).toBe("compatible");
        expect(
          checkDirectionalSchemaCompat(avroOld, avroNewWithDefault, "FORWARD")
            .verdict
        ).toBe("breaking");
        expect(
          checkDirectionalSchemaCompat(avroOld, avroNewNoDefault, "BACKWARD")
            .verdict
        ).toBe("breaking");

        // Enum widening is BACKWARD ok, FORWARD breaking.
        expect(
          checkDirectionalSchemaCompat(
            { type: "string", enum: ["OPEN"] },
            { type: "string", enum: ["OPEN", "CLOSED"] },
            "BACKWARD"
          ).verdict
        ).toBe("compatible");
        expect(
          checkDirectionalSchemaCompat(
            { type: "string", enum: ["OPEN"] },
            { type: "string", enum: ["OPEN", "CLOSED"] },
            "FORWARD"
          ).verdict
        ).toBe("breaking");

        // Unparseable schema surfaces explicitly as unknown (breaking=null), never silently compatible.
        const unk = checkDirectionalSchemaCompat(
          oldSchema,
          { opaque: true },
          "BACKWARD"
        );
        expect(unk.schemaUnknown).toBe(true);
        expect(unk.breaking).toBeNull();
        expect(unk.verdict).toBe("unknown");

        // Full baseline-graph blast radius report maps impacted consumers & owning teams.
        const diff = computeArchitectureDiffBlastRadius(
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

        const md = renderArchitectureDiffMarkdown(diff);
        expect(md).toContain("schema_breaking_change");
        expect(md).toContain("message_removed");
        expect(md).toContain(msgId);
      },
      { arbitrary: { runs: 20 } }
    );

    it.prop(
      "diffContracts classifies OpenAPI/AsyncAPI schema breaks synchronously and attaches Datalog why provenance for impacted services",
      {
        fieldName: identArb,
        newField: identArb,
        svcName: identArb,
      },
      ({ fieldName, newField, svcName }) => {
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

        const compat = diffContracts(baseSpec, compatSpec, {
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

        const broken = diffContracts(baseSpec, breakingSpec, {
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
        expect(impact?.why.kind).toBe("derived");
        expect(JSON.stringify(impact?.why)).toContain("contract_change");
        expect(JSON.stringify(impact?.why)).toContain("contract_consumer");
      },
      { arbitrary: { runs: 10 } }
    );
  });
});
