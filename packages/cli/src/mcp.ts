/**
 * First-class Model Context Protocol (MCP) JSON-RPC 2.0 server for Lion.
 *
 * Exposes a sandboxed, journaled Lion logic database (writer or SWMR read
 * replica) to AI agents over stdio (`lion mcp`) or HTTP (`POST /v1/mcp` in
 * `lion serve`) with tools for:
 * - `lion_check`: static analysis, Lion lints, and RFC 6902 auto-fix patches
 * - `lion_eval`: read-only expression, query, `find`, `why`, `proof/*`, and `assuming`
 * - `lion_commit`: atomic WAL-backed mutation with optional `expectedRevision` OCC
 * - `lion_inspect`: ontology, counts, revision, and Draft 2020-12 JSON Schemas
 * - `lion_branch`: persistent copy-on-write branching (`fork`, `eval`, `commit`, `merge`)
 * - `lion_calm`: static CALM monotonicity analysis (confluent vs. coordinated relations)
 * - `lion_sync`: coordination-free monotonic delta extract/merge and SWMR replica pull
 * - `lion_compact`: checkpoint compaction and optional object-store garbage collection
 */
import { createInterface } from "node:readline";
import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation/sandbox";
import type { CalmAnalysis, MonotonicDelta } from "@lionlang/core/logic/calm";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import {
  type Branch,
  type JournaledDatabase,
  MemoryJournalStore,
  openJournal,
  openReadReplica,
  type ReadReplica,
} from "@lionlang/core/logic/journal";
import type { ProgramSchemaMode } from "@lionlang/core/logic/json-schema";
import type {
  GcOptions,
  ObjectStoreJournalStore,
} from "@lionlang/core/logic/object-store";
import {
  type AppendEntriesRequest,
  type AppendEntriesResponse,
  type InstallSnapshotRequest,
  type InstallSnapshotResponse,
  type QuorumCompactResult,
  QuorumNode,
  type VoteRequest,
} from "@lionlang/core/logic/quorum";
import type { ActPreview } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { executeRexMcpTool, isRexMcpToolName } from "@lionlang/rex";
import { type Cause, Effect } from "effect";
import cliPackageJson from "../package.json" with { type: "json" };
import {
  applyStructuralPatch,
  buildCompactAstOutline,
  type StructuralPatchRequest,
} from "./ast-patch-kernel.ts";
import {
  type FactsSinceWrittenResult,
  type ParsedFactsSinceWrittenArgs,
  parseFactsSinceWrittenArgs,
} from "./citation-ingest.ts";
import { dispatchMemoryMcpTool } from "./mcp-memory-tools.ts";
import {
  createMcpPolynomialToolController,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  type McpPolynomialToolController,
  type McpToolDefinition,
  optionalString,
  PROTOCOL_VERSION,
  type QuorumPeerConfig,
  TOOL_DEFINITIONS,
} from "./mcp-protocol.ts";
import {
  calmSession,
  checkAnswerableSession,
  checkSession,
  describeRelationSession,
  discoverForeignKeysSession,
  type EvalReadOnlyOptions,
  evalReadOnlySession,
  exportOssieSession,
  factsSinceWrittenSession,
  findJoinPathSession,
  getCommitReceiptSession,
  importOssieSession,
  inspectSession,
  type McpDescribeRelationOptions,
  type McpDiscoverForeignKeysOptions,
  type McpExportOssieOptions,
  type McpImportOssieBundle,
  type McpPreviewActsOptions,
  type McpProgramSchemaOptions,
  type McpSearchContentOptions,
  type McpSearchOntologyOptions,
  previewActsSession,
  programSchemaSession,
  searchContentSession,
  searchOntologySession,
} from "./mcp-query-ops.ts";
import {
  cloneStoreSession,
  commitSession,
  compactSession,
  dispatchStdioLine,
  extractErrorInfo as extractSessionErrorInfo,
  formatToolCallExit,
  type McpBranchArgs,
  type McpCommitOptions,
  type McpCommitState,
  type McpSessionContext,
  manageBranchSession,
  DATA_NOT_INSTRUCTIONS_NOTE as SESSION_DATA_NOT_INSTRUCTIONS_NOTE,
  stripUndefinedProps,
  validateToolArguments,
} from "./mcp-session-ops.ts";
import {
  createHttpQuorumTransport,
  diffProllySession,
  extractDeltaSession,
  getProllyBlocksSession,
  type McpDiffProllyOptions,
  type McpSyncProllyOptions,
  mergeDeltaSession,
  merkleSession,
  openSessionQuorumNode,
  quorumCompactSession,
  quorumElectSession,
  quorumHandleAppendSession,
  quorumHandleSnapshotSession,
  quorumHandleVoteSession,
  quorumReplicateSession,
  quorumStatusSession,
  syncProllyFromPeerSession,
  syncReplicaSession,
} from "./mcp-sync-ops.ts";
import { listMcpUiResources, readMcpUiResource } from "./mcp-ui-resources.ts";

export type {
  JsonRpcRequest,
  JsonRpcResponse,
  LionMcpOptions,
  McpToolDefinition,
  QuorumPeerConfig,
} from "./mcp-protocol.ts";
export const DATA_NOT_INSTRUCTIONS_NOTE: string =
  SESSION_DATA_NOT_INSTRUCTIONS_NOTE;

export const extractErrorInfo = (
  cause: Cause.Cause<unknown>
): { readonly message: string; readonly tag: string } =>
  extractSessionErrorInfo(cause);

/** Stateful sandboxed Lion session shared by both MCP and HTTP servers. */
export class LionRuntimeSession implements McpSessionContext {
  readonly authToken: string | undefined;
  readonly branches = new Map<string, Branch>();
  readonly commitState: McpCommitState;
  readonly compactEvery: number;
  readonly environment: Record<string, unknown>;
  readonly groupCommitMs: number;
  readonly journal: JournaledDatabase | undefined;
  readonly limits: ExecutionLimits | undefined;
  readonly mode: "replica" | "writer";
  readonly objectStoreJournal: ObjectStoreJournalStore | undefined;
  readonly operatorToken: string | undefined;
  readonly permissions: DatabasePermissions | undefined;
  readonly quorumNode: QuorumNode | undefined;
  readonly replica: ReadReplica | undefined;
  readonly scopeDomain: string | undefined;
  readonly spillThreshold: number;
  readonly toolController: McpPolynomialToolController;

  private constructor(params: {
    readonly authToken?: string;
    readonly compactEvery?: number;
    readonly enableEpochListChanged?: boolean;
    readonly environment: Record<string, unknown>;
    readonly groupCommitMs?: number;
    readonly initialToolState?: string;
    readonly journal?: JournaledDatabase;
    readonly limits?: ExecutionLimits;
    readonly objectStoreJournal?: ObjectStoreJournalStore;
    readonly operatorToken?: string;
    readonly permissions?: DatabasePermissions;
    readonly quorum?: QuorumPeerConfig;
    readonly quorumNode?: QuorumNode;
    readonly replica?: ReadReplica;
    readonly scopeDomain?: string;
    readonly spillThreshold?: number;
    readonly toolInterfaceStates?: Readonly<Record<string, readonly string[]>>;
  }) {
    this.authToken = params.authToken;
    this.compactEvery = Math.max(0, params.compactEvery ?? 0);
    this.toolController = createMcpPolynomialToolController(
      params.enableEpochListChanged,
      params.initialToolState,
      params.toolInterfaceStates
    );
    this.environment = params.environment;
    this.groupCommitMs = Math.max(0, params.groupCommitMs ?? 0);
    this.journal = params.journal;
    this.replica = params.replica;
    this.scopeDomain = params.scopeDomain;
    this.mode = params.replica === undefined ? "writer" : "replica";
    this.limits = params.limits;
    this.permissions = params.permissions;
    this.objectStoreJournal = params.objectStoreJournal;
    this.operatorToken = params.operatorToken;
    this.spillThreshold = Math.max(0, params.spillThreshold ?? 0);
    this.commitState = {
      groupTimer: undefined,
      lastCompactRevision: params.journal?.revision ?? 0,
      pendingGroup: [],
    };
    this.quorumNode =
      params.quorumNode ??
      (params.quorum !== undefined && params.journal !== undefined
        ? new QuorumNode({
            journal: params.journal,
            nodeId: params.quorum.nodeId,
            peers: Object.keys(params.quorum.peers),
            ...(params.quorum.stateStore === undefined
              ? {}
              : { stateStore: params.quorum.stateStore }),
            transport: createHttpQuorumTransport(
              params.quorum.peers,
              params.authToken,
              params.quorum.fetchFn
            ),
          })
        : undefined);
  }

  get revision(): number {
    return this.replica?.revision ?? this.journal?.revision ?? 0;
  }

  get database(): LogicDatabase {
    const db = this.replica?.database ?? this.journal?.database;
    if (db === undefined) {
      throw new Error("Session has no backing database.");
    }
    return db;
  }

  static create(
    options: LionMcpOptions = {}
  ): Effect.Effect<LionRuntimeSession, unknown> {
    const environment = options.environment ?? { ...safeStdlib };
    const store =
      options.store ?? options.objectStoreJournal ?? new MemoryJournalStore();
    if (options.replica) {
      return Effect.map(
        openReadReplica(store, environment),
        (replica) =>
          new LionRuntimeSession({
            ...(options.enableEpochListChanged === undefined
              ? {}
              : { enableEpochListChanged: options.enableEpochListChanged }),
            environment,
            ...(options.initialToolState === undefined
              ? {}
              : { initialToolState: options.initialToolState }),
            ...(options.limits === undefined ? {} : { limits: options.limits }),
            ...(options.objectStoreJournal === undefined
              ? {}
              : { objectStoreJournal: options.objectStoreJournal }),
            permissions: { readOnly: true },
            replica,
            ...(options.scopeDomain === undefined
              ? {}
              : { scopeDomain: options.scopeDomain }),
            ...(options.toolInterfaceStates === undefined
              ? {}
              : { toolInterfaceStates: options.toolInterfaceStates }),
          })
      );
    }
    return Effect.gen(function* () {
      const journal = yield* openJournal(store, environment);
      const quorumNode = yield* openSessionQuorumNode(journal, options);
      return new LionRuntimeSession({
        ...stripUndefinedProps({
          authToken: options.authToken,
          compactEvery: options.compactEvery,
          enableEpochListChanged: options.enableEpochListChanged,
          groupCommitMs: options.groupCommitMs,
          initialToolState: options.initialToolState,
          limits: options.limits,
          objectStoreJournal: options.objectStoreJournal,
          operatorToken: options.operatorToken,
          permissions: options.permissions,
          quorum: options.quorum,
          quorumNode,
          scopeDomain: options.scopeDomain,
          spillThreshold: options.spillThreshold,
          toolInterfaceStates: options.toolInterfaceStates,
        }),
        environment,
        journal,
      });
    });
  }

  get enableEpochListChanged(): boolean {
    return this.toolController.enableEpochListChanged;
  }

  get toolInterfaceStates():
    | Readonly<Record<string, readonly string[]>>
    | undefined {
    return this.toolController.toolInterfaceStates;
  }

  getActiveTools(): readonly McpToolDefinition[] {
    return this.toolController.getActiveTools();
  }

  getToolInterfaceEpochState() {
    return this.toolController.getEpochState();
  }

  beginToolCallEpoch(): void {
    this.toolController.beginToolCallEpoch();
  }

  finishToolCallEpoch(): void {
    this.toolController.finishToolCallEpoch();
  }

  stageToolListReshape(targetState: string) {
    return this.toolController.stageToolListReshape(targetState);
  }

  approveToolListReshape() {
    return this.toolController.approveToolListReshape();
  }

  commitToolListReshape() {
    return this.toolController.commitToolListReshape();
  }

  resolveJournal(branchName?: string): JournaledDatabase | undefined {
    return branchName === undefined
      ? this.journal
      : this.branches.get(branchName)?.journal;
  }

  resolveReadable(
    branchName?: string
  ): JournaledDatabase | ReadReplica | undefined {
    return branchName === undefined
      ? (this.replica ?? this.journal)
      : this.branches.get(branchName)?.journal;
  }

  check(program: unknown, applyFixes = false) {
    return checkSession(this, program, applyFixes);
  }

  evalReadOnly(
    program: unknown,
    branchName?: string,
    options?: EvalReadOnlyOptions
  ) {
    return evalReadOnlySession(this, program, branchName, options);
  }

  commit(program: unknown, options: McpCommitOptions = {}) {
    return commitSession(this, program, options);
  }

  getCommitReceipt(idempotencyKey: string, branchName?: string) {
    return getCommitReceiptSession(this, idempotencyKey, branchName);
  }

  previewActs(
    program: unknown,
    options: McpPreviewActsOptions = {}
  ): Effect.Effect<ActPreview & { readonly revision: number }, unknown> {
    return previewActsSession(this, program, options);
  }

  programSchema(options: McpProgramSchemaOptions = {}) {
    return programSchemaSession(this, options);
  }

  inspect(branchName?: string) {
    return inspectSession(this, branchName);
  }

  searchOntology(query: string, options: McpSearchOntologyOptions = {}) {
    return searchOntologySession(this, query, options);
  }

  searchContent(query: string, options: McpSearchContentOptions = {}) {
    return searchContentSession(this, query, options);
  }

  describeRelation(options: McpDescribeRelationOptions = {}) {
    return describeRelationSession(this, options);
  }

  checkAnswerable(input: string | readonly string[], branchName?: string) {
    return checkAnswerableSession(this, input, branchName);
  }

  discoverForeignKeys(options: McpDiscoverForeignKeysOptions = {}) {
    return discoverForeignKeysSession(this, options);
  }

  findJoinPath(from: string, to: string, branchName?: string) {
    return findJoinPathSession(this, from, to, branchName);
  }

  exportOssie(options: McpExportOssieOptions = {}) {
    return exportOssieSession(this, options);
  }

  importOssie(bundle: McpImportOssieBundle, branchName?: string) {
    return importOssieSession(this, bundle, branchName);
  }

  calm(
    branchName?: string
  ): Effect.Effect<CalmAnalysis & { readonly revision: number }, Error> {
    return calmSession(this, branchName);
  }

  factsSinceWritten(
    args: ParsedFactsSinceWrittenArgs
  ): Effect.Effect<FactsSinceWrittenResult, Error> {
    return factsSinceWrittenSession(this, args);
  }

  merkle(branchName?: string) {
    return merkleSession(this, branchName);
  }

  getProllyBlocks(hashes: readonly string[], branchName?: string) {
    return getProllyBlocksSession(this, hashes, branchName);
  }

  quorumStatus() {
    return quorumStatusSession(this);
  }

  quorumElect() {
    return quorumElectSession(this);
  }

  quorumReplicate() {
    return quorumReplicateSession(this);
  }

  quorumHandleVote(request: VoteRequest) {
    return quorumHandleVoteSession(this, request);
  }

  quorumHandleAppend(
    request: AppendEntriesRequest
  ): Effect.Effect<AppendEntriesResponse, unknown> {
    return quorumHandleAppendSession(this, request);
  }

  quorumHandleSnapshot(
    request: InstallSnapshotRequest
  ): Effect.Effect<InstallSnapshotResponse, unknown> {
    return quorumHandleSnapshotSession(this, request);
  }

  quorumCompact(
    upToIndex?: number
  ): Effect.Effect<QuorumCompactResult, unknown> {
    return quorumCompactSession(this, upToIndex);
  }

  diffProlly(options: McpDiffProllyOptions) {
    return diffProllySession(this, options);
  }

  syncProllyFromPeer(options: McpSyncProllyOptions) {
    return syncProllyFromPeerSession(this, options);
  }

  extractDelta(relations?: readonly string[], branchName?: string) {
    return extractDeltaSession(this, relations, branchName);
  }

  mergeDelta(delta: MonotonicDelta, branchName?: string) {
    return mergeDeltaSession(this, delta, branchName);
  }

  syncReplica() {
    return syncReplicaSession(this);
  }

  compact(gc: boolean | GcOptions = false) {
    return compactSession(this, gc);
  }

  cloneStore(prefix: string) {
    return cloneStoreSession(this, prefix);
  }

  manageBranch(args: McpBranchArgs) {
    return manageBranchSession(this, args);
  }
}

const dispatchSyncTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  switch (args.action) {
    case "extract": {
      const relations = Array.isArray(args.relations)
        ? args.relations.filter((r): r is string => typeof r === "string")
        : undefined;
      return session.extractDelta(relations, branch);
    }
    case "merge":
      return session.mergeDelta(args.delta as MonotonicDelta, branch);
    case "prolly": {
      const peerUrl = optionalString(args.peerUrl);
      return session.syncProllyFromPeer({
        ...(branch === undefined ? {} : { branch }),
        ...(peerUrl === undefined ? {} : { peerUrl }),
      });
    }
    case "pull":
      return session.syncReplica();
    default:
      return Effect.fail(
        new Error(`Unknown sync action "${String(args.action)}".`)
      );
  }
};

const dispatchSchemaTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
) => {
  const branch = optionalString(args.branch);
  const rawMode = optionalString(args.mode);
  const mode: ProgramSchemaMode | undefined =
    rawMode === "full" || rawMode === "query" || rawMode === "mutation"
      ? rawMode
      : undefined;
  const strictCalls =
    typeof args.strictCalls === "boolean" ? args.strictCalls : undefined;
  return session.programSchema({
    ...(branch === undefined ? {} : { branch }),
    ...(mode === undefined ? {} : { mode }),
    ...(strictCalls === undefined ? {} : { strictCalls }),
  });
};

const dispatchSearchTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const query = String(args.query ?? "");
  const scope = optionalString(args.scope) ?? "ontology";
  const relation = optionalString(args.relation);
  const allowSpilled =
    typeof args.allowSpilled === "boolean" ? args.allowSpilled : undefined;
  const seenRelations = Array.isArray(args.seenRelations)
    ? args.seenRelations.filter((s): s is string => typeof s === "string")
    : undefined;
  const ontologyOpts = {
    ...(branch === undefined ? {} : { branch }),
    ...(limit === undefined ? {} : { limit }),
    ...(seenRelations === undefined ? {} : { seenRelations }),
  };
  const contentOpts = {
    ...(allowSpilled === undefined ? {} : { allowSpilled }),
    ...(branch === undefined ? {} : { branch }),
    ...(limit === undefined ? {} : { limit }),
    ...(relation === undefined ? {} : { relation }),
  };
  if (scope === "content") {
    return session.searchContent(query, contentOpts);
  }
  if (scope === "all") {
    return Effect.gen(function* () {
      const ontology = yield* session.searchOntology(query, ontologyOpts);
      const content = yield* session.searchContent(query, contentOpts);
      return {
        contentHits: content.contentHits,
        hits: ontology.hits,
        query,
        revision: ontology.revision,
        scope: "all",
      };
    });
  }
  return session.searchOntology(query, ontologyOpts);
};

const dispatchDescribeTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  const relation = optionalString(args.relation);
  const cursor = typeof args.cursor === "number" ? args.cursor : undefined;
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const includeSamples =
    typeof args.includeSamples === "boolean" ? args.includeSamples : undefined;
  return session.describeRelation({
    ...(branch === undefined ? {} : { branch }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(includeSamples === undefined ? {} : { includeSamples }),
    ...(limit === undefined ? {} : { limit }),
    ...(relation === undefined ? {} : { relation }),
  });
};

const dispatchAnswerableTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
) => {
  const branch = optionalString(args.branch);
  const input = Array.isArray(args.concepts)
    ? args.concepts.filter((s): s is string => typeof s === "string")
    : String(args.question ?? "");
  return session.checkAnswerable(input, branch);
};

const dispatchEvalTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const consistency =
    args.consistency === "strong" || args.consistency === "eventual"
      ? args.consistency
      : undefined;
  const scopeDomain = optionalString(args.scopeDomain);
  return session.evalReadOnly(args.program, optionalString(args.branch), {
    ...(typeof args.allowFallback === "boolean"
      ? { allowFallback: args.allowFallback }
      : {}),
    ...(consistency === undefined ? {} : { consistency }),
    ...(args.incomplete === true ? { incomplete: true } : {}),
    ...(typeof args.maxStalenessMs === "number"
      ? { maxStalenessMs: args.maxStalenessMs }
      : {}),
    ...(typeof args.minRevision === "number"
      ? { minRevision: args.minRevision }
      : {}),
    ...(scopeDomain === undefined ? {} : { scopeDomain }),
  });
};

const dispatchCompactTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  if (args.gc !== true) {
    return session.compact(false);
  }
  const gcOpts: GcOptions = {
    ...(typeof args.dryRun === "boolean" ? { dryRun: args.dryRun } : {}),
    ...(typeof args.graceMs === "number" ? { graceMs: args.graceMs } : {}),
    ...(typeof args.orphanGraceMs === "number"
      ? { orphanGraceMs: args.orphanGraceMs }
      : {}),
  };
  return session.compact(gcOpts);
};

const dispatchCommitTool = (
  session: LionRuntimeSession,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  const branch = optionalString(args.branch);
  const expectedRevision =
    typeof args.expectedRevision === "number"
      ? args.expectedRevision
      : undefined;
  const idempotencyKey = optionalString(args.idempotencyKey);
  const meta =
    typeof args.meta === "object" && args.meta !== null
      ? (args.meta as Record<string, unknown>)
      : undefined;
  return session.commit(args.program, {
    ...(branch === undefined ? {} : { branch }),
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    ...(meta === undefined ? {} : { meta }),
  });
};

const dispatchPatchTool = (
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> => {
  if (args.outline === true) {
    const limit = typeof args.maxItems === "number" ? args.maxItems : 250;
    return Effect.succeed(buildCompactAstOutline(args.document, limit));
  }
  const req = (
    args.request !== null && typeof args.request === "object"
      ? args.request
      : {}
  ) as StructuralPatchRequest;
  return Effect.succeed(applyStructuralPatch(args.document, req));
};

const dispatchTool = (
  session: LionRuntimeSession,
  name: unknown,
  args: Record<string, unknown>
): Effect.Effect<unknown, unknown> | undefined => {
  switch (name) {
    case "lion_check":
      return session.check(args.program, args.applyFixes === true);
    case "lion_patch":
      return dispatchPatchTool(args);
    case "lion_eval":
      return dispatchEvalTool(session, args);
    case "lion_commit":
      return dispatchCommitTool(session, args);
    case "lion_schema":
      return dispatchSchemaTool(session, args);
    case "lion_inspect":
      return session.inspect(optionalString(args.branch));
    case "lion_search":
      return dispatchSearchTool(session, args);
    case "lion_describe":
      return dispatchDescribeTool(session, args);
    case "lion_answerable":
      return dispatchAnswerableTool(session, args);
    case "lion_branch": {
      const branchName = optionalString(args.name);
      const reqBase =
        typeof args.requireBaseRevision === "boolean"
          ? args.requireBaseRevision
          : undefined;
      return session.manageBranch({
        action: args.action as "fork" | "list" | "merge" | "delete",
        ...(branchName === undefined ? {} : { name: branchName }),
        ...(reqBase === undefined ? {} : { requireBaseRevision: reqBase }),
      });
    }
    case "lion_calm":
      return session.calm(optionalString(args.branch));
    case "lion_sync":
      return dispatchSyncTool(session, args);
    case "lion_compact":
      return dispatchCompactTool(session, args);
    case "lion_facts_since_written":
      return session.factsSinceWritten(parseFactsSinceWrittenArgs(args));
    default: {
      if (typeof name === "string") {
        const memEffect = dispatchMemoryMcpTool(session, name, args);
        if (memEffect !== undefined) {
          return memEffect;
        }
        if (isRexMcpToolName(name)) {
          return Effect.tryPromise(() =>
            executeRexMcpTool(name, args, process.env.REX_BLOCK)
          );
        }
      }
      return undefined;
    }
  }
};

const ALLOWED_TOOL_ARGS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  TOOL_DEFINITIONS.map((tool) => [
    tool.name as string,
    new Set(
      Object.keys(
        (tool.inputSchema.properties ?? {}) as Readonly<Record<string, unknown>>
      )
    ),
  ])
);

const handleToolCall = (
  session: LionRuntimeSession,
  id: number | string | null,
  params: Readonly<Record<string, unknown>>
): Effect.Effect<JsonRpcResponse> =>
  Effect.gen(function* () {
    const rawArgs = (params.arguments ?? {}) as Record<string, unknown>;
    const activeTools = session.getActiveTools();
    if (
      session.toolInterfaceStates !== undefined &&
      !activeTools.some((t) => t.name === params.name)
    ) {
      return {
        id,
        jsonrpc: "2.0" as const,
        result: {
          content: [
            {
              text: `PolynomialInterfaceError: Tool "${String(params.name)}" is not exposed in active MCP state "${session.getToolInterfaceEpochState().activeState ?? "default"}".`,
              type: "text",
            },
          ],
          isError: true,
        },
      };
    }
    const argError = validateToolArguments(
      ALLOWED_TOOL_ARGS,
      params.name,
      rawArgs
    );
    if (argError !== undefined) {
      return {
        id,
        jsonrpc: "2.0" as const,
        result: {
          content: [
            { text: `InvalidArgumentsError: ${argError}`, type: "text" },
          ],
          isError: true,
        },
      };
    }
    const effect = dispatchTool(session, params.name, rawArgs);
    if (effect === undefined) {
      return {
        error: {
          code: -32_601,
          message: `Unknown tool "${String(params.name)}".`,
        },
        id,
        jsonrpc: "2.0" as const,
      };
    }
    session.beginToolCallEpoch();
    const exit = yield* Effect.ensuring(
      Effect.exit(effect),
      Effect.sync(() => session.finishToolCallEpoch())
    );
    return formatToolCallExit(id, params.name, exit);
  });

/** Handles one MCP JSON-RPC 2.0 request against `session`. */
export const handleMcpRequest = (
  session: LionRuntimeSession,
  request: JsonRpcRequest
): Effect.Effect<JsonRpcResponse | undefined> => {
  const id = request.id ?? null;
  switch (request.method) {
    case "notifications/initialized":
      return Effect.succeed(undefined);
    case "initialize":
      return Effect.succeed({
        id,
        jsonrpc: "2.0",
        result: {
          capabilities: {
            resources: {},
            tools: session.enableEpochListChanged ? { listChanged: true } : {},
          },
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: { name: "lion-mcp", version: cliPackageJson.version },
        },
      });
    case "ping":
      return Effect.succeed({ id, jsonrpc: "2.0", result: {} });
    case "resources/list":
      return Effect.succeed({
        id,
        jsonrpc: "2.0",
        result: {
          resources: listMcpUiResources(session.database, session.scopeDomain),
        },
      });
    case "resources/read": {
      const uri = optionalString(request.params?.uri) ?? "";
      const readRes = readMcpUiResource(
        session.database,
        uri,
        session.scopeDomain
      );
      if ("error" in readRes) {
        return Effect.succeed({
          error: {
            code: -32_602,
            message: `${readRes.error} (expected ui:// resource)`,
          },
          id,
          jsonrpc: "2.0",
        });
      }
      return Effect.succeed({ id, jsonrpc: "2.0", result: readRes });
    }
    case "tools/list":
      return Effect.succeed({
        id,
        jsonrpc: "2.0",
        result: { tools: session.getActiveTools() },
      });
    case "tools/call":
      return handleToolCall(session, id, request.params ?? {});
    default:
      return Effect.succeed({
        error: {
          code: -32_601,
          message: `Method not found: ${request.method}`,
        },
        id,
        jsonrpc: "2.0",
      });
  }
};

/** Runs the Lion MCP server over stdin/stdout newline-delimited JSON-RPC. */
export const serveMcpStdio = (
  options: LionMcpOptions = {}
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    const session = yield* LionRuntimeSession.create(options);
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          const rl = createInterface({
            input: process.stdin,
            terminal: false,
          });
          let stdioQueue = Promise.resolve();
          rl.on("line", (line) => {
            const trimmed = line.trim();
            if (trimmed.length === 0) {
              return;
            }
            stdioQueue = stdioQueue.then(() =>
              dispatchStdioLine(
                (req) => handleMcpRequest(session, req),
                trimmed
              )
            );
          });
          rl.on("close", () => {
            stdioQueue.finally(() => resolve());
          });
        })
    );
  });
