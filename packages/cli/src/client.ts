/**
 * Zero-dependency typed HTTP + SSE client SDK for `lion serve`.
 *
 * Works in browsers, Cloudflare Workers, Bun, and Node 22+:
 * - Lossless wire encoding/decoding for exact rationals and large integers
 * - Automatic optimistic concurrency (`expectedRevision`) retry loop (verified in `client-kernel.ts`)
 * - Multi-tenant routing via `.tenant(id)` (compiled in `client-helpers.ts`)
 * - Streaming SSE `watch(query)` async iterator with `AbortSignal` support
 * - CALM analysis, Prolly Merkle sync, compaction/GC, and zero-copy cloning
 */
import { decodeWire, stringifyWire } from "@lionlang/core/evaluation/wire";
import type { CalmAnalysis, MonotonicDelta } from "@lionlang/core/logic/calm";
import type { JsonSchema } from "@lionlang/core/logic/json-schema";
import type { AnswerabilityReport } from "@lionlang/core/logic/ontology";
import type { ProllyRoot } from "@lionlang/core/logic/prolly";
import type { QuorumStatus } from "@lionlang/core/logic/quorum";
import type { ActPreview } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import {
  appendOptionalQuery,
  buildClientHeaders,
  buildClientRouteUrl,
  extractClientErrorPayload,
  optionalBoolParam,
  parseRawSseBlock,
  splitSseBuffer,
  stripTrailingSlashes,
} from "./client-helpers.ts";
import {
  clampMaxOccRetries,
  shouldRetryOccConflict,
  totalOccAttemptsBudget,
} from "./client-kernel.ts";
import type {
  FetchLike,
  LionAllocateThreadOptions,
  LionBranchArgs,
  LionClientOptions,
  LionCommitOptions,
  LionCommitReceipt,
  LionCommitResult,
  LionCommitRetryOptions,
  LionDiffProllyOptions,
  LionDiscoverFksOptions,
  LionDiscoverFksResult,
  LionEvalResult,
  LionExportOssieOptions,
  LionExportOssieResult,
  LionHealthResult,
  LionImportOssieInput,
  LionJoinPathResult,
  LionListThreadsFilter,
  LionMergeThreadOptions,
  LionProllyDiffResult,
  LionQuorumStatus,
  LionSchemaOptions,
  LionSearchOntologyOptions,
  LionSearchOntologyResult,
  LionWatchEvent,
  LionWatchOptions,
} from "./client-types.ts";
import type { MergeThreadResult, ThreadLineage, ThreadRecord } from "./tenants";

export type {
  FetchLike,
  LionClientOptions,
  LionCommitReceipt,
  LionCommitResult,
  LionEvalResult,
  LionProllyDiffItem,
  LionProllyDiffResult,
  LionQuorumStatus,
  LionWatchEvent,
} from "./client-types.ts";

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

const decodeWireSync = (value: unknown): Promise<unknown> =>
  Effect.runPromise(decodeWire(value));

const parseSseBlock = async (
  block: string
): Promise<LionWatchEvent | undefined> => {
  const parsedBlock = parseRawSseBlock(block);
  if (parsedBlock === undefined) {
    return undefined;
  }
  const raw = JSON.parse(parsedBlock.dataJson) as Record<string, unknown>;
  const decoded = (await decodeWireSync(raw)) as Record<string, unknown>;
  return {
    ...decoded,
    event: parsedBlock.eventName as LionWatchEvent["event"],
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
    this.baseUrl = stripTrailingSlashes(options.baseUrl);
    this.authToken = options.authToken;
    this.fetchFn =
      options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.maxOccRetries = clampMaxOccRetries(options.maxOccRetries ?? 8);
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
    return buildClientRouteUrl(this.baseUrl, path, this.tenantId, globalRoute);
  }

  private headers(withJson = false): Record<string, string> {
    return buildClientHeaders(this.authToken, withJson);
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
      const err = extractClientErrorPayload(parsed, res.status, res.statusText);
      throw new LionClientError(err.message, res.status, err.tag);
    }
    return (await decodeWireSync(parsed)) as T;
  }

  health(): Promise<LionHealthResult> {
    return this.requestJson("GET", "/health");
  }

  inspect(branch?: string): Promise<Record<string, unknown>> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/inspect", [["branch", branch]])
    );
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
    options: LionCommitOptions = {}
  ): Promise<LionCommitResult> {
    return this.requestJson("POST", "/v1/commit", { ...options, program });
  }

  getCommitReceipt(
    idempotencyKey: string,
    branch?: string
  ): Promise<LionCommitReceipt> {
    return this.requestJson(
      "GET",
      appendOptionalQuery(`/v1/commits/${encodeURIComponent(idempotencyKey)}`, [
        ["branch", branch],
      ])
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

  /** Optimistic concurrency retry loop retrying on HTTP 409 / ConflictError. */
  async commitWithRetry(
    buildProgram: (revision: number) => unknown | Promise<unknown>,
    options: LionCommitRetryOptions = {}
  ): Promise<LionCommitResult & { readonly attempts: number }> {
    const maxRetries = clampMaxOccRetries(
      options.maxRetries ?? this.maxOccRetries
    );
    const totalAttempts = totalOccAttemptsBudget(maxRetries);
    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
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
          shouldRetryOccConflict(
            error.status,
            error.tag === "ConflictError",
            attempt,
            maxRetries
          )
        ) {
          continue;
        }
        throw error;
      }
    }
    throw new LionClientError("OCC retries exhausted.", 409, "ConflictError");
  }

  branch(args: LionBranchArgs): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/branches", args);
  }

  calm(branch?: string): Promise<CalmAnalysis & { readonly revision: number }> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/calm", [["branch", branch]])
    );
  }

  merkle(branch?: string): Promise<ProllyRoot & { readonly revision: number }> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/merkle", [["branch", branch]])
    );
  }

  schema(options: LionSchemaOptions = {}): Promise<JsonSchema> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/schema", [
        ["branch", options.branch],
        ["mode", options.mode],
        ["strict", optionalBoolParam(options.strict)],
      ])
    );
  }

  diffProlly(options: LionDiffProllyOptions): Promise<LionProllyDiffResult> {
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
    options: LionSearchOntologyOptions = {}
  ): Promise<LionSearchOntologyResult> {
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
    options: LionDiscoverFksOptions = {}
  ): Promise<LionDiscoverFksResult> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/ontology/fks", [
        ["branch", options.branch],
        ["includeInferred", optionalBoolParam(options.includeInferred)],
      ])
    );
  }

  findJoinPath(
    from: string,
    to: string,
    branch?: string
  ): Promise<LionJoinPathResult> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/ontology/join-path", [
        ["from", from],
        ["to", to],
        ["branch", branch],
      ])
    );
  }

  exportOssie(
    options: LionExportOssieOptions = {}
  ): Promise<LionExportOssieResult> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/ontology/ossie", [
        ["branch", options.branch],
        ["includeInferred", optionalBoolParam(options.includeInferred)],
        ["modelName", options.modelName],
      ])
    );
  }

  importOssie(
    bundle: LionImportOssieInput,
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
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/delta", [
        ["branch", branch],
        [
          "relations",
          relations !== undefined && relations.length > 0
            ? relations.join(",")
            : undefined,
        ],
      ])
    );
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

  allocateThread(options: LionAllocateThreadOptions): Promise<ThreadRecord> {
    return this.requestJson("POST", "/v1/threads", options, true);
  }

  listThreads(
    filter: LionListThreadsFilter = {}
  ): Promise<{ readonly threads: readonly ThreadRecord[] }> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/threads", [
        ["actor", filter.actor],
        ["instance", filter.instance],
      ]),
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
    options: LionMergeThreadOptions = {}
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

  /** Streams reactive SSE `initial` and `delta` events for `query`. */
  async *watch(
    query: unknown,
    options: LionWatchOptions = {}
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
        const split = splitSseBuffer(
          buffer + decoder.decode(value, { stream: true })
        );
        buffer = split.rest;
        for (const block of split.blocks) {
          const parsed = await parseSseBlock(block);
          if (parsed !== undefined) {
            yield parsed;
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }
}
