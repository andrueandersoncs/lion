/**
 * Unified tenant-partitioned trace-to-memory engine powering both `lion memory <distill|consolidate|query|audit|compile>` CLI subcommands and the 6 strict-schema MCP tools (`lion_trace_ingest`, `lion_memory_distill`, `lion_memory_query`, `lion_memory_approve`, `lion_memory_audit`, `lion_workflow_compile`) with secret redaction, host-only relation guards, constant-time operator approval gating, proposal-only untrusted staging, bi-temporal + hybrid BM25/RaBitQ ANN queries, and recurrence break-even workflow compilation.
 */

import { timingSafeEqual } from "node:crypto";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import { hybridSearchMemoryRows } from "./memory-vector-index.ts";
import {
  type CliTraceSourceFormat,
  type CliTraceTrustTier,
  ingestTraceText,
  TRACE_SCHEMA_FORMS,
} from "./trace-ingest.ts";

export interface MemoryTenantScope {
  readonly agent: string;
  readonly explicit: boolean;
  readonly key: string;
  readonly org: string;
  readonly repo: string;
}

export interface MemoryMcpSessionAdapter {
  readonly commit: (
    program: unknown,
    options?: { readonly branch?: string }
  ) => Effect.Effect<Record<string, unknown>, unknown>;
  readonly evalReadOnly: (
    program: unknown,
    branchName?: string
  ) => Effect.Effect<Record<string, unknown>, unknown>;
  readonly operatorToken?: string | undefined;
  readonly resolveReadable: (
    branchName?: string
  ) =>
    | { readonly database: LogicDatabase; readonly revision: number }
    | undefined;
}

export const MEMORY_MCP_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  "lion_trace_ingest",
  "lion_memory_distill",
  "lion_memory_query",
  "lion_memory_approve",
  "lion_memory_audit",
  "lion_workflow_compile",
]);

export const HOST_ONLY_MEMORY_RELATIONS: ReadonlySet<string> = new Set<string>([
  "execution_attestation",
  "current_repo_state",
  "memory_approval",
]);

export const MEMORY_SURFACE_SCHEMA_FORMS: readonly unknown[] = [
  [
    "relation",
    "memory_tenant",
    ["record_id", "tenant_key", "org", "repo", "agent"],
    { certified: true, key: ["record_id"] },
  ],
  [
    "relation",
    "semantic_memory",
    [
      "id",
      "entity",
      "attribute",
      "value",
      "trust_tier",
      "valid_from",
      "valid_to",
      "source_run_id",
      "source_steps",
    ],
    { certified: true, key: ["id"] },
  ],
  [
    "relation",
    "episodic_intent",
    [
      "id",
      "run_id",
      "intent",
      "outcome",
      "trust_tier",
      "observed_at_ms",
      "source_steps",
    ],
    { certified: true, key: ["id"] },
  ],
  [
    "relation",
    "procedural_memory",
    [
      "id",
      "topic",
      "kind",
      "trigger_pattern",
      "guidance",
      "trust_tier",
      "valid_from",
      "valid_to",
      "usage_count",
      "last_used_ms",
      "source_run_id",
      "source_steps",
    ],
    { certified: true, key: ["id"] },
  ],
  [
    "relation",
    "failure_guardrail",
    [
      "id",
      "topic",
      "symptom",
      "avoidance_rule",
      "trust_tier",
      "valid_from",
      "valid_to",
      "usage_count",
      "last_used_ms",
      "source_run_id",
      "source_steps",
    ],
    { certified: true, key: ["id"] },
  ],
  [
    "relation",
    "supersedes_memory",
    ["newer_id", "older_id", "reason"],
    { certified: true, key: ["newer_id", "older_id"] },
  ],
  [
    "relation",
    "memory_approval",
    ["memory_id", "status", "reviewer", "decided_at_ms", "note"],
    { certified: true, key: ["memory_id"] },
  ],
  [
    "relation",
    "execution_attestation",
    [
      "run_id",
      "check_id",
      "subject",
      "tree_sha",
      "attested_at_ms",
      "ttl_ms",
      "prev_hmac",
      "hmac",
    ],
    { certified: true, key: ["run_id", "check_id"] },
  ],
  [
    "relation",
    "current_repo_state",
    ["subject", "tree_sha", "observed_at_ms"],
    { certified: true, key: ["subject"] },
  ],
  [
    "relation",
    "curation_proposal",
    [
      "id",
      "proposal_key",
      "kind",
      "payload",
      "evidence_tx",
      "status",
      "allow_auto_apply",
    ],
    { certified: true, key: ["id"] },
  ],
  [
    "relation",
    "proposal_rejection",
    ["proposal_key", "rejected_at_ms", "reason"],
    { certified: true, key: ["proposal_key"] },
  ],
  [
    "relation",
    "compiled_workflow",
    [
      "wf_id",
      "task_family",
      "graph_json",
      "source_runs",
      "compile_cost_micro_usd",
      "min_breakeven_runs",
      "status",
    ],
    { certified: true, key: ["wf_id"] },
  ],
  [
    "relation",
    "l0_entry",
    [
      "id",
      "topic",
      "content",
      "source_seqs",
      "usage_count",
      "last_used_seq",
      "expires_after_seq",
    ],
    { certified: true, key: ["id"] },
  ],
];

/** Returns true iff the MCP tool name belongs to the trace-to-memory surface. */
export const isMemoryMcpToolName = (name: string): boolean => {
  return MEMORY_MCP_TOOL_NAMES.has(name);
};

/** Normalizes an optional (org, repo, agent) tenant object into a canonical tenant key, rejecting unknown nested keys. */
export const normalizeMemoryTenant = (
  rawTenant: unknown
): MemoryTenantScope => {
  if (rawTenant === undefined || rawTenant === null) {
    return {
      agent: "default",
      explicit: false,
      key: "default/default/default",
      org: "default",
      repo: "default",
    };
  }
  if (typeof rawTenant !== "object" || Array.isArray(rawTenant)) {
    throw new Error(
      "tenant must be an object with optional org, repo, and agent string fields."
    );
  }
  const rec = rawTenant as Record<string, unknown>;
  const allowedTenantKeys = new Set<string>(["agent", "org", "repo"]);
  for (const k of Object.keys(rec)) {
    if (!allowedTenantKeys.has(k)) {
      throw new Error(
        `Unknown tenant field: ${k}. Allowed fields: agent, org, repo.`
      );
    }
  }
  const org =
    typeof rec.org === "string" && (rec.org as string).trim().length > 0
      ? (rec.org as string).trim()
      : "default";
  const repo =
    typeof rec.repo === "string" && (rec.repo as string).trim().length > 0
      ? (rec.repo as string).trim()
      : "default";
  const agent =
    typeof rec.agent === "string" && (rec.agent as string).trim().length > 0
      ? (rec.agent as string).trim()
      : "default";
  return { agent, explicit: true, key: `${org}/${repo}/${agent}`, org, repo };
};

/** Returns the trace and memory relation declarations not yet present in db. */
export const missingMemorySchemaForms = (
  db: LogicDatabase
): readonly unknown[] => {
  const out = [] as unknown[];
  const allDecls = [...TRACE_SCHEMA_FORMS, ...MEMORY_SURFACE_SCHEMA_FORMS];
  for (const decl of allDecls) {
    if (Array.isArray(decl)) {
      const relName = decl[1];
      if (typeof relName === "string" && !db.relations.has(relName)) {
        out.push(decl);
      }
    }
  }
  return out;
};

const tenantMapFromDb = (db: LogicDatabase): Map<string, string> => {
  const map = new Map<string, string>();
  const rel = db.facts.get("memory_tenant");
  if (!(rel === undefined)) {
    for (const row of rel.values()) {
      map.set(String(row[0]), String(row[1]));
    }
  }
  return map;
};

/** Prepares a redacted canonical trace ingestion Lion program with optional (org, repo, agent) tenant tagging. */
export const planTraceIngestForSurface = (
  db: LogicDatabase,
  args: Readonly<Record<string, unknown>>
): {
  readonly contentHash: string;
  readonly findings: readonly unknown[];
  readonly format: string;
  readonly ok: boolean;
  readonly program: readonly unknown[];
  readonly runId: string;
  readonly screening: unknown;
  readonly spillCount: number;
  readonly stepCount: number;
  readonly tenant: MemoryTenantScope;
  readonly trustTier: CliTraceTrustTier;
} => {
  const tenant = normalizeMemoryTenant(args.tenant);
  const rawTrace = args.trace;
  if (rawTrace === undefined || rawTrace === null) {
    throw new Error("lion_trace_ingest requires a non-empty trace payload.");
  }
  const traceText =
    typeof rawTrace === "string"
      ? (rawTrace as string)
      : JSON.stringify(rawTrace);
  const rawFmt = args.format;
  const format = (
    rawFmt === "atif" ||
    rawFmt === "otel" ||
    rawFmt === "lion" ||
    rawFmt === "jsonl"
      ? rawFmt
      : "auto"
  ) as CliTraceSourceFormat;
  const rawTier = args.trustTier;
  const trustTier = (
    rawTier === "host_attested" || rawTier === "verified_user"
      ? rawTier
      : "untrusted"
  ) as CliTraceTrustTier;
  const report = ingestTraceText(traceText, {
    format,
    includeSchema: false,
    keepText: args.keepText !== false,
    redact: args.redact !== false,
    ...(typeof args.runId === "string" ? { runId: args.runId as string } : {}),
    ...(typeof args.sourceUri === "string"
      ? { sourceUri: args.sourceUri as string }
      : {}),
    trustTier,
  });
  const forms = [] as unknown[];
  for (const decl of missingMemorySchemaForms(db)) {
    forms.push(decl);
  }
  forms.push(report.lionProgram);
  forms.push([
    "fact",
    [
      "memory_tenant",
      quoteData(report.runId),
      quoteData(tenant.key),
      quoteData(tenant.org),
      quoteData(tenant.repo),
      quoteData(tenant.agent),
    ],
  ]);
  return {
    contentHash: report.contentHash,
    findings: report.findings,
    format: report.format,
    ok: report.ok,
    program: ["begin", ...forms],
    runId: report.runId,
    screening: report.screening,
    spillCount: report.spillCount,
    stepCount: report.stepCount,
    tenant,
    trustTier: report.trustTier,
  };
};

/** Screens, gates (DecisionFloors + step citations + host-only guard), and compiles candidate distilled trace memories into Lion facts plus proposal-only curation_proposal rows (allowAutoApply=false) for untrusted procedural/guardrail candidates. */
export const planMemoryDistillForSurface = (
  db: LogicDatabase,
  args: Readonly<Record<string, unknown>>
): {
  readonly acceptedCount: number;
  readonly acceptedIds: readonly string[];
  readonly contaminatedSkipped: boolean;
  readonly program: readonly unknown[];
  readonly proposalCount: number;
  readonly rejected: readonly {
    readonly index: number;
    readonly reason: string;
  }[];
  readonly rejectedCount: number;
  readonly runId: string;
  readonly tenant: MemoryTenantScope;
} => {
  const tenant = normalizeMemoryTenant(args.tenant);
  const runId = typeof args.runId === "string" ? (args.runId as string) : "";
  if (runId.length === 0) {
    throw new Error("lion_memory_distill requires a non-empty runId.");
  }
  const tenantByRecord = tenantMapFromDb(db);
  const runTenant = tenantByRecord.get(runId);
  if (
    tenant.explicit &&
    !(runTenant === undefined) &&
    runTenant !== tenant.key
  ) {
    throw new Error(
      `TenantIsolationError: trace run ${runId} belongs to tenant ${runTenant}, not ${tenant.key}`
    );
  }
  const traceRunRel = db.facts.get("trace_run");
  let trustTier = "untrusted";
  let endedAtMs = Date.now();
  let foundRun = false;
  if (!(traceRunRel === undefined)) {
    for (const row of traceRunRel.values()) {
      if (row[0] === runId) {
        foundRun = true;
        endedAtMs = typeof row[6] === "number" ? (row[6] as number) : endedAtMs;
        trustTier = String(row[9] ?? "untrusted");
      }
    }
  }
  if (!foundRun) {
    throw new Error(`Trace run not found in database: ${runId}`);
  }
  const validSteps = new Set<number>();
  const stepRel = db.facts.get("trace_step");
  if (!(stepRel === undefined)) {
    for (const row of stepRel.values()) {
      if (row[0] === runId && typeof row[1] === "number") {
        validSteps.add(row[1] as number);
      }
    }
  }
  let contaminated = false;
  const screenRel = db.facts.get("trace_screening");
  if (!(screenRel === undefined)) {
    for (const row of screenRel.values()) {
      if (row[0] === runId && row[2] === true) {
        contaminated = true;
      }
    }
  }
  const rawCandidates = Array.isArray(args.candidates)
    ? (args.candidates as readonly unknown[])
    : [];
  const rejected = [] as { readonly index: number; readonly reason: string }[];
  const acceptedIds = [] as string[];
  const forms = [] as unknown[];
  for (const decl of missingMemorySchemaForms(db)) {
    forms.push(decl);
  }
  let proposalCount = 0;
  if (contaminated) {
    for (let ci = 0; ci < rawCandidates.length; ci += 1) {
      rejected.push({ index: ci, reason: "contaminated_trace" });
    }
    return {
      acceptedCount: 0,
      acceptedIds: [],
      contaminatedSkipped: true,
      program: ["begin"],
      proposalCount: 0,
      rejected,
      rejectedCount: rejected.length,
      runId,
      tenant,
    };
  }
  const rawFloors =
    typeof args.floors === "object" && !(args.floors === null)
      ? (args.floors as Record<string, unknown>)
      : {};
  const fGrounded =
    typeof rawFloors.grounded === "number"
      ? (rawFloors.grounded as number)
      : 0.8;
  const fAttribution =
    typeof rawFloors.attribution === "number"
      ? (rawFloors.attribution as number)
      : 0.8;
  const fSelf =
    typeof rawFloors.selfContained === "number"
      ? (rawFloors.selfContained as number)
      : 0.7;
  const fAtomic =
    typeof rawFloors.atomic === "number" ? (rawFloors.atomic as number) : 0.7;
  const fUseful =
    typeof rawFloors.useful === "number" ? (rawFloors.useful as number) : 0.6;
  const fDistinct =
    typeof rawFloors.distinct === "number"
      ? (rawFloors.distinct as number)
      : 0.5;
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const rawC = rawCandidates[i];
    if (typeof rawC !== "object" || rawC === null || Array.isArray(rawC)) {
      rejected.push({ index: i, reason: "invalid_candidate_object" });
      continue;
    }
    const c = rawC as Record<string, unknown>;
    const kind = String(c.kind ?? "");
    if (HOST_ONLY_MEMORY_RELATIONS.has(kind)) {
      rejected.push({
        index: i,
        reason: `host_only_relation_blocked: ${kind}`,
      });
      continue;
    }
    if (
      !(
        kind === "semantic_memory" ||
        kind === "episodic_intent" ||
        kind === "procedural_memory" ||
        kind === "failure_guardrail"
      )
    ) {
      rejected.push({ index: i, reason: "unsupported_memory_kind" });
      continue;
    }
    const rawSteps = c.stepIndices;
    let stepsOk = Array.isArray(rawSteps) && (rawSteps as unknown[]).length > 0;
    const stepNums = [] as number[];
    if (stepsOk) {
      for (const si of rawSteps as unknown[]) {
        if (typeof si === "number" && validSteps.has(si as number)) {
          stepNums.push(si as number);
        } else {
          stepsOk = false;
        }
      }
    }
    if (!stepsOk) {
      rejected.push({ index: i, reason: "invalid_step_citation" });
      continue;
    }
    const rawSc = c.scores;
    if (typeof rawSc !== "object" || rawSc === null) {
      rejected.push({ index: i, reason: "missing_decision_scores" });
      continue;
    }
    const sc = rawSc as Record<string, unknown>;
    const floorsOk =
      Number(sc.grounded ?? 0) >= fGrounded &&
      Number(sc.attribution ?? 0) >= fAttribution &&
      Number(sc.selfContained ?? 0) >= fSelf &&
      Number(sc.atomic ?? 0) >= fAtomic &&
      Number(sc.useful ?? 0) >= fUseful &&
      Number(sc.distinct ?? 0) >= fDistinct;
    if (!floorsOk) {
      rejected.push({ index: i, reason: "decision_floors" });
      continue;
    }
    const memId =
      typeof c.id === "string" && (c.id as string).length > 0
        ? (c.id as string)
        : `${kind}:${runId}:${i}`;
    const vFrom =
      typeof c.validFrom === "number" ? (c.validFrom as number) : endedAtMs;
    const vTo = typeof c.validTo === "number" ? (c.validTo as number) : null;
    acceptedIds.push(memId);
    if (kind === "semantic_memory") {
      forms.push([
        "fact",
        [
          "semantic_memory",
          quoteData(memId),
          quoteData(String(c.entity ?? "unknown")),
          quoteData(String(c.attribute ?? "fact")),
          quoteData(String(c.value ?? "")),
          quoteData(trustTier),
          vFrom,
          vTo,
          quoteData(runId),
          quoteData(stepNums),
        ],
      ]);
    }
    if (kind === "episodic_intent") {
      forms.push([
        "fact",
        [
          "episodic_intent",
          quoteData(memId),
          quoteData(runId),
          quoteData(String(c.intent ?? "")),
          quoteData(String(c.outcome ?? "unknown")),
          quoteData(trustTier),
          vFrom,
          quoteData(stepNums),
        ],
      ]);
    }
    if (kind === "procedural_memory") {
      forms.push([
        "fact",
        [
          "procedural_memory",
          quoteData(memId),
          quoteData(String(c.topic ?? "general")),
          quoteData(String(c.proceduralKind ?? "validated_strategy")),
          quoteData(String(c.triggerPattern ?? "*")),
          quoteData(String(c.guidance ?? "")),
          quoteData(trustTier),
          vFrom,
          vTo,
          0,
          vFrom,
          quoteData(runId),
          quoteData(stepNums),
        ],
      ]);
    }
    if (kind === "failure_guardrail") {
      forms.push([
        "fact",
        [
          "failure_guardrail",
          quoteData(memId),
          quoteData(String(c.topic ?? "general")),
          quoteData(String(c.symptom ?? "failure")),
          quoteData(String(c.avoidanceRule ?? "")),
          quoteData(trustTier),
          vFrom,
          vTo,
          0,
          vFrom,
          quoteData(runId),
          quoteData(stepNums),
        ],
      ]);
    }
    forms.push([
      "fact",
      [
        "memory_tenant",
        quoteData(memId),
        quoteData(tenant.key),
        quoteData(tenant.org),
        quoteData(tenant.repo),
        quoteData(tenant.agent),
      ],
    ]);
    if (
      trustTier !== "host_attested" &&
      (kind === "procedural_memory" || kind === "failure_guardrail")
    ) {
      const propId = `prop:${memId}`;
      proposalCount += 1;
      forms.push([
        "fact",
        [
          "curation_proposal",
          quoteData(propId),
          quoteData(`trace-memory:${memId}`),
          quoteData(kind),
          quoteData({
            memoryId: memId,
            sourceRunId: runId,
            sourceSteps: stepNums,
            trustTier,
          }),
          0,
          "pending",
          false,
        ],
      ]);
      forms.push([
        "fact",
        [
          "memory_tenant",
          quoteData(propId),
          quoteData(tenant.key),
          quoteData(tenant.org),
          quoteData(tenant.repo),
          quoteData(tenant.agent),
        ],
      ]);
    }
  }
  return {
    acceptedCount: acceptedIds.length,
    acceptedIds,
    contaminatedSkipped: false,
    program: forms.length > 0 ? ["begin", ...forms] : ["begin"],
    proposalCount,
    rejected,
    rejectedCount: rejected.length,
    runId,
    tenant,
  };
};

/** Executes a read-only bi-temporal, tenant-partitioned memory query over semantic_memory, procedural_memory, failure_guardrail, compiled_workflow, trace_run, or curation_proposal. */
export const queryMemorySurface = (
  db: LogicDatabase,
  evalReadOnly: (
    program: unknown
  ) => Effect.Effect<Record<string, unknown>, unknown>,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<Record<string, unknown>, unknown> => {
  return Effect.gen(function* () {
    const tenant = normalizeMemoryTenant(args.tenant);
    const relation = String(args.relation ?? "");
    const queryByRel = {
      compiled_workflow: [
        "query",
        [
          "compiled_workflow",
          "?id",
          "?task_family",
          "?graph_json",
          "?source_runs",
          "?compile_cost_micro_usd",
          "?min_breakeven_runs",
          "?status",
        ],
        { order: "id" },
      ],
      curation_proposal: [
        "query",
        [
          "curation_proposal",
          "?id",
          "?proposal_key",
          "?kind",
          "?payload",
          "?evidence_tx",
          "?status",
          "?allow_auto_apply",
        ],
        { order: "id" },
      ],
      failure_guardrail: [
        "query",
        [
          "failure_guardrail",
          "?id",
          "?topic",
          "?symptom",
          "?avoidance_rule",
          "?trust_tier",
          "?valid_from",
          "?valid_to",
          "?usage_count",
          "?last_used_ms",
          "?source_run_id",
          "?source_steps",
        ],
        { order: "id" },
      ],
      procedural_memory: [
        "query",
        [
          "procedural_memory",
          "?id",
          "?topic",
          "?kind",
          "?trigger_pattern",
          "?guidance",
          "?trust_tier",
          "?valid_from",
          "?valid_to",
          "?usage_count",
          "?last_used_ms",
          "?source_run_id",
          "?source_steps",
        ],
        { order: "id" },
      ],
      semantic_memory: [
        "query",
        [
          "semantic_memory",
          "?id",
          "?entity",
          "?attribute",
          "?value",
          "?trust_tier",
          "?valid_from",
          "?valid_to",
          "?source_run_id",
          "?source_steps",
        ],
        { order: "id" },
      ],
      trace_run: [
        "query",
        [
          "trace_run",
          "?id",
          "?source_format",
          "?source_uri",
          "?content_hash",
          "?agent_id",
          "?started_at_ms",
          "?ended_at_ms",
          "?status",
          "?step_count",
          "?trust_tier",
        ],
        { order: "id" },
      ],
    } as Record<string, readonly unknown[]>;
    const baseQuery = queryByRel[relation];
    if (baseQuery === undefined) {
      return yield* Effect.fail(
        new Error(`Unsupported lion_memory_query relation: ${relation}`)
      );
    }
    if (!db.relations.has(relation)) {
      return { count: 0, relation, rows: [], tenant };
    }
    const asOfTx = args.asOfTx;
    const program =
      typeof asOfTx === "number" && Number.isInteger(asOfTx)
        ? ["db/as-of", asOfTx, ["lambda", [], baseQuery]]
        : baseQuery;
    const evalRes = yield* evalReadOnly(program);
    const rawRows = Array.isArray(evalRes.value)
      ? (evalRes.value as readonly Record<string, unknown>[])
      : [];
    const tenantByRecord = tenantMapFromDb(db);
    const validAtMs = args.validAtMs;
    const topicFilter =
      typeof args.topic === "string" ? (args.topic as string) : undefined;
    const filtered = rawRows.filter((row) => {
      const rid = String(row.id ?? "");
      if (tenant.explicit) {
        const ownerTenant =
          tenantByRecord.get(rid) ?? "default/default/default";
        if (ownerTenant !== tenant.key) {
          return false;
        }
      }
      if (!(topicFilter === undefined) && row.topic !== topicFilter) {
        return false;
      }
      if (typeof validAtMs === "number" && typeof row.valid_from === "number") {
        const vf = row.valid_from as number;
        const vt = row.valid_to;
        if ((validAtMs as number) < vf) {
          return false;
        }
        if (typeof vt === "number" && (validAtMs as number) >= (vt as number)) {
          return false;
        }
      }
      return true;
    });
    const rawLimit = args.limit;
    const limit =
      typeof rawLimit === "number" && rawLimit > 0
        ? Math.floor(rawLimit)
        : undefined;
    const rawSemQuery = args.semanticQuery;
    if (
      typeof rawSemQuery === "string" &&
      (rawSemQuery as string).trim().length > 0
    ) {
      const semQuery = (rawSemQuery as string).trim();
      const hybrid = yield* hybridSearchMemoryRows(db, filtered, {
        ...(limit === undefined ? {} : { limit }),
        queryText: semQuery,
        relation,
      });
      return {
        bm25HitCount: hybrid.bm25HitCount,
        count: hybrid.hits.length,
        hybridStats: hybrid.stats,
        relation,
        revision: evalRes.revision,
        rows: hybrid.hits.map((h) => ({ ...h.row, _hybridScore: h.score })),
        semanticQuery: semQuery,
        tenant,
        vectorHitCount: hybrid.vectorHitCount,
      };
    }
    const sliced = limit === undefined ? filtered : filtered.slice(0, limit);
    return {
      count: sliced.length,
      relation,
      revision: evalRes.revision,
      rows: sliced,
      tenant,
    };
  });
};

/** Operator-gated approval/rejection of a staged curation_proposal row: checks operatorToken via constant-time timingSafeEqual, enforces tenant isolation, and emits an atomic host-only memory_approval or proposal_rejection Lion commit program. */
export const planMemoryApproveForSurface = (
  db: LogicDatabase,
  sessionOperatorToken: string | undefined,
  args: Readonly<Record<string, unknown>>
): {
  readonly decision: "approved" | "rejected";
  readonly memoryId: string;
  readonly program: readonly unknown[];
  readonly proposalId: string;
  readonly reviewer: string;
  readonly tenant: MemoryTenantScope;
} => {
  const tenant = normalizeMemoryTenant(args.tenant);
  if (sessionOperatorToken === undefined || sessionOperatorToken.length === 0) {
    throw new Error(
      "PermissionError: lion_memory_approve is disabled because no server operatorToken is configured."
    );
  }
  const providedToken =
    typeof args.operatorToken === "string"
      ? (args.operatorToken as string)
      : "";
  const expectedBuf = Buffer.from(sessionOperatorToken, "utf8");
  const providedBuf = Buffer.from(providedToken, "utf8");
  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw new Error(
      "PermissionError: invalid operatorToken for lion_memory_approve."
    );
  }
  const proposalId =
    typeof args.proposalId === "string"
      ? (args.proposalId as string).trim()
      : "";
  if (proposalId.length === 0) {
    throw new Error("lion_memory_approve requires a non-empty proposalId.");
  }
  const reviewer =
    typeof args.reviewer === "string" ? (args.reviewer as string).trim() : "";
  if (reviewer.length === 0) {
    throw new Error("lion_memory_approve requires a non-empty reviewer.");
  }
  const rawDecision = args.decision;
  if (rawDecision !== "approved" && rawDecision !== "rejected") {
    throw new Error(
      "lion_memory_approve decision must be 'approved' or 'rejected'."
    );
  }
  const decision = rawDecision as "approved" | "rejected";
  const note = typeof args.note === "string" ? (args.note as string) : "";
  const tenantByRecord = tenantMapFromDb(db);
  const ownerTenant = tenantByRecord.get(proposalId);
  if (
    tenant.explicit &&
    !(ownerTenant === undefined) &&
    ownerTenant !== tenant.key
  ) {
    throw new Error(
      `TenantIsolationError: proposal ${proposalId} belongs to tenant ${ownerTenant}, not ${tenant.key}`
    );
  }
  const propRel = db.facts.get("curation_proposal");
  let matchedRow = undefined as readonly unknown[] | undefined;
  if (!(propRel === undefined)) {
    for (const row of propRel.values()) {
      if (String(row[0]) === proposalId) {
        matchedRow = row;
      }
    }
  }
  if (matchedRow === undefined) {
    throw new Error(`Proposal not found: ${proposalId}`);
  }
  const propKey = String(matchedRow[1]);
  const propKind = String(matchedRow[2]);
  const propPayload = matchedRow[3];
  const evidenceTx = Number(matchedRow[4] ?? 0);
  const allowAutoApply = matchedRow[6] === true;
  const memoryId =
    typeof propPayload === "object" &&
    !(propPayload === null) &&
    typeof (propPayload as Record<string, unknown>).memoryId === "string"
      ? ((propPayload as Record<string, unknown>).memoryId as string)
      : proposalId;
  const decidedAtMs = Date.now();
  const forms = [] as unknown[];
  for (const decl of missingMemorySchemaForms(db)) {
    forms.push(decl);
  }
  forms.push([
    "fact",
    [
      "curation_proposal",
      quoteData(proposalId),
      quoteData(propKey),
      quoteData(propKind),
      quoteData(propPayload),
      evidenceTx,
      quoteData(decision),
      allowAutoApply,
    ],
  ]);
  if (decision === "approved") {
    forms.push([
      "fact",
      [
        "memory_approval",
        quoteData(memoryId),
        "approved",
        quoteData(reviewer),
        decidedAtMs,
        quoteData(note),
      ],
    ]);
  } else {
    forms.push([
      "fact",
      ["proposal_rejection", quoteData(propKey), decidedAtMs, quoteData(note)],
    ]);
  }
  return {
    decision,
    memoryId,
    program: ["begin", ...forms],
    proposalId,
    reviewer,
    tenant,
  };
};

/** Produces a read-only audit of traces, contaminated passes, active/superseded memories, pending human proposals, PoEM execution attestations, compiled workflows, and tenant scope. */
export const auditMemorySurface = (
  db: LogicDatabase,
  args: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => {
  const tenant = normalizeMemoryTenant(args.tenant);
  const tenantByRecord = tenantMapFromDb(db);
  const matchesTenant = (recordId: string) =>
    !tenant.explicit ||
    (tenantByRecord.get(recordId) ?? "default/default/default") === tenant.key;
  const countScoped = (relName: string) => {
    const rel = db.facts.get(relName);
    if (rel === undefined) {
      return 0;
    }
    let n = 0;
    for (const row of rel.values()) {
      if (matchesTenant(String(row[0]))) {
        n += 1;
      }
    }
    return n;
  };
  let cleanPassCount = 0;
  let contaminatedPassCount = 0;
  const screenRel = db.facts.get("trace_screening");
  if (!(screenRel === undefined)) {
    for (const row of screenRel.values()) {
      if (matchesTenant(String(row[0]))) {
        if (row[2] === true) {
          contaminatedPassCount += 1;
        } else if (row[1] === "clean_pass") {
          cleanPassCount += 1;
        }
      }
    }
  }
  let pendingProposalCount = 0;
  const propRel = db.facts.get("curation_proposal");
  if (!(propRel === undefined)) {
    for (const row of propRel.values()) {
      if (matchesTenant(String(row[0])) && row[5] === "pending") {
        pendingProposalCount += 1;
      }
    }
  }
  const approvedSet = new Set<string>();
  const appRel = db.facts.get("memory_approval");
  if (!(appRel === undefined)) {
    for (const row of appRel.values()) {
      if (row[1] === "approved") {
        approvedSet.add(String(row[0]));
      }
    }
  }
  const unapprovedUntrustedProcedures = [] as string[];
  const procRel = db.facts.get("procedural_memory");
  if (!(procRel === undefined)) {
    for (const row of procRel.values()) {
      const pid = String(row[0]);
      const ptier = String(row[5]);
      if (
        matchesTenant(pid) &&
        ptier !== "host_attested" &&
        !approvedSet.has(pid)
      ) {
        unapprovedUntrustedProcedures.push(pid);
      }
    }
  }
  const attestRel = db.facts.get("execution_attestation");
  const attestationCount = attestRel === undefined ? 0 : attestRel.size;
  const supRel = db.facts.get("supersedes_memory");
  const supersededCount = supRel === undefined ? 0 : supRel.size;
  return {
    attestationCount,
    cleanPassCount,
    compiledWorkflowCount: countScoped("compiled_workflow"),
    contaminatedPassCount,
    guardrailCount: countScoped("failure_guardrail"),
    ok: true,
    pendingProposalCount,
    proceduralCount: countScoped("procedural_memory"),
    semanticCount: countScoped("semantic_memory"),
    supersededCount,
    tenant,
    traceCount: countScoped("trace_run"),
    unapprovedUntrustedProcedures,
  };
};

/** Deterministic CLI/surface memory consolidation: projects top active procedures and failure guardrails into prompt-cache-stable ascending-ID l0_entry rows scoped to tenant. */
export const planMemoryConsolidateForSurface = (
  db: LogicDatabase,
  args: Readonly<Record<string, unknown>> = {}
): {
  readonly program: readonly unknown[];
  readonly projectedIds: readonly string[];
  readonly tenant: MemoryTenantScope;
} => {
  const tenant = normalizeMemoryTenant(args.tenant);
  const maxEntries =
    typeof args.l0MaxEntries === "number"
      ? Math.max(1, Math.floor(args.l0MaxEntries as number))
      : 16;
  const tenantByRecord = tenantMapFromDb(db);
  const approvedSet = new Set<string>();
  const appRel = db.facts.get("memory_approval");
  if (!(appRel === undefined)) {
    for (const row of appRel.values()) {
      if (row[1] === "approved") {
        approvedSet.add(String(row[0]));
      }
    }
  }
  const pool = [] as {
    readonly content: string;
    readonly id: string;
    readonly steps: readonly number[];
    readonly topic: string;
    readonly usage: number;
  }[];
  const procRel = db.facts.get("procedural_memory");
  if (!(procRel === undefined)) {
    for (const row of procRel.values()) {
      const id = String(row[0]);
      const tier = String(row[5]);
      const ownerTenant = tenantByRecord.get(id) ?? "default/default/default";
      if (
        (!tenant.explicit || ownerTenant === tenant.key) &&
        (tier === "host_attested" || approvedSet.has(id))
      ) {
        pool.push({
          content: `[strategy] ${String(row[4])}`,
          id: `tm:${id}`,
          steps: Array.isArray(row[11]) ? (row[11] as readonly number[]) : [],
          topic: String(row[1]),
          usage: Number(row[8] ?? 0),
        });
      }
    }
  }
  const guardRel = db.facts.get("failure_guardrail");
  if (!(guardRel === undefined)) {
    for (const row of guardRel.values()) {
      const id = String(row[0]);
      const tier = String(row[4]);
      const ownerTenant = tenantByRecord.get(id) ?? "default/default/default";
      if (
        (!tenant.explicit || ownerTenant === tenant.key) &&
        (tier === "host_attested" || approvedSet.has(id))
      ) {
        pool.push({
          content: `[guardrail] ${String(row[3])}`,
          id: `tm:${id}`,
          steps: Array.isArray(row[10]) ? (row[10] as readonly number[]) : [],
          topic: String(row[1]),
          usage: Number(row[7] ?? 0),
        });
      }
    }
  }
  pool.sort((a, b) =>
    b.usage === a.usage ? a.id.localeCompare(b.id) : b.usage - a.usage
  );
  const selected = pool.slice(0, maxEntries);
  selected.sort((a, b) => a.id.localeCompare(b.id));
  const forms = [] as unknown[];
  for (const decl of missingMemorySchemaForms(db)) {
    forms.push(decl);
  }
  for (const it of selected) {
    forms.push([
      "fact",
      [
        "l0_entry",
        quoteData(it.id),
        quoteData(it.topic),
        quoteData(it.content),
        quoteData(it.steps),
        it.usage,
        0,
        null,
      ],
    ]);
  }
  return {
    program: forms.length > 0 ? ["begin", ...forms] : ["begin"],
    projectedIds: selected.map((it) => it.id),
    tenant,
  };
};

/** Compiles k >= 3 diverse clean-pass traces into a deterministic typed Lion JSON workflow gated by recurrence break-even R >= C / (a - r), binding checks, and strict prohibition of GENERATE control-flow routing. */
export const planWorkflowCompileForSurface = (
  db: LogicDatabase,
  args: Readonly<Record<string, unknown>>
): {
  readonly compiled: boolean;
  readonly errors: readonly string[];
  readonly graph?: Record<string, unknown>;
  readonly minBreakevenRuns: number;
  readonly program: readonly unknown[];
  readonly reason: string;
  readonly tenant: MemoryTenantScope;
  readonly verifiedTraceCount: number;
  readonly workflowId?: string;
} => {
  const tenant = normalizeMemoryTenant(args.tenant);
  const taskFamily = String(args.taskFamily ?? "");
  if (taskFamily.length === 0) {
    throw new Error("lion_workflow_compile requires a non-empty taskFamily.");
  }
  const expectedRuns = Number(args.expectedRuns ?? 0);
  const compileCost = Number(args.compileCostMicroUsd ?? 0);
  const agentCost = Number(args.agentRunCostMicroUsd ?? 0);
  const workflowCost = Number(args.workflowRunCostMicroUsd ?? 0);
  const minTraces = Math.max(
    3,
    typeof args.minTraces === "number"
      ? Math.floor(args.minTraces as number)
      : 3
  );
  const savings = agentCost - workflowCost;
  const minBreakevenRuns =
    savings > 0 && compileCost >= 0 ? Math.ceil(compileCost / savings) : -1;
  const tenantByRecord = tenantMapFromDb(db);
  const cleanSet = new Set<string>();
  const screenRel = db.facts.get("trace_screening");
  if (!(screenRel === undefined)) {
    for (const row of screenRel.values()) {
      const rid = String(row[0]);
      const ownerTenant = tenantByRecord.get(rid) ?? "default/default/default";
      if (
        row[1] === "clean_pass" &&
        row[2] === false &&
        (!tenant.explicit || ownerTenant === tenant.key)
      ) {
        cleanSet.add(rid);
      }
    }
  }
  const requestedIds = Array.isArray(args.traceRunIds)
    ? (args.traceRunIds as unknown[]).map((v) => String(v))
    : Array.from(cleanSet);
  const verifiedUnique = [] as string[];
  const seenIds = new Set<string>();
  for (const rid of requestedIds) {
    if (!seenIds.has(rid) && cleanSet.has(rid)) {
      seenIds.add(rid);
      verifiedUnique.push(rid);
    }
  }
  if (verifiedUnique.length < minTraces) {
    return {
      compiled: false,
      errors: [
        `Need at least ${minTraces} diverse clean_pass traces; found ${verifiedUnique.length}.`,
      ],
      minBreakevenRuns,
      program: ["begin"],
      reason: "insufficient_diverse_traces",
      tenant,
      verifiedTraceCount: verifiedUnique.length,
    };
  }
  if (
    !(
      expectedRuns > 0 &&
      compileCost >= 0 &&
      workflowCost >= 0 &&
      savings > 0 &&
      expectedRuns * savings >= compileCost
    )
  ) {
    return {
      compiled: false,
      errors: [
        `Recurrence break-even not met: expectedRuns=${expectedRuns} < minBreakevenRuns=${minBreakevenRuns}`,
      ],
      minBreakevenRuns,
      program: ["begin"],
      reason: "below_recurrence_breakeven",
      tenant,
      verifiedTraceCount: verifiedUnique.length,
    };
  }
  const wfId =
    typeof args.workflowId === "string" &&
    (args.workflowId as string).length > 0
      ? (args.workflowId as string)
      : `wf:${taskFamily}:${verifiedUnique.length}`;
  let graphObj = undefined as Record<string, unknown> | undefined;
  if (
    typeof args.graphOverride === "object" &&
    !(args.graphOverride === null) &&
    !Array.isArray(args.graphOverride)
  ) {
    graphObj = args.graphOverride as Record<string, unknown>;
  }
  if (graphObj === undefined) {
    const firstRun = verifiedUnique[0] ?? "";
    const tools = [] as string[];
    const stepRel = db.facts.get("trace_step");
    if (!(stepRel === undefined)) {
      for (const row of stepRel.values()) {
        if (
          row[0] === firstRun &&
          row[4] === "ok" &&
          String(row[3] ?? "").length > 0
        ) {
          tools.push(String(row[3]));
        }
      }
    }
    const nodes = [] as Record<string, unknown>[];
    const reqBindings = new Set<string>();
    if (tools.length === 0) {
      nodes.push({
        id: "step_0",
        kind: "EXECUTE",
        lionExpr: ["+", 0, 0],
        next: null,
      });
    } else {
      for (let ti = 0; ti < tools.length; ti += 1) {
        const tn = tools[ti] ?? "";
        reqBindings.add(tn);
        nodes.push({
          id: `step_${ti}`,
          kind: "EXECUTE",
          next: ti + 1 < tools.length ? `step_${ti + 1}` : null,
          tool: tn,
        });
      }
    }
    graphObj = {
      agentRunCostMicroUsd: agentCost,
      compileCostMicroUsd: compileCost,
      entryNodeId: "step_0",
      id: wfId,
      minBreakevenRuns,
      nodes,
      requiredBindings: Array.from(reqBindings),
      sourceRunIds: verifiedUnique,
      taskFamily,
      version: 1,
      workflowRunCostMicroUsd: workflowCost,
    };
  }
  const rawNodes = Array.isArray(graphObj.nodes)
    ? (graphObj.nodes as readonly Record<string, unknown>[])
    : [];
  const errors = [] as string[];
  if (rawNodes.length === 0) {
    errors.push("Workflow graph has zero nodes.");
  }
  for (const nd of rawNodes) {
    const nk = String(nd.kind ?? "");
    const emitsRoute = !(
      nd.onTrue === undefined &&
      nd.onFalse === undefined &&
      nd.branches === undefined
    );
    if (nk === "GENERATE" && emitsRoute) {
      errors.push(
        `GENERATE node ${String(nd.id)} cannot emit control-flow routes.`
      );
    }
  }
  if (Array.isArray(args.availableBindings)) {
    const avail = new Set<string>(
      (args.availableBindings as unknown[]).map((v) => String(v))
    );
    const reqs = Array.isArray(graphObj.requiredBindings)
      ? (graphObj.requiredBindings as unknown[])
      : [];
    for (const rb of reqs) {
      if (!avail.has(String(rb))) {
        errors.push(`Missing required binding: ${String(rb)}`);
      }
    }
  }
  if (errors.length > 0) {
    return {
      compiled: false,
      errors,
      minBreakevenRuns,
      program: ["begin"],
      reason: "invalid_workflow_graph",
      tenant,
      verifiedTraceCount: verifiedUnique.length,
    };
  }
  const forms = [] as unknown[];
  for (const decl of missingMemorySchemaForms(db)) {
    forms.push(decl);
  }
  const resolvedWfId = String(graphObj.id ?? wfId);
  forms.push([
    "fact",
    [
      "compiled_workflow",
      quoteData(resolvedWfId),
      quoteData(taskFamily),
      quoteData(JSON.stringify(graphObj)),
      quoteData(verifiedUnique),
      compileCost,
      minBreakevenRuns,
      "active",
    ],
  ]);
  forms.push([
    "fact",
    [
      "memory_tenant",
      quoteData(resolvedWfId),
      quoteData(tenant.key),
      quoteData(tenant.org),
      quoteData(tenant.repo),
      quoteData(tenant.agent),
    ],
  ]);
  return {
    compiled: true,
    errors: [],
    graph: graphObj,
    minBreakevenRuns,
    program: ["begin", ...forms],
    reason: "compiled_and_committed",
    tenant,
    verifiedTraceCount: verifiedUnique.length,
    workflowId: resolvedWfId,
  };
};

/** Dispatches the 6 strict-schema MCP trace-to-memory tools against a LionRuntimeSession adapter (enforcing read-only permissions on mutating tools, constant-time operatorToken gating on lion_memory_approve, and tenant isolation across all tools). */
export const dispatchMemoryMcpTool = (
  session: MemoryMcpSessionAdapter,
  name: string,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<unknown, unknown> | undefined => {
  if (!isMemoryMcpToolName(name)) {
    return undefined;
  }
  const branch =
    typeof args.branch === "string" ? (args.branch as string) : undefined;
  return Effect.gen(function* () {
    const readable = session.resolveReadable(branch);
    if (readable === undefined) {
      return yield* Effect.fail(
        new Error(`Unknown branch: ${branch ?? "main"}`)
      );
    }
    const db = readable.database;
    if (name === "lion_trace_ingest") {
      const planned = yield* Effect.try({
        catch: (e) => e,
        try: () => planTraceIngestForSurface(db, args),
      });
      const committed = yield* session.commit(planned.program, {
        ...(branch === undefined ? {} : { branch }),
      });
      return {
        contentHash: planned.contentHash,
        findings: planned.findings,
        format: planned.format,
        ok: planned.ok,
        revision: committed.revision,
        runId: planned.runId,
        screening: planned.screening,
        spillCount: planned.spillCount,
        stepCount: planned.stepCount,
        tenant: planned.tenant,
        trustTier: planned.trustTier,
      };
    }
    if (name === "lion_memory_distill") {
      const planned = yield* Effect.try({
        catch: (e) => e,
        try: () => planMemoryDistillForSurface(db, args),
      });
      const committed = yield* session.commit(planned.program, {
        ...(branch === undefined ? {} : { branch }),
      });
      return {
        acceptedCount: planned.acceptedCount,
        acceptedIds: planned.acceptedIds,
        contaminatedSkipped: planned.contaminatedSkipped,
        proposalCount: planned.proposalCount,
        rejected: planned.rejected,
        rejectedCount: planned.rejectedCount,
        revision: committed.revision,
        runId: planned.runId,
        tenant: planned.tenant,
      };
    }
    if (name === "lion_memory_query") {
      return yield* queryMemorySurface(
        db,
        (prog) => session.evalReadOnly(prog, branch),
        args
      );
    }
    if (name === "lion_memory_approve") {
      const plannedApprove = yield* Effect.try({
        catch: (e) => e,
        try: () => planMemoryApproveForSurface(db, session.operatorToken, args),
      });
      const approveCommit = yield* session.commit(plannedApprove.program, {
        ...(branch === undefined ? {} : { branch }),
      });
      return {
        decision: plannedApprove.decision,
        memoryId: plannedApprove.memoryId,
        ok: true,
        proposalId: plannedApprove.proposalId,
        reviewer: plannedApprove.reviewer,
        revision: approveCommit.revision,
        tenant: plannedApprove.tenant,
      };
    }
    if (name === "lion_memory_audit") {
      return yield* Effect.try({
        catch: (e) => e,
        try: () => auditMemorySurface(db, args),
      });
    }
    const plannedWf = yield* Effect.try({
      catch: (e) => e,
      try: () => planWorkflowCompileForSurface(db, args),
    });
    if (!plannedWf.compiled) {
      return {
        compiled: false,
        errors: plannedWf.errors,
        minBreakevenRuns: plannedWf.minBreakevenRuns,
        reason: plannedWf.reason,
        revision: readable.revision,
        tenant: plannedWf.tenant,
        verifiedTraceCount: plannedWf.verifiedTraceCount,
      };
    }
    const wfCommit = yield* session.commit(plannedWf.program, {
      ...(branch === undefined ? {} : { branch }),
    });
    return {
      compiled: true,
      errors: [],
      graph: plannedWf.graph,
      minBreakevenRuns: plannedWf.minBreakevenRuns,
      reason: plannedWf.reason,
      revision: wfCommit.revision,
      tenant: plannedWf.tenant,
      verifiedTraceCount: plannedWf.verifiedTraceCount,
      workflowId: plannedWf.workflowId,
    };
  });
};
