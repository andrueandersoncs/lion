/**
 * Declarative contract-specification ingestor for AsyncAPI 3.0, OpenAPI 3.1,
 * Apache Avro 1.12, and JSON Schema emitting canonical 5-in-1 `@lionlang/core`
 * Datalog relations, executable Lion schemas, SHA-256 provenance, SSRF-safe
 * `$ref` findings, and `presence=inferred` broker links.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isPlainObject, type JsonExpr, sha256Hex } from "@lionlang/core";
import {
  type ContractEdgePresence,
  type ContractSpecKind,
  classifyContractEdgePresence,
  detectContractSpecKind,
} from "./contract-ingest-kernel.ts";
import {
  type ContractIngestFinding,
  collectContractFindings,
  resolveLocalRefsWithinRoot,
} from "./ref-resolver.ts";
import {
  convertAvroToLionSchema,
  convertJsonSchemaToLionSchema,
  quoteSchemaDatum,
} from "./schema-convert.ts";
import { parseContractSourceText } from "./yaml-parser.ts";

export interface ContractServiceRecord {
  readonly domain: string;
  readonly id: string;
  readonly kind: ContractSpecKind;
  readonly owner: string;
  readonly version: string;
}

export interface ContractMessageRecord {
  readonly channel: string;
  readonly id: string;
  readonly lionSchema: JsonExpr;
  readonly rawSchema: Record<string, unknown> | undefined;
  readonly serviceId: string;
}

export interface ContractEdgeRecord {
  readonly channel: string;
  readonly from: string;
  readonly messageId: string;
  readonly operation?: unknown;
  readonly presence: ContractEdgePresence;
  readonly role: "send" | "receive" | "http_operation";
  readonly to: string;
}

export interface ContractIngestReport {
  readonly edges: readonly ContractEdgeRecord[];
  readonly findings: readonly ContractIngestFinding[];
  readonly kind: ContractSpecKind;
  readonly lionProgram: readonly JsonExpr[];
  readonly messages: readonly ContractMessageRecord[];
  readonly schemas: Readonly<Record<string, JsonExpr>>;
  readonly services: readonly ContractServiceRecord[];
  readonly sha256: string;
  readonly sourceUri: string;
}

const HTTP_METHODS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);

const quoteStr = (s: string): JsonExpr => ["quote", s];

const ingestAsyncApi = (
  rec: Record<string, unknown>,
  svcId: string,
  schemas: Record<string, JsonExpr>,
  messages: ContractMessageRecord[],
  edges: ContractEdgeRecord[]
): void => {
  if (isPlainObject(rec.channels)) {
    for (const [chName, chVal] of Object.entries(rec.channels)) {
      if (!(isPlainObject(chVal) && isPlainObject(chVal.messages))) {
        continue;
      }
      for (const [mName, mVal] of Object.entries(chVal.messages)) {
        const payload = isPlainObject(mVal) ? mVal.payload : undefined;
        const lionSch = convertJsonSchemaToLionSchema(payload);
        schemas[mName] = lionSch;
        messages.push({
          channel: chName,
          id: mName,
          lionSchema: lionSch,
          rawSchema: isPlainObject(payload) ? payload : undefined,
          serviceId: svcId,
        });
      }
    }
  }
  if (isPlainObject(rec.operations)) {
    for (const [opName, opVal] of Object.entries(rec.operations)) {
      if (!isPlainObject(opVal)) {
        continue;
      }
      const act = String(opVal.action ?? "send");
      const chRefObj = opVal.channel;
      const chRef =
        isPlainObject(chRefObj) && typeof chRefObj.$ref === "string"
          ? chRefObj.$ref.replace("#/channels/", "")
          : opName;
      const role = act === "receive" ? "receive" : "send";
      edges.push({
        channel: chRef,
        from: role === "send" ? svcId : chRef,
        messageId: opName,
        presence: classifyContractEdgePresence(false),
        role,
        to: role === "send" ? chRef : svcId,
      });
    }
  }
};

const ingestOpenApi = (
  rec: Record<string, unknown>,
  svcId: string,
  schemas: Record<string, JsonExpr>,
  messages: ContractMessageRecord[],
  edges: ContractEdgeRecord[]
): void => {
  if (isPlainObject(rec.components) && isPlainObject(rec.components.schemas)) {
    for (const [sName, sVal] of Object.entries(rec.components.schemas)) {
      const lionSch = convertJsonSchemaToLionSchema(sVal);
      schemas[sName] = lionSch;
      messages.push({
        channel: "http",
        id: sName,
        lionSchema: lionSch,
        rawSchema: isPlainObject(sVal) ? sVal : undefined,
        serviceId: svcId,
      });
    }
  }
  if (isPlainObject(rec.paths)) {
    for (const [route, pVal] of Object.entries(rec.paths)) {
      if (!isPlainObject(pVal)) {
        continue;
      }
      for (const [meth, operation] of Object.entries(pVal)) {
        if (HTTP_METHODS.has(meth)) {
          edges.push({
            channel: route,
            from: svcId,
            messageId: `${meth.toUpperCase()} ${route}`,
            presence: classifyContractEdgePresence(false),
            operation: {
              method: operation,
              parameters: pVal.parameters ?? [],
              security: rec.security ?? [],
            },
            role: "http_operation",
            to: route,
          });
        }
      }
    }
  }
};

const buildLionProgram = (
  sourceUri: string,
  kind: ContractSpecKind,
  digest: string,
  services: readonly ContractServiceRecord[],
  messages: readonly ContractMessageRecord[],
  edges: readonly ContractEdgeRecord[],
  findings: readonly ContractIngestFinding[],
  schemas: Readonly<Record<string, JsonExpr>>
): readonly JsonExpr[] => {
  const program: JsonExpr[] = [
    "begin",
    ["rel", "contract_source", ["quote", ["str", "str", "str"]]],
    ["rel", "contract_service", ["quote", ["str", "str", "str", "str", "str"]]],
    ["rel", "contract_message", ["quote", ["str", "str", "str"]]],
    ["rel", "contract_edge", ["quote", ["str", "str", "str", "str", "str"]]],
    ["rel", "ingest_finding", ["quote", ["str", "str", "str", "str"]]],
    ["rel", "contract_schema", ["quote", ["str", "any"]]],
    [
      "fact",
      "contract_source",
      quoteStr(sourceUri),
      quoteStr(kind),
      quoteStr(digest),
    ],
  ];
  for (const s of services) {
    program.push([
      "fact",
      "contract_service",
      quoteStr(s.id),
      quoteStr(s.domain),
      quoteStr(s.owner),
      quoteStr(s.version),
      quoteStr(s.kind),
    ]);
  }
  for (const m of messages) {
    program.push([
      "fact",
      "contract_message",
      quoteStr(m.id),
      quoteStr(m.serviceId),
      quoteStr(m.channel),
    ]);
  }
  for (const e of edges) {
    program.push([
      "fact",
      "contract_edge",
      quoteStr(e.from),
      quoteStr(e.to),
      quoteStr(e.role),
      quoteStr(e.channel),
      quoteStr(e.presence),
    ]);
  }
  for (const f of findings) {
    program.push([
      "fact",
      "ingest_finding",
      quoteStr(f.sourceUri),
      quoteStr(f.kind),
      quoteStr(f.path),
      quoteStr(f.detail),
    ]);
  }
  for (const [schName, schExpr] of Object.entries(schemas)) {
    program.push([
      "fact",
      "contract_schema",
      quoteStr(schName),
      quoteSchemaDatum(schExpr),
    ]);
  }
  return program;
};

/** Declaratively ingests an AsyncAPI 3.0, OpenAPI 3.1, Apache Avro 1.12, or JSON Schema document into canonical 5-in-1 Lion Datalog relations, executable Lion schemas, SHA-256 provenance, SSRF-safe `$ref` findings, and `presence=inferred` broker links. */
export const ingestContractSpecDocument = (
  doc: unknown,
  sourceUri = "inline://contract.json"
): ContractIngestReport => {
  const digest = sha256Hex(JSON.stringify(doc) ?? "null");
  const rec: Record<string, unknown> = isPlainObject(doc) ? doc : {};
  const kind = detectContractSpecKind(
    typeof rec.asyncapi === "string",
    typeof rec.openapi === "string",
    rec.type === "record" && Array.isArray(rec.fields),
    typeof rec.$schema === "string" || isPlainObject(rec.properties)
  );
  const findings = collectContractFindings(doc, sourceUri).slice();
  const services: ContractServiceRecord[] = [];
  const messages: ContractMessageRecord[] = [];
  const edges: ContractEdgeRecord[] = [];
  const schemas: Record<string, JsonExpr> = {};
  const infoRec: Record<string, unknown> = isPlainObject(rec.info)
    ? rec.info
    : {};
  const svcId = String(infoRec.title ?? rec.name ?? rec.title ?? sourceUri);
  const svcVer = String(infoRec.version ?? "1.0.0");
  const svcDomain = String(infoRec["x-domain"] ?? rec.namespace ?? "default");
  const svcOwner = String(infoRec["x-owner"] ?? "unassigned");

  if (kind === "unknown") {
    findings.push({
      detail:
        "Document does not match AsyncAPI 3.0, OpenAPI 3.1, Avro 1.12, or JSON Schema",
      kind: "unsupported_spec",
      path: "$",
      sourceUri,
    });
  } else {
    services.push({
      domain: svcDomain,
      id: svcId,
      kind,
      owner: svcOwner,
      version: svcVer,
    });
  }

  if (kind === "asyncapi") {
    ingestAsyncApi(rec, svcId, schemas, messages, edges);
  } else if (kind === "openapi") {
    ingestOpenApi(rec, svcId, schemas, messages, edges);
  } else if (kind === "avro") {
    const lionSch = convertAvroToLionSchema(rec);
    schemas[svcId] = lionSch;
    messages.push({
      channel: svcDomain,
      id: svcId,
      lionSchema: lionSch,
      rawSchema: rec,
      serviceId: svcId,
    });
  } else if (kind === "json-schema") {
    const lionSch = convertJsonSchemaToLionSchema(rec);
    schemas[svcId] = lionSch;
    messages.push({
      channel: svcDomain,
      id: svcId,
      lionSchema: lionSch,
      rawSchema: rec,
      serviceId: svcId,
    });
  }

  const lionProgram = buildLionProgram(
    sourceUri,
    kind,
    digest,
    services,
    messages,
    edges,
    findings,
    schemas
  );
  return {
    edges,
    findings,
    kind,
    lionProgram,
    messages,
    schemas,
    services,
    sha256: digest,
    sourceUri,
  };
};

/** Parses JSON or YAML contract text (AsyncAPI/OpenAPI/Avro/JSON Schema) and emits its Lion Datalog + schema report. */
export const ingestContractSpecText = (
  rawText: string,
  sourceUri = "inline://contract.yaml"
): ContractIngestReport => {
  const parsed = parseContractSourceText(rawText);
  return ingestContractSpecDocument(parsed, sourceUri);
};

/** Reads a local JSON or YAML AsyncAPI/OpenAPI/Avro/JSON-Schema contract file, safely resolves repo-contained local `$ref`s, and emits its Lion Datalog + schema report. */
export const ingestContractSpecFile = (
  filePath: string,
  rootDir?: string
): ContractIngestReport => {
  const absFile = resolve(filePath);
  const effectiveRoot = resolve(rootDir ?? dirname(absFile));
  const rawText = readFileSync(absFile, "utf8");
  const parsed = parseContractSourceText(rawText);
  const refFindings: ContractIngestFinding[] = [];
  const resolvedDoc = resolveLocalRefsWithinRoot(
    parsed,
    absFile,
    effectiveRoot,
    refFindings,
    new Set<string>(),
    0
  );
  const report = ingestContractSpecDocument(resolvedDoc, filePath);
  if (refFindings.length === 0) {
    return report;
  }
  const mergedFindings = refFindings.concat(report.findings);
  const mergedProgram: JsonExpr[] = report.lionProgram.slice();
  for (const f of refFindings) {
    mergedProgram.push([
      "fact",
      "ingest_finding",
      quoteStr(f.sourceUri),
      quoteStr(f.kind),
      quoteStr(f.path),
      quoteStr(f.detail),
    ]);
  }
  return {
    ...report,
    findings: mergedFindings,
    lionProgram: mergedProgram,
  };
};
