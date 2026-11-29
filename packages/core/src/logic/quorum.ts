/**
 * In-memory Raft-style Quorum WAL consensus for `JournaledDatabase`.
 *
 * Complements Lion's CALM layer:
 * - Confluent (monotone / ACI-lattice) relations sync coordination-free via
 *   Prolly Merkle diffs (`syncProllyTrees` + `mergeMonotonicDelta`).
 * - Coordinated relations (`not`, aggregates, retractions, invariants) require
 *   a single linearizable order across replicas.
 *
 * Keeps `@lionlang/core` strictly in-memory with zero I/O via a pluggable
 * `QuorumTransport` interface, enabling deterministic partition/failover
 * verification in tests and HTTP peer replication in `lion serve`.
 */
import { Effect, Exit } from "effect";
import { ConflictError } from "@/errors/evaluation";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import type {
  CommitOptions,
  CommitResult,
  JournaledDatabase,
} from "@/logic/journal";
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

/**
 * Transport adapter for Raft RPCs. Returning `undefined` signals that the peer
 * is unreachable, partitioned, or timed out.
 */
export interface QuorumTransport {
  readonly appendEntries: (
    peerId: string,
    request: AppendEntriesRequest
  ) => Effect.Effect<AppendEntriesResponse | undefined>;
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
  readonly term: number;
  readonly votedFor: string | undefined;
}

export interface QuorumCommitResult extends CommitResult {
  readonly commitIndex: number;
  readonly index: number;
  readonly term: number;
}

export interface QuorumNodeOptions {
  readonly journal: JournaledDatabase;
  readonly nodeId: string;
  readonly peers: readonly string[];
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
 * Enforces Raft's five core safety properties:
 * 1. Election Safety: at most one leader per term.
 * 2. Leader Append-Only: a leader never overwrites or deletes its own entries.
 * 3. Log Matching: identical `(index, term)` implies identical log prefix.
 * 4. Leader Completeness: committed entries survive every subsequent election.
 * 5. State Machine Safety: every node applies the same committed WAL sequence.
 */
export class QuorumNode {
  readonly nodeId: string;
  readonly peers: readonly string[];
  readonly remotePeers: readonly string[];
  readonly quorumSize: number;
  readonly journal: JournaledDatabase;
  private readonly transport: QuorumTransport;

  private _term = 0;
  private _votedFor: string | undefined;
  private _role: QuorumRole = "follower";
  private _leaderId: string | undefined;
  private readonly _log: QuorumLogEntry[] = [];
  private _commitIndex = 0;
  private _lastApplied = 0;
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

  entries(): readonly QuorumLogEntry[] {
    return [...this._log];
  }

  lastLogIndex(): number {
    return this._log.length;
  }

  lastLogTerm(): number {
    return this._log.at(-1)?.term ?? 0;
  }

  entryAt(index: number): QuorumLogEntry | undefined {
    return index >= 1 && index <= this._log.length
      ? this._log[index - 1]
      : undefined;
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
      term: this._term,
      votedFor: this._votedFor,
    };
  }

  private stepDown(newTerm: number, leaderId?: string): void {
    if (newTerm > this._term) {
      this._term = newTerm;
      this._votedFor = undefined;
    }
    this._role = "follower";
    this._leaderId = leaderId;
  }

  /** Handles an incoming `RequestVote` RPC from a candidate. */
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

  private mergeEntries(entries: readonly QuorumLogEntry[]): void {
    for (const entry of entries) {
      if (entry.index <= this._log.length) {
        const existing = this._log[entry.index - 1];
        if (existing?.term !== entry.term) {
          this._log.length = entry.index - 1;
          this._log.push(entry);
        }
      } else if (entry.index === this._log.length + 1) {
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
        const prev = self.entryAt(request.prevLogIndex);
        if (prev === undefined || prev.term !== request.prevLogTerm) {
          return {
            matchIndex: Math.min(
              self.lastLogIndex(),
              Math.max(0, request.prevLogIndex - 1)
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
      yield* self.applyCommitted();
      return {
        matchIndex: self.lastLogIndex(),
        success: true,
        term: self._term,
      };
    });
  }

  /** Starts a leader election for `term + 1`; returns `true` if elected leader. */
  startElection(): Effect.Effect<boolean> {
    const self = this;
    return Effect.gen(function* () {
      self._term += 1;
      const electionTerm = self._term;
      self._role = "candidate";
      self._votedFor = self.nodeId;
      self._leaderId = undefined;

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

  private replicateToPeer(peerId: string): Effect.Effect<boolean> {
    const self = this;
    return Effect.gen(function* () {
      let nextIdx = self._nextIndex.get(peerId) ?? self.lastLogIndex() + 1;
      const maxSteps = self._log.length + 2;
      for (let step = 0; step < maxSteps; step += 1) {
        if (self._role !== "leader") {
          return false;
        }
        const prevLogIndex = Math.max(0, nextIdx - 1);
        const prevLogTerm = self.entryAt(prevLogIndex)?.term ?? 0;
        const response = yield* self.transport.appendEntries(peerId, {
          entries: self._log.slice(prevLogIndex),
          leaderCommit: self._commitIndex,
          leaderId: self.nodeId,
          prevLogIndex,
          prevLogTerm,
          term: self._term,
        });
        if (response === undefined) {
          return false;
        }
        if (response.term > self._term) {
          self.stepDown(response.term);
          return false;
        }
        if (response.success) {
          self._matchIndex.set(peerId, response.matchIndex);
          self._nextIndex.set(peerId, response.matchIndex + 1);
          return true;
        }
        nextIdx = Math.max(1, Math.min(prevLogIndex, response.matchIndex + 1));
        self._nextIndex.set(peerId, nextIdx);
      }
      return false;
    });
  }

  private advanceLeaderCommit(): void {
    for (let idx = this.lastLogIndex(); idx > this._commitIndex; idx -= 1) {
      if (this.entryAt(idx)?.term !== this._term) {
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
      yield* self.applyCommitted();
      if (self._commitIndex > beforeCommit) {
        for (const peerId of self.remotePeers) {
          yield* self.replicateToPeer(peerId);
        }
      }
      return acks;
    });
  }

  private verifyQuorumReachable(): Effect.Effect<boolean> {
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
   * 3. Appends to the WAL, replicates to a majority quorum, and applies cleanly.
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
 * Supports arbitrary symmetric/asymmetric network partitions and instant heal.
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
      requestVote: (peerId, request) =>
        Effect.sync(() => {
          const target = self.nodes.get(peerId);
          if (target === undefined || !self.canDeliver(senderId, peerId)) {
            return undefined;
          }
          const response = target.handleRequestVote(request);
          return self.canDeliver(peerId, senderId) ? response : undefined;
        }),
    };
  }
}
