import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, resolve } from "node:path";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { ConflictError } from "@lionlang/core/errors/evaluation";
import { decodeWire, stringifyWire } from "@lionlang/core/evaluation/wire";
import { isObjectStoreFenceError } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";

export {
  canMigrateLegacySqliteWorkTables,
  hasLegacySqliteWorkTables,
  type LegacySqliteMigrationResult,
  migrateAndDropLegacySqliteWorkTables,
} from "./datalog-legacy-migrate.ts";

export interface DatalogRpcDiscoveryRecord {
  readonly pid: number;
  readonly port: number;
  readonly startedAtMs: number;
  readonly storePath: string;
  readonly token: string;
  readonly url: string;
}

export interface DatalogRpcSessionHandle {
  readonly close: () => void;
  readonly isRemoteRpc?: boolean | undefined;
  readonly rpcToken?: string | undefined;
  readonly rpcUrl?: string | undefined;
  readonly session: LionRuntimeSession;
  readonly storePath: string;
}

export interface DatalogRpcCompactResult {
  readonly afterBytes: number;
  readonly beforeBytes: number;
  readonly checkpointRevision: number;
  readonly deletedBlocks: number;
  readonly deletedManifests: number;
  readonly deletedWalObjects: number;
  readonly storePath: string;
}

export interface LocalDatalogRpcHost {
  readonly close: () => void;
  readonly compact: () => Promise<DatalogRpcCompactResult>;
  readonly getSession: () => LionRuntimeSession;
  readonly handleHttpRequest: (
    req: IncomingMessage,
    res: ServerResponse,
    pathOnly: string,
    reqMethod: string,
    corsOrigin: string | undefined
  ) => Promise<boolean>;
  readonly runSerialized: <T>(
    fn: (handle: DatalogRpcSessionHandle) => Promise<T>
  ) => Promise<T>;
  readonly storePath: string;
}

const MAX_RPC_BODY_BYTES: number = 4_194_304;

const RPC_FETCH_TIMEOUT_MS: number = 60_000;

const IN_PROCESS_DATALOG_HOSTS: Map<string, LocalDatalogRpcHost> = new Map<
  string,
  LocalDatalogRpcHost
>();

/** Checks whether a positive local OS process ID is currently alive using signal 0 (treating EPERM as alive and ESRCH as exited). */
export const isLocalPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (killErr) {
    return (
      killErr !== null &&
      typeof killErr === "object" &&
      (killErr as { readonly code?: string }).code === "EPERM"
    );
  }
};

export const shouldRunIsolatedSlotProcesses = (
  concurrency: number,
  isSlotChild: boolean,
  hasCustomExecutor: boolean,
  hasModelAdapter: boolean
): boolean =>
  concurrency > 1 && !isSlotChild && !hasCustomExecutor && !hasModelAdapter;

export const isDatalogRpcEndpointUsable = (
  pid: number,
  selfPid: number,
  pidAlive: boolean,
  isLoopback: boolean,
  hasToken: boolean
): boolean => pid > 0 && pid !== selfPid && pidAlive && isLoopback && hasToken;

/** Fail-closed single-writer guard: permits direct local SQLite writer fallback iff no live Mission Control Datalog RPC host endpoint is currently published and alive. */
export const shouldFallbackToDirectSqliteWriter = (
  liveRpcEndpointPresent: boolean
): boolean => !liveRpcEndpointPresent;

/** Counts writers that must block shared-DB auto-compaction: zero whenever the in-process single-writer Datalog RPC host is live (compaction runs inside its serialized writer chain alongside RPC merge-queue/worker commits), otherwise every independent running writer. */
export const countCompactionBlockingWriters = (
  runningWriters: number,
  hasSingleWriterRpcHost: boolean
): number => {
  if (hasSingleWriterRpcHost) {
    return 0;
  }
  if (runningWriters < 0) {
    return 0;
  }
  return runningWriters;
};

/** Distinguishes true external writer-epoch fences from local OCC ConflictError revision mismatches so normal OCC retries return HTTP 409 in <1ms without reloading the 150MB in-memory JournaledDatabase. */
export const isWriterEpochFenceOnly = (
  isConflictErr: boolean,
  isFenceErr: boolean
): boolean => !isConflictErr && isFenceErr;

export const shouldKeepDetachedChildOnShutdown = (
  preserveTokenOnClose: boolean,
  isDetached: boolean,
  isRunning: boolean
): boolean => preserveTokenOnClose && isDetached && isRunning;

export const isLoopbackRpcUrl = (rawUrl: string): boolean => {
  const s = rawUrl.trim();
  return (
    s.startsWith("http://127.0.0.1:") ||
    s.startsWith("http://localhost:") ||
    s.startsWith("http://[::1]:")
  );
};

export const isDatalogRpcRetryableError = (err: unknown): boolean => {
  if (isObjectStoreFenceError(err)) {
    return true;
  }
  const tag =
    err !== null && typeof err === "object"
      ? String((err as { readonly _tag?: unknown })._tag ?? "")
      : "";
  if (tag === "ConflictError") {
    return true;
  }
  const errName =
    err !== null && typeof err === "object"
      ? String((err as { readonly name?: unknown }).name ?? "")
      : "";
  if (errName === "AbortError" || errName === "TimeoutError") {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /SQLITE_BUSY|database is locked|ConflictError|expectedRevision|expected revision|ECONNREFUSED|ECONNRESET|fetch failed|AbortError|TimeoutError|operation was aborted|timed out|Datalog RPC host is busy/i.test(
    msg
  );
};

/** Returns true iff err is an actual external writer-epoch fence or manifest CAS failure (never a local OCC expectedRevision ConflictError). */
export const isTrueWriterFenceError = (err: unknown): boolean => {
  const tag =
    err !== null && typeof err === "object"
      ? String((err as { readonly _tag?: unknown })._tag ?? "")
      : "";
  const msg = err instanceof Error ? err.message : String(err);
  const isConflict =
    err instanceof ConflictError ||
    tag === "ConflictError" ||
    /ConflictError|expected revision|expectedRevision/i.test(msg);
  const isFence =
    (msg.includes("epoch ") && msg.includes("fenced")) ||
    (msg.includes("CAS update failed") &&
      (msg.includes("manifest") || msg.includes("Manifest")));
  return isWriterEpochFenceOnly(isConflict, isFence);
};

export const resolveDatalogRpcDiscoveryPath = (storePath: string): string =>
  `${resolve(storePath)}.datalog-rpc.json`;

export const registerInProcessDatalogHost = (
  storePath: string,
  host: LocalDatalogRpcHost
): void => {
  IN_PROCESS_DATALOG_HOSTS.set(resolve(storePath), host);
};

export const unregisterInProcessDatalogHost = (
  storePath: string,
  host: LocalDatalogRpcHost
): void => {
  const key = resolve(storePath);
  if (IN_PROCESS_DATALOG_HOSTS.get(key) === host) {
    IN_PROCESS_DATALOG_HOSTS.delete(key);
  }
};

export const getInProcessDatalogHost = (
  storePath: string
): LocalDatalogRpcHost | undefined =>
  storePath === ":memory:"
    ? undefined
    : IN_PROCESS_DATALOG_HOSTS.get(resolve(storePath));

export const publishDatalogRpcEndpoint = (
  storePath: string,
  record: DatalogRpcDiscoveryRecord
): void => {
  if (storePath === ":memory:") {
    return;
  }
  const discPath = resolveDatalogRpcDiscoveryPath(storePath);
  mkdirSync(dirname(discPath), { recursive: true });
  const tmpPath = `${discPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  try {
    chmodSync(tmpPath, 384);
  } catch (_chmodErr) {
    undefined;
  }
  renameSync(tmpPath, discPath);
};

export const unpublishDatalogRpcEndpoint = (
  storePath: string,
  selfPid: number = process.pid
): void => {
  if (storePath === ":memory:") {
    return;
  }
  const discPath = resolveDatalogRpcDiscoveryPath(storePath);
  try {
    if (!existsSync(discPath)) {
      return;
    }
    const parsed = JSON.parse(readFileSync(discPath, "utf8")) as {
      readonly pid?: unknown;
    };
    if (Number(parsed.pid ?? 0) === selfPid) {
      unlinkSync(discPath);
    }
  } catch (_unpubErr) {
    undefined;
  }
};

export const discoverLiveDatalogRpcEndpoint = (
  storePath: string,
  selfPid: number = process.pid
): DatalogRpcDiscoveryRecord | undefined => {
  if (storePath === ":memory:") {
    return undefined;
  }
  const discPath = resolveDatalogRpcDiscoveryPath(storePath);
  if (!existsSync(discPath)) {
    return undefined;
  }
  try {
    const raw = JSON.parse(readFileSync(discPath, "utf8")) as Record<
      string,
      unknown
    >;
    const pid = Number(raw["pid"] ?? 0);
    const port = Number(raw["port"] ?? 0);
    const startedAtMs = Number(raw["startedAtMs"] ?? 0);
    const url = String(raw["url"] ?? "").trim();
    const token = String(raw["token"] ?? "").trim();
    const recStore = String(raw["storePath"] ?? "").trim();
    const usable = isDatalogRpcEndpointUsable(
      pid,
      selfPid,
      isLocalPidAlive(pid),
      isLoopbackRpcUrl(url),
      token.length >= 16
    );
    if (!usable) {
      return undefined;
    }
    if (recStore.length > 0 && resolve(recStore) !== resolve(storePath)) {
      return undefined;
    }
    return {
      pid,
      port,
      startedAtMs,
      storePath: resolve(storePath),
      token,
      url,
    };
  } catch (_discErr) {
    return undefined;
  }
};

const readRpcRequestBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [] as Buffer[];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_RPC_BODY_BYTES) {
        rejectBody(new Error("Datalog RPC body exceeds 4 MiB limit"));
        return;
      }
      return chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    return req.on("error", rejectBody);
  });

const sendWireJson = (
  res: ServerResponse,
  status: number,
  payload: unknown,
  corsOrigin: string | undefined
): void => {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  if (corsOrigin !== undefined && corsOrigin.length > 0 && corsOrigin !== "*") {
    res.setHeader("Access-Control-Allow-Origin", corsOrigin);
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-Lion-Ops"
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Vary", "Origin");
  }
  res.end(stringifyWire(payload));
};

/** Measures the true on-disk footprint of a SQLite store as main file plus its -wal sidecar, so compaction savings account for uncheckpointed WAL pages. */
export const measureSqliteStoreBytes = (storePath: string): number => {
  const mainBytes = existsSync(storePath) ? statSync(storePath).size : 0;
  const walPath = `${storePath}-wal`;
  const walBytes = existsSync(walPath) ? statSync(walPath).size : 0;
  return mainBytes + walBytes;
};

export const createDatalogRpcHost = async (options: {
  readonly openDirectWriter: () => Promise<DatalogRpcSessionHandle>;
  readonly selectGuardrails?: (
    database: LionRuntimeSession["database"],
    queryText: string,
    limit: number
  ) => Promise<readonly unknown[]>;
  readonly storePath: string;
}): Promise<LocalDatalogRpcHost> => {
  const resolvedStore = resolve(options.storePath);
  let currentHandle: DatalogRpcSessionHandle = await options.openDirectWriter();
  let serialChain: Promise<unknown> = Promise.resolve();
  let closed = false;
  const reopenWriter = async (): Promise<void> => {
    try {
      currentHandle.close();
    } catch (_closeErr) {
      undefined;
    }
    currentHandle = await options.openDirectWriter();
  };
  const runSerialized = async <T>(
    fn: (handle: DatalogRpcSessionHandle) => Promise<T>
  ): Promise<T> => {
    const prev = serialChain;
    let release: () => void = () => undefined;
    serialChain = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      if (closed) {
        throw new Error("Datalog RPC host is closed");
      }
      try {
        return await fn(currentHandle);
      } catch (err) {
        if (!isTrueWriterFenceError(err)) {
          throw err;
        }
        await reopenWriter();
        return await fn(currentHandle);
      }
    } finally {
      release();
    }
  };
  const compact = async (): Promise<DatalogRpcCompactResult> =>
    runSerialized(async (h) => {
      const beforeBytes = measureSqliteStoreBytes(resolvedStore);
      const j = h.session.journal;
      const osj = h.session.objectStoreJournal;
      let checkpointRevision = h.session.revision;
      let deletedBlocks = 0;
      let deletedManifests = 0;
      let deletedWalObjects = 0;
      if (j !== undefined) {
        const cp = await Effect.runPromise(j.compact());
        checkpointRevision = cp.revision;
        if (osj !== undefined) {
          const gcRes = await Effect.runPromise(osj.gc({ graceMs: 0 }));
          deletedBlocks = gcRes.deletedBlocks;
          deletedManifests = gcRes.deletedManifests;
          deletedWalObjects = gcRes.deletedWalObjects;
          const vacStore = osj.objectStore as { readonly vacuum?: () => void };
          try {
            if (vacStore.vacuum !== undefined) {
              vacStore.vacuum();
            }
          } catch (_vacErr) {
            undefined;
          }
        }
      }
      const afterBytes = measureSqliteStoreBytes(resolvedStore);
      return {
        afterBytes,
        beforeBytes,
        checkpointRevision,
        deletedBlocks,
        deletedManifests,
        deletedWalObjects,
        storePath: resolvedStore,
      };
    });
  const handleHttpRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    pathOnly: string,
    reqMethod: string,
    corsOrigin: string | undefined
  ): Promise<boolean> => {
    if (!pathOnly.startsWith("/api/datalog/")) {
      return false;
    }
    try {
      if (reqMethod === "GET" && pathOnly === "/api/datalog/meta") {
        const meta = {
          ok: true,
          relations: Array.from(
            currentHandle.session.database.relations.keys()
          ),
          revision: currentHandle.session.revision,
          storePath: resolvedStore,
        };
        sendWireJson(res, 200, meta, corsOrigin);
        return true;
      }
      if (reqMethod === "POST" && pathOnly === "/api/datalog/eval") {
        const raw = await readRpcRequestBody(req);
        const parsed = JSON.parse(raw) as { readonly program?: unknown };
        const decoded = await Effect.runPromise(decodeWire(parsed.program));
        const evalRes = await Effect.runPromise(
          currentHandle.session.evalReadOnly(decoded)
        );
        const out = {
          ok: true,
          relations: Array.from(
            currentHandle.session.database.relations.keys()
          ),
          result: evalRes,
          revision: currentHandle.session.revision,
        };
        sendWireJson(res, 200, out, corsOrigin);
        return true;
      }
      if (reqMethod === "POST" && pathOnly === "/api/datalog/commit") {
        const raw = await readRpcRequestBody(req);
        const parsed = JSON.parse(raw) as {
          readonly options?: { readonly expectedRevision?: number | undefined };
          readonly program?: unknown;
        };
        const decoded = await Effect.runPromise(decodeWire(parsed.program));
        const commitOut = await runSerialized(async (h) => {
          if (res.writableEnded || res.destroyed) {
            return {
              aborted: true,
              ok: false,
              relations: [],
              result: null,
              revision: h.session.revision,
            };
          }
          const commitOpts =
            parsed.options !== undefined &&
            parsed.options.expectedRevision !== undefined
              ? { expectedRevision: parsed.options.expectedRevision }
              : undefined;
          const resVal = await Effect.runPromise(
            commitOpts === undefined
              ? h.session.commit(decoded)
              : h.session.commit(decoded, commitOpts)
          );
          return {
            ok: true,
            relations: Array.from(h.session.database.relations.keys()),
            result: resVal,
            revision: h.session.revision,
          };
        });
        sendWireJson(res, 200, commitOut, corsOrigin);
        return true;
      }
      if (reqMethod === "POST" && pathOnly === "/api/datalog/compact") {
        const cmp = await compact();
        sendWireJson(res, 200, { ...cmp, ok: true }, corsOrigin);
        return true;
      }
      if (reqMethod === "POST" && pathOnly === "/api/datalog/guardrails") {
        const raw = await readRpcRequestBody(req);
        const parsed = JSON.parse(raw) as {
          readonly limit?: unknown;
          readonly queryText?: unknown;
        };
        const qText = String(parsed.queryText ?? "");
        const lim = Math.max(1, Math.min(16, Number(parsed.limit ?? 4)));
        const guardrails =
          options.selectGuardrails === undefined
            ? []
            : await options.selectGuardrails(
                currentHandle.session.database,
                qText,
                lim
              );
        sendWireJson(res, 200, { guardrails, ok: true }, corsOrigin);
        return true;
      }
      sendWireJson(
        res,
        404,
        { error: `Unknown datalog RPC route: ${pathOnly}`, ok: false },
        corsOrigin
      );
      return true;
    } catch (rpcErr) {
      const errTag =
        rpcErr !== null && typeof rpcErr === "object"
          ? String((rpcErr as { readonly _tag?: unknown })._tag ?? "")
          : "";
      const errMsg = rpcErr instanceof Error ? rpcErr.message : String(rpcErr);
      const isConflict =
        errTag === "ConflictError" ||
        /expected revision|expectedRevision|ConflictError/i.test(errMsg);
      sendWireJson(
        res,
        isConflict ? 409 : 400,
        {
          conflict: isConflict,
          currentRevision: currentHandle.session.revision,
          error: errMsg,
          ok: false,
          tag: isConflict ? "ConflictError" : errTag || "Error",
        },
        corsOrigin
      );
      return true;
    }
  };
  const close = (): void => {
    closed = true;
    try {
      currentHandle.close();
    } catch (_cErr) {
      undefined;
    }
  };
  return {
    close,
    compact,
    getSession: () => currentHandle.session,
    handleHttpRequest,
    runSerialized,
    storePath: resolvedStore,
  };
};

const rpcPostWire = async (
  url: string,
  token: string,
  path: string,
  body: unknown
): Promise<{
  readonly data: Record<string, unknown>;
  readonly status: number;
}> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${url}${path}`, {
      body: stringifyWire(body),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Lion-Ops": "1",
      },
      method: "POST",
      signal: controller.signal,
    });
    const text = await res.text();
    const raw =
      text.trim().length > 0
        ? (JSON.parse(text) as Record<string, unknown>)
        : {};
    const decoded = (await Effect.runPromise(decodeWire(raw))) as Record<
      string,
      unknown
    >;
    return { data: decoded, status: res.status };
  } finally {
    clearTimeout(timer);
  }
};

const rpcGetWire = async (
  url: string,
  token: string,
  path: string
): Promise<{
  readonly data: Record<string, unknown>;
  readonly status: number;
}> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${url}${path}`, {
      headers: { Authorization: `Bearer ${token}`, "X-Lion-Ops": "1" },
      method: "GET",
      signal: controller.signal,
    });
    const text = await res.text();
    const raw =
      text.trim().length > 0
        ? (JSON.parse(text) as Record<string, unknown>)
        : {};
    const decoded = (await Effect.runPromise(decodeWire(raw))) as Record<
      string,
      unknown
    >;
    return { data: decoded, status: res.status };
  } finally {
    clearTimeout(timer);
  }
};

const syncRelationsMap = (
  target: Map<string, unknown>,
  rawList: unknown
): void => {
  if (!Array.isArray(rawList)) {
    return;
  }
  target.clear();
  for (const r of rawList) {
    const name = String(r ?? "");
    if (name.length > 0) {
      target.set(name, true);
    }
  }
};

export const tryOpenRemoteDatalogSession = async (
  storePath: string
): Promise<DatalogRpcSessionHandle | undefined> => {
  const endpoint = discoverLiveDatalogRpcEndpoint(storePath);
  if (endpoint === undefined) {
    return undefined;
  }
  try {
    const metaResp = await rpcGetWire(
      endpoint.url,
      endpoint.token,
      "/api/datalog/meta"
    );
    if (metaResp.status !== 200 || metaResp.data["ok"] !== true) {
      return undefined;
    }
    const relMap = new Map<string, unknown>();
    syncRelationsMap(relMap, metaResp.data["relations"]);
    const remoteSession: {
      commit?: (
        program: unknown,
        options?: { readonly expectedRevision?: number | undefined }
      ) => Effect.Effect<Record<string, unknown>, unknown>;
      database: {
        readonly facts: Map<string, unknown>;
        readonly relations: Map<string, unknown>;
      };
      evalReadOnly?: (
        program: unknown
      ) => Effect.Effect<Record<string, unknown>, unknown>;
      isRemoteRpc: boolean;
      revision: number;
      rpcToken: string;
      rpcUrl: string;
      syncReplica?: () => Effect.Effect<Record<string, unknown>, unknown>;
    } = {
      database: { facts: new Map<string, unknown>(), relations: relMap },
      isRemoteRpc: true,
      revision: Number(metaResp.data["revision"] ?? 0),
      rpcToken: endpoint.token,
      rpcUrl: endpoint.url,
    };
    remoteSession.commit = (program, commitOptions) =>
      Effect.tryPromise({
        catch: (err) => err,
        try: async () => {
          const resp = await rpcPostWire(
            endpoint.url,
            endpoint.token,
            "/api/datalog/commit",
            { options: commitOptions, program }
          );
          if (resp.status === 409) {
            const curRev = Number(
              resp.data["currentRevision"] ?? remoteSession.revision
            );
            remoteSession.revision = curRev;
            throw new ConflictError({
              actual: curRev,
              expected: Number(commitOptions?.expectedRevision ?? 0),
              message: String(resp.data["error"] ?? "OCC revision conflict"),
            });
          }
          if (resp.status !== 200 || resp.data["ok"] !== true) {
            throw new Error(
              String(
                resp.data["error"] ?? `Datalog RPC commit HTTP ${resp.status}`
              )
            );
          }
          remoteSession.revision = Number(
            resp.data["revision"] ?? remoteSession.revision
          );
          syncRelationsMap(relMap, resp.data["relations"]);
          return (resp.data["result"] ?? {
            revision: remoteSession.revision,
          }) as Record<string, unknown>;
        },
      });
    remoteSession.evalReadOnly = (program) =>
      Effect.tryPromise({
        catch: (err) => err,
        try: async () => {
          const resp = await rpcPostWire(
            endpoint.url,
            endpoint.token,
            "/api/datalog/eval",
            { program }
          );
          if (resp.status !== 200 || resp.data["ok"] !== true) {
            throw new Error(
              String(
                resp.data["error"] ?? `Datalog RPC eval HTTP ${resp.status}`
              )
            );
          }
          remoteSession.revision = Number(
            resp.data["revision"] ?? remoteSession.revision
          );
          syncRelationsMap(relMap, resp.data["relations"]);
          return (resp.data["result"] ?? {
            revision: remoteSession.revision,
            value: [],
          }) as Record<string, unknown>;
        },
      });
    remoteSession.syncReplica = () =>
      Effect.tryPromise({
        catch: (err) => err,
        try: async () => {
          const resp = await rpcGetWire(
            endpoint.url,
            endpoint.token,
            "/api/datalog/meta"
          );
          if (resp.status === 200 && resp.data["ok"] === true) {
            remoteSession.revision = Number(
              resp.data["revision"] ?? remoteSession.revision
            );
            syncRelationsMap(relMap, resp.data["relations"]);
          }
          return { revision: remoteSession.revision };
        },
      });
    return {
      close: () => undefined,
      isRemoteRpc: true,
      rpcToken: endpoint.token,
      rpcUrl: endpoint.url,
      session: remoteSession as unknown as LionRuntimeSession,
      storePath: endpoint.storePath,
    };
  } catch (_connErr) {
    return undefined;
  }
};

/** Attempts to connect to a live Mission Control Datalog RPC host with bounded jittered retries while the discovered host PID stays alive, reporting whether a live single-writer RPC endpoint is present so callers never fence a live host via direct SQLite fallback. */
export const tryOpenRemoteDatalogSessionWithRetry = async (
  storePath: string,
  maxAttempts = 6
): Promise<{
  readonly endpointPresent: boolean;
  readonly handle: DatalogRpcSessionHandle | undefined;
}> => {
  const firstEndpoint = discoverLiveDatalogRpcEndpoint(storePath);
  if (firstEndpoint === undefined) {
    return { endpointPresent: false, handle: undefined };
  }
  const attempts = Math.max(1, maxAttempts);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const h = await tryOpenRemoteDatalogSession(storePath);
    if (h !== undefined) {
      return { endpointPresent: true, handle: h };
    }
    if (discoverLiveDatalogRpcEndpoint(storePath) === undefined) {
      return { endpointPresent: false, handle: undefined };
    }
    if (attempt + 1 < attempts) {
      const delayMs = 40 + attempt * 60 + Math.floor(Math.random() * 40);
      await new Promise<void>((r: () => void) => setTimeout(r, delayMs));
    }
  }
  return {
    endpointPresent: discoverLiveDatalogRpcEndpoint(storePath) !== undefined,
    handle: undefined,
  };
};

export const tryCompactViaRemoteDatalogRpc = async (
  storePath: string
): Promise<DatalogRpcCompactResult | undefined> => {
  const endpoint = discoverLiveDatalogRpcEndpoint(storePath);
  if (endpoint === undefined) {
    return undefined;
  }
  try {
    const resp = await rpcPostWire(
      endpoint.url,
      endpoint.token,
      "/api/datalog/compact",
      {}
    );
    if (resp.status !== 200 || resp.data["ok"] !== true) {
      return undefined;
    }
    return {
      afterBytes: Number(resp.data["afterBytes"] ?? 0),
      beforeBytes: Number(resp.data["beforeBytes"] ?? 0),
      checkpointRevision: Number(resp.data["checkpointRevision"] ?? 0),
      deletedBlocks: Number(resp.data["deletedBlocks"] ?? 0),
      deletedManifests: Number(resp.data["deletedManifests"] ?? 0),
      deletedWalObjects: Number(resp.data["deletedWalObjects"] ?? 0),
      storePath: String(resp.data["storePath"] ?? resolve(storePath)),
    };
  } catch (_cmpRpcErr) {
    return undefined;
  }
};

export const tryFetchRemotePromptGuardrails = async (
  session: LionRuntimeSession,
  queryText: string,
  limit = 4
): Promise<readonly unknown[] | undefined> => {
  const raw = session as unknown as {
    readonly isRemoteRpc?: boolean;
    readonly rpcToken?: string;
    readonly rpcUrl?: string;
  };
  if (raw.isRemoteRpc !== true || !raw.rpcUrl || !raw.rpcToken) {
    return undefined;
  }
  try {
    const resp = await rpcPostWire(
      raw.rpcUrl,
      raw.rpcToken,
      "/api/datalog/guardrails",
      { limit, queryText }
    );
    if (resp.status === 200 && Array.isArray(resp.data["guardrails"])) {
      return resp.data["guardrails"] as readonly unknown[];
    }
    return [];
  } catch (_grErr) {
    return [];
  }
};
