/**
 * Contract specification detection (AsyncAPI 3.0, OpenAPI 3.1, Avro 1.12,
 * JSON Schema), SSRF-safe local `$ref` path guards, and inferred-vs-observed
 * topology tagging.
 */

export type ContractSpecKind =
  | "asyncapi"
  | "openapi"
  | "avro"
  | "json-schema"
  | "unknown";

export type RefDiagnosticKind =
  | "internal"
  | "local_file"
  | "external_blocked"
  | "empty";

export type ContractEdgePresence = "observed" | "inferred";

/** Deterministically classifies a parsed specification document into asyncapi, openapi, avro, json-schema, or unknown. */
export const detectContractSpecKind = (
  hasAsyncapi: boolean,
  hasOpenapi: boolean,
  hasAvroRecord: boolean,
  hasJsonSchema: boolean
): ContractSpecKind => {
  if (hasAsyncapi) {
    return "asyncapi";
  }
  if (hasOpenapi) {
    return "openapi";
  }
  if (hasAvroRecord) {
    return "avro";
  }
  if (hasJsonSchema) {
    return "json-schema";
  }
  return "unknown";
};

/** SSRF-safe `$ref` guard: accepts internal JSON Pointers (`#/...`) and clean relative local paths without `..` traversal, schemes (`http`/`https`/`file`), backslashes, leading `/`, or whitespace. */
export const isSafeLocalRefPath = (rawRef: string): boolean => {
  const r = rawRef.trim();
  if (r.length === 0) {
    return false;
  }
  if (r.startsWith("#/")) {
    return !r.includes(" ");
  }
  if (
    r.includes("://") ||
    r.startsWith("//") ||
    r.startsWith("/") ||
    r.includes("..") ||
    r.includes("\\") ||
    r.includes(" ")
  ) {
    return false;
  }
  return true;
};

/** Classifies a `$ref` string into internal, local_file, external_blocked (SSRF/traversal rejected), or empty. */
export const classifyRefDiagnostic = (rawRef: string): RefDiagnosticKind => {
  const r = rawRef.trim();
  if (r.length === 0) {
    return "empty";
  }
  if (r.startsWith("#/") && !r.includes(" ")) {
    return "internal";
  }
  if (isSafeLocalRefPath(r)) {
    return "local_file";
  }
  return "external_blocked";
};

/** Tags channel-name-inferred broker links as inferred separate from statically observed edges (per AsyncAPI 3.0.0 topology-inference caveat). */
export const classifyContractEdgePresence = (
  observed: boolean
): ContractEdgePresence => (observed ? "observed" : "inferred");

/** Returns true iff a `$ref` diagnostic kind must be recorded as a queryable `ingest_finding` row without aborting ingestion. */
export const shouldEmitRefFinding = (diag: RefDiagnosticKind): boolean =>
  diag !== "internal";

/** Symlink-safe root containment check: returns true iff canonical `realCandidate` equals `realRoot` or resides strictly inside `realRoot + '/'`. Rejects prefix-spoof siblings like `/repo-evil`. */
export const isPathContainedInRoot = (
  realRoot: string,
  realCandidate: string
): boolean =>
  realRoot.length > 0 &&
  (realCandidate === realRoot || realCandidate.startsWith(`${realRoot}/`));
