/**
 * In-memory Raft-style Quorum WAL consensus for `JournaledDatabase`, with
 * pluggable crash-durable `QuorumStateStore` persistence and Prolly Merkle
 * `InstallSnapshot` log compaction and catch-up.
 *
 * Complements Lion's CALM layer:
 * - Confluent (monotone / ACI-lattice) relations sync coordination-free via
 *   Prolly Merkle diffs (`syncProllyTrees` + `mergeMonotonicDelta`).
 * - Coordinated relations (`not`, aggregates, retractions, invariants) require
 *   a single linearizable order across replicas.
 *
 * Keeps `@lionlang/core` strictly in-memory with zero I/O via pluggable
 * `QuorumTransport` and `QuorumStateStore` interfaces, enabling deterministic
 * partition/failover/crash-restart verification in tests and durable HTTP peer
 * replication in `lion serve`.
 */
import { Effect, Exit } from "effect";
import { ConflictError, LogicError } from "@/errors/evaluation";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import type {
  CommitOptions,
  CommitResult,
  JournaledDatabase,
} from "@/logic/journal";
import {
  type ObjectStore,
  readJsonObject,
  writeJsonObject,
} from "@/logic/object-store";
import {
  collectProllyBlockHashes,
  type ProllyNode,
  type ProllyRoot,
} from "@/logic/prolly";
import { canGrantVote, quorumSizeOf } from "@/logic/quorum-core";
import type { EvaluationError } from "@/types/evaluation";

export type QuorumRole = "candidate" | "follower" | "leader";

/** One replicated WAL entry carrying a wire-encoded Lion transaction program. */
export interface QuorumLogEntry {
  readonly index: number;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly program: unknown;
  readonly term: number;
}

export interface VoteRequest {
  readonly candidateId: string;
  readonly lastLogIndex: number;
  readonly lastLogTerm: number;
  readonly term: number;
}

export interface VoteResponse {
  readonly term: number;
  readonly voteGranted: boolean;
}

export interface AppendEntriesRequest {
  readonly entries: readonly QuorumLogEntry[];
  readonly leaderCommit: number;
  readonly leaderId: string;
  readonly prevLogIndex: number;
  readonly prevLogTerm: number;
  readonly term: number;
}

export interface AppendEntriesResponse {
  readonly matchIndex: number;
  readonly success: boolean;
  readonly term: number;
}

export interface InstallSnapshotRequest {
  readonly blocks: Readonly<Record<string, ProllyNode>>;
  readonly lastIncludedIndex: number;
  readonly lastIncludedTerm: number;
  readonly leaderId: string;
  readonly root: ProllyRoot;
  readonly term: number;
}

export interface InstallSnapshotResponse {
  readonly matchIndex: number;
  readonly success: boolean;
  readonly term: number;
}

/** Durable Raft consensus metadata persisted across crashes and restarts. */
export interface PersistedQuorumState {
  readonly commitIndex: number;
  readonly log: readonly QuorumLogEntry[];
  readonly snapshotBlocks?: Readonly<Record<string, ProllyNode>>;
  readonly snapshotIndex: number;
  readonly snapshotRoot?: ProllyRoot;
  readonly snapshotTerm: number;
  readonly term: number;
  readonly votedFor: string | undefined;
}

/** Pluggable durable storage adapter for Raft term, vote, WAL, and snapshot metadata. */
export interface QuorumStateStore {
  readonly load: () => Effect.Effect<
    PersistedQuorumState | undefined,
    LogicError
  >;
  readonly save: (
    state: PersistedQuorumState
  ) => Effect.Effect<void, LogicError>;
}

const cloneState = (state: PersistedQuorumState): PersistedQuorumState =>
  JSON.parse(JSON.stringify(state)) as PersistedQuorumState;

/** Pure in-memory `QuorumStateStore` for deterministic crash-restart tests. */
export class MemoryQuorumStateStore implements QuorumStateStore {
  private state: PersistedQuorumState | undefined;

  load(): Effect.Effect<PersistedQuorumState | undefined, LogicError> {
    return Effect.sync(() =>
      this.state === undefined ? undefined : cloneState(this.state)
    );
  }

  save(state: PersistedQuorumState): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.state = cloneState(state);
    });
  }
}

/**
 * Persists `QuorumNode` Raft state (`term`, `votedFor`, `log`, `commitIndex`,
 * and Prolly snapshot pointers) into any `ObjectStore` (such as
 * `MemoryObjectStore`, `FileObjectStore`, or `SqliteObjectStore`).
 */
export class ObjectStoreQuorumStateStore implements QuorumStateStore {
  private readonly store: ObjectStore;
  private readonly path: string;

  constructor(store: ObjectStore, nodeId: string, prefix = "quorum") {
    this.store = store;
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    const safeNode = nodeId.replace(/[^a-zA-Z0-9._-]/g, "_");
    this.path =
      cleanPrefix === ""
        ? `quorum-${safeNode}.json`
        : `${cleanPrefix}/${safeNode}.json`;
  }

  load(): Effect.Effect<PersistedQuorumState | undefined, LogicError> {
    return readJsonObject<PersistedQuorumState>(
      this.store,
      this.path,
      this.path,
      (detail) =>
        new LogicError({
          message: `Invalid persisted quorum state at "${this.path}": ${detail}.`,
        })
    );
  }

  save(state: PersistedQuorumState): Effect.Effect<void, LogicError> {
    return writeJsonObject(this.store, this.path, state);
  }
}

/**
 * Transport adapter for Raft RPCs. Returning `undefined` signals that the peer
 * is unreachable, partitioned, or timed out.
 */
export interface QuorumTransport {
  readonly appendEntries: (
    peerId: string,
    request: AppendEntriesRequest
  ) => Effect.Effect<AppendEntriesResponse | undefined>;
  readonly installSnapshot?: (
    peerId: string,
    request: InstallSnapshotRequest
  ) => Effect.Effect<InstallSnapshotResponse | undefined>;
  readonly requestVote: (
    peerId: string,
    request: VoteRequest
  ) => Effect.Effect<VoteResponse | undefined>;
}

export interface QuorumStatus {
  readonly commitIndex: number;
  readonly lastApplied: number;
  readonly lastLogIndex: number;
  readonly lastLogTerm: number;
  readonly leaderId: string | undefined;
  readonly nodeId: string;
  readonly peers: readonly string[];
  readonly quorumSize: number;
  readonly revision: number;
  readonly role: QuorumRole;
  readonly snapshotIndex: number;
  readonly snapshotRoot?: ProllyRoot;
  readonly snapshotTerm: number;
  readonly term: number;
  readonly votedFor: string | undefined;
}

export interface QuorumCommitResult extends CommitResult {
  readonly commitIndex: number;
  readonly index: number;
  readonly term: number;
}

export interface QuorumCompactResult {
  readonly blockCount: number;
  readonly snapshotIndex: number;
  readonly snapshotRoot: ProllyRoot;
  readonly snapshotTerm: number;
  readonly trimmedEntries: number;
}

export interface QuorumNodeOptions {
  readonly journal: JournaledDatabase;
  readonly nodeId: string;
  readonly peers: readonly string[];
  readonly stateStore?: QuorumStateStore;
  readonly transport: QuorumTransport;
}

const uniquePeers = (
  nodeId: string,
  peers: readonly string[]
): readonly string[] => [...new Set([nodeId, ...peers])].sort();

/**
 * One consensus replica wrapping a `JournaledDatabase`.
 *
 * Enforces Raft's five core safety properties across partitions and crashes:
 * 1. Election Safety: at most one leader per term (`term` + `votedFor` persisted).
 * 2. Leader Append-Only: a leader never overwrites or deletes its own entries.
 * 3. Log Matching: identical `(index, term)` implies identical log prefix.
 * 4. Leader Completeness: committed entries survive every subsequent election.
 * 5. State Machine Safety: every node applies the same committed WAL / Prolly
 *    snapshot sequence.
 */
export class QuorumNode {
  readonly nodeId: string;
  readonly peers: readonly string[];
  readonly remotePeers: readonly string[];
  readonly quorumSize: number;
  readonly journal: JournaledDatabase;
  private readonly transport: QuorumTransport;
  private readonly stateStore: QuorumStateStore | undefined;

  private _term = 0;
  private _votedFor: string | undefined;
  private _role: QuorumRole = "follower";
  private _leaderId: string | undefined;
  private readonly _log: QuorumLogEntry[] = [];
  private _commitIndex = 0;
  private _lastApplied = 0;
  private _snapshotIndex = 0;
  private _snapshotTerm = 0;
  private _snapshotRoot: ProllyRoot | undefined;
  private _snapshotBlocks: Readonly<Record<string, ProllyNode>> | undefined;
  private readonly _nextIndex = new Map<string, number>();
  private readonly _matchIndex = new Map<string, number>();
  private _lastCommitResult: CommitResult | undefined;

  constructor(options: QuorumNodeOptions) {
    this.nodeId = options.nodeId;
    this.peers = uniquePeers(options.nodeId, options.peers);
    this.remotePeers = this.peers.filter((peer) => peer !== options.nodeId);
    this.quorumSize = quorumSizeOf(this.peers.length);
    this.journal = options.journal;
    this.transport = options.transport;
    this.stateStore = options.stateStore;
  }

  /**
   * Opens a `QuorumNode`, recovering persisted Raft `term`, `votedFor`, log,
   * Prolly snapshot, and committed state from `options.stateStore` when present.
   */
  static open(
    options: QuorumNodeOptions
  ): Effect.Effect<QuorumNode, EvaluationError> {
    return Effect.gen(function* () {
      const node = new QuorumNode(options);
      if (options.stateStore === undefined) {
        return node;
      }
      const saved = yield* options.stateStore.load();
      if (saved === undefined) {
        return node;
      }
      node._term = saved.term;
      node._votedFor = saved.votedFor;
      node._snapshotIndex = saved.snapshotIndex;
      node._snapshotTerm = saved.snapshotTerm;
      node._snapshotRoot = saved.snapshotRoot;
      node._snapshotBlocks = saved.snapshotBlocks;
      node._log.push(...saved.log);
      node._commitIndex = saved.commitIndex;
      if (
        saved.snapshotRoot !== undefined &&
        saved.snapshotBlocks !== undefined &&
        node.journal.revision < saved.snapshotIndex
      ) {
        yield* node.journal.installProllySnapshot(
          saved.snapshotRoot,
          saved.snapshotBlocks,
          saved.snapshotIndex
        );
      }
      node._lastApplied = Math.max(
        node._snapshotIndex,
        Math.min(node.journal.revision, node._commitIndex)
      );
      yield* node.applyCommitted();
      return node;
    });
  }

  get term(): number {
    return this._term;
  }

  get role(): QuorumRole {
    return this._role;
  }

  get leaderId(): string | undefined {
    return this._leaderId;
  }

  get commitIndex(): number {
    return this._commitIndex;
  }

  get lastApplied(): number {
    return this._lastApplied;
  }

  get snapshotIndex(): number {
    return this._snapshotIndex;
  }

  get snapshotTerm(): number {
    return this._snapshotTerm;
  }

  get snapshotRoot(): ProllyRoot | undefined {
    return this._snapshotRoot;
  }

  entries(): readonly QuorumLogEntry[] {
    return [...this._log];
  }

  lastLogIndex(): number {
    return this._snapshotIndex + this._log.length;
  }

  lastLogTerm(): number {
    return this._log.at(-1)?.term ?? this._snapshotTerm;
  }

  entryAt(index: number): QuorumLogEntry | undefined {
    const offset = index - this._snapshotIndex - 1;
    return offset >= 0 && offset < this._log.length
      ? this._log[offset]
      : undefined;
  }

  termAt(index: number): number | undefined {
    if (index === 0) {
      return 0;
    }
    if (index === this._snapshotIndex) {
      return this._snapshotTerm;
    }
    return this.entryAt(index)?.term;
  }

  private snapshotFields() {
    return {
      snapshotIndex: this._snapshotIndex,
      ...(this._snapshotRoot === undefined
        ? {}
        : { snapshotRoot: this._snapshotRoot }),
      snapshotTerm: this._snapshotTerm,
    };
  }

  private replicationReply(success: boolean) {
    return { matchIndex: this.lastLogIndex(), success, term: this._term };
  }

  private acceptLeaderTerm(term: number, leaderId: string): boolean {
    if (term < this._term) {
      return false;
    }
    if (term > this._term || this._role !== "follower") {
      this.stepDown(term, leaderId);
    } else {
      this._leaderId = leaderId;
    }
    return true;
  }

  status(): QuorumStatus {
    return {
      commitIndex: this._commitIndex,
      lastApplied: this._lastApplied,
      lastLogIndex: this.lastLogIndex(),
      lastLogTerm: this.lastLogTerm(),
      leaderId: this._leaderId,
      nodeId: this.nodeId,
      peers: this.peers,
      quorumSize: this.quorumSize,
      revision: this.journal.revision,
      role: this._role,
      ...this.snapshotFields(),
      term: this._term,
      votedFor: this._votedFor,
    };
  }

  private persistedSnapshot(): PersistedQuorumState {
    return {
      commitIndex: this._commitIndex,
      log: [...this._log],
      ...(this._snapshotBlocks === undefined
        ? {}
        : { snapshotBlocks: this._snapshotBlocks }),
      ...this.snapshotFields(),
      term: this._term,
      votedFor: this._votedFor,
    };
  }

  private persistState(): Effect.Effect<void, LogicError> {
    if (this.stateStore === undefined) {
      return Effect.void;
    }
    return this.stateStore.save(this.persistedSnapshot());
  }

  private stepDown(newTerm: number, leaderId?: string): void {
    if (newTerm > this._term) {
      this._term = newTerm;
      this._votedFor = undefined;
    }
    this._role = "follower";
    this._leaderId = leaderId;
  }

  /** Handles an incoming `RequestVote` RPC synchronously (in-memory state update). */
  handleRequestVote(request: VoteRequest): VoteResponse {
    if (request.term < this._term) {
      return { term: this._term, voteGranted: false };
    }
    const granted = canGrantVote(
      this._term,
      this._votedFor,
      request.term,
      request.candidateId,
      request.lastLogTerm,
      request.lastLogIndex,
      this.lastLogTerm(),
      this.lastLogIndex()
    );
    if (request.term > this._term) {
      this.stepDown(request.term);
    }
    if (granted) {
      this._votedFor = request.candidateId;
      return { term: this._term, voteGranted: true };
    }
    return { term: this._term, voteGranted: false };
  }

  /** Handles `RequestVote` and persists `term` + `votedFor` before replying. */
  handleRequestVoteDurable(
    request: VoteRequest
  ): Effect.Effect<VoteResponse, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const response = this.handleRequestVote(request);
      yield* this.persistState();
      return response;
    });
  }

  private mergeEntries(entries: readonly QuorumLogEntry[]): void {
    for (const entry of entries) {
      if (entry.index <= this._snapshotIndex) {
        continue;
      }
      const offset = entry.index - this._snapshotIndex - 1;
      if (offset < this._log.length) {
        const existing = this._log[offset];
        if (existing?.term !== entry.term) {
          this._log.length = offset;
          this._log.push(entry);
        }
      } else if (offset === this._log.length) {
        this._log.push(entry);
      }
    }
  }

  /** Applies any committed WAL entries not yet reflected in `this.journal`. */
  applyCommitted(): Effect.Effect<number, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      let applied = 0;
      while (this._lastApplied < this._commitIndex) {
        const nextIdx = this._lastApplied + 1;
        const entry = this.entryAt(nextIdx);
        if (entry === undefined) {
          break;
        }
        const program = yield* decodeWire(entry.program);
        const result = yield* this.journal.commit(program, {
          ...(entry.meta === undefined ? {} : { meta: entry.meta }),
        });
        this._lastApplied = nextIdx;
        this._lastCommitResult = result;
        applied += 1;
      }
      return applied;
    });
  }

  /**
   * Compacts the committed WAL prefix `1..upToIndex` into a content-addressed
   * Prolly Merkle snapshot and trims compacted entries from the in-memory log.
   */
  compactLog(
    upToIndex?: number
  ): Effect.Effect<QuorumCompactResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      const target = upToIndex ?? this._lastApplied;
      if (target > this._lastApplied) {
        return yield* Effect.fail(
          new LogicError({
            message: `Cannot compact quorum log to index ${target} past lastApplied (${this._lastApplied}).`,
          })
        );
      }
      if (target <= this._snapshotIndex) {
        const root = this._snapshotRoot ?? (yield* this.journal.merkleRoot());
        return {
          blockCount: Object.keys(this._snapshotBlocks ?? {}).length,
          snapshotIndex: this._snapshotIndex,
          snapshotRoot: root,
          snapshotTerm: this._snapshotTerm,
          trimmedEntries: 0,
        };
      }
      const snapTerm = this.termAt(target) ?? this._term;
      const root = yield* this.journal.merkleRoot();
      const hashes = yield* collectProllyBlockHashes(
        root,
        this.journal.prollyBlockStore
      );
      const blocks = yield* this.journal.getProllyBlocks([...hashes]);
      const trimCount = target - this._snapshotIndex;
      this._log.splice(0, trimCount);
      this._snapshotIndex = target;
      this._snapshotTerm = snapTerm;
      this._snapshotRoot = root;
      this._snapshotBlocks = blocks;
      yield* this.persistState();
      return {
        blockCount: Object.keys(blocks).length,
        snapshotIndex: target,
        snapshotRoot: root,
        snapshotTerm: snapTerm,
        trimmedEntries: trimCount,
      };
    });
  }

  /** Handles an incoming Prolly-backed `InstallSnapshot` RPC from the leader. */
  handleInstallSnapshot(
    request: InstallSnapshotRequest
  ): Effect.Effect<InstallSnapshotResponse, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.acceptLeaderTerm(request.term, request.leaderId)) {
        return this.replicationReply(false);
      }
      if (request.lastIncludedIndex <= this._snapshotIndex) {
        yield* this.persistState();
        return this.replicationReply(true);
      }

      yield* this.journal.installProllySnapshot(
        request.root,
        request.blocks,
        request.lastIncludedIndex
      );

      const matching = this.entryAt(request.lastIncludedIndex);
      if (
        matching !== undefined &&
        matching.term === request.lastIncludedTerm
      ) {
        const dropCount = request.lastIncludedIndex - this._snapshotIndex;
        this._log.splice(0, dropCount);
      } else {
        this._log.length = 0;
      }
      this._snapshotIndex = request.lastIncludedIndex;
      this._snapshotTerm = request.lastIncludedTerm;
      this._snapshotRoot = request.root;
      this._snapshotBlocks = request.blocks;
      this._commitIndex = Math.max(
        this._commitIndex,
        request.lastIncludedIndex
      );
      this._lastApplied = Math.max(
        this._lastApplied,
        request.lastIncludedIndex
      );
      yield* this.persistState();
      return this.replicationReply(true);
    });
  }

  /** Handles an incoming `AppendEntries` RPC (heartbeat or log replication). */
  handleAppendEntries(
    request: AppendEntriesRequest
  ): Effect.Effect<AppendEntriesResponse, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.acceptLeaderTerm(request.term, request.leaderId)) {
        return this.replicationReply(false);
      }

      if (request.prevLogIndex > 0) {
        const prevTerm = this.termAt(request.prevLogIndex);
        if (prevTerm === undefined || prevTerm !== request.prevLogTerm) {
          yield* this.persistState();
          return {
            matchIndex: Math.min(
              this.lastLogIndex(),
              Math.max(this._snapshotIndex, request.prevLogIndex - 1)
            ),
            success: false,
            term: this._term,
          };
        }
      }

      this.mergeEntries(request.entries);
      if (request.leaderCommit > this._commitIndex) {
        this._commitIndex = Math.min(request.leaderCommit, this.lastLogIndex());
      }
      yield* this.persistState();
      yield* this.applyCommitted();
      return this.replicationReply(true);
    });
  }

  /** Starts a leader election for `term + 1`; returns `true` if elected leader. */
  startElection(): Effect.Effect<boolean, LogicError> {
    return Effect.gen({ self: this }, function* () {
      this._term += 1;
      const electionTerm = this._term;
      this._role = "candidate";
      this._votedFor = this.nodeId;
      this._leaderId = undefined;
      yield* this.persistState();

      let votes = 1;
      const request: VoteRequest = {
        candidateId: this.nodeId,
        lastLogIndex: this.lastLogIndex(),
        lastLogTerm: this.lastLogTerm(),
        term: electionTerm,
      };

      for (const peerId of this.remotePeers) {
        const response = yield* this.transport.requestVote(peerId, request);
        if (response === undefined) {
          continue;
        }
        if (response.term > this._term) {
          this.stepDown(response.term);
          yield* this.persistState();
          return false;
        }
        if (response.voteGranted && response.term === electionTerm) {
          votes += 1;
        }
      }

      if (
        this._role === "candidate" &&
        this._term === electionTerm &&
        votes >= this.quorumSize
      ) {
        this._role = "leader";
        this._leaderId = this.nodeId;
        const nextIdx = this.lastLogIndex() + 1;
        for (const peerId of this.remotePeers) {
          this._nextIndex.set(peerId, nextIdx);
          this._matchIndex.set(peerId, 0);
        }
        return true;
      }
      return false;
    });
  }

  private checkPeerTerm(term: number): Effect.Effect<boolean, LogicError> {
    if (term <= this._term) {
      return Effect.succeed(false);
    }
    this.stepDown(term);
    return Effect.as(this.persistState(), true);
  }

  private sendSnapshotToPeer(
    peerId: string
  ): Effect.Effect<
    | { readonly nextIdx: number; readonly status: "retry" }
    | { readonly status: "done" | "stop" },
    LogicError
  > {
    return Effect.gen({ self: this }, function* () {
      if (
        this._snapshotRoot === undefined ||
        this.transport.installSnapshot === undefined
      ) {
        return { status: "stop" as const };
      }
      const response = yield* this.transport.installSnapshot(peerId, {
        blocks: this._snapshotBlocks ?? {},
        lastIncludedIndex: this._snapshotIndex,
        lastIncludedTerm: this._snapshotTerm,
        leaderId: this.nodeId,
        root: this._snapshotRoot,
        term: this._term,
      });
      if (
        response === undefined ||
        (yield* this.checkPeerTerm(response.term)) ||
        !response.success
      ) {
        return { status: "stop" as const };
      }
      const matched = Math.max(response.matchIndex, this._snapshotIndex);
      this._matchIndex.set(peerId, matched);
      this._nextIndex.set(peerId, matched + 1);
      return matched >= this.lastLogIndex()
        ? { status: "done" as const }
        : { nextIdx: matched + 1, status: "retry" as const };
    });
  }

  private sendAppendToPeer(
    peerId: string,
    nextIdx: number
  ): Effect.Effect<
    | { readonly nextIdx: number; readonly status: "retry" }
    | { readonly status: "done" | "stop" },
    LogicError
  > {
    return Effect.gen({ self: this }, function* () {
      const prevLogIndex = Math.max(this._snapshotIndex, nextIdx - 1);
      const prevLogTerm = this.termAt(prevLogIndex) ?? 0;
      const sliceStart = Math.max(0, prevLogIndex - this._snapshotIndex);
      const response = yield* this.transport.appendEntries(peerId, {
        entries: this._log.slice(sliceStart),
        leaderCommit: this._commitIndex,
        leaderId: this.nodeId,
        prevLogIndex,
        prevLogTerm,
        term: this._term,
      });
      if (
        response === undefined ||
        (yield* this.checkPeerTerm(response.term))
      ) {
        return { status: "stop" as const };
      }
      if (response.success) {
        this._matchIndex.set(peerId, response.matchIndex);
        this._nextIndex.set(peerId, response.matchIndex + 1);
        return { status: "done" as const };
      }
      const decremented = Math.max(
        1,
        Math.min(prevLogIndex, response.matchIndex + 1)
      );
      this._nextIndex.set(peerId, decremented);
      return { nextIdx: decremented, status: "retry" as const };
    });
  }

  private replicateToPeer(peerId: string): Effect.Effect<boolean, LogicError> {
    return Effect.gen({ self: this }, function* () {
      let nextIdx = this._nextIndex.get(peerId) ?? this.lastLogIndex() + 1;
      const maxSteps = this._log.length + 3;
      for (let step = 0; step < maxSteps; step += 1) {
        if (this._role !== "leader") {
          return false;
        }
        const needsSnap =
          nextIdx <= this._snapshotIndex && this._snapshotIndex > 0;
        const outcome = needsSnap
          ? yield* this.sendSnapshotToPeer(peerId)
          : yield* this.sendAppendToPeer(peerId, nextIdx);
        if (outcome.status !== "retry") {
          return outcome.status === "done";
        }
        nextIdx = outcome.nextIdx;
      }
      return false;
    });
  }

  private advanceLeaderCommit(): void {
    for (let idx = this.lastLogIndex(); idx > this._commitIndex; idx -= 1) {
      if (this.termAt(idx) !== this._term) {
        continue;
      }
      let replicated = 1;
      for (const peerId of this.remotePeers) {
        if ((this._matchIndex.get(peerId) ?? 0) >= idx) {
          replicated += 1;
        }
      }
      if (replicated >= this.quorumSize) {
        this._commitIndex = idx;
        return;
      }
    }
  }

  private replicatePeers(): Effect.Effect<number, LogicError> {
    return Effect.gen({ self: this }, function* () {
      let acks = 1;
      for (const peerId of this.remotePeers) {
        const ok = yield* this.replicateToPeer(peerId);
        if (this._role !== "leader") {
          return 0;
        }
        if (ok) {
          acks += 1;
        }
      }
      return acks;
    });
  }

  private conflict(message: string): Effect.Effect<never, ConflictError> {
    return Effect.fail(
      new ConflictError({ actual: this._term, expected: this._term, message })
    );
  }

  /**
   * Replicates uncommitted entries and leader commit state to every reachable
   * peer, advancing `commitIndex` once a majority quorum acknowledges an entry
   * from the current term.
   */
  replicateAll(): Effect.Effect<number, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (this._role !== "leader") {
        return 0;
      }
      const acks = yield* this.replicatePeers();
      if (acks === 0) {
        return 0;
      }
      const beforeCommit = this._commitIndex;
      this.advanceLeaderCommit();
      if (this._commitIndex > beforeCommit) {
        yield* this.persistState();
      }
      yield* this.applyCommitted();
      if (this._commitIndex > beforeCommit) {
        yield* this.replicatePeers();
      }
      return acks;
    });
  }

  /**
   * Executes a linearizable quorum commit on the leader:
   * 1. Validates leadership and pre-checks majority reachability.
   * 2. Dry-runs `program` on a copy-on-write fork so invalid transactions fail
   *    fast without polluting the WAL and read-only expressions skip the WAL.
   * 3. Appends to the WAL, persists state, replicates to a majority quorum,
   *    and applies cleanly.
   */
  commit(
    program: unknown,
    options: CommitOptions = {}
  ): Effect.Effect<QuorumCommitResult, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (this._role !== "leader") {
        return yield* this.conflict(
          `Node "${this.nodeId}" is not the quorum leader.`
        );
      }

      const reachable =
        this.remotePeers.length === 0 ||
        (yield* this.replicatePeers()) >= this.quorumSize;
      if (!reachable || this._role !== "leader") {
        return yield* this.conflict(
          `Quorum unreachable on node "${this.nodeId}" (requires ${this.quorumSize} of ${this.peers.length}).`
        );
      }

      const preview = yield* this.journal.fork("__quorum_preview");
      const previewResult = yield* preview.journal.commit(program, options);
      if (!previewResult.changed) {
        return {
          ...previewResult,
          commitIndex: this._commitIndex,
          index: this.lastLogIndex(),
          term: this._term,
        };
      }

      const entry: QuorumLogEntry = {
        index: this.lastLogIndex() + 1,
        ...(options.meta === undefined ? {} : { meta: options.meta }),
        program: encodeWire(program),
        term: this._term,
      };
      this._log.push(entry);
      yield* this.persistState();

      yield* this.replicateAll();
      if (this._role !== "leader" || this._commitIndex < entry.index) {
        return yield* this.conflict(
          `Quorum commit failed at index ${entry.index} on node "${this.nodeId}".`
        );
      }

      const applied = this._lastCommitResult ?? previewResult;
      return {
        ...applied,
        commitIndex: this._commitIndex,
        index: entry.index,
        term: entry.term,
      };
    });
  }
}

/**
 * Deterministic in-memory network simulator for `QuorumNode` clusters.
 * Supports arbitrary symmetric/asymmetric network partitions, crash-restarts
 * (re-registering a recovered node), and instant heal.
 */
export class InMemoryQuorumNetwork {
  private readonly nodes = new Map<string, QuorumNode>();
  private readonly blocked = new Set<string>();

  register(node: QuorumNode): void {
    this.nodes.set(node.nodeId, node);
  }

  get(nodeId: string): QuorumNode | undefined {
    return this.nodes.get(nodeId);
  }

  allNodes(): readonly QuorumNode[] {
    return [...this.nodes.values()];
  }

  private edgeKey(fromId: string, toId: string): string {
    return `${fromId}->${toId}`;
  }

  canDeliver(fromId: string, toId: string): boolean {
    return !this.blocked.has(this.edgeKey(fromId, toId));
  }

  /** Partitions the cluster so nodes only communicate within their own group. */
  partition(groups: readonly (readonly string[])[]): void {
    this.blocked.clear();
    const groupOf = new Map<string, number>();
    for (let i = 0; i < groups.length; i += 1) {
      for (const id of groups[i] ?? []) {
        groupOf.set(id, i);
      }
    }
    for (const fromId of this.nodes.keys()) {
      for (const toId of this.nodes.keys()) {
        if (fromId !== toId && groupOf.get(fromId) !== groupOf.get(toId)) {
          this.blocked.add(this.edgeKey(fromId, toId));
        }
      }
    }
  }

  /** Isolates `nodeId` from all other nodes in the cluster. */
  isolate(nodeId: string): void {
    const others = [...this.nodes.keys()].filter((id) => id !== nodeId);
    this.partition([[nodeId], others]);
  }

  /** Restores full bidirectional connectivity between all cluster nodes. */
  heal(): void {
    this.blocked.clear();
  }

  /** Returns a `QuorumTransport` bound to `senderId`. */
  transportFor(senderId: string): QuorumTransport {
    const deliver = <A, E>(
      peerId: string,
      call: (target: QuorumNode) => Effect.Effect<A, E>
    ): Effect.Effect<A | undefined, never> =>
      Effect.gen({ self: this }, function* () {
        const target = this.nodes.get(peerId);
        if (target === undefined || !this.canDeliver(senderId, peerId)) {
          return undefined;
        }
        const outcome = yield* Effect.exit(call(target));
        return Exit.isSuccess(outcome) && this.canDeliver(peerId, senderId)
          ? outcome.value
          : undefined;
      });
    return {
      appendEntries: (peerId, request) =>
        deliver(peerId, (target) => target.handleAppendEntries(request)),
      installSnapshot: (peerId, request) =>
        deliver(peerId, (target) => target.handleInstallSnapshot(request)),
      requestVote: (peerId, request) =>
        deliver(peerId, (target) => target.handleRequestVoteDurable(request)),
    };
  }
}
