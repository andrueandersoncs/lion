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
import type { ObjectStore } from "@/logic/object-store";
import {
  collectProllyBlockHashes,
  type ProllyNode,
  type ProllyRoot,
} from "@/logic/prolly";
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

/** Pure in-memory `QuorumStateStore` for deterministic crash-restart tests. */
export class MemoryQuorumStateStore implements QuorumStateStore {
  private state: PersistedQuorumState | undefined;

  load(): Effect.Effect<PersistedQuorumState | undefined, LogicError> {
    return Effect.sync(() =>
      this.state === undefined
        ? undefined
        : (JSON.parse(JSON.stringify(this.state)) as PersistedQuorumState)
    );
  }

  save(state: PersistedQuorumState): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      this.state = JSON.parse(JSON.stringify(state)) as PersistedQuorumState;
    });
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
    const self = this;
    return Effect.gen(function* () {
      const bytes = yield* self.store.get(self.path);
      if (bytes === undefined) {
        return undefined;
      }
      return yield* Effect.try({
        catch: (error) =>
          new LogicError({
            message: `Invalid persisted quorum state at "${self.path}": ${error instanceof Error ? error.message : String(error)}.`,
          }),
        try: () => JSON.parse(decoder.decode(bytes)) as PersistedQuorumState,
      });
    });
  }

  save(state: PersistedQuorumState): Effect.Effect<void, LogicError> {
    const bytes = encoder.encode(JSON.stringify(state));
    return this.store.put(this.path, bytes);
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

const isLogAtLeastAsUpToDate = (
  candidateTerm: number,
  candidateIndex: number,
  localTerm: number,
  localIndex: number
): boolean =>
  candidateTerm > localTerm ||
  (candidateTerm === localTerm && candidateIndex >= localIndex);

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
    this.quorumSize = Math.floor(this.peers.length / 2) + 1;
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
      snapshotIndex: this._snapshotIndex,
      ...(this._snapshotRoot === undefined
        ? {}
        : { snapshotRoot: this._snapshotRoot }),
      snapshotTerm: this._snapshotTerm,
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
      snapshotIndex: this._snapshotIndex,
      ...(this._snapshotRoot === undefined
        ? {}
        : { snapshotRoot: this._snapshotRoot }),
      snapshotTerm: this._snapshotTerm,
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
    if (request.term > this._term) {
      this.stepDown(request.term);
    }
    const canVote =
      this._votedFor === undefined || this._votedFor === request.candidateId;
    const upToDate = isLogAtLeastAsUpToDate(
      request.lastLogTerm,
      request.lastLogIndex,
      this.lastLogTerm(),
      this.lastLogIndex()
    );
    if (canVote && upToDate) {
      this._votedFor = request.candidateId;
      return { term: this._term, voteGranted: true };
    }
    return { term: this._term, voteGranted: false };
  }

  /** Handles `RequestVote` and persists `term` + `votedFor` before replying. */
  handleRequestVoteDurable(
    request: VoteRequest
  ): Effect.Effect<VoteResponse, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const response = self.handleRequestVote(request);
      yield* self.persistState();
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
    const self = this;
    return Effect.gen(function* () {
      let applied = 0;
      while (self._lastApplied < self._commitIndex) {
        const nextIdx = self._lastApplied + 1;
        const entry = self.entryAt(nextIdx);
        if (entry === undefined) {
          break;
        }
        const program = yield* decodeWire(entry.program);
        const result = yield* self.journal.commit(program, {
          ...(entry.meta === undefined ? {} : { meta: entry.meta }),
        });
        self._lastApplied = nextIdx;
        self._lastCommitResult = result;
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
    const self = this;
    return Effect.gen(function* () {
      const target = upToIndex ?? self._lastApplied;
      if (target > self._lastApplied) {
        return yield* Effect.fail(
          new LogicError({
            message: `Cannot compact quorum log to index ${target} past lastApplied (${self._lastApplied}).`,
          })
        );
      }
      if (target <= self._snapshotIndex) {
        const root = self._snapshotRoot ?? (yield* self.journal.merkleRoot());
        return {
          blockCount: Object.keys(self._snapshotBlocks ?? {}).length,
          snapshotIndex: self._snapshotIndex,
          snapshotRoot: root,
          snapshotTerm: self._snapshotTerm,
          trimmedEntries: 0,
        };
      }
      const snapTerm = self.termAt(target) ?? self._term;
      const root = yield* self.journal.merkleRoot();
      const hashes = yield* collectProllyBlockHashes(
        root,
        self.journal.prollyBlockStore
      );
      const blocks = yield* self.journal.getProllyBlocks([...hashes]);
      const trimCount = target - self._snapshotIndex;
      self._log.splice(0, trimCount);
      self._snapshotIndex = target;
      self._snapshotTerm = snapTerm;
      self._snapshotRoot = root;
      self._snapshotBlocks = blocks;
      yield* self.persistState();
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
    const self = this;
    return Effect.gen(function* () {
      if (request.term < self._term) {
        return {
          matchIndex: self.lastLogIndex(),
          success: false,
          term: self._term,
        };
      }
      if (request.term > self._term || self._role !== "follower") {
        self.stepDown(request.term, request.leaderId);
      } else {
        self._leaderId = request.leaderId;
      }
      if (request.lastIncludedIndex <= self._snapshotIndex) {
        yield* self.persistState();
        return {
          matchIndex: self.lastLogIndex(),
          success: true,
          term: self._term,
        };
      }

      yield* self.journal.installProllySnapshot(
        request.root,
        request.blocks,
        request.lastIncludedIndex
      );

      const matching = self.entryAt(request.lastIncludedIndex);
      if (
        matching !== undefined &&
        matching.term === request.lastIncludedTerm
      ) {
        const dropCount = request.lastIncludedIndex - self._snapshotIndex;
        self._log.splice(0, dropCount);
      } else {
        self._log.length = 0;
      }
      self._snapshotIndex = request.lastIncludedIndex;
      self._snapshotTerm = request.lastIncludedTerm;
      self._snapshotRoot = request.root;
      self._snapshotBlocks = request.blocks;
      self._commitIndex = Math.max(
        self._commitIndex,
        request.lastIncludedIndex
      );
      self._lastApplied = Math.max(
        self._lastApplied,
        request.lastIncludedIndex
      );
      yield* self.persistState();
      return {
        matchIndex: self.lastLogIndex(),
        success: true,
        term: self._term,
      };
    });
  }

  /** Handles an incoming `AppendEntries` RPC (heartbeat or log replication). */
  handleAppendEntries(
    request: AppendEntriesRequest
  ): Effect.Effect<AppendEntriesResponse, EvaluationError> {
    const self = this;
    return Effect.gen(function* () {
      if (request.term < self._term) {
        return {
          matchIndex: self.lastLogIndex(),
          success: false,
          term: self._term,
        };
      }
      if (request.term > self._term || self._role !== "follower") {
        self.stepDown(request.term, request.leaderId);
      } else {
        self._leaderId = request.leaderId;
      }

      if (request.prevLogIndex > 0) {
        const prevTerm = self.termAt(request.prevLogIndex);
        if (prevTerm === undefined || prevTerm !== request.prevLogTerm) {
          yield* self.persistState();
          return {
            matchIndex: Math.min(
              self.lastLogIndex(),
              Math.max(self._snapshotIndex, request.prevLogIndex - 1)
            ),
            success: false,
            term: self._term,
          };
        }
      }

      self.mergeEntries(request.entries);
      if (request.leaderCommit > self._commitIndex) {
        self._commitIndex = Math.min(request.leaderCommit, self.lastLogIndex());
      }
      yield* self.persistState();
      yield* self.applyCommitted();
      return {
        matchIndex: self.lastLogIndex(),
        success: true,
        term: self._term,
      };
    });
  }

  /** Starts a leader election for `term + 1`; returns `true` if elected leader. */
  startElection(): Effect.Effect<boolean, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      self._term += 1;
      const electionTerm = self._term;
      self._role = "candidate";
      self._votedFor = self.nodeId;
      self._leaderId = undefined;
      yield* self.persistState();

      let votes = 1;
      const request: VoteRequest = {
        candidateId: self.nodeId,
        lastLogIndex: self.lastLogIndex(),
        lastLogTerm: self.lastLogTerm(),
        term: electionTerm,
      };

      for (const peerId of self.remotePeers) {
        const response = yield* self.transport.requestVote(peerId, request);
        if (response === undefined) {
          continue;
        }
        if (response.term > self._term) {
          self.stepDown(response.term);
          yield* self.persistState();
          return false;
        }
        if (response.voteGranted && response.term === electionTerm) {
          votes += 1;
        }
      }

      if (
        self._role === "candidate" &&
        self._term === electionTerm &&
        votes >= self.quorumSize
      ) {
        self._role = "leader";
        self._leaderId = self.nodeId;
        const nextIdx = self.lastLogIndex() + 1;
        for (const peerId of self.remotePeers) {
          self._nextIndex.set(peerId, nextIdx);
          self._matchIndex.set(peerId, 0);
        }
        return true;
      }
      return false;
    });
  }

  private sendSnapshotToPeer(
    peerId: string
  ): Effect.Effect<
    | { readonly nextIdx: number; readonly status: "retry" }
    | { readonly status: "done" | "stop" },
    LogicError
  > {
    const self = this;
    return Effect.gen(function* () {
      if (
        self._snapshotRoot === undefined ||
        self.transport.installSnapshot === undefined
      ) {
        return { status: "stop" as const };
      }
      const response = yield* self.transport.installSnapshot(peerId, {
        blocks: self._snapshotBlocks ?? {},
        lastIncludedIndex: self._snapshotIndex,
        lastIncludedTerm: self._snapshotTerm,
        leaderId: self.nodeId,
        root: self._snapshotRoot,
        term: self._term,
      });
      if (response === undefined) {
        return { status: "stop" as const };
      }
      if (response.term > self._term) {
        self.stepDown(response.term);
        yield* self.persistState();
        return { status: "stop" as const };
      }
      if (!response.success) {
        return { status: "stop" as const };
      }
      const matched = Math.max(response.matchIndex, self._snapshotIndex);
      self._matchIndex.set(peerId, matched);
      self._nextIndex.set(peerId, matched + 1);
      return matched >= self.lastLogIndex()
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
    const self = this;
    return Effect.gen(function* () {
      const prevLogIndex = Math.max(self._snapshotIndex, nextIdx - 1);
      const prevLogTerm = self.termAt(prevLogIndex) ?? 0;
      const sliceStart = Math.max(0, prevLogIndex - self._snapshotIndex);
      const response = yield* self.transport.appendEntries(peerId, {
        entries: self._log.slice(sliceStart),
        leaderCommit: self._commitIndex,
        leaderId: self.nodeId,
        prevLogIndex,
        prevLogTerm,
        term: self._term,
      });
      if (response === undefined) {
        return { status: "stop" as const };
      }
      if (response.term > self._term) {
        self.stepDown(response.term);
        yield* self.persistState();
        return { status: "stop" as const };
      }
      if (response.success) {
        self._matchIndex.set(peerId, response.matchIndex);
        self._nextIndex.set(peerId, response.matchIndex + 1);
        return { status: "done" as const };
      }
      const decremented = Math.max(
        1,
        Math.min(prevLogIndex, response.matchIndex + 1)
      );
      self._nextIndex.set(peerId, decremented);
      return { nextIdx: decremented, status: "retry" as const };
    });
  }

  private replicateToPeer(peerId: string): Effect.Effect<boolean, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      let nextIdx = self._nextIndex.get(peerId) ?? self.lastLogIndex() + 1;
      const maxSteps = self._log.length + 3;
      for (let step = 0; step < maxSteps; step += 1) {
        if (self._role !== "leader") {
          return false;
        }
        const needsSnap =
          nextIdx <= self._snapshotIndex && self._snapshotIndex > 0;
        const outcome = needsSnap
          ? yield* self.sendSnapshotToPeer(peerId)
          : yield* self.sendAppendToPeer(peerId, nextIdx);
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

  /**
   * Replicates uncommitted entries and leader commit state to every reachable
   * peer, advancing `commitIndex` once a majority quorum acknowledges an entry
   * from the current term.
   */
  replicateAll(): Effect.Effect<number, EvaluationError> {
    const self = this;
    return Effect.gen(function* () {
      if (self._role !== "leader") {
        return 0;
      }
      let acks = 1;
      for (const peerId of self.remotePeers) {
        const ok = yield* self.replicateToPeer(peerId);
        if (ok) {
          acks += 1;
        }
        if (self._role !== "leader") {
          return 0;
        }
      }
      const beforeCommit = self._commitIndex;
      self.advanceLeaderCommit();
      if (self._commitIndex > beforeCommit) {
        yield* self.persistState();
      }
      yield* self.applyCommitted();
      if (self._commitIndex > beforeCommit) {
        for (const peerId of self.remotePeers) {
          yield* self.replicateToPeer(peerId);
        }
      }
      return acks;
    });
  }

  private verifyQuorumReachable(): Effect.Effect<boolean, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (self.remotePeers.length === 0) {
        return true;
      }
      let reachable = 1;
      for (const peerId of self.remotePeers) {
        const ok = yield* self.replicateToPeer(peerId);
        if (self._role !== "leader") {
          return false;
        }
        if (ok) {
          reachable += 1;
        }
      }
      return reachable >= self.quorumSize;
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
    const self = this;
    return Effect.gen(function* () {
      if (self._role !== "leader") {
        return yield* Effect.fail(
          new ConflictError({
            actual: self._term,
            expected: self._term,
            message: `Node "${self.nodeId}" is not the quorum leader.`,
          })
        );
      }

      const reachable = yield* self.verifyQuorumReachable();
      if (!reachable || self._role !== "leader") {
        return yield* Effect.fail(
          new ConflictError({
            actual: self._term,
            expected: self._term,
            message: `Quorum unreachable on node "${self.nodeId}" (requires ${self.quorumSize} of ${self.peers.length}).`,
          })
        );
      }

      const preview = yield* self.journal.fork("__quorum_preview");
      const previewResult = yield* preview.journal.commit(program, options);
      if (!previewResult.changed) {
        return {
          ...previewResult,
          commitIndex: self._commitIndex,
          index: self.lastLogIndex(),
          term: self._term,
        };
      }

      const entry: QuorumLogEntry = {
        index: self.lastLogIndex() + 1,
        ...(options.meta === undefined ? {} : { meta: options.meta }),
        program: encodeWire(program),
        term: self._term,
      };
      self._log.push(entry);
      yield* self.persistState();

      yield* self.replicateAll();
      if (self._role !== "leader" || self._commitIndex < entry.index) {
        return yield* Effect.fail(
          new ConflictError({
            actual: self._term,
            expected: self._term,
            message: `Quorum commit failed at index ${entry.index} on node "${self.nodeId}".`,
          })
        );
      }

      const applied = self._lastCommitResult ?? previewResult;
      return {
        ...applied,
        commitIndex: self._commitIndex,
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
    const self = this;
    return {
      appendEntries: (peerId, request) =>
        Effect.gen(function* () {
          const target = self.nodes.get(peerId);
          if (target === undefined || !self.canDeliver(senderId, peerId)) {
            return undefined;
          }
          const outcome = yield* Effect.exit(
            target.handleAppendEntries(request)
          );
          if (Exit.isFailure(outcome)) {
            return undefined;
          }
          return self.canDeliver(peerId, senderId) ? outcome.value : undefined;
        }),
      installSnapshot: (peerId, request) =>
        Effect.gen(function* () {
          const target = self.nodes.get(peerId);
          if (target === undefined || !self.canDeliver(senderId, peerId)) {
            return undefined;
          }
          const outcome = yield* Effect.exit(
            target.handleInstallSnapshot(request)
          );
          if (Exit.isFailure(outcome)) {
            return undefined;
          }
          return self.canDeliver(peerId, senderId) ? outcome.value : undefined;
        }),
      requestVote: (peerId, request) =>
        Effect.gen(function* () {
          const target = self.nodes.get(peerId);
          if (target === undefined || !self.canDeliver(senderId, peerId)) {
            return undefined;
          }
          const outcome = yield* Effect.exit(
            target.handleRequestVoteDurable(request)
          );
          if (Exit.isFailure(outcome)) {
            return undefined;
          }
          return self.canDeliver(peerId, senderId) ? outcome.value : undefined;
        }),
    };
  }
}
