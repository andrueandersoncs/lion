/**
 * Zero-dependency typed HTTP + SSE client SDK for `lion serve`.
 *
 * Works in browsers, Cloudflare Workers, Bun, and Node 22+:
 * - Lossless wire encoding/decoding for exact rationals and large integers
 * - Automatic optimistic concurrency (`expectedRevision`) retry loop
 * - Multi-tenant routing via `.tenant(id)`
 * - Streaming SSE `watch(query)` async iterator with `AbortSignal` support
 * - CALM analysis, Prolly Merkle sync, compaction/GC, and zero-copy cloning
 */
import { decodeWire, stringifyWire } from "@lionlang/core/evaluation/wire";
import type { CalmAnalysis, MonotonicDelta } from "@lionlang/core/logic/calm";
import type {
  JsonSchema,
  ProgramSchemaMode,
} from "@lionlang/core/logic/json-schema";
import type {
  AnswerabilityReport,
  EmptyFilterDiagnostic,
  ForeignKeyEdge,
  JoinHop,
  OntologySearchHit,
} from "@lionlang/core/logic/ontology";
import type { ProllyRoot } from "@lionlang/core/logic/prolly";
import type { QuorumStatus } from "@lionlang/core/logic/quorum";
import type { ActPreview } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import type { OssieBundle } from "./ossie";
import type { MergeThreadResult, ThreadLineage, ThreadRecord } from "./tenants";

const TRAILING_SLASHES = /\/+$/;

export type FetchLike = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) => Promise<Response>;

export interface LionClientOptions {
  readonly authToken?: string;
  readonly baseUrl: string;
  readonly fetchFn?: FetchLike;
  /** Default max retries for `commitWithRetry` on 409 ConflictError (default 8). */
  readonly maxOccRetries?: number;
  readonly tenantId?: string;
}

export class LionClientError extends Error {
  readonly status: number;
  readonly tag: string;

  constructor(message: string, status: number, tag: string) {
    super(message);
    this.name = "LionClientError";
    this.status = status;
    this.tag = tag;
  }
}

export interface LionCommitResult {
  readonly changed: boolean;
  readonly deduplicated?: boolean;
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionCommitReceipt {
  readonly found: true;
  readonly idempotencyKey: string;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionEvalResult {
  readonly diagnostics?: readonly EmptyFilterDiagnostic[];
  readonly metrics: Record<string, unknown>;
  readonly revision: number;
  readonly value: unknown;
}

export interface LionProllyDiffItem {
  readonly beforeForm?: unknown;
  readonly confluent?: boolean;
  readonly form: unknown;
  readonly key: string;
  readonly kind:
    | "define"
    | "fact"
    | "invariant"
    | "relation"
    | "rule"
    | "schema";
  readonly relation?: string;
}

export interface LionProllyDiffResult {
  readonly added: readonly LionProllyDiffItem[];
  readonly confluentAdded: number;
  readonly coordinatedAdded: number;
  readonly fetchedBlocks: number;
  readonly identical: boolean;
  readonly localRoot: ProllyRoot;
  readonly remoteRoot: ProllyRoot;
  readonly removed: readonly LionProllyDiffItem[];
  readonly revision: number;
  readonly roundTrips: number;
  readonly updated: readonly LionProllyDiffItem[];
}

export type LionQuorumStatus =
  | { readonly enabled: false }
  | (QuorumStatus & { readonly enabled: true });

export interface LionWatchEvent {
  readonly added?: readonly unknown[];
  readonly answers?: readonly unknown[];
  readonly error?: string;
  readonly event: "delta" | "error" | "initial";
  readonly removed?: readonly unknown[];
  readonly revision?: number;
  readonly tag?: string;
}

const decodeWireSync = (value: unknown): Promise<unknown> =>
  Effect.runPromise(decodeWire(value));

const parseSseBlock = async (
  block: string
): Promise<LionWatchEvent | undefined> => {
  let eventName = "message";
  const dataLines: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) {
      eventName = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trim());
    }
  }
  if (dataLines.length === 0) {
    return undefined;
  }
  const raw = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
  const decoded = (await decodeWireSync(raw)) as Record<string, unknown>;
  return {
    ...decoded,
    event: eventName as LionWatchEvent["event"],
  };
};

/** Typed client for `lion serve` (single-tenant, replica, or multi-tenant). */
export class LionClient {
  readonly baseUrl: string;
  readonly authToken: string | undefined;
  readonly maxOccRetries: number;
  readonly tenantId: string | undefined;
  private readonly fetchFn: FetchLike;

  constructor(options: LionClientOptions) {
    this.baseUrl = options.baseUrl.replace(TRAILING_SLASHES, "");
    this.authToken = options.authToken;
    this.fetchFn =
      options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.maxOccRetries = Math.max(0, options.maxOccRetries ?? 8);
    this.tenantId = options.tenantId;
  }

  /** Returns a client scoped to `/v1/tenants/<tenantId>`. */
  tenant(tenantId: string): LionClient {
    return new LionClient({
      ...(this.authToken === undefined ? {} : { authToken: this.authToken }),
      baseUrl: this.baseUrl,
      fetchFn: this.fetchFn,
      maxOccRetries: this.maxOccRetries,
      tenantId,
    });
  }

  private urlFor(path: string, globalRoute = false): string {
    if (globalRoute || this.tenantId === undefined) {
      return `${this.baseUrl}${path}`;
    }
    return `${this.baseUrl}/v1/tenants/${encodeURIComponent(this.tenantId)}${path}`;
  }

  private headers(withJson = false): Record<string, string> {
    return {
      ...(withJson
        ? { "content-type": "application/json; charset=utf-8" }
        : {}),
      ...(this.authToken === undefined
        ? {}
        : { authorization: `Bearer ${this.authToken}` }),
    };
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    globalRoute = false
  ): Promise<T> {
    const fetchFn = this.fetchFn;
    const res = await fetchFn(this.urlFor(path, globalRoute), {
      ...(body === undefined ? {} : { body: stringifyWire(body) }),
      headers: this.headers(body !== undefined),
      method,
    });
    const text = await res.text();
    const parsed =
      text.trim() === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
    if (!res.ok) {
      throw new LionClientError(
        typeof parsed.error === "string"
          ? parsed.error
          : `HTTP ${res.status} ${res.statusText}`,
        res.status,
        typeof parsed.tag === "string" ? parsed.tag : "HttpError"
      );
    }
    return (await decodeWireSync(parsed)) as T;
  }

  health(): Promise<{
    readonly mode: string;
    readonly ok: boolean;
    readonly revision: number;
  }> {
    return this.requestJson("GET", "/health");
  }

  inspect(branch?: string): Promise<Record<string, unknown>> {
    const query =
      branch === undefined ? "" : `?branch=${encodeURIComponent(branch)}`;
    return this.requestJson("GET", `/v1/inspect${query}`);
  }

  check(
    program: unknown,
    applyFixes = false
  ): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/check", { applyFixes, program });
  }

  eval(program: unknown, branch?: string): Promise<LionEvalResult> {
    return this.requestJson("POST", "/v1/eval", {
      ...(branch === undefined ? {} : { branch }),
      program,
    });
  }

  commit(
    program: unknown,
    options: {
      readonly branch?: string;
      readonly expectedRevision?: number;
      readonly idempotencyKey?: string;
      readonly meta?: Readonly<Record<string, unknown>>;
    } = {}
  ): Promise<LionCommitResult> {
    return this.requestJson("POST", "/v1/commit", { ...options, program });
  }

  getCommitReceipt(
    idempotencyKey: string,
    branch?: string
  ): Promise<LionCommitReceipt> {
    const query =
      branch === undefined ? "" : `?branch=${encodeURIComponent(branch)}`;
    return this.requestJson(
      "GET",
      `/v1/commits/${encodeURIComponent(idempotencyKey)}${query}`
    );
  }

  previewActs(
    program: unknown,
    options: { readonly branch?: string; readonly wantRelation?: string } = {}
  ): Promise<ActPreview & { readonly revision: number }> {
    return this.requestJson("POST", "/v1/preview-acts", {
      ...options,
      program,
    });
  }

  /**
   * Optimistic concurrency retry loop: inspects the current revision, builds
   * a transaction program for it, commits with `expectedRevision`, and retries
   * automatically when another writer commits first (`ConflictError` / 409).
   */
  async commitWithRetry(
    buildProgram: (revision: number) => unknown | Promise<unknown>,
    options: {
      readonly branch?: string;
      readonly maxRetries?: number;
      readonly meta?: Readonly<Record<string, unknown>>;
    } = {}
  ): Promise<LionCommitResult & { readonly attempts: number }> {
    const maxRetries = options.maxRetries ?? this.maxOccRetries;
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      const info = await this.inspect(options.branch);
      const rev = Number(info.revision ?? 0);
      const program = await buildProgram(rev);
      try {
        const result = await this.commit(program, {
          ...(options.branch === undefined ? {} : { branch: options.branch }),
          expectedRevision: rev,
          ...(options.meta === undefined ? {} : { meta: options.meta }),
        });
        return { ...result, attempts: attempt };
      } catch (error) {
        if (
          error instanceof LionClientError &&
          (error.status === 409 || error.tag === "ConflictError") &&
          attempt <= maxRetries
        ) {
          continue;
        }
        throw error;
      }
    }
    throw new LionClientError("OCC retries exhausted.", 409, "ConflictError");
  }

  branch(args: {
    readonly action: "delete" | "fork" | "list" | "merge";
    readonly name?: string;
    readonly requireBaseRevision?: boolean;
  }): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/branches", args);
  }

  calm(branch?: string): Promise<CalmAnalysis & { readonly revision: number }> {
    const query =
      branch === undefined ? "" : `?branch=${encodeURIComponent(branch)}`;
    return this.requestJson("GET", `/v1/calm${query}`);
  }

  merkle(branch?: string): Promise<ProllyRoot & { readonly revision: number }> {
    const query =
      branch === undefined ? "" : `?branch=${encodeURIComponent(branch)}`;
    return this.requestJson("GET", `/v1/merkle${query}`);
  }

  schema(
    options: {
      readonly branch?: string;
      readonly mode?: ProgramSchemaMode;
      readonly strict?: boolean;
    } = {}
  ): Promise<JsonSchema> {
    const params = new URLSearchParams();
    if (options.branch !== undefined) {
      params.set("branch", options.branch);
    }
    if (options.mode !== undefined) {
      params.set("mode", options.mode);
    }
    if (options.strict !== undefined) {
      params.set("strict", String(options.strict));
    }
    const qs = params.toString();
    return this.requestJson("GET", `/v1/schema${qs === "" ? "" : `?${qs}`}`);
  }

  diffProlly(options: {
    readonly branch?: string;
    readonly peerBranch?: string;
    readonly peerUrl?: string;
    readonly targetBranch?: string;
  }): Promise<LionProllyDiffResult> {
    return this.requestJson("POST", "/v1/prolly/diff", options);
  }

  quorumStatus(): Promise<LionQuorumStatus> {
    return this.requestJson("GET", "/v1/quorum/status");
  }

  quorumElect(): Promise<{
    readonly elected: boolean;
    readonly status: QuorumStatus;
  }> {
    return this.requestJson("POST", "/v1/quorum/elect", {});
  }

  quorumReplicate(): Promise<{
    readonly acks: number;
    readonly status: QuorumStatus;
  }> {
    return this.requestJson("POST", "/v1/quorum/replicate", {});
  }

  quorumCompact(upToIndex?: number): Promise<Record<string, unknown>> {
    return this.requestJson(
      "POST",
      "/v1/quorum/compact",
      upToIndex === undefined ? {} : { upToIndex }
    );
  }

  searchOntology(
    query: string,
    options: {
      readonly branch?: string;
      readonly limit?: number;
      readonly seenRelations?: readonly string[];
    } = {}
  ): Promise<{
    readonly hits: readonly OntologySearchHit[];
    readonly query: string;
    readonly revision: number;
  }> {
    return this.requestJson("POST", "/v1/ontology/search", {
      ...options,
      query,
    });
  }

  checkAnswerable(
    input: string | readonly string[],
    branch?: string
  ): Promise<AnswerabilityReport & { readonly revision: number }> {
    const body = Array.isArray(input)
      ? { concepts: input }
      : { question: input };
    return this.requestJson("POST", "/v1/ontology/answerable", {
      ...body,
      ...(branch === undefined ? {} : { branch }),
    });
  }

  discoverForeignKeys(
    options: {
      readonly branch?: string;
      readonly includeInferred?: boolean;
    } = {}
  ): Promise<{
    readonly foreignKeys: readonly ForeignKeyEdge[];
    readonly revision: number;
  }> {
    const params = new URLSearchParams();
    if (options.branch !== undefined) {
      params.set("branch", options.branch);
    }
    if (options.includeInferred !== undefined) {
      params.set("includeInferred", String(options.includeInferred));
    }
    const qs = params.toString();
    return this.requestJson(
      "GET",
      `/v1/ontology/fks${qs === "" ? "" : `?${qs}`}`
    );
  }

  findJoinPath(
    from: string,
    to: string,
    branch?: string
  ): Promise<{
    readonly found: boolean;
    readonly from: string;
    readonly path: readonly JoinHop[];
    readonly revision: number;
    readonly to: string;
  }> {
    const params = new URLSearchParams({ from, to });
    if (branch !== undefined) {
      params.set("branch", branch);
    }
    return this.requestJson(
      "GET",
      `/v1/ontology/join-path?${params.toString()}`
    );
  }

  exportOssie(
    options: {
      readonly branch?: string;
      readonly includeInferred?: boolean;
      readonly modelName?: string;
    } = {}
  ): Promise<{
    readonly files: OssieBundle;
    readonly format: "ossie";
    readonly revision: number;
  }> {
    const params = new URLSearchParams();
    if (options.branch !== undefined) {
      params.set("branch", options.branch);
    }
    if (options.includeInferred !== undefined) {
      params.set("includeInferred", String(options.includeInferred));
    }
    if (options.modelName !== undefined) {
      params.set("modelName", options.modelName);
    }
    const qs = params.toString();
    return this.requestJson(
      "GET",
      `/v1/ontology/ossie${qs === "" ? "" : `?${qs}`}`
    );
  }

  importOssie(
    bundle:
      | Partial<OssieBundle>
      | {
          readonly mappingYaml?: string;
          readonly ontologyYaml?: string;
          readonly semanticModelYaml: string;
        },
    branch?: string
  ): Promise<
    LionCommitResult & { readonly importedRelations: readonly string[] }
  > {
    return this.requestJson("POST", "/v1/ontology/ossie/import", {
      ...bundle,
      ...(branch === undefined ? {} : { branch }),
    });
  }

  extractDelta(
    relations?: readonly string[],
    branch?: string
  ): Promise<{ readonly delta: MonotonicDelta; readonly revision: number }> {
    const params = new URLSearchParams();
    if (branch !== undefined) {
      params.set("branch", branch);
    }
    if (relations !== undefined && relations.length > 0) {
      params.set("relations", relations.join(","));
    }
    const qs = params.toString();
    return this.requestJson("GET", `/v1/delta${qs === "" ? "" : `?${qs}`}`);
  }

  mergeDelta(
    delta: MonotonicDelta,
    branch?: string
  ): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/delta", {
      ...(branch === undefined ? {} : { branch }),
      delta,
    });
  }

  syncReplica(): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/sync", {});
  }

  syncProlly(
    peerUrl: string,
    branch?: string
  ): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/sync/prolly", {
      ...(branch === undefined ? {} : { branch }),
      peerUrl,
    });
  }

  compact(gc = false): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/compact", { gc });
  }

  clone(prefix: string): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/clone", { prefix });
  }

  listTenants(): Promise<Record<string, unknown>> {
    return this.requestJson("GET", "/v1/tenants", undefined, true);
  }

  allocateThread(
    options:
      | {
          readonly actor?: string;
          readonly instance: string;
          readonly name?: string;
        }
      | {
          readonly forkState?: boolean;
          readonly name?: string;
          readonly parentThreadId: string;
        }
  ): Promise<ThreadRecord> {
    return this.requestJson("POST", "/v1/threads", options, true);
  }

  listThreads(
    filter: { readonly actor?: string; readonly instance?: string } = {}
  ): Promise<{ readonly threads: readonly ThreadRecord[] }> {
    const params = new URLSearchParams();
    if (filter.actor !== undefined) {
      params.set("actor", filter.actor);
    }
    if (filter.instance !== undefined) {
      params.set("instance", filter.instance);
    }
    const qs = params.toString();
    return this.requestJson(
      "GET",
      `/v1/threads${qs === "" ? "" : `?${qs}`}`,
      undefined,
      true
    );
  }

  threadLineage(threadId: string): Promise<ThreadLineage> {
    return this.requestJson(
      "GET",
      `/v1/threads/${encodeURIComponent(threadId)}/lineage`,
      undefined,
      true
    );
  }

  mergeThread(
    threadId: string,
    options: {
      readonly idempotencyKey?: string;
      readonly requireBaseRevision?: boolean;
    } = {}
  ): Promise<MergeThreadResult> {
    return this.requestJson(
      "POST",
      `/v1/threads/${encodeURIComponent(threadId)}/merge`,
      options,
      true
    );
  }

  hibernate(tenantId = this.tenantId): Promise<Record<string, unknown>> {
    if (tenantId === undefined) {
      throw new LionClientError(
        "hibernate() requires a tenantId.",
        400,
        "BadRequestError"
      );
    }
    return this.requestJson(
      "POST",
      `/v1/tenants/${encodeURIComponent(tenantId)}/hibernate`,
      {},
      true
    );
  }

  /**
   * Streams reactive SSE `initial` and `delta` events for `query`. Pass an
   * `AbortSignal` or break out of `for await` to close the stream cleanly.
   */
  async *watch(
    query: unknown,
    options: { readonly branch?: string; readonly signal?: AbortSignal } = {}
  ): AsyncGenerator<LionWatchEvent> {
    const fetchFn = this.fetchFn;
    const res = await fetchFn(this.urlFor("/v1/watch"), {
      body: stringifyWire({
        ...(options.branch === undefined ? {} : { branch: options.branch }),
        query,
      }),
      headers: this.headers(true),
      method: "POST",
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new LionClientError(
        text || `HTTP ${res.status} ${res.statusText}`,
        res.status,
        "HttpError"
      );
    }
    const reader = res.body?.getReader();
    if (reader === undefined) {
      return;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          if (block !== "") {
            const parsed = await parseSseBlock(block);
            if (parsed !== undefined) {
              yield parsed;
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }
}
