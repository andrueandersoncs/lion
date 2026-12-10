/**
 * Unified Lion Project Database & Live Workspace MCP Brain. Unifies Lion's internal models under collision-free namespaces (`hist/*`, `res/*`, `pol/*`, `doc/*`, `code/*`, `imp/*`, `work/*`, `eval/*`) while preserving `session_*` working-memory relations and legacy summary views. Guarantees: lossless history/research/policy/docs/spec/reach loading, git-tree-SHA keyed WAL refresh (`refreshRepoBrain`), cross-domain `work/preflight` & `work/stale_observation` Datalog queries, role-scoped `DatabasePermissions.writableRelations` ACLs, and read-only `imp/note`.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  exportOssieBundle,
  handleMcpRequest,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  LionRuntimeSession,
  OSSIE_EXPORT_FILES,
  type OssieBundle,
} from "@lionlang/cli/runtime";
import { SqliteObjectStore } from "@lionlang/cli/storage";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { DatabasePermissions } from "@lionlang/core/evaluation/sandbox";
import {
  isObjectStoreFenceError,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { watchQuery } from "@lionlang/core/logic/watch";
import { Effect, Result } from "effect";
import { cleanGitEnv } from "./git-env.ts";
import { load } from "./lion.ts";
import {
  computeWriteLockWaitMs,
  decideWriteLockAction,
  SHARED_QUEUE_WRITE_LOCK_MAX_WAIT_MS,
  SHARED_QUEUE_WRITE_LOCK_STALE_MS,
} from "./merge-queue-lock-kernel.ts";
import {
  collectRepoFacts,
  factsToLionAtoms,
  loadPolicyProgram,
} from "./policy.ts";
import { shouldCollectQueryStats } from "./profiler-autofix-kernel.ts";
import {
  assertSafeProjectDbWritePath,
  collectMissingAtomRelations,
  collectReachedTestsForPaths,
  collectUnifiedCodeAtoms,
  collectUnifiedDocsAtoms,
  collectUnifiedHistoryAtoms,
  collectUnifiedImprovementAtoms,
  collectUnifiedPolicyAtoms,
  collectUnifiedResearchAtoms,
  computeProjectSchemaDigest,
  computeProjectTreeKey,
  formatProjectPrimeHuman,
  hashRepoFile,
  PROJECT_DB_SCHEMA_VERSION,
  resolveSharedProjectDbPath,
} from "./project-db-collectors.ts";
import {
  formatQueryStatsDiagnostics,
  type QueryStatsDiagnostic,
  runQueryWithOptionalStats,
} from "./query-stats-diagnostics.ts";
import {
  canRoleRefreshDerivedFacts,
  clampCompactEvery,
  clampSpillThreshold,
  normalizeTemporalTxCutoff,
} from "./reactive-journal-kernel.ts";
import {
  queryProjectDbFuzzyPreflight,
  type RepoHybridAnnOptions,
  type RepoHybridAnnResult,
  searchProjectDbViaHybridAnn,
} from "./repo-search-ann.ts";
import { CORE, REPOSITORY } from "./sources.ts";
import { exportAndVerifyProjectOssie } from "./typed-ingest-collectors.ts";
import {
  filterCompatibleFactAtoms,
  stripDeclaredAndIncompatibleForms,
} from "./wal-schema-evolution.ts";
import {
  type PromptMemoryGuardrailItem,
  selectPromptGuardrailsForTask,
} from "./worker-memory-loop.ts";

export {
  detectSchemaArityMismatches,
  filterCompatibleFactAtoms,
  type SchemaArityMismatch,
  stripDeclaredAndIncompatibleForms,
} from "./wal-schema-evolution.ts";

export interface RepoBrainOptions {
  readonly compactEvery?: number;
  readonly fast?: boolean;
  readonly hashPaths?: readonly string[];
  readonly includeDocs?: boolean;
  readonly includeHistory?: boolean;
  readonly includeImprovement?: boolean;
  readonly includeMessageRules?: boolean;
  readonly includePolicyFacts?: boolean;
  readonly includeReach?: boolean;
  readonly includeResearch?: boolean;
  readonly mcpOptions?: LionMcpOptions;
  readonly readOnly?: boolean;
  readonly repoRoot?: string;
  readonly role?: ProjectDbRole;
  readonly skipRefreshIfInitialized?: boolean;
  readonly spillThreshold?: number;
}

export interface PreflightFinding {
  readonly detail: string;
  readonly kind: string;
  readonly path: string;
  readonly ref: string;
}

export interface StaleObservation {
  readonly agentId: string;
  readonly currentHash: string;
  readonly observedHash: string;
  readonly path: string;
}

export interface ProjectPrimeCliOptions {
  readonly ephemeral?: boolean | undefined;
  readonly fast: boolean;
  readonly files: readonly string[];
  readonly help: boolean;
  readonly json: boolean;
  readonly ossieDir?: string | undefined;
  readonly slowThresholdMs?: number | undefined;
  readonly stats?: boolean | undefined;
  readonly storePath?: string | undefined;
  readonly unknownFlags: readonly string[];
}

export interface SchemaFormReconcilePlan {
  readonly toAdd: readonly string[];
  readonly toRetract: readonly string[];
}

export interface SchemaFormReconcileReport {
  readonly added: number;
  readonly deferred: number;
  readonly retracted: number;
}

export type ProjectDbRole = "admin" | "conductor" | "evaluator" | "worker";

export const SESSION_MEMORY_PROGRAM: readonly unknown[] = [
  "begin",
  [
    "relation",
    "session_task",
    ["id", "title", "status"],
    {
      certified: true,
      description:
        "Tracked engineering task in the current AI coding session with status pending, in_progress, or done",
      key: ["id"],
      synonyms: ["todo", "work_item", "task", "step"],
    },
  ],
  [
    "relation",
    "session_verification",
    ["task_id", "proof"],
    {
      certified: true,
      description:
        "Concrete verification evidence (command output, test run, or recording) backing a session task",
      references: { task_id: ["session_task", "id"] },
      synonyms: ["evidence", "test_proof", "verification"],
    },
  ],
  [
    "relation",
    "session_constraint",
    ["id", "rule_text", "source"],
    {
      certified: true,
      description:
        "Active repository or user constraint that must be preserved during the session",
      key: ["id"],
      synonyms: ["constraint", "requirement", "guardrail"],
    },
  ],
  [
    "relation",
    "session_decision",
    ["id", "topic", "choice"],
    {
      certified: true,
      description:
        "Design or implementation choice recorded during the coding session",
      key: ["id"],
      synonyms: ["choice", "adr", "design_decision"],
    },
  ],
  [
    "relation",
    "supersedes",
    ["newer_id", "older_id"],
    {
      certified: true,
      description:
        "Records that a newer session decision supersedes an earlier decision",
      references: {
        newer_id: ["session_decision", "id"],
        older_id: ["session_decision", "id"],
      },
      synonyms: ["replaces", "overrides"],
    },
  ],
  [
    "relation",
    "active_decision",
    ["id", "topic", "choice"],
    {
      certified: true,
      description:
        "Session decisions currently in force (not superseded by any newer decision)",
      references: { id: ["session_decision", "id"] },
      synonyms: ["current_decision"],
    },
  ],
  [
    "rule",
    ["active_decision", "?id", "?topic", "?choice"],
    ["session_decision", "?id", "?topic", "?choice"],
    ["not", ["supersedes", "?_", "?id"]],
  ],
  [
    "relation",
    "contradicts",
    ["id_a", "id_b", "reason"],
    {
      certified: true,
      description:
        "Records a conflict between two session decisions until one is superseded",
      references: {
        id_a: ["session_decision", "id"],
        id_b: ["session_decision", "id"],
      },
      synonyms: ["conflicts_with", "inconsistent_with"],
    },
  ],
  [
    "relation",
    "unresolved_contradiction",
    ["id_a", "id_b", "reason"],
    {
      certified: true,
      description:
        "Contradiction between two session decisions that are both still active",
      references: {
        id_a: ["session_decision", "id"],
        id_b: ["session_decision", "id"],
      },
      synonyms: ["active_conflict", "open_contradiction"],
    },
  ],
  [
    "rule",
    ["unresolved_contradiction", "?a", "?b", "?reason"],
    ["contradicts", "?a", "?b", "?reason"],
    ["active_decision", "?a", "?_", "?_"],
    ["active_decision", "?b", "?_", "?_"],
  ],
  [
    "invariant",
    [
      "and",
      ["session_task", "?id", "?_", "done"],
      ["not", ["session_verification", "?id", "?_"]],
    ],
    { assert: "none" },
  ],
];

const LEGACY_SUMMARY_SCHEMA: readonly unknown[] = [
  [
    "relation",
    "history_decision",
    ["id", "title", "area", "chose"],
    {
      certified: true,
      description:
        "Legacy summary projection of history/notes/*.json (see lossless hist/decision)",
      key: ["id"],
      synonyms: ["adr", "design_record", "project_decision"],
    },
  ],
  [
    "relation",
    "history_release",
    ["id", "pkg", "version"],
    {
      certified: true,
      description: "Published package version from history/releases/*.json",
      synonyms: ["release", "shipped_version"],
    },
  ],
  [
    "relation",
    "research_source",
    ["id", "title", "publisher", "kind"],
    {
      certified: true,
      description: "Legacy projection of res/source from research/steps/*.json",
      key: ["id"],
      synonyms: ["paper", "citation", "reference_doc"],
    },
  ],
  [
    "relation",
    "research_assumption",
    ["id", "statement"],
    {
      certified: true,
      description: "Legacy projection of res/assumption",
      key: ["id"],
      synonyms: ["hypothesis", "research_invariant"],
    },
  ],
  [
    "relation",
    "research_lead",
    ["id", "statement"],
    {
      certified: true,
      description: "Legacy projection of res/lead",
      key: ["id"],
      synonyms: ["investigation", "research_thread"],
    },
  ],
];

const WORKER_WRITABLE_RELATIONS: readonly string[] = [
  "session_task",
  "session_verification",
  "session_constraint",
  "session_decision",
  "supersedes",
  "contradicts",
  "work/task",
  "work/task_provenance",
  "work/feature_wiring",
  "work/blocks",
  "work/lease",
  "work/scope_lock",
  "work/observation",
  "work/friction_event",
  "work/merge_item",
  "work/merge_rejection",
  "work/milestone",
  "work/child_approval_request",
  "board/channel",
  "board/presence",
  "board/message",
  "board/mention",
  "board/ack",
  "board/resolved",
  "board/claim",
  "board/supersedes",
  "board/contradicts",
  "work/expedite_streak",
];

const CONDUCTOR_WRITABLE_RELATIONS: readonly string[] = [
  ...WORKER_WRITABLE_RELATIONS,
  "work/clock",
  "work/verification_gate",
  "work/metric_sample",
  "work/brief",
  "work/child_approval_decision",
  "work/qa_gate",
  "work/qa_review",
  "work/user_principle",
  "work/intent_signal",
  "work/goal",
  "work/metric_sample",
  "work/goal_feedback",
  "work/qa_artifact",
  "work/task_expedite",
  "code/snapshot",
  "code/file_hash",
];

const EVALUATOR_WRITABLE_RELATIONS: readonly string[] = [
  "eval/run",
  "work/telemetry",
  "work/friction_event",
  "work/verification_gate",
  "work/metric_sample",
];

const SQLITE_BUSY_RE = /SQLITE_BUSY|database is locked/i;

const PRIME_USAGE =
  "Usage: bun run project:prime [options]\n\nOptions:\n  --files <p1,p2,...>  Target repo paths to run work/preflight against\n  --fast               Fast path for XS/trivial tasks (skips full policy/reach scan)\n  --ephemeral          Use an isolated in-memory store instead of the shared SQLite WAL\n  --json               Emit structured JSON briefing\n  --stats              Collect opt-in query(..., { stats: true }) slow-query diagnostics\n  --slow-ms <ms>       Slow-query threshold in milliseconds (default: 25, requires --stats)\n  --store <path>       Override persistent SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n  --help               Show this help message\n";

export const SCHEMA_FORM_MANIFEST_RELATION: string = "meta/schema_form";

export const projectDbPermissionsForRole = (
  role: ProjectDbRole
): DatabasePermissions => {
  if (role === "worker") {
    return {
      declareRelations: false,
      declareSchemas: false,
      mutateInvariants: false,
      mutateRules: false,
      persistDefinitions: false,
      writableRelations: WORKER_WRITABLE_RELATIONS,
    };
  }
  if (role === "conductor") {
    return {
      declareRelations: false,
      declareSchemas: false,
      mutateInvariants: false,
      mutateRules: false,
      persistDefinitions: false,
      writableRelations: CONDUCTOR_WRITABLE_RELATIONS,
    };
  }
  if (role === "evaluator") {
    return {
      declareRelations: false,
      declareSchemas: false,
      mutateInvariants: false,
      mutateRules: false,
      persistDefinitions: false,
      writableRelations: EVALUATOR_WRITABLE_RELATIONS,
    };
  }
  return {};
};

export const isTransientWalFenceError = (err: unknown): boolean =>
  isObjectStoreFenceError(err) ||
  SQLITE_BUSY_RE.test(err instanceof Error ? err.message : String(err));

const q = (s: string): readonly ["quote", string] => ["quote", s];

const loadJsonIfPresent = (filePath: string): unknown | undefined =>
  existsSync(filePath)
    ? (JSON.parse(readFileSync(filePath, "utf8")) as unknown)
    : undefined;

const collectDerivedFactAtoms = (
  repoRoot: string,
  options: RepoBrainOptions,
  treeKey: string
): Effect.Effect<readonly unknown[], unknown> =>
  Effect.gen(function* () {
    const atoms = [
      [
        "code/snapshot",
        q("head"),
        q(treeKey),
        PROJECT_DB_SCHEMA_VERSION,
        Date.now(),
      ],
    ] as unknown[];
    if (options.includePolicyFacts !== false && options.fast !== true) {
      const lion = yield* load(join(repoRoot, CORE));
      atoms.push(...factsToLionAtoms(collectRepoFacts(repoRoot, lion)));
    }
    if (options.includeHistory !== false) {
      atoms.push(...collectUnifiedHistoryAtoms(repoRoot));
    }
    if (options.includeResearch !== false) {
      atoms.push(...collectUnifiedResearchAtoms(repoRoot));
    }
    atoms.push(...collectUnifiedPolicyAtoms(repoRoot));
    if (options.includeDocs !== false) {
      atoms.push(...collectUnifiedDocsAtoms(repoRoot));
    }
    atoms.push(
      ...collectUnifiedCodeAtoms(repoRoot, {
        ...(options.hashPaths === undefined
          ? {}
          : { hashPaths: options.hashPaths }),
        includeReach: options.includeReach !== false && options.fast !== true,
      })
    );
    if (options.includeImprovement !== false) {
      atoms.push(...collectUnifiedImprovementAtoms(repoRoot));
    }
    return atoms;
  });

const buildSchemaForms = (
  repoRoot: string,
  options: RepoBrainOptions
): unknown[] => {
  const policyRoot =
    existsSync(join(repoRoot, "policy/repo-invariants.json")) ||
    existsSync(join(repoRoot, "policy/rules.json"))
      ? repoRoot
      : REPOSITORY;
  const forms = [
    loadPolicyProgram(policyRoot),
    SESSION_MEMORY_PROGRAM,
    ...LEGACY_SUMMARY_SCHEMA,
  ];
  const boardOntology =
    loadJsonIfPresent(
      join(repoRoot, "packages/agent/src/board-ontology.json")
    ) ??
    loadJsonIfPresent(
      join(REPOSITORY, "packages/agent/src/board-ontology.json")
    );
  if (boardOntology !== undefined) {
    forms.push(boardOntology);
  }
  const workQueueOntology =
    loadJsonIfPresent(join(repoRoot, "policy/work-queue.json")) ??
    loadJsonIfPresent(join(REPOSITORY, "policy/work-queue.json"));
  if (workQueueOntology !== undefined) {
    forms.push(workQueueOntology);
  }
  const projectDbOntology =
    loadJsonIfPresent(join(repoRoot, "policy/project-db.json")) ??
    loadJsonIfPresent(join(REPOSITORY, "policy/project-db.json"));
  if (projectDbOntology !== undefined) {
    forms.push(projectDbOntology);
  }
  if (options.includeMessageRules !== false) {
    const msgRules =
      loadJsonIfPresent(
        join(repoRoot, "packages/metrics/src/message-rules.json")
      ) ??
      loadJsonIfPresent(
        join(REPOSITORY, "packages/metrics/src/message-rules.json")
      );
    if (msgRules !== undefined) {
      forms.push(msgRules);
    }
  }
  return forms;
};

export const collectDeclaredPolicyRelations = (
  node: unknown,
  out: Set<string> = new Set()
): readonly string[] => {
  if (!Array.isArray(node) || node.length === 0) {
    return [...out];
  }
  if (node[0] === "relation" && typeof node[1] === "string") {
    out.add(node[1]);
    return [...out];
  }
  if (node[0] === "begin") {
    for (let i = 1; i < node.length; i += 1) {
      collectDeclaredPolicyRelations(node[i], out);
    }
  }
  return [...out];
};

const checkSeedResponse = (
  res: JsonRpcResponse | undefined
): Effect.Effect<void, Error> => {
  if (res?.error) {
    return Effect.fail(
      new Error(`Failed to seed repo brain: ${res.error.message}`)
    );
  }
  const result = res?.result as
    | { readonly isError?: boolean; readonly content?: { text?: string }[] }
    | undefined;
  if (result?.isError) {
    return Effect.fail(
      new Error(
        `Failed to commit repo brain seed: ${((result.content ?? [])[0])?.text ?? "unknown error"}`
      )
    );
  }
  return Effect.void;
};

const readStoredSnapshot = (
  session: LionRuntimeSession
): Effect.Effect<
  | {
      readonly schemaDigest: string;
      readonly schemaVersion: number;
      readonly treeSha: string;
    }
  | undefined,
  never
> =>
  Effect.gen(function* () {
    if (!session.database.relations.has("code/snapshot")) {
      return undefined;
    }
    const res = yield* session
      .evalReadOnly([
        "query",
        ["code/snapshot", q("head"), "?tree_sha", "?schema_version", "?_"],
      ])
      .pipe(Effect.orElseSucceed(() => undefined));
    const rows = (res?.value ?? []) as readonly Record<string, unknown>[];
    const row = rows[0];
    if (row === undefined) {
      return undefined;
    }
    const digestRes = yield* session
      .evalReadOnly([
        "query",
        ["code/snapshot", q("schema_digest"), "?digest", "?_", "?_"],
      ])
      .pipe(Effect.orElseSucceed(() => undefined));
    const digestRows = (digestRes?.value ?? []) as readonly Record<
      string,
      unknown
    >[];
    return {
      schemaDigest: String(digestRows[0]?.digest ?? ""),
      schemaVersion: Number(row.schema_version ?? 0),
      treeSha: String(row.tree_sha ?? ""),
    };
  });

const collectDeclaredRelationNames = (
  form: unknown,
  out: Set<string>
): void => {
  if (!Array.isArray(form) || form.length === 0) {
    return;
  }
  if (form[0] === "begin") {
    for (let i = 1; i < form.length; i += 1) {
      collectDeclaredRelationNames(form[i], out);
    }
    return;
  }
  if (form[0] === "relation" && typeof form[1] === "string") {
    out.add(form[1]);
  }
};

export const hasMissingSchemaRelations = (
  existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>,
  schemaForms: readonly unknown[]
): boolean => {
  const declared = new Set<string>();
  for (const form of schemaForms) {
    collectDeclaredRelationNames(form, declared);
  }
  for (const name of declared) {
    if (!existingRelations.has(name)) {
      return true;
    }
  }
  return false;
};

/** Recursively removes already-declared (relation <name> ...) forms and any rule, invariant, or fact atom whose arity conflicts with existingRelations while preserving new relations and compatible rules/facts so schema evolution never crashes persistent WAL DBs. */
export const stripDeclaredRelations = (
  existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>,
  form: unknown
): unknown | undefined =>
  stripDeclaredAndIncompatibleForms(existingRelations, form);

/** Filters schemaForms against existingRelations so refreshRepoBrain commits only new relation declarations plus updated rules/facts without re-declaring existing relations. */
export const filterNewSchemaForms = (
  existingRelations: ReadonlyMap<string, unknown> | ReadonlySet<string>,
  schemaForms: readonly unknown[]
): unknown[] => {
  const out = [] as unknown[];
  for (const form of schemaForms) {
    const filtered = stripDeclaredRelations(existingRelations, form);
    if (filtered !== undefined) {
      out.push(filtered);
    }
  }
  return out;
};

export const refreshRepoBrain = (
  session: LionRuntimeSession,
  repoRoot: string = REPOSITORY,
  options: RepoBrainOptions = {}
): Effect.Effect<
  { readonly refreshed: boolean; readonly treeKey: string },
  unknown
> =>
  Effect.gen(function* () {
    const treeKey = computeProjectTreeKey(repoRoot);
    const schemaDigest = computeProjectSchemaDigest(repoRoot);
    const stored = yield* readStoredSnapshot(session);
    const schemaForms = buildSchemaForms(repoRoot, options);
    const missingSchema = hasMissingSchemaRelations(
      session.database.relations,
      schemaForms
    );
    const isFresh =
      !missingSchema &&
      stored !== undefined &&
      stored.treeSha === treeKey &&
      stored.schemaVersion === PROJECT_DB_SCHEMA_VERSION &&
      stored.schemaDigest === schemaDigest;
    if (isFresh) {
      return { refreshed: false, treeKey };
    }
    const atoms = [
      ...(yield* collectDerivedFactAtoms(repoRoot, options, treeKey)),
      [
        "code/snapshot",
        q("schema_digest"),
        q(schemaDigest),
        PROJECT_DB_SCHEMA_VERSION,
        Date.now(),
      ],
    ] as unknown[];
    const existingClockMs = yield* Effect.gen(function* () {
      if (!session.database.relations.has("work/clock")) {
        return 0;
      }
      const cRes = yield* session
        .evalReadOnly(["query", ["work/clock", q("now"), "?now"]])
        .pipe(Effect.orElseSucceed(() => undefined));
      const cRows = (cRes?.value ?? []) as readonly Record<string, unknown>[];
      return Number(cRows[0]?.now ?? 0);
    });
    if (existingClockMs > 0) {
      atoms.push(["work/clock", q("now"), existingClockMs]);
    }
    const compatibleAtoms = filterCompatibleFactAtoms(
      session.database.relations,
      atoms
    );
    const declaredRelations = new Set<string>(
      session.database.relations.keys()
    );
    const missingRelations = collectMissingAtomRelations(
      compatibleAtoms,
      declaredRelations
    );
    const needsSchema =
      missingSchema ||
      !session.database.relations.has("hist/decision") ||
      stored?.schemaVersion !== PROJECT_DB_SCHEMA_VERSION ||
      stored?.schemaDigest !== schemaDigest ||
      missingRelations.length > 0;
    const forms = needsSchema
      ? filterNewSchemaForms(session.database.relations, schemaForms)
      : [];
    if (compatibleAtoms.length > 0) {
      forms.push(["fact", ...compatibleAtoms]);
    }
    const program = ["begin", ...forms];
    const res = yield* handleMcpRequest(session, {
      id: needsSchema ? "seed" : "refresh",
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: { program }, name: "lion_commit" },
    });
    yield* checkSeedResponse(res);
    return { refreshed: true, treeKey };
  });

const openReadOnlyRepoBrain = (
  repoRoot: string,
  options: RepoBrainOptions
): Effect.Effect<LionRuntimeSession, unknown> =>
  Effect.gen(function* () {
    const envOpToken = process.env.LION_MCP_OPERATOR_TOKEN;
    const baseMcpOpts = options.mcpOptions ?? {};
    const session = yield* LionRuntimeSession.create({
      ...baseMcpOpts,
      ...(baseMcpOpts.operatorToken === undefined &&
      envOpToken !== undefined &&
      envOpToken.length > 0
        ? { operatorToken: envOpToken }
        : {}),
      replica: true,
    });
    const schemaForms = buildSchemaForms(repoRoot, options);
    if (hasMissingSchemaRelations(session.database.relations, schemaForms)) {
      const missingForms = filterNewSchemaForms(
        session.database.relations,
        schemaForms
      );
      if (missingForms.length > 0) {
        const schemaProgram = ["begin", ...missingForms];
        yield* run(schemaProgram, session.environment, {
          database: session.database,
        });
      }
    }
    return session;
  });

export const openRepoBrain = (
  options: RepoBrainOptions = {}
): Effect.Effect<LionRuntimeSession, unknown> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  if (options.readOnly === true) {
    return openReadOnlyRepoBrain(repoRoot, options);
  }
  return Effect.gen(function* () {
    const maxAttempts = 6;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const envOpToken = process.env.LION_MCP_OPERATOR_TOKEN;
      const baseMcpOpts = options.mcpOptions ?? {};
      const rolePerms =
        baseMcpOpts.permissions === undefined && options.role !== undefined
          ? projectDbPermissionsForRole(options.role)
          : undefined;
      const session = yield* LionRuntimeSession.create({
        ...baseMcpOpts,
        ...(rolePerms === undefined ? {} : { permissions: rolePerms }),
        ...(options.compactEvery === undefined
          ? {}
          : { compactEvery: clampCompactEvery(false, options.compactEvery) }),
        ...(options.spillThreshold === undefined
          ? {}
          : {
              spillThreshold: clampSpillThreshold(
                false,
                options.spillThreshold
              ),
            }),
        ...(baseMcpOpts.operatorToken === undefined &&
        envOpToken !== undefined &&
        envOpToken.length > 0
          ? { operatorToken: envOpToken }
          : {}),
      });
      if (
        options.role !== undefined &&
        !canRoleRefreshDerivedFacts(options.role)
      ) {
        return session;
      }
      if (options.skipRefreshIfInitialized === true) {
        const schemaForms = buildSchemaForms(repoRoot, options);
        if (
          !hasMissingSchemaRelations(session.database.relations, schemaForms)
        ) {
          yield* reconcileSchemaRuleForms(
            session,
            buildSchemaForms(repoRoot, options)
          );
          return session;
        }
        const missingForms = filterNewSchemaForms(
          session.database.relations,
          schemaForms
        );
        if (missingForms.length === 0) {
          yield* reconcileSchemaRuleForms(
            session,
            buildSchemaForms(repoRoot, options)
          );
          return session;
        }
        const migrateOutcome = yield* Effect.result(
          session.commit(["begin", ...missingForms])
        );
        if (Result.isSuccess(migrateOutcome)) {
          yield* reconcileSchemaRuleForms(
            session,
            buildSchemaForms(repoRoot, options)
          );
          return session;
        }
        const migJournal = options.mcpOptions?.objectStoreJournal;
        if (
          attempt + 1 < maxAttempts &&
          migJournal !== undefined &&
          isTransientWalFenceError(migrateOutcome.failure)
        ) {
          yield* Effect.promise(
            () => new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
          );
          yield* migJournal.claimWriter();
          continue;
        }
        return yield* Effect.fail(migrateOutcome.failure);
      }
      const outcome = yield* Effect.result(
        refreshRepoBrain(session, repoRoot, options)
      );
      if (Result.isSuccess(outcome)) {
        yield* reconcileSchemaRuleForms(
          session,
          buildSchemaForms(repoRoot, options)
        );
        return session;
      }
      const journal = options.mcpOptions?.objectStoreJournal;
      if (
        attempt + 1 < maxAttempts &&
        journal !== undefined &&
        isTransientWalFenceError(outcome.failure)
      ) {
        yield* Effect.promise(
          () => new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
        );
        yield* journal.claimWriter();
        continue;
      }
      return yield* Effect.fail(outcome.failure);
    }
    return yield* Effect.fail(
      new Error("Exceeded shared-WAL retry attempts while opening repo brain")
    );
  });
};

export const queryWorkPreflight = (
  session: LionRuntimeSession,
  paths: readonly string[],
  repoRoot: string = REPOSITORY
): Effect.Effect<readonly PreflightFinding[], unknown> =>
  Effect.gen(function* () {
    const findings = [] as PreflightFinding[];
    const seen = new Set<string>();
    const addFinding = (f: PreflightFinding) => {
      const key = `${f.path}\u0000${f.kind}\u0000${f.ref}`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push(f);
      }
    };
    for (const path of paths) {
      const res = yield* session.evalReadOnly([
        "query",
        ["work/preflight", q(path), "?kind", "?ref", "?detail"],
      ]);
      const rows = (res.value ?? []) as readonly Record<string, unknown>[];
      for (const row of rows) {
        addFinding({
          detail: String(row.detail ?? ""),
          kind: String(row.kind ?? ""),
          path,
          ref: String(row.ref ?? ""),
        });
      }
    }
    for (const edge of collectReachedTestsForPaths(repoRoot, paths)) {
      addFinding({
        detail: `Run via bunx vitest run ${edge.test}`,
        kind: "reached_test",
        path: edge.path,
        ref: edge.test,
      });
    }
    for (const path of paths) {
      const hasExactFriction = findings.some(
        (f) => f.path === path && f.kind === "friction_trap"
      );
      if (!hasExactFriction) {
        const fuzzyHits = yield* queryProjectDbFuzzyPreflight(session, path, 2);
        for (const fh of fuzzyHits) {
          addFinding({ detail: fh.detail, kind: fh.kind, path, ref: fh.ref });
        }
      }
    }
    return findings.sort(
      (a, b) =>
        a.path.localeCompare(b.path) ||
        a.kind.localeCompare(b.kind) ||
        a.ref.localeCompare(b.ref)
    );
  });

export const queryFuzzyPreflight = (
  session: LionRuntimeSession,
  queryText: string,
  limit = 2
): Effect.Effect<readonly PreflightFinding[], unknown> =>
  queryProjectDbFuzzyPreflight(session, queryText, limit);

export const searchProjectDbHybridAnn = (
  session: LionRuntimeSession,
  queryText: string,
  options: RepoHybridAnnOptions = {}
): Effect.Effect<RepoHybridAnnResult, unknown> =>
  searchProjectDbViaHybridAnn(session, queryText, options);

export const recordFileObservation = (
  session: LionRuntimeSession,
  agentId: string,
  relPath: string,
  repoRoot: string = REPOSITORY,
  epoch: unknown = 1
): Effect.Effect<string, unknown> =>
  Effect.gen(function* () {
    const hash = hashRepoFile(repoRoot, relPath);
    yield* session.commit([
      "fact",
      ["code/file_hash", q(relPath), q(hash)],
      ["work/observation", q(agentId), q(relPath), q(hash), epoch],
    ]);
    return hash;
  });

export const queryStaleObservations = (
  session: LionRuntimeSession,
  repoRoot: string = REPOSITORY
): Effect.Effect<readonly StaleObservation[], unknown> =>
  Effect.gen(function* () {
    const obsRes = yield* session.evalReadOnly([
      "query",
      ["work/observation", "?agent", "?path", "?obs", "?_"],
    ]);
    const obsRows = (obsRes.value ?? []) as readonly Record<string, unknown>[];
    const uniquePaths = [
      ...new Set(obsRows.map((r) => String(r.path ?? "")).filter(Boolean)),
    ];
    if (uniquePaths.length > 0 && session.mode === "writer") {
      const updates = uniquePaths.map((p) => [
        "code/file_hash",
        q(p),
        q(hashRepoFile(repoRoot, p)),
      ]);
      yield* session.commit(["fact", ...updates]);
    }
    const staleRes = yield* session.evalReadOnly([
      "query",
      [
        "work/stale_observation",
        "?agent",
        "?path",
        "?observed_hash",
        "?current_hash",
      ],
    ]);
    const staleRows = (staleRes.value ?? []) as readonly Record<
      string,
      unknown
    >[];
    return staleRows.map((row) => ({
      agentId: String(row.agent ?? ""),
      currentHash: String(row.current_hash ?? ""),
      observedHash: String(row.observed_hash ?? ""),
      path: String(row.path ?? ""),
    }));
  });

export const callRepoTool = (
  session: LionRuntimeSession,
  name: string,
  args: Record<string, unknown> = {}
): Effect.Effect<JsonRpcResponse | undefined> =>
  handleMcpRequest(session, {
    id: `call-${name}`,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { arguments: args, name },
  } as JsonRpcRequest);

export const exportRepoOssie = (
  session: LionRuntimeSession,
  outputDir?: string
): OssieBundle => {
  const bundle = exportOssieBundle(session.database, {
    includeInferredFks: true,
    modelName: "Lion Unified Project Database & Agent Ontology",
  });
  if (outputDir !== undefined) {
    mkdirSync(outputDir, { recursive: true });
    for (const file of OSSIE_EXPORT_FILES) {
      writeFileSync(join(outputDir, file), bundle[file], "utf8");
    }
  }
  return bundle;
};

const detectDirtyRepoFiles = (repoRoot: string): string[] => {
  const res = spawnSync("git", ["status", "--porcelain"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    return [];
  }
  return res.stdout
    .split("\n")
    .map((line) => line.slice(3).trim())
    .filter((p) => p.length > 0);
};

export const runProjectPrimeCli = async (
  args: ProjectPrimeCliOptions
): Promise<void> => {
  if (args.unknownFlags.length > 0) {
    console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
    console.error(PRIME_USAGE);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(PRIME_USAGE);
    return;
  }
  return await Effect.runPromise(
    Effect.gen(function* () {
      let sqliteStore: SqliteObjectStore | undefined;
      let writeLockPath: string | undefined;
      let heldWriteLock = false;
      try {
        const isWorkerEnv = (process.env.LION_WORKER_ID ?? "").length > 0;
        const storePath =
          args.ephemeral === true ||
          (isWorkerEnv && args.storePath === undefined)
            ? undefined
            : resolveSharedProjectDbPath(REPOSITORY, args.storePath);
        const mcpOptions =
          storePath === undefined
            ? {}
            : yield* Effect.gen(function* () {
                assertSafeProjectDbWritePath(storePath, false, REPOSITORY);
                mkdirSync(dirname(storePath), { recursive: true });
                writeLockPath = `${storePath}.write.lock`;
                heldWriteLock = yield* Effect.promise(() =>
                  acquireSharedWriteLock(writeLockPath as string)
                );
                sqliteStore = yield* SqliteObjectStore.open(storePath);
                const journal = yield* openObjectStoreJournal(
                  sqliteStore,
                  "project-db/"
                );
                return {
                  compactEvery: clampCompactEvery(false, 20),
                  objectStoreJournal: journal,
                  spillThreshold: clampSpillThreshold(false, 5000),
                  store: journal,
                };
              });
        const targetFiles =
          args.files.length > 0 ? args.files : detectDirtyRepoFiles(REPOSITORY);
        const session = yield* openRepoBrain({
          fast: args.fast,
          hashPaths: targetFiles,
          mcpOptions,
          repoRoot: REPOSITORY,
        });
        const countRel = (rel: string) =>
          session.database.facts.get(rel)?.size ?? 0;
        const preflight = yield* queryWorkPreflight(session, targetFiles);
        const staleObservations = yield* queryStaleObservations(
          session,
          REPOSITORY
        );
        const snapRows = (yield* session.evalReadOnly([
          "query",
          ["code/snapshot", q("head"), "?tree_sha", "?schema_version", "?_"],
        ])).value as readonly Record<string, unknown>[];
        const memoryGuardrails = yield* Effect.catch(
          Effect.tryPromise(() =>
            selectPromptGuardrailsForTask(
              session.database,
              targetFiles.join(" "),
              4
            )
          ),
          () => Effect.succeed([] as readonly PromptMemoryGuardrailItem[])
        );
        const summary = {
          counts: {
            docGuidelines: countRel("doc/guideline"),
            docPages: countRel("doc/page"),
            histDecisions: countRel("hist/decision"),
            histNotes: countRel("hist/note"),
            histRules: countRel("hist/rule"),
            impNotes: countRel("imp/note"),
            polFriction: countRel("pol/friction"),
            polInvariants: countRel("pol/invariant_file"),
            resCandidates: countRel("res/candidate"),
            resSources: countRel("res/source"),
            specTargets: countRel("code/spec_target"),
          },
          fast: args.fast,
          memoryGuardrails,
          preflight,
          revision: session.revision,
          snapshot: snapRows[0] ?? null,
          staleObservations,
          storePath: storePath ?? "ephemeral",
          targetFiles,
        };
        const queryStats = shouldCollectQueryStats(args.stats === true)
          ? yield* Effect.gen(function* () {
              const diags = [] as QueryStatsDiagnostic[];
              const slowMs = args.slowThresholdMs ?? 25;
              const snapStat = yield* runQueryWithOptionalStats(
                session.database,
                [
                  "code/snapshot",
                  q("head"),
                  "?tree_sha",
                  "?schema_version",
                  "?_",
                ],
                {
                  environment: session.environment,
                  label: "project-db:code/snapshot",
                  slowThresholdMs: slowMs,
                  stats: true,
                }
              ).pipe(
                Effect.orElseSucceed(() => ({
                  diagnostic: undefined,
                  rows: [],
                }))
              );
              if (snapStat.diagnostic !== undefined) {
                diags.push(snapStat.diagnostic);
              }
              const obsStat = yield* runQueryWithOptionalStats(
                session.database,
                ["work/observation", "?agent", "?path", "?obs", "?_"],
                {
                  environment: session.environment,
                  label: "project-db:work/observation",
                  slowThresholdMs: slowMs,
                  stats: true,
                }
              ).pipe(
                Effect.orElseSucceed(() => ({
                  diagnostic: undefined,
                  rows: [],
                }))
              );
              if (obsStat.diagnostic !== undefined) {
                diags.push(obsStat.diagnostic);
              }
              for (const pfPath of targetFiles.slice(0, 8)) {
                const pfStat = yield* runQueryWithOptionalStats(
                  session.database,
                  ["work/preflight", q(pfPath), "?kind", "?ref", "?detail"],
                  {
                    environment: session.environment,
                    label: `project-db:work/preflight(${pfPath})`,
                    slowThresholdMs: slowMs,
                    stats: true,
                  }
                ).pipe(
                  Effect.orElseSucceed(() => ({
                    diagnostic: undefined,
                    rows: [],
                  }))
                );
                if (pfStat.diagnostic !== undefined) {
                  diags.push(pfStat.diagnostic);
                }
              }
              return diags;
            })
          : undefined;
        if (args.ossieDir !== undefined) {
          exportAndVerifyProjectOssie(session, args.ossieDir);
        }
        if (args.json) {
          const jsonSummary =
            queryStats === undefined ? summary : { ...summary, queryStats };
          process.stdout.write(`${JSON.stringify(jsonSummary, null, 2)}\n`);
          return;
        }
        process.stdout.write(formatProjectPrimeHuman(summary));
        if (queryStats !== undefined) {
          process.stdout.write(
            `\n${formatQueryStatsDiagnostics(queryStats, false)}`
          );
        }
      } finally {
        sqliteStore?.close();
        if (heldWriteLock && writeLockPath !== undefined) {
          releasePidLockFile(writeLockPath);
        }
      }
    })
  );
};

/** Returns true iff a POSIX PID is currently alive (kill(pid, 0) succeeds or returns EPERM). */
export const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { readonly code?: string } | undefined)?.code === "EPERM";
  }
};

/** Acquires a cross-process PID-stamped advisory lock file (.write.lock) governed by decideWriteLockAction so concurrent SQLite WAL writers serialize without epoch fencing storms. */
export const acquireSharedWriteLock = async (
  lockPath: string,
  staleMs: number = SHARED_QUEUE_WRITE_LOCK_STALE_MS,
  maxWaitMs: number = SHARED_QUEUE_WRITE_LOCK_MAX_WAIT_MS
): Promise<boolean> => {
  mkdirSync(dirname(lockPath), { recursive: true });
  const startedWaitMs = Date.now();
  let attempt = 0;
  while (true) {
    try {
      writeFileSync(
        lockPath,
        JSON.stringify({ pid: process.pid, startedAtMs: Date.now() }),
        { encoding: "utf8", flag: "wx" }
      );
      return true;
    } catch (err) {
      const errCode = (err as { readonly code?: string } | undefined)?.code;
      if (errCode !== "EEXIST") {
        return false;
      }
      let ownerPid = -1;
      let ownerStartedAtMs = 0;
      let lockExists = true;
      try {
        const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as {
          readonly pid?: unknown;
          readonly startedAtMs?: unknown;
        };
        const rawPid = Number(parsed.pid);
        const rawStart = Number(parsed.startedAtMs);
        if (Number.isInteger(rawPid)) {
          ownerPid = rawPid;
        }
        if (Number.isFinite(rawStart)) {
          ownerStartedAtMs = rawStart;
        }
      } catch (readErr) {
        if (
          (readErr as { readonly code?: string } | undefined)?.code === "ENOENT"
        ) {
          lockExists = false;
        }
      }
      const nowMs = Date.now();
      const ageMs =
        ownerStartedAtMs > 0 ? Math.max(0, nowMs - ownerStartedAtMs) : staleMs;
      const waitedMs = Math.max(0, nowMs - startedWaitMs);
      const action = decideWriteLockAction(
        lockExists,
        isProcessAlive(ownerPid),
        ageMs,
        staleMs,
        waitedMs,
        maxWaitMs
      );
      if (action === "timeout_proceed") {
        return false;
      }
      if (action === "reclaim_stale") {
        try {
          unlinkSync(lockPath);
        } catch (uErr) {
          undefined;
        }
        attempt += 1;
        continue;
      }
      if (action === "wait") {
        await new Promise((r) =>
          setTimeout(
            r,
            computeWriteLockWaitMs(attempt, Math.floor(Math.random() * 50))
          )
        );
      }
      attempt += 1;
    }
  }
  return false;
};

/** Releases a PID-stamped JSON advisory lock file iff the current process still owns it. */
export const releasePidLockFile = (lockPath: string): void => {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as {
      readonly pid?: unknown;
    };
    if (parsed.pid === process.pid) {
      unlinkSync(lockPath);
    }
  } catch (err) {
    undefined;
  }
};

/** Projects a work/task entity declaratively via Lion native db/pull on a read-only Project DB or SWMR ReadReplica session. */
export const queryWorkTaskPull = (
  session: LionRuntimeSession,
  taskId: string
): Effect.Effect<
  {
    readonly entity: Record<string, unknown> | null;
    readonly revision: number;
    readonly taskId: string;
  },
  unknown
> =>
  Effect.gen(function* () {
    if (!session.database.relations.has("work/task")) {
      return { entity: null, revision: session.revision, taskId };
    }
    const res = yield* session
      .evalReadOnly(["db/pull", "work/task", q(taskId), ["quote", ["*"]]])
      .pipe(Effect.orElseSucceed(() => undefined));
    const raw = res?.value;
    const entity =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    return { entity, revision: session.revision, taskId };
  });

/** Queries work/task rows added or modified strictly after txCutoff using Lion native db/since and db/tx-log. */
export const queryWorkChangesSince = (
  session: LionRuntimeSession,
  txCutoff = 0
): Effect.Effect<
  {
    readonly cutoffTx: number;
    readonly latestTx: number;
    readonly revision: number;
    readonly tasks: readonly Record<string, unknown>[];
  },
  unknown
> =>
  Effect.gen(function* () {
    const cutoffTx = normalizeTemporalTxCutoff(txCutoff);
    const txRes = yield* session
      .evalReadOnly(["db/tx-log"])
      .pipe(Effect.orElseSucceed(() => undefined));
    const txLog = (txRes?.value ?? []) as readonly { readonly tx?: number }[];
    const lastTxEntry = txLog[txLog.length - 1];
    const latestTx = Number(lastTxEntry?.tx ?? 0);
    if (!session.database.relations.has("work/task")) {
      return { cutoffTx, latestTx, revision: session.revision, tasks: [] };
    }
    const sinceProgram = [
      "db/since",
      cutoffTx,
      [
        "lambda",
        [],
        [
          "query",
          [
            "work/task",
            "?id",
            "?title",
            "?magnitude",
            "?status",
            "?created_at",
          ],
        ],
      ],
    ];
    const sinceRes = yield* session
      .evalReadOnly(sinceProgram)
      .pipe(Effect.orElseSucceed(() => undefined));
    const tasks = (sinceRes?.value ?? []) as readonly Record<string, unknown>[];
    return { cutoffTx, latestTx, revision: session.revision, tasks };
  });

/** Attaches Lion native reactive watchQuery over work/task on a Project DB or SWMR ReadReplica session so incremental WAL syncs push added/removed task deltas without polling. */
export const watchProjectDbTasks = (
  session: LionRuntimeSession,
  onUpdate: (delta: {
    readonly added: readonly unknown[];
    readonly answers: readonly unknown[];
    readonly removed: readonly unknown[];
  }) => void
): Effect.Effect<
  { readonly answers: readonly unknown[]; readonly stop: () => void },
  unknown
> =>
  Effect.map(
    watchQuery(
      session.database,
      () =>
        Effect.map(
          session.evalReadOnly([
            "query",
            [
              "work/task",
              "?id",
              "?title",
              "?magnitude",
              "?status",
              "?created_at",
            ],
          ]),
          (res) => (res.value ?? []) as readonly unknown[]
        ).pipe(Effect.orElseSucceed(() => [] as readonly unknown[])),
      (watched) =>
        onUpdate({
          added: watched.added as readonly unknown[],
          answers: watched.answers as readonly unknown[],
          removed: watched.removed as readonly unknown[],
        })
    ),
    (w) => ({
      answers: Array.isArray(w.answers)
        ? (w.answers as readonly unknown[])
        : ([] as readonly unknown[]),
      stop: w.stop,
    })
  );

/** Retracts all work/observation facts recorded for agentId so completed or failed tasks never leak stale observations into subsequent tasks. */
export const clearAgentObservations = (
  session: LionRuntimeSession,
  agentId: string
): Effect.Effect<number, unknown> =>
  Effect.gen(function* () {
    const obsRes = yield* session.evalReadOnly([
      "query",
      ["work/observation", q(agentId), "?path", "?obs", "?epoch"],
    ]);
    const obsRows = (obsRes.value ?? []) as readonly Record<string, unknown>[];
    if (obsRows.length > 0 && session.mode === "writer") {
      const retracts = obsRows.map((r) => [
        "retract",
        [
          "work/observation",
          q(agentId),
          q(String(r.path ?? "")),
          q(String(r.obs ?? "")),
          typeof r.epoch === "string" ? q(r.epoch as string) : (r.epoch ?? 1),
        ],
      ]);
      yield* session.commit(["begin", ...retracts]);
      return retracts.length;
    }
    return 0;
  });

/** Collects every top-level rule and invariant form a policy schema program installs, descending through begin blocks and plain form lists, so the writer can reconcile them against what the database holds. */
export const collectSchemaRuleForms = (
  node: unknown,
  out: unknown[] = [] as unknown[]
): unknown[] => {
  if (!Array.isArray(node) || node.length === 0) {
    return out;
  }
  const head = node[0];
  if (head === "rule" || head === "invariant") {
    out.push(node);
    return out;
  }
  const start = head === "begin" ? 1 : Array.isArray(head) ? 0 : node.length;
  for (let i = start; i < node.length; i += 1) {
    collectSchemaRuleForms(node[i], out);
  }
  return out;
};

/** Pure reconciliation plan between the rule/invariant forms the schema files declare now (desiredKeys) and the forms the database manifest records as installed (storedKeys): retract exactly the stored forms no file declares anymore, add exactly the declared forms the manifest lacks. */
export const planSchemaFormReconcile = (
  desiredKeys: readonly string[],
  storedKeys: readonly string[]
): SchemaFormReconcilePlan => {
  const desired = new Set<string>(desiredKeys);
  const stored = new Set<string>(storedKeys);
  return {
    toAdd: Array.from(desired).filter((k: string) => !stored.has(k)),
    toRetract: Array.from(stored).filter((k: string) => !desired.has(k)),
  };
};

/** Writer-open reconciliation of policy-owned rules and invariants: retracts every rule/invariant the meta/schema_form manifest records but no schema file declares anymore, and asserts every declared one the manifest lacks, in one atomic commit. If current data violates a newly declared invariant it still retracts the dropped forms and defers only the additions (retried on the next open), so a policy edit never wedges the shared queue. Never fails. */
export const reconcileSchemaRuleForms = (
  session: LionRuntimeSession,
  schemaForms: readonly unknown[]
): Effect.Effect<SchemaFormReconcileReport, never> =>
  Effect.gen(function* () {
    const desiredKeys = collectSchemaRuleForms(schemaForms as unknown).map(
      (f: unknown) => JSON.stringify(f)
    );
    const hasManifest = session.database.relations.has(
      SCHEMA_FORM_MANIFEST_RELATION
    );
    const storedRes = hasManifest
      ? yield* Effect.result(
          session.evalReadOnly([
            "query",
            [SCHEMA_FORM_MANIFEST_RELATION, "?form"],
          ])
        )
      : undefined;
    const storedRows = (
      storedRes !== undefined && Result.isSuccess(storedRes)
        ? (storedRes.success.value ?? [])
        : []
    ) as readonly Record<string, unknown>[];
    const plan = planSchemaFormReconcile(
      desiredKeys,
      storedRows.map((r: Record<string, unknown>) => String(r["form"] ?? ""))
    );
    if (plan.toAdd.length === 0 && plan.toRetract.length === 0) {
      return { added: 0, deferred: 0, retracted: 0 };
    }
    const declForms = (
      hasManifest
        ? []
        : [
            [
              "relation",
              "meta/schema_form",
              ["form"],
              {
                description:
                  "Rule and invariant forms installed from policy schema files (JSON text), so forms a file drops are retracted on the next writer open",
                key: ["form"],
              },
            ],
          ]
    ) as unknown[];
    const retractForms = plan.toRetract.flatMap((k: string) => [
      ["retract", JSON.parse(k)],
      ["retract", [SCHEMA_FORM_MANIFEST_RELATION, ["quote", k]]],
    ]);
    const addForms = plan.toAdd.flatMap((k: string) => [
      JSON.parse(k),
      ["fact", [SCHEMA_FORM_MANIFEST_RELATION, ["quote", k]]],
    ]);
    const full = yield* Effect.result(
      session.commit(["begin", ...declForms, ...retractForms, ...addForms])
    );
    if (Result.isSuccess(full)) {
      return {
        added: plan.toAdd.length,
        deferred: 0,
        retracted: plan.toRetract.length,
      };
    }
    const partial = yield* Effect.result(
      session.commit(["begin", ...declForms, ...retractForms])
    );
    const retractedOk =
      Result.isSuccess(partial) && declForms.length + retractForms.length > 0;
    process.stderr.write(
      `[schema] deferred ${plan.toAdd.length} new policy rule/invariant form(s): current data violates them; they are retried on the next writer open\n`
    );
    return {
      added: 0,
      deferred: plan.toAdd.length,
      retracted: retractedOk ? plan.toRetract.length : 0,
    };
  });
