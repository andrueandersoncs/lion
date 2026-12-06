// Generated from specs/cli/contract-ingest.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declarative outer-package contract-specification ingestor for AsyncAPI 3.0, OpenAPI 3.1, Apache Avro 1.12, and JSON Schema emitting Lion Datalog relations, executable Lion schemas, SSRF-safe $ref findings, and presence=inferred broker links.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isPlainObject } from "@lionlang/core/logic/terms";
import { classifyContractEdgePresence, classifyRefDiagnostic, type ContractEdgePresence, type ContractSpecKind, detectContractSpecKind, isSafeLocalRefPath, type RefDiagnosticKind, shouldEmitRefFinding } from "./contract-ingest-kernel.ts";

export interface ContractIngestFinding {
  readonly detail: string;
  readonly kind: "external_ref_blocked" | "unresolved_local_ref" | "vendor_extension_preserved" | "unsupported_spec";
  readonly path: string;
  readonly sourceUri: string;
}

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
  readonly lionSchema: unknown;
  readonly rawSchema: Record<string, unknown> | undefined;
  readonly serviceId: string;
}

export interface ContractEdgeRecord {
  readonly channel: string;
  readonly from: string;
  readonly messageId: string;
  readonly presence: ContractEdgePresence;
  readonly role: "send" | "receive" | "http_operation";
  readonly to: string;
}

export interface ContractIngestReport {
  readonly edges: readonly ContractEdgeRecord[];
  readonly findings: readonly ContractIngestFinding[];
  readonly kind: ContractSpecKind;
  readonly lionProgram: readonly unknown[];
  readonly messages: readonly ContractMessageRecord[];
  readonly schemas: Readonly<Record<string, unknown>>;
  readonly services: readonly ContractServiceRecord[];
  readonly sha256: string;
  readonly sourceUri: string;
}

/** Converts a JSON Schema object into an executable Lion schema AST form (value/string?, value/number?, value/integer?, value/boolean?, schema/optional, schema/arrayOf, schema/oneOf, record shapes). */
export const convertJsonSchemaToLionSchema = (raw: unknown): unknown => {
  if (!(isPlainObject(raw))) {
    return "value/any?";
  }
  const rec = raw as Record<string, unknown>;
  const enumVals = rec["enum"];
  if (Array.isArray(enumVals) && (enumVals.length > 0)) {
    return ["schema/oneOf", ...(enumVals.map(((v: unknown) => (typeof v) === "string" ? ["quote", v] : v)))];
  }
  const t = rec["type"];
  if (t === "string") {
    return "value/string?";
  }
  if (t === "integer") {
    return "value/integer?";
  }
  if (t === "number") {
    return "value/number?";
  }
  if (t === "boolean") {
    return "value/boolean?";
  }
  if (t === "array") {
    return ["schema/arrayOf", convertJsonSchemaToLionSchema(rec["items"])];
  }
  const props = rec["properties"];
  if ((t === "object") || isPlainObject(props)) {
    {
      const reqArr = rec["required"];
      const reqSet = new Set<string>();
      if (Array.isArray(reqArr)) {
        for (const rq of reqArr) {
          reqSet.add(String(rq));
        }
      }
      const shape = {  } as Record<string, unknown>;
      if (isPlainObject(props)) {
        for (const entry of Object.entries((props as Record<string, unknown>))) {
          {
            const k = entry[0];
            const v = entry[1];
            const sub = convertJsonSchemaToLionSchema(v);
            shape[k] = reqSet.has(k) ? sub : ["schema/optional", sub];
          }
        }
      }
      return shape;
    }
  }
  return "value/any?";
};

/** Converts an Apache Avro 1.12 record, enum, array, union, or primitive schema into an executable Lion schema AST form (marking nullable unions as schema/optional). */
export const convertAvroToLionSchema = (raw: unknown): unknown => {
  if (raw === "string") {
    return "value/string?";
  }
  if ((raw === "int") || (raw === "long")) {
    return "value/integer?";
  }
  if ((raw === "float") || (raw === "double")) {
    return "value/number?";
  }
  if (raw === "boolean") {
    return "value/boolean?";
  }
  if (Array.isArray(raw)) {
    {
      const arr = raw as unknown[];
      const hasNull = arr.includes("null");
      const nonNull = arr.filter(((x: unknown) => x !== "null"));
      const inner = nonNull.length === 1 ? convertAvroToLionSchema(nonNull[0]) : "value/any?";
      return hasNull ? ["schema/optional", inner] : inner;
    }
  }
  if (!(isPlainObject(raw))) {
    return "value/any?";
  }
  const rec = raw as Record<string, unknown>;
  const t = rec["type"];
  if (t === "enum") {
    {
      const syms = rec["symbols"];
      if (Array.isArray(syms)) {
        return ["schema/oneOf", ...(syms.map(((s: unknown) => ["quote", String(s)])))];
      }
    }
  }
  if (t === "array") {
    return ["schema/arrayOf", convertAvroToLionSchema(rec["items"])];
  }
  if (t === "record") {
    {
      const fields = rec["fields"];
      const shape = {  } as Record<string, unknown>;
      if (Array.isArray(fields)) {
        for (const f of fields) {
          if (isPlainObject(f)) {
            {
              const fRec = f as Record<string, unknown>;
              const fName = String((fRec["name"] ?? ""));
              if (fName.length > 0) {
                shape[fName] = convertAvroToLionSchema(fRec["type"]);
              }
            }
          }
        }
      }
      return shape;
    }
  }
  return convertAvroToLionSchema(t);
};

/** Scans a contract specification for $ref paths (enforcing SSRF-safe local path guards) and vendor x-* extensions, recording queryable ingest_finding rows without aborting. */
export const collectContractFindings = (doc: unknown, sourceUri: string): readonly ContractIngestFinding[] => {
  const findings = [] as ContractIngestFinding[];
  const stack = [{ "node": doc, "path": "$" }] as { readonly node: unknown; readonly path: string }[];
  while (stack.length > 0) {
    {
      const cur = stack.pop();
      if (cur === undefined) {
        continue;
      }
      const node = cur.node;
      const p = cur.path;
      if (Array.isArray(node)) {
        {
          let idx: number = 0;
          for (const item of node) {
            {
              stack.push({ "node": item, "path": `${p}[${idx}]` });
              idx += 1;
            }
          }
        }
      } else if (isPlainObject(node)) {
        for (const entry of Object.entries((node as Record<string, unknown>))) {
          {
            const k = entry[0];
            const v = entry[1];
            const childPath = `${p}.${k}`;
            if ((k === "$ref") && ((typeof v) === "string")) {
              {
                const diag = classifyRefDiagnostic(v);
                if (shouldEmitRefFinding(diag)) {
                  findings.push({ "detail": `Unresolved $ref (${diag}): ${v}`, "kind": (diag === "local_file" ? "unresolved_local_ref" : "external_ref_blocked"), "path": childPath, sourceUri });
                }
              }
            }
            if (k.startsWith("x-")) {
              findings.push({ "detail": `Preserved vendor extension ${k}`, "kind": "vendor_extension_preserved", "path": childPath, sourceUri });
            }
            stack.push({ "node": v, "path": childPath });
          }
        }
      }
    }
  }
  return findings;
};

/** Declaratively ingests an AsyncAPI 3.0, OpenAPI 3.1, Apache Avro 1.12, or JSON Schema document into Lion Datalog relations, executable Lion schemas, SHA-256 provenance, SSRF-safe $ref findings, and presence=inferred broker links. */
export const ingestContractSpecDocument = (doc: unknown, sourceUri: string = "inline://contract.json"): ContractIngestReport => {
  const canonical = JSON.stringify(doc);
  const digest = ((createHash("sha256")).update((canonical ?? "null"))).digest("hex");
  const rec = isPlainObject(doc) ? (doc as Record<string, unknown>) : ({  } as Record<string, unknown>);
  const hasAsyncapi = (typeof rec["asyncapi"]) === "string";
  const hasOpenapi = (typeof rec["openapi"]) === "string";
  const hasAvroRecord = (rec["type"] === "record") && Array.isArray(rec["fields"]);
  const hasJsonSchema = ((typeof rec["$schema"]) === "string") || isPlainObject(rec["properties"]);
  const kind = detectContractSpecKind(hasAsyncapi, hasOpenapi, hasAvroRecord, hasJsonSchema);
  const findings = (collectContractFindings(doc, sourceUri)).slice();
  const services = [] as ContractServiceRecord[];
  const messages = [] as ContractMessageRecord[];
  const edges = [] as ContractEdgeRecord[];
  const schemas = {  } as Record<string, unknown>;
  const infoRec = isPlainObject(rec["info"]) ? (rec["info"] as Record<string, unknown>) : ({  } as Record<string, unknown>);
  const svcId = String((((infoRec["title"] ?? rec["name"]) ?? rec["title"]) ?? sourceUri));
  const svcVer = String((infoRec["version"] ?? "1.0.0"));
  const svcDomain = String(((infoRec["x-domain"] ?? rec["namespace"]) ?? "default"));
  const svcOwner = String((infoRec["x-owner"] ?? "unassigned"));
  if (kind !== "unknown") {
    services.push({ "domain": svcDomain, "id": svcId, kind, "owner": svcOwner, "version": svcVer });
  }
  if (kind === "unknown") {
    findings.push({ "detail": "Document does not match AsyncAPI 3.0, OpenAPI 3.1, Avro 1.12, or JSON Schema", "kind": "unsupported_spec", "path": "$", sourceUri });
  }
  if (kind === "asyncapi") {
    {
      const channelsObj = rec["channels"];
      if (isPlainObject(channelsObj)) {
        for (const chEntry of Object.entries((channelsObj as Record<string, unknown>))) {
          {
            const chName = chEntry[0];
            const chVal = chEntry[1];
            if (isPlainObject(chVal)) {
              {
                const chRec = chVal as Record<string, unknown>;
                const msgsObj = chRec["messages"];
                if (isPlainObject(msgsObj)) {
                  for (const mEntry of Object.entries((msgsObj as Record<string, unknown>))) {
                    {
                      const mName = mEntry[0];
                      const mVal = mEntry[1];
                      const payload = isPlainObject(mVal) ? ((mVal as Record<string, unknown>))["payload"] : undefined;
                      const lionSch = convertJsonSchemaToLionSchema(payload);
                      schemas[mName] = lionSch;
                      messages.push({ "channel": chName, "id": mName, "lionSchema": lionSch, "rawSchema": (isPlainObject(payload) ? (payload as Record<string, unknown>) : undefined), "serviceId": svcId });
                    }
                  }
                }
              }
            }
          }
        }
      }
      const opsObj = rec["operations"];
      if (isPlainObject(opsObj)) {
        for (const opEntry of Object.entries((opsObj as Record<string, unknown>))) {
          {
            const opName = opEntry[0];
            const opVal = opEntry[1];
            if (isPlainObject(opVal)) {
              {
                const opRec = opVal as Record<string, unknown>;
                const act = String((opRec["action"] ?? "send"));
                const chRefObj = opRec["channel"];
                const chRef = isPlainObject(chRefObj) && ((typeof ((chRefObj as Record<string, unknown>))["$ref"]) === "string") ? (String(((chRefObj as Record<string, unknown>))["$ref"])).replace("#/channels/", "") : opName;
                const role = act === "receive" ? "receive" : "send";
                edges.push({ "channel": chRef, "from": (role === "send" ? svcId : chRef), "messageId": opName, "presence": classifyContractEdgePresence(false), role, "to": (role === "send" ? chRef : svcId) });
              }
            }
          }
        }
      }
    }
  }
  if (kind === "openapi") {
    {
      const comps = rec["components"];
      if (isPlainObject(comps) && isPlainObject(((comps as Record<string, unknown>))["schemas"])) {
        for (const sEntry of Object.entries((((comps as Record<string, unknown>))["schemas"] as Record<string, unknown>))) {
          {
            const sName = sEntry[0];
            const sVal = sEntry[1];
            const lionSch = convertJsonSchemaToLionSchema(sVal);
            schemas[sName] = lionSch;
            messages.push({ "channel": "http", "id": sName, "lionSchema": lionSch, "rawSchema": (isPlainObject(sVal) ? (sVal as Record<string, unknown>) : undefined), "serviceId": svcId });
          }
        }
      }
      const pathsObj = rec["paths"];
      if (isPlainObject(pathsObj)) {
        for (const pEntry of Object.entries((pathsObj as Record<string, unknown>))) {
          {
            const route = pEntry[0];
            const pVal = pEntry[1];
            if (isPlainObject(pVal)) {
              for (const mEntry of Object.entries((pVal as Record<string, unknown>))) {
                {
                  const meth = mEntry[0];
                  if ((meth !== "parameters") && !(meth.startsWith("x-"))) {
                    edges.push({ "channel": route, "from": svcId, "messageId": `${meth.toUpperCase()} ${route}`, "presence": classifyContractEdgePresence(false), "role": "http_operation", "to": route });
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  if (kind === "avro") {
    {
      const lionSch = convertAvroToLionSchema(rec);
      schemas[svcId] = lionSch;
      messages.push({ "channel": svcDomain, "id": svcId, "lionSchema": lionSch, "rawSchema": rec, "serviceId": svcId });
    }
  }
  if (kind === "json-schema") {
    {
      const lionSch = convertJsonSchemaToLionSchema(rec);
      schemas[svcId] = lionSch;
      messages.push({ "channel": svcDomain, "id": svcId, "lionSchema": lionSch, "rawSchema": rec, "serviceId": svcId });
    }
  }
  const program = ["begin", ["relation", "contract_source", ["uri", "kind", "sha256"]], ["relation", "contract_service", ["id", "domain", "owner", "version", "kind"]], ["relation", "contract_message", ["id", "service", "channel"]], ["relation", "contract_edge", ["from", "to", "role", "channel", "presence"]], ["relation", "ingest_finding", ["source", "kind", "path", "detail"]], ["fact", ["contract_source", sourceUri, kind, digest]]] as unknown[];
  for (const s of services) {
    program.push(["fact", ["contract_service", s.id, s.domain, s.owner, s.version, s.kind]]);
  }
  for (const m of messages) {
    program.push(["fact", ["contract_message", m.id, m.serviceId, m.channel]]);
  }
  for (const e of edges) {
    program.push(["fact", ["contract_edge", e.from, e.to, e.role, e.channel, e.presence]]);
  }
  for (const f of findings) {
    program.push(["fact", ["ingest_finding", f.sourceUri, f.kind, f.path, f.detail]]);
  }
  for (const schEntry of Object.entries(schemas)) {
    program.push(["schema", `Contract_${schEntry[0].replaceAll(new RegExp("[^A-Za-z0-9_]", "g"), "_")}`, schEntry[1]]);
  }
  return { edges, findings, kind, "lionProgram": program, messages, schemas, services, "sha256": digest, sourceUri };
};

/** Reads a local JSON AsyncAPI/OpenAPI/Avro/JSON-Schema contract file and emits its Lion Datalog + schema report. */
export const ingestContractSpecFile = (filePath: string): ContractIngestReport => {
  const rawText = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(rawText);
  return ingestContractSpecDocument(parsed, filePath);
};
