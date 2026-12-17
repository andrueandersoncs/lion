/**
 * Browser/Node fetch SDK for `@lionlang/server` (`./client`).
 *
 * Zero `node:*` or `effect` dependencies:
 * - Lossless `@lionlang/core` wire encoding/decoding (`encodeWire`, `decodeWire`)
 * - Automatic OCC (`expectedRevision`) retry loop (`commitWithRetry`, `client-kernel.ts`)
 * - Streaming SSE `watch(query)` async iterator with `Last-Event-ID` & `AbortSignal`
 * - CALM analysis, Prolly Merkle roots, monotonic delta sync, and `/v1/dis/*` endpoints
 */

import { decodeWire } from "@lionlang/core";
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
  BranchRef,
  CalmReport,
  CommitAuditReport,
  CommitDiff,
  CommitRecord,
  FetchLike,
  GcOptions,
  GcResult,
  GcRootPin,
  LionBranchArgs,
  LionClientOptions,
  LionCommitOptions,
  LionCommitReceipt,
  LionCommitResult,
  LionCommitRetryOptions,
  LionEvalOptions,
  LionEvalResult,
  LionEvalValResult,
  LionHealthResult,
  LionMerkleResult,
  LionSchemaOptions,
  LionWatchEvent,
  LionWatchOptions,
  MergeResult,
  MonotonicDeltaPayload,
} from "./client-types.ts";
import { stringifyWirePayload } from "./wire.ts";

export { decodeWire, encodeWire } from "@lionlang/core";
export type {
  BranchRef,
  CalmReport,
  CommitAuditReport,
  CommitDiff,
  CommitRecord,
  FetchLike,
  GcOptions,
  GcResult,
  GcRootPin,
  LionBranchArgs,
  LionClientOptions,
  LionCommitOptions,
  LionCommitReceipt,
  LionCommitResult,
  LionCommitRetryOptions,
  LionEvalOptions,
  LionEvalResult,
  LionEvalValResult,
  LionHealthResult,
  LionMerkleResult,
  LionSchemaOptions,
  LionWatchEvent,
  LionWatchOptions,
  MergeResult,
  MonotonicDeltaPayload,
} from "./client-types.ts";
export {
  type DisSyncReport,
  EpochSyncController,
  OptimisticOverlay,
  openRemoteReplica,
  RemoteDistributedReplica,
  type RemoteReplicaOptions,
  type RemoteStreamOptions,
  type RemoteTransactResult,
} from "./remote-replica.ts";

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

const parseSseBlock = (block: string): LionWatchEvent | undefined => {
  const parsedBlock = parseRawSseBlock(block);
  if (parsedBlock === undefined) {
    return undefined;
  }
  const raw = JSON.parse(parsedBlock.dataJson) as Record<string, unknown>;
  return {
    ...raw,
    event: parsedBlock.eventName as LionWatchEvent["event"],
  };
};

/** Typed HTTP + SSE + DIS client for `@lionlang/server`. */
export class LionClient {
  readonly baseUrl: string;
  readonly authToken: string | undefined;
  readonly maxOccRetries: number;
  private readonly fetchFn: FetchLike;

  constructor(options: LionClientOptions) {
    this.baseUrl = stripTrailingSlashes(options.baseUrl);
    this.authToken = options.authToken;
    this.fetchFn =
      options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.maxOccRetries = clampMaxOccRetries(options.maxOccRetries ?? 8);
  }

  private urlFor(path: string): string {
    return buildClientRouteUrl(this.baseUrl, path);
  }

  private headers(withJson = false): Record<string, string> {
    return buildClientHeaders(this.authToken, withJson);
  }

  private async requestJson<T>(
    method: "DELETE" | "GET" | "POST",
    path: string,
    body?: unknown
  ): Promise<T> {
    const fetchFn = this.fetchFn;
    const res = await fetchFn(this.urlFor(path), {
      ...(body === undefined ? {} : { body: stringifyWirePayload(body) }),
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
    return parsed as T;
  }

  health(): Promise<LionHealthResult> {
    return this.requestJson("GET", "/health");
  }

  inspect(
    branch?: string,
    opts?: { readonly dis?: boolean; readonly relation?: string }
  ): Promise<Record<string, unknown>> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/inspect", [
        ["branch", branch],
        ["relation", opts?.relation],
        ["dis", optionalBoolParam(opts?.dis)],
      ])
    );
  }

  check(program: unknown, branch?: string): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/check", {
      ...(branch === undefined ? {} : { branch }),
      program,
    });
  }

  eval(
    program: unknown,
    branchOrOptions?: string | LionEvalOptions
  ): Promise<LionEvalResult> {
    const opts: LionEvalOptions =
      typeof branchOrOptions === "string"
        ? { branch: branchOrOptions }
        : (branchOrOptions ?? {});
    return this.requestJson("POST", "/v1/eval", {
      ...(opts.branch === undefined ? {} : { branch: opts.branch }),
      ...(opts.incomplete === true ? { incomplete: true } : {}),
      program,
    });
  }

  /** Evaluates `program` and decodes its returned wire value into a canonical `@lionlang/core` `Val`. */
  async evalVal(
    program: unknown,
    branchOrOptions?: string | LionEvalOptions
  ): Promise<LionEvalValResult> {
    const res = await this.eval(program, branchOrOptions);
    return {
      metrics: res.metrics,
      revision: res.revision,
      value: decodeWire(res.value),
    };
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
          ...(options.message === undefined
            ? {}
            : { message: options.message }),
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

  calm(branch?: string): Promise<CalmReport> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/calm", [["branch", branch]])
    );
  }

  merkle(branch?: string): Promise<LionMerkleResult> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/merkle", [["branch", branch]])
    );
  }

  schema(options: LionSchemaOptions = {}): Promise<Record<string, unknown>> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/schema", [["mode", options.mode]])
    );
  }

  extractDelta(
    relations?: readonly string[],
    branch?: string
  ): Promise<{
    readonly delta: MonotonicDeltaPayload;
    readonly revision: number;
  }> {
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
    delta: MonotonicDeltaPayload,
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

  syncFromPeer(
    peerUrl: string,
    branch?: string
  ): Promise<Record<string, unknown>> {
    return this.requestJson("POST", "/v1/sync/peer", {
      ...(branch === undefined ? {} : { branch }),
      peerUrl,
    });
  }

  diff(from: string, to: string): Promise<CommitDiff> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/diff", [
        ["from", from],
        ["to", to],
      ])
    );
  }

  audit(ref?: string, deep = false): Promise<CommitAuditReport> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/audit", [
        ["ref", ref],
        ["deep", optionalBoolParam(deep)],
      ])
    );
  }

  gc(options: GcOptions = {}): Promise<GcResult> {
    return this.requestJson("POST", "/v1/gc", options);
  }

  disBranches(): Promise<{ readonly branches: readonly BranchRef[] }> {
    return this.requestJson("GET", "/v1/dis/branches");
  }

  disCommit(body: {
    readonly branch?: string;
    readonly expectedParent?: string | null;
    readonly idempotencyKey?: string;
    readonly message?: string;
    readonly meta?: Readonly<Record<string, unknown>>;
    readonly program?: unknown;
  }): Promise<{ readonly commit: CommitRecord }> {
    return this.requestJson("POST", "/v1/dis/commit", body);
  }

  disGetCommit(commitId: string): Promise<{ readonly commit: CommitRecord }> {
    return this.requestJson(
      "GET",
      `/v1/dis/commits/${encodeURIComponent(commitId)}`
    );
  }

  disDiff(from: string, to: string): Promise<{ readonly diff: CommitDiff }> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/dis/diff", [
        ["from", from],
        ["to", to],
      ])
    );
  }

  disAudit(
    ref?: string,
    deep = false
  ): Promise<{ readonly report: CommitAuditReport }> {
    return this.requestJson(
      "GET",
      appendOptionalQuery("/v1/dis/audit", [
        ["ref", ref],
        ["deep", optionalBoolParam(deep)],
      ])
    );
  }

  disCreateBranch(
    branch: string,
    from?: string
  ): Promise<{ readonly branch: BranchRef; readonly head: string | null }> {
    return this.requestJson("POST", "/v1/dis/branches", {
      branch,
      ...(from === undefined ? {} : { from }),
    });
  }

  disDeleteBranch(branch: string): Promise<{ readonly deleted: string }> {
    return this.requestJson(
      "DELETE",
      `/v1/dis/branches/${encodeURIComponent(branch)}`
    );
  }

  disMerge(
    target: string,
    source: string,
    opts?: { readonly conflictStrategy?: "fail" | "ours" | "theirs" }
  ): Promise<{ readonly result: MergeResult }> {
    return this.requestJson("POST", "/v1/dis/merge", {
      ...(opts?.conflictStrategy === undefined
        ? {}
        : { conflictStrategy: opts.conflictStrategy }),
      source,
      target,
    });
  }

  disGcRoots(
    action: "gc" | "list" | "pin" | "unpin",
    payload: Readonly<Record<string, unknown>> = {}
  ): Promise<
    | { readonly report: GcResult }
    | { readonly root: GcRootPin }
    | { readonly roots: readonly GcRootPin[] }
    | { readonly unpinned: string }
  > {
    return this.requestJson("POST", "/v1/dis/gc-roots", {
      ...payload,
      action,
    });
  }

  /** Streams reactive SSE `initial` and `delta` events for `query`. */
  async *watch(
    query: unknown,
    options: LionWatchOptions = {}
  ): AsyncGenerator<LionWatchEvent> {
    const fetchFn = this.fetchFn;
    const headers = this.headers(true);
    if (options.lastEventId !== undefined) {
      headers["last-event-id"] = String(options.lastEventId);
    }
    const res = await fetchFn(this.urlFor("/v1/watch"), {
      body: stringifyWirePayload({
        ...(options.branch === undefined ? {} : { branch: options.branch }),
        query,
      }),
      headers,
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
          const parsed = parseSseBlock(block);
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
