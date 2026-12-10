/**
 * Quorum consensus transport/handlers, Prolly Merkle tree diff & range-sync, CALM monotonic delta extract/merge, and SWMR replica sync operations for `LionRuntimeSession`.
 */

import { LogicError } from "@lionlang/core/errors/evaluation";
import { decodeWire } from "@lionlang/core/evaluation/wire";
import {
  analyzeCalm,
  extractMonotonicDelta,
  type MonotonicDelta,
} from "@lionlang/core/logic/calm";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import {
  extractProllyDeltaFacts,
  MemoryBlockStore,
  type ProllyBlockFetcher,
  type ProllyDiff,
  type ProllyNode,
  type ProllyRoot,
  syncProllyTrees,
} from "@lionlang/core/logic/prolly";
import {
  type AppendEntriesRequest,
  type AppendEntriesResponse,
  type InstallSnapshotRequest,
  type InstallSnapshotResponse,
  ObjectStoreQuorumStateStore,
  type QuorumCompactResult,
  QuorumNode,
  type QuorumTransport,
  type VoteRequest,
  type VoteResponse,
} from "@lionlang/core/logic/quorum";
import { Effect } from "effect";
import {
  type LionMcpOptions,
  type ProllyDiffItem,
  prollyEntryKind,
  TRAILING_SLASHES,
} from "./mcp-protocol.ts";
import {
  type McpSessionContext,
  replicaWriteError,
} from "./mcp-session-ops.ts";

export interface McpDiffProllyOptions {
  readonly branch?: string;
  readonly fetchFn?: typeof fetch;
  readonly peerBranch?: string;
  readonly peerUrl?: string;
  readonly targetBranch?: string;
}

export interface McpSyncProllyOptions {
  readonly blocks?: Readonly<Record<string, ProllyNode>>;
  readonly branch?: string;
  readonly fetchFn?: typeof fetch;
  readonly peerUrl?: string;
  readonly remoteRoot?: ProllyRoot;
}

export const createHttpQuorumTransport = (
  peers: Readonly<Record<string, string>>,
  authToken: string | undefined,
  fetchFn: typeof fetch = globalThis.fetch
): QuorumTransport => {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(authToken === undefined
      ? {}
      : { authorization: `Bearer ${authToken}` }),
  };
  const postJson = <T>(
    peerId: string,
    path: string,
    body: unknown
  ): Effect.Effect<T | undefined> => {
    const rawUrl = peers[peerId];
    if (rawUrl === undefined) {
      return Effect.succeed(undefined);
    }
    const url = `${rawUrl.replace(TRAILING_SLASHES, "")}${path}`;
    return Effect.tryPromise({
      catch: () => undefined,
      try: async () => {
        const res = await fetchFn(url, {
          body: JSON.stringify(body),
          headers,
          method: "POST",
        });
        if (!res.ok) {
          return undefined;
        }
        return (await res.json()) as T;
      },
    }).pipe(Effect.catch(() => Effect.succeed(undefined)));
  };
  return {
    appendEntries: (peerId, request) =>
      postJson<AppendEntriesResponse>(peerId, "/v1/quorum/append", request),
    installSnapshot: (peerId, request) =>
      postJson<InstallSnapshotResponse>(peerId, "/v1/quorum/snapshot", request),
    requestVote: (peerId, request) =>
      postJson<VoteResponse>(peerId, "/v1/quorum/vote", request),
  };
};

export const openSessionQuorumNode = (
  journal: JournaledDatabase,
  options: LionMcpOptions
): Effect.Effect<QuorumNode | undefined, unknown> => {
  if (options.quorum === undefined) {
    return Effect.succeed(undefined);
  }
  const stateStore =
    options.quorum.stateStore ??
    (options.objectStoreJournal === undefined
      ? undefined
      : new ObjectStoreQuorumStateStore(
          options.objectStoreJournal.objectStore,
          options.quorum.nodeId,
          `${options.objectStoreJournal.prefix}/quorum`
        ));
  return QuorumNode.open({
    journal,
    nodeId: options.quorum.nodeId,
    peers: Object.keys(options.quorum.peers),
    ...(stateStore === undefined ? {} : { stateStore }),
    transport: createHttpQuorumTransport(
      options.quorum.peers,
      options.authToken,
      options.quorum.fetchFn
    ),
  });
};

const parseDiffValue = (raw: string): Effect.Effect<unknown, unknown> =>
  Effect.gen(function* () {
    const parsed = JSON.parse(raw) as unknown;
    return yield* decodeWire(parsed);
  });

const buildDiffItem = (
  key: string,
  value: string,
  confluentSet: ReadonlySet<string>,
  beforeValue?: string
): Effect.Effect<ProllyDiffItem, unknown> =>
  Effect.gen(function* () {
    const kind = prollyEntryKind(key);
    const form = yield* parseDiffValue(value);
    const beforeForm =
      beforeValue === undefined
        ? undefined
        : yield* parseDiffValue(beforeValue);
    const relation =
      kind === "fact" && Array.isArray(form) && typeof form[0] === "string"
        ? form[0]
        : undefined;
    return {
      ...(beforeForm === undefined ? {} : { beforeForm }),
      ...(relation === undefined
        ? {}
        : { confluent: confluentSet.has(relation), relation }),
      form,
      key,
      kind,
    };
  });

export const summarizeProllyDiff = (
  diff: ProllyDiff,
  confluentSet: ReadonlySet<string>
): Effect.Effect<
  {
    readonly added: readonly ProllyDiffItem[];
    readonly confluentAdded: number;
    readonly coordinatedAdded: number;
    readonly removed: readonly ProllyDiffItem[];
    readonly updated: readonly ProllyDiffItem[];
  },
  unknown
> =>
  Effect.gen(function* () {
    const added: ProllyDiffItem[] = [] as ProllyDiffItem[];
    const removed: ProllyDiffItem[] = [] as ProllyDiffItem[];
    const updated: ProllyDiffItem[] = [] as ProllyDiffItem[];
    let confluentAdded = 0;
    let coordinatedAdded = 0;
    for (const entry of diff.added) {
      const item = yield* buildDiffItem(entry.key, entry.value, confluentSet);
      added.push(item);
      if (item.kind === "fact") {
        if (item.confluent) {
          confluentAdded += 1;
        } else {
          coordinatedAdded += 1;
        }
      }
    }
    for (const entry of diff.removed) {
      removed.push(yield* buildDiffItem(entry.key, entry.value, confluentSet));
    }
    for (const entry of diff.updated) {
      const item = yield* buildDiffItem(
        entry.key,
        entry.after,
        confluentSet,
        entry.before
      );
      updated.push(item);
      if (item.kind === "fact") {
        if (item.confluent) {
          confluentAdded += 1;
        } else {
          coordinatedAdded += 1;
        }
      }
    }
    return { added, confluentAdded, coordinatedAdded, removed, updated };
  });

const prollyFetchError =
  (label: string) =>
  (err: unknown): LogicError =>
    new LogicError({
      message: `${label} failed: ${err instanceof Error ? err.message : String(err)}.`,
    });

export const merkleSession = (
  session: McpSessionContext,
  branchName?: string
) => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  return Effect.map(target.merkleRoot(), (root) => ({
    ...root,
    revision: target.revision,
  }));
};

export const getProllyBlocksSession = (
  session: McpSessionContext,
  hashes: readonly string[],
  branchName?: string
) => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  return Effect.map(target.getProllyBlocks(hashes), (blocks) => ({
    blocks,
    revision: target.revision,
  }));
};

export const quorumStatusSession = (session: McpSessionContext) => {
  if (session.quorumNode === undefined) {
    return Effect.succeed({ enabled: false });
  }
  return Effect.succeed({ enabled: true, ...session.quorumNode.status() });
};

export const quorumElectSession = (
  session: McpSessionContext
): Effect.Effect<Record<string, unknown>, unknown> => {
  if (session.quorumNode === undefined) {
    return Effect.fail(
      new LogicError({ message: "Quorum consensus is not configured." })
    );
  }
  const node = session.quorumNode;
  return Effect.map(node.startElection(), (elected) => ({
    elected,
    status: node.status(),
  }));
};

export const quorumReplicateSession = (
  session: McpSessionContext
): Effect.Effect<Record<string, unknown>, unknown> => {
  if (session.quorumNode === undefined) {
    return Effect.fail(
      new LogicError({ message: "Quorum consensus is not configured." })
    );
  }
  const node = session.quorumNode;
  return Effect.map(node.replicateAll(), (acks) => ({
    acks,
    status: node.status(),
  }));
};

export const quorumHandleVoteSession = (
  session: McpSessionContext,
  request: VoteRequest
) => {
  if (session.quorumNode === undefined) {
    return Effect.fail(
      new LogicError({ message: "Quorum consensus is not configured." })
    );
  }
  return session.quorumNode.handleRequestVoteDurable(request);
};

export const quorumHandleAppendSession = (
  session: McpSessionContext,
  request: AppendEntriesRequest
): Effect.Effect<AppendEntriesResponse, unknown> => {
  if (session.quorumNode === undefined) {
    return Effect.fail(
      new LogicError({ message: "Quorum consensus is not configured." })
    );
  }
  return session.quorumNode.handleAppendEntries(request);
};

export const quorumHandleSnapshotSession = (
  session: McpSessionContext,
  request: InstallSnapshotRequest
): Effect.Effect<InstallSnapshotResponse, unknown> => {
  if (session.quorumNode === undefined) {
    return Effect.fail(
      new LogicError({ message: "Quorum consensus is not configured." })
    );
  }
  return session.quorumNode.handleInstallSnapshot(request);
};

export const quorumCompactSession = (
  session: McpSessionContext,
  upToIndex?: number
): Effect.Effect<QuorumCompactResult, unknown> => {
  if (session.quorumNode === undefined) {
    return Effect.fail(
      new LogicError({ message: "Quorum consensus is not configured." })
    );
  }
  return session.quorumNode.compactLog(upToIndex);
};

const remoteProllySource = (
  session: McpSessionContext,
  options: {
    readonly fetchFn: typeof fetch;
    readonly peerBranch?: string;
    readonly peerUrl?: string;
    readonly targetBranch?: string;
  }
): Effect.Effect<
  {
    readonly fetcher: ProllyBlockFetcher;
    readonly remoteRoot: ProllyRoot;
  },
  unknown
> => {
  if (options.targetBranch !== undefined) {
    const remoteName =
      options.targetBranch === "main" ? undefined : options.targetBranch;
    const remote = session.resolveReadable(remoteName);
    if (remote === undefined) {
      return Effect.fail(
        new Error(`Unknown branch "${options.targetBranch}".`)
      );
    }
    return Effect.map(remote.merkleRoot(), (remoteRoot) => ({
      fetcher: (hashes) => remote.getProllyBlocks(hashes),
      remoteRoot,
    }));
  }
  if (options.peerUrl === undefined) {
    return Effect.fail(
      new LogicError({
        message: "Prolly diff requires either targetBranch or peerUrl.",
      })
    );
  }
  const base = options.peerUrl.replace(TRAILING_SLASHES, "");
  const authHeader: Record<string, string> =
    session.authToken === undefined
      ? {}
      : { authorization: `Bearer ${session.authToken}` };
  const branchQuery =
    options.peerBranch === undefined || options.peerBranch === "main"
      ? ""
      : `?branch=${encodeURIComponent(options.peerBranch)}`;
  const peerBranchBody =
    options.peerBranch === undefined || options.peerBranch === "main"
      ? {}
      : { branch: options.peerBranch };
  const fetchFn = options.fetchFn;
  return Effect.map(
    Effect.tryPromise({
      catch: prollyFetchError("Prolly diff root fetch"),
      try: async () => {
        const res = await fetchFn(`${base}/v1/merkle${branchQuery}`, {
          headers: authHeader,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        return (await res.json()) as ProllyRoot;
      },
    }),
    (remoteRoot) => ({
      fetcher: (hashes: readonly string[]) =>
        Effect.tryPromise({
          catch: prollyFetchError("Prolly diff block fetch"),
          try: async () => {
            const res = await fetchFn(`${base}/v1/prolly/blocks`, {
              body: JSON.stringify({ ...peerBranchBody, hashes }),
              headers: { ...authHeader, "content-type": "application/json" },
              method: "POST",
            });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status} ${res.statusText}`);
            }
            const payload = (await res.json()) as {
              readonly blocks: Readonly<Record<string, ProllyNode>>;
            };
            return payload.blocks;
          },
        }),
      remoteRoot,
    })
  );
};

export const diffProllySession = (
  session: McpSessionContext,
  options: McpDiffProllyOptions
): Effect.Effect<Record<string, unknown>, unknown> => {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  return Effect.gen(function* () {
    const localName = options.branch === "main" ? undefined : options.branch;
    const target = session.resolveReadable(localName);
    if (target === undefined) {
      return yield* Effect.fail(
        new Error(`Unknown branch "${options.branch}".`)
      );
    }
    const localRoot = yield* target.merkleRoot();
    const remoteSource = yield* remoteProllySource(session, {
      fetchFn,
      ...(options.peerBranch === undefined
        ? {}
        : { peerBranch: options.peerBranch }),
      ...(options.peerUrl === undefined ? {} : { peerUrl: options.peerUrl }),
      ...(options.targetBranch === undefined
        ? {}
        : { targetBranch: options.targetBranch }),
    });
    const blockStore =
      "prollyBlockStore" in target
        ? target.prollyBlockStore
        : new MemoryBlockStore();
    const synced = yield* syncProllyTrees(
      localRoot,
      remoteSource.remoteRoot,
      blockStore,
      remoteSource.fetcher
    );
    const analysis = analyzeCalm(target.database);
    const summary = yield* summarizeProllyDiff(
      synced.diff,
      new Set(analysis.confluentRelations)
    );
    return {
      ...summary,
      fetchedBlocks: synced.fetchedBlocks,
      identical: localRoot.hash === remoteSource.remoteRoot.hash,
      localRoot,
      remoteRoot: remoteSource.remoteRoot,
      revision: target.revision,
      roundTrips: synced.roundTrips,
    };
  });
};

export const extractDeltaSession = (
  session: McpSessionContext,
  relations?: readonly string[],
  branchName?: string
) => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  return Effect.map(
    extractMonotonicDelta(target.database, relations),
    (delta) => ({ delta, revision: target.revision })
  );
};

export const mergeDeltaSession = (
  session: McpSessionContext,
  delta: MonotonicDelta,
  branchName?: string
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    if (session.mode === "replica") {
      return yield* Effect.fail(replicaWriteError("mergeDelta"));
    }
    const target = session.resolveJournal(branchName);
    if (target === undefined) {
      return yield* Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    if (delta.facts.length === 0) {
      return { changed: false, mergedFacts: 0, revision: target.revision };
    }
    const analysis = analyzeCalm(target.database);
    const confluentSet = new Set(analysis.confluentRelations);
    const factForms: unknown[] = [] as unknown[];
    for (const raw of delta.facts) {
      const decoded = (yield* decodeWire(raw)) as readonly unknown[];
      const relName = decoded[0];
      if (typeof relName !== "string" || !confluentSet.has(relName)) {
        return yield* Effect.fail(
          new LogicError({
            message: `Cannot merge delta fact for non-confluent relation "${String(relName)}".`,
          })
        );
      }
      factForms.push([
        relName,
        ...decoded.slice(1).map((arg) => ["quote", arg]),
      ]);
    }
    const committed = yield* target.commit(["fact", ...factForms], {
      ...(session.limits === undefined ? {} : { limits: session.limits }),
      meta: { source: "calm-delta" },
      ...(session.permissions === undefined
        ? {}
        : { permissions: session.permissions }),
    });
    return {
      changed: committed.changed,
      mergedFacts: committed.changed ? factForms.length : 0,
      revision: committed.revision,
    };
  });

export const syncProllyFromPeerSession = (
  session: McpSessionContext,
  options: McpSyncProllyOptions
): Effect.Effect<Record<string, unknown>, unknown> => {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  return Effect.gen(function* () {
    if (session.mode === "replica") {
      return yield* Effect.fail(replicaWriteError("syncProlly"));
    }
    const target = session.resolveJournal(options.branch);
    if (target === undefined) {
      return yield* Effect.fail(
        new Error(`Unknown branch "${options.branch}".`)
      );
    }
    const localRoot = yield* target.merkleRoot();
    let remoteRoot = options.remoteRoot;
    let fetcher: ProllyBlockFetcher;
    if (options.peerUrl !== undefined) {
      const base = options.peerUrl.replace(TRAILING_SLASHES, "");
      const authHeader: Record<string, string> =
        session.authToken === undefined
          ? {}
          : { authorization: `Bearer ${session.authToken}` };
      if (remoteRoot === undefined) {
        remoteRoot = yield* Effect.tryPromise({
          catch: prollyFetchError("Prolly sync root fetch"),
          try: async () => {
            const res = await fetchFn(`${base}/v1/merkle`, {
              headers: authHeader,
            });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status} ${res.statusText}`);
            }
            return (await res.json()) as ProllyRoot;
          },
        });
      }
      fetcher = (hashes) =>
        Effect.tryPromise({
          catch: prollyFetchError("Prolly sync block fetch"),
          try: async () => {
            const res = await fetchFn(`${base}/v1/prolly/blocks`, {
              body: JSON.stringify({ hashes }),
              headers: { ...authHeader, "content-type": "application/json" },
              method: "POST",
            });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status} ${res.statusText}`);
            }
            const payload = (await res.json()) as {
              readonly blocks: Readonly<Record<string, ProllyNode>>;
            };
            return payload.blocks;
          },
        });
    } else if (remoteRoot !== undefined && options.blocks !== undefined) {
      const inlineBlocks = options.blocks;
      fetcher = (hashes) =>
        Effect.sync(() => {
          const out: Record<string, ProllyNode> = {} as Record<
            string,
            ProllyNode
          >;
          for (const hash of hashes) {
            const node = inlineBlocks[hash];
            if (node !== undefined) {
              out[hash] = node;
            }
          }
          return out;
        });
    } else {
      return yield* Effect.fail(
        new LogicError({
          message:
            "Prolly sync requires either peerUrl or both remoteRoot and blocks.",
        })
      );
    }
    const synced = yield* syncProllyTrees(
      localRoot,
      remoteRoot,
      target.prollyBlockStore,
      fetcher
    );
    const analysis = analyzeCalm(target.database);
    const confluentSet = new Set(analysis.confluentRelations);
    const extracted = yield* extractProllyDeltaFacts(synced.diff, confluentSet);
    const merged = yield* mergeDeltaSession(
      session,
      { facts: extracted.facts, kind: "lion-monotonic-delta", version: 1 },
      options.branch
    );
    return {
      ...merged,
      fetchedBlocks: synced.fetchedBlocks,
      remoteRoot,
      roundTrips: synced.roundTrips,
      skippedRelations: extracted.skippedRelations,
    };
  });
};

export const syncReplicaSession = (
  session: McpSessionContext
): Effect.Effect<Record<string, unknown>, unknown> => {
  if (session.replica === undefined) {
    return Effect.succeed({
      appliedEntries: 0,
      fromRevision: session.revision,
      mode: session.mode,
      toRevision: session.revision,
    });
  }
  return Effect.map(session.replica.sync(), (res) => ({
    ...res,
    mode: session.mode,
  }));
};
