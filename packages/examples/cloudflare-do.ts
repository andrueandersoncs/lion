/**
 * Minimal Cloudflare Workers Durable Object actor hosting an isolated,
 * durable Lion logic database backed by `DurableObjectObjectStore` +
 * `@lionlang/store`'s content-addressed `DistributedStore` and
 * `@lionlang/core`'s unified 5-in-1 kernel.
 *
 * Deploy as a Durable Object class in Cloudflare Workers, or run directly
 * locally with `bun run packages/examples/cloudflare-do.ts` to execute an
 * end-to-end smoke run over an in-memory `DurableObjectStorageLike` harness.
 */

import {
  attenuate,
  createKernel,
  DatalogEngine,
  decodeWire,
  encodeWire,
  HOST_INTERFACE,
  isDataVal,
  type JsonExpr,
  KernelState,
  prollyRoot,
  rat,
  runEval,
  snapshotDatabase,
  type Val,
  vRat,
} from "@lionlang/core";
import {
  ConflictError,
  type DistributedStore,
  normalizeObjectKey,
  type ObjectStat,
  type ObjectStore,
  type ObjectStoreOpOptions,
  type ObjectStorePutResult,
  openDistributedStore,
  sliceByteRange,
} from "@lionlang/store";
import {
  classifyDoRoute,
  doTenantStoragePrefix,
  isMutatingDoAction,
} from "./cloudflare-do-kernel.ts";

export interface DurableObjectStorageLike {
  delete(key: string): Promise<boolean> | boolean;
  get<T = Uint8Array>(key: string): Promise<T | undefined> | T | undefined;
  list<T = Uint8Array>(options?: {
    readonly prefix?: string;
  }): Promise<Map<string, T>> | Map<string, T>;
  put(key: string, value: Uint8Array): Promise<void> | void;
  transaction<T>(
    closure: (txn: DurableObjectStorageLike) => Promise<T> | T
  ): Promise<T>;
}

export interface DurableObjectStateLike {
  readonly id: { readonly toString: () => string };
  readonly storage: DurableObjectStorageLike;
}

/** Byte-level `ObjectStore` adapter backed by Cloudflare Durable Object transactional KV. */
export class DurableObjectObjectStore implements ObjectStore {
  private readonly storage: DurableObjectStorageLike;

  constructor(storage: DurableObjectStorageLike) {
    this.storage = storage;
  }

  async get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    opts?.signal?.throwIfAborted();
    const raw = await this.storage.get<Uint8Array>(normalizeObjectKey(path));
    return raw === undefined ? undefined : new Uint8Array(raw);
  }

  async getRange(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    opts?.signal?.throwIfAborted();
    const raw = await this.get(path, opts);
    return raw === undefined ? undefined : sliceByteRange(raw, start, end);
  }

  async put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    opts?.signal?.throwIfAborted();
    const copy = new Uint8Array(data);
    await this.storage.put(normalizeObjectKey(path), copy);
    return { size: copy.byteLength };
  }

  async putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    opts?.signal?.throwIfAborted();
    const key = normalizeObjectKey(path);
    const copy = new Uint8Array(data);
    const result = await this.storage.transaction(async (txn) => {
      const existing = await txn.get<Uint8Array>(key);
      if (existing !== undefined) {
        throw new ConflictError(
          `Object "${path}" already exists (CAS failed).`,
          {
            actual: 1,
            expected: 0,
          }
        );
      }
      await txn.put(key, copy);
      return { size: copy.byteLength };
    });
    return result;
  }

  async delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    opts?.signal?.throwIfAborted();
    await this.storage.delete(normalizeObjectKey(path));
  }

  async list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    opts?.signal?.throwIfAborted();
    const clean = normalizeObjectKey(prefix);
    const map = await this.storage.list<Uint8Array>({ prefix: clean });
    return [...map.keys()].sort();
  }

  async stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    opts?.signal?.throwIfAborted();
    const raw = await this.storage.get<Uint8Array>(normalizeObjectKey(path));
    return raw === undefined
      ? undefined
      : { modifiedAtMs: 0, size: raw.byteLength };
  }
}

const jsonResponse = (
  body: unknown,
  status = 200,
  mutating = false
): Response =>
  new Response(JSON.stringify(body), {
    headers: {
      "cache-control": mutating ? "no-store" : "private, no-cache",
      "content-type": "application/json; charset=utf-8",
    },
    status,
  });

const computeBaseProllyRoot = (db: DatalogEngine): string => {
  const entries: [string, Val][] = [];
  for (const [k, w] of db.baseFacts) {
    if (w > 0n) {
      entries.push([k, vRat(rat(w))]);
    }
  }
  return prollyRoot(entries);
};

/**
 * Per-tenant Lion Durable Object actor:
 * - Persists commits & content-addressed snapshots in Cloudflare DO KV via `DistributedStore`
 * - Serves `POST /commit`, `POST /eval`, `GET /merkle`, `GET /calm`, `POST /compact`, and `GET /diff`
 * - Uses Cloudflare's transactional KV storage for atomic CAS epoch fencing
 */
export class LionTenantActor {
  private readonly branch = "main";
  private readonly store: DistributedStore;

  constructor(state: DurableObjectStateLike) {
    const objectStore = new DurableObjectObjectStore(state.storage);
    this.store = openDistributedStore(objectStore, {
      prefix: doTenantStoragePrefix(state.id.toString()),
    });
  }

  private async loadHeadState(ref?: string): Promise<{
    readonly commitId: string | null;
    readonly db: DatalogEngine;
    readonly revision: number;
  }> {
    const head = await this.store.getBranchHead(this.branch);
    const targetRef = ref ?? this.branch;
    const resolved = await this.store.resolveRef(targetRef);
    if (resolved === undefined) {
      return {
        commitId: null,
        db: new DatalogEngine(),
        revision: head?.epoch ?? 0,
      };
    }
    const db = await this.store.loadSnapshot(resolved);
    return {
      commitId: resolved,
      db,
      revision: head?.epoch ?? 0,
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = classifyDoRoute(request.method, url.pathname);
    const mutating = isMutatingDoAction(route);

    if (route === "merkle") {
      const { commitId, db, revision } = await this.loadHeadState();
      const summary = snapshotDatabase(db);
      return jsonResponse(
        {
          ...summary,
          commitId,
          prollyRoot: computeBaseProllyRoot(db),
          revision,
        },
        200,
        mutating
      );
    }

    if (route === "calm") {
      const { commitId, db, revision } = await this.loadHeadState();
      const summary = snapshotDatabase(db);
      return jsonResponse(
        {
          calmMonotone: summary.calmMonotone,
          commitId,
          relations: summary.relations,
          revision,
          ruleCount: summary.ruleCount,
        },
        200,
        mutating
      );
    }

    if (route === "diff") {
      const head = await this.store.getBranchHead(this.branch);
      const toRef = url.searchParams.get("to") ?? this.branch;
      let fromRef = url.searchParams.get("from");
      if (fromRef === null) {
        const log = await this.store.log(toRef, { limit: 2 });
        fromRef = log[1]?.commitId ?? log[0]?.commitId ?? toRef;
      }
      const diff = await this.store.diff(fromRef, toRef);
      return jsonResponse(
        {
          ...diff,
          revision: head?.epoch ?? 0,
        },
        200,
        mutating
      );
    }

    if (route === "compact") {
      const gc = await this.store.gc({ maxHistoryDepth: 0 });
      const { commitId, db, revision } = await this.loadHeadState();
      return jsonResponse(
        {
          checkpointCommitId: commitId,
          checkpointRevision: revision,
          deletedCommits: gc.deletedCommits.length,
          deletedEpochRefs: gc.deletedEpochRefs.length,
          deletedSnapshots: gc.deletedSnapshots.length,
          keptCommits: gc.keptCommits,
          prollyRoot: computeBaseProllyRoot(db),
        },
        200,
        mutating
      );
    }

    if (route === "eval") {
      const body = (await request.json()) as {
        readonly program: JsonExpr;
        readonly ref?: string;
      };
      const { commitId, db, revision } = await this.loadHeadState(body.ref);
      const kernel = createKernel();
      const readState = new KernelState({
        caps: attenuate(
          HOST_INTERFACE,
          new Set(["pure", "read-db", "prove"]),
          "read-only"
        ),
        db: db.clone(),
      });
      const out = runEval(body.program, kernel.env, readState);
      if (out.tag !== "ok") {
        return jsonResponse(
          { error: out.tag === "err" ? out.error : `Eval halted (${out.tag})` },
          400,
          mutating
        );
      }
      const wireValue = isDataVal(out.value)
        ? encodeWire(decodeWire(encodeWire(out.value)))
        : null;
      return jsonResponse(
        { commitId, revision, value: wireValue },
        200,
        mutating
      );
    }

    if (route === "commit") {
      const body = (await request.json()) as {
        readonly expectedParent?: string | null;
        readonly idempotencyKey?: string;
        readonly message?: string;
        readonly program: JsonExpr;
      };
      const { db } = await this.loadHeadState();
      const kernel = createKernel();
      const writeState = new KernelState({ db });
      const out = runEval(body.program, kernel.env, writeState);
      if (out.tag !== "ok") {
        return jsonResponse(
          {
            error: out.tag === "err" ? out.error : `Commit halted (${out.tag})`,
          },
          400,
          mutating
        );
      }
      try {
        const record = await this.store.commit(this.branch, writeState.db, {
          ...(body.expectedParent === undefined
            ? {}
            : { expectedParent: body.expectedParent }),
          ...(body.idempotencyKey === undefined
            ? {}
            : { idempotencyKey: body.idempotencyKey }),
          ...(body.message === undefined ? {} : { message: body.message }),
        });
        const head = await this.store.getBranchHead(this.branch);
        const wireValue = isDataVal(out.value) ? encodeWire(out.value) : null;
        return jsonResponse(
          {
            commitId: record.commitId,
            merkleRoot: record.merkleRoot,
            revision: head?.epoch ?? 1,
            snapshotHash: record.snapshotHash,
            value: wireValue,
          },
          200,
          mutating
        );
      } catch (cause) {
        const status = cause instanceof ConflictError ? 409 : 500;
        return jsonResponse(
          { error: cause instanceof Error ? cause.message : String(cause) },
          status,
          mutating
        );
      }
    }

    return jsonResponse({ error: `Not found: ${url.pathname}` }, 404);
  }
}

export const makeMemoryDurableStorage = (): DurableObjectStorageLike => {
  const kv = new Map<string, Uint8Array>();
  const storage: DurableObjectStorageLike = {
    delete: (k) => kv.delete(k),
    get: <T = Uint8Array>(k: string) => kv.get(k) as T | undefined,
    list: <T = Uint8Array>(opts?: { readonly prefix?: string }) => {
      const prefix = opts?.prefix ?? "";
      const out = new Map<string, T>();
      for (const [k, v] of kv) {
        if (k.startsWith(prefix)) {
          out.set(k, v as T);
        }
      }
      return out;
    },
    put: (k, v) => {
      kv.set(k, new Uint8Array(v));
    },
    transaction: (closure) => Promise.resolve(closure(storage)),
  };
  return storage;
};

if (import.meta.main) {
  const storage = makeMemoryDurableStorage();
  const state: DurableObjectStateLike = {
    id: { toString: () => "acme" },
    storage,
  };
  const actor1 = new LionTenantActor(state);
  const c1 = (await (
    await actor1.fetch(
      new Request("https://do.internal/commit", {
        body: JSON.stringify({
          message: "initial scores",
          program: [
            "begin",
            ["rel", "score", ["quote", ["str", "int"]]],
            ["fact", "score", ["quote", "ada"], 42],
            ["fact", "score", ["quote", "grace"], 99],
          ],
        }),
        method: "POST",
      })
    )
  ).json()) as { readonly commitId: string };

  const c2 = (await (
    await actor1.fetch(
      new Request("https://do.internal/commit", {
        body: JSON.stringify({
          expectedParent: c1.commitId,
          message: "add lin",
          program: ["fact", "score", ["quote", "lin"], 77],
        }),
        method: "POST",
      })
    )
  ).json()) as { readonly commitId: string };

  const diffRes = await (
    await actor1.fetch(
      new Request(
        `https://do.internal/diff?from=${encodeURIComponent(c1.commitId)}&to=${encodeURIComponent(c2.commitId)}`
      )
    )
  ).json();

  const compactRes = await (
    await actor1.fetch(
      new Request("https://do.internal/compact", { method: "POST" })
    )
  ).json();

  // Simulate Durable Object hibernation + cold wakeup on a fresh instance.
  const actor2 = new LionTenantActor(state);
  const queryRes = await (
    await actor2.fetch(
      new Request("https://do.internal/eval", {
        body: JSON.stringify({
          program: ["query", ["score", "?player", "?pts"]],
        }),
        method: "POST",
      })
    )
  ).json();
  const merkleRes = await (
    await actor2.fetch(new Request("https://do.internal/merkle"))
  ).json();
  const calmRes = await (
    await actor2.fetch(new Request("https://do.internal/calm"))
  ).json();

  console.log(
    JSON.stringify(
      {
        afterWakeup: queryRes,
        calm: calmRes,
        compact: compactRes,
        diff: diffRes,
        merkle: merkleRes,
      },
      null,
      2
    )
  );
}
