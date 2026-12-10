/**
 * Unified `lion memory <distill|consolidate|query|audit|compile>` CLI subcommands backed by the shared tenant-partitioned trace-to-memory engine.
 */

import { readFile, writeFile } from "node:fs/promises";
import { run } from "@lionlang/core/evaluation/evaluate";
import { writeJson } from "@lionlang/core/evaluation/reading";
import { saveDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { toUserError } from "./ast-commands.ts";
import {
  auditMemorySurface,
  planMemoryConsolidateForSurface,
  planMemoryDistillForSurface,
  planWorkflowCompileForSurface,
  queryMemorySurface,
} from "./mcp-memory-tools.ts";
import { readDatabaseOrEmpty, traceIngestCommand } from "./runtime-commands.ts";

const buildTenantArgFromFlags = (
  org: Option.Option<string>,
  repo: Option.Option<string>,
  agent: Option.Option<string>
):
  | { readonly agent?: string; readonly org?: string; readonly repo?: string }
  | undefined => {
  const o = Option.getOrUndefined(org);
  const r = Option.getOrUndefined(repo);
  const a = Option.getOrUndefined(agent);
  if (o === undefined && r === undefined && a === undefined) {
    return undefined;
  }
  return {
    ...(a === undefined ? {} : { agent: a }),
    ...(o === undefined ? {} : { org: o }),
    ...(r === undefined ? {} : { repo: r }),
  };
};

const memoryDbFlag = Flag.String("database").pipe(
  Flag.withDescription("Path to a saved Lion database JSON file")
);

const tenantOrgFlag = Flag.String("org").pipe(
  Flag.withDescription("Optional tenant organization scope"),
  Flag.optional
);

const tenantRepoFlag = Flag.String("repo").pipe(
  Flag.withDescription("Optional tenant repository scope"),
  Flag.optional
);

const tenantAgentFlag = Flag.String("agent").pipe(
  Flag.withDescription("Optional tenant agent scope"),
  Flag.optional
);

const memoryDistillCommand = Command.make(
  "distill",
  {
    agent: tenantAgentFlag,
    candidatesFile: Argument.String("candidates").pipe(
      Argument.withDescription(
        "Path to JSON array or { candidates } file of extracted trace memory candidates"
      )
    ),
    database: memoryDbFlag,
    org: tenantOrgFlag,
    printProgram: Flag.Boolean("program").pipe(Flag.withDefault(false)),
    repo: tenantRepoFlag,
    runId: Flag.String("run-id").pipe(
      Flag.withDescription("Target trace_run id to distill")
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const rawJson = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.candidatesFile, "utf8"),
      });
      const parsed = yield* Effect.try({
        catch: toUserError,
        try: () => JSON.parse(rawJson),
      });
      const candidates = Array.isArray(parsed)
        ? parsed
        : ((parsed as Record<string, unknown>).candidates ?? []);
      const loaded = yield* readDatabaseOrEmpty(args.database);
      const tenant = buildTenantArgFromFlags(args.org, args.repo, args.agent);
      const planned = yield* Effect.try({
        catch: toUserError,
        try: () =>
          planMemoryDistillForSurface(loaded.store, {
            candidates,
            runId: args.runId,
            ...(tenant === undefined ? {} : { tenant }),
          }),
      });
      if (args.printProgram) {
        yield* Console.log(JSON.stringify(planned.program, null, 2));
        return;
      }
      yield* run(planned.program, stdlib, { database: loaded.store });
      const saved = yield* saveDatabase(loaded.store);
      const jsonText = yield* writeJson(saved);
      yield* Effect.tryPromise({
        catch: toUserError,
        try: () => writeFile(args.database, `${jsonText}\n`, "utf8"),
      });
      return yield* Console.log(
        JSON.stringify(
          {
            acceptedCount: planned.acceptedCount,
            acceptedIds: planned.acceptedIds,
            contaminatedSkipped: planned.contaminatedSkipped,
            database: args.database,
            proposalCount: planned.proposalCount,
            rejected: planned.rejected,
            rejectedCount: planned.rejectedCount,
            runId: planned.runId,
            tenant: planned.tenant,
          },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Distill candidate memories from an ingested trace with DecisionFloors, step-citation attachment, and proposal-only untrusted staging"
  )
);

const memoryConsolidateCommand = Command.make(
  "consolidate",
  {
    agent: tenantAgentFlag,
    database: memoryDbFlag,
    l0MaxEntries: Flag.Int("l0-max-entries").pipe(Flag.withDefault(16)),
    org: tenantOrgFlag,
    printProgram: Flag.Boolean("program").pipe(Flag.withDefault(false)),
    repo: tenantRepoFlag,
  },
  (args) =>
    Effect.gen(function* () {
      const loaded = yield* readDatabaseOrEmpty(args.database);
      const tenant = buildTenantArgFromFlags(args.org, args.repo, args.agent);
      const planned = yield* Effect.try({
        catch: toUserError,
        try: () =>
          planMemoryConsolidateForSurface(loaded.store, {
            l0MaxEntries: args.l0MaxEntries,
            ...(tenant === undefined ? {} : { tenant }),
          }),
      });
      if (args.printProgram) {
        yield* Console.log(JSON.stringify(planned.program, null, 2));
        return;
      }
      yield* run(planned.program, stdlib, { database: loaded.store });
      const saved = yield* saveDatabase(loaded.store);
      const jsonText = yield* writeJson(saved);
      yield* Effect.tryPromise({
        catch: toUserError,
        try: () => writeFile(args.database, `${jsonText}\n`, "utf8"),
      });
      return yield* Console.log(
        JSON.stringify(
          {
            database: args.database,
            projectedCount: planned.projectedIds.length,
            projectedIds: planned.projectedIds,
            tenant: planned.tenant,
          },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Consolidate approved procedural and guardrail memories into cache-stable ascending-ID L0 working-memory entries"
  )
);

const memoryAuditCommand = Command.make(
  "audit",
  {
    agent: tenantAgentFlag,
    database: memoryDbFlag,
    org: tenantOrgFlag,
    repo: tenantRepoFlag,
  },
  (args) =>
    Effect.gen(function* () {
      const loaded = yield* readDatabaseOrEmpty(args.database);
      const tenant = buildTenantArgFromFlags(args.org, args.repo, args.agent);
      const report = yield* Effect.try({
        catch: toUserError,
        try: () =>
          auditMemorySurface(loaded.store, {
            ...(tenant === undefined ? {} : { tenant }),
          }),
      });
      return yield* Console.log(JSON.stringify(report, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Audit trace provenance, contaminated passes, pending human proposals, PoEM attestations, compiled workflows, and tenant scope"
  )
);

const memoryCompileCommand = Command.make(
  "compile",
  {
    agent: tenantAgentFlag,
    agentCost: Flag.Int("agent-cost").pipe(Flag.withDefault(50_000)),
    compileCost: Flag.Int("compile-cost").pipe(Flag.withDefault(200_000)),
    database: memoryDbFlag,
    expectedRuns: Flag.Int("expected-runs").pipe(Flag.withDefault(10)),
    minTraces: Flag.Int("min-traces").pipe(Flag.withDefault(3)),
    org: tenantOrgFlag,
    printProgram: Flag.Boolean("program").pipe(Flag.withDefault(false)),
    repo: tenantRepoFlag,
    taskFamily: Flag.String("task-family").pipe(
      Flag.withDescription("Task family name for the compiled workflow")
    ),
    workflowCost: Flag.Int("workflow-cost").pipe(Flag.withDefault(1000)),
  },
  (args) =>
    Effect.gen(function* () {
      const loaded = yield* readDatabaseOrEmpty(args.database);
      const tenant = buildTenantArgFromFlags(args.org, args.repo, args.agent);
      const planned = yield* Effect.try({
        catch: toUserError,
        try: () =>
          planWorkflowCompileForSurface(loaded.store, {
            agentRunCostMicroUsd: args.agentCost,
            compileCostMicroUsd: args.compileCost,
            expectedRuns: args.expectedRuns,
            minTraces: args.minTraces,
            taskFamily: args.taskFamily,
            ...(tenant === undefined ? {} : { tenant }),
            workflowRunCostMicroUsd: args.workflowCost,
          }),
      });
      if (args.printProgram) {
        yield* Console.log(JSON.stringify(planned.program, null, 2));
        return;
      }
      if (planned.compiled) {
        yield* run(planned.program, stdlib, { database: loaded.store });
        const saved = yield* saveDatabase(loaded.store);
        const jsonText = yield* writeJson(saved);
        yield* Effect.tryPromise({
          catch: toUserError,
          try: () => writeFile(args.database, `${jsonText}\n`, "utf8"),
        });
      }
      return yield* Console.log(
        JSON.stringify(
          {
            compiled: planned.compiled,
            database: args.database,
            errors: planned.errors,
            minBreakevenRuns: planned.minBreakevenRuns,
            reason: planned.reason,
            tenant: planned.tenant,
            verifiedTraceCount: planned.verifiedTraceCount,
            workflowId: planned.workflowId,
          },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Compile k >= 3 diverse verified traces into a deterministic typed Lion workflow gated by recurrence break-even"
  )
);

const memoryQueryCommand = Command.make(
  "query",
  {
    agent: tenantAgentFlag,
    database: memoryDbFlag,
    limit: Flag.Int("limit").pipe(
      Flag.withDescription("Maximum rows or hybrid search hits to return"),
      Flag.optional
    ),
    org: tenantOrgFlag,
    relation: Flag.String("relation").pipe(
      Flag.withDefault("procedural_memory")
    ),
    repo: tenantRepoFlag,
    semanticQuery: Flag.String("semantic-query").pipe(
      Flag.withDescription(
        "Optional natural-language hybrid BM25 + RaBitQ ANN query"
      ),
      Flag.optional
    ),
    topic: Flag.String("topic").pipe(
      Flag.withDescription("Optional topic filter"),
      Flag.optional
    ),
    validAt: Flag.Int("valid-at").pipe(
      Flag.withDescription("Optional event-time validAtMs timestamp"),
      Flag.optional
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const loaded = yield* readDatabaseOrEmpty(args.database);
      const tenant = buildTenantArgFromFlags(args.org, args.repo, args.agent);
      const lim = Option.getOrUndefined(args.limit);
      const sem = Option.getOrUndefined(args.semanticQuery);
      const top = Option.getOrUndefined(args.topic);
      const valAt = Option.getOrUndefined(args.validAt);
      const evalReadOnly = (prog: unknown) =>
        Effect.gen(function* () {
          const res = yield* run(prog, stdlib, {
            database: loaded.store,
            permissions: { readOnly: true },
          });
          return { revision: 0, value: res };
        });
      const report = yield* queryMemorySurface(loaded.store, evalReadOnly, {
        ...(lim === undefined ? {} : { limit: lim }),
        relation: args.relation,
        ...(sem === undefined ? {} : { semanticQuery: sem }),
        ...(tenant === undefined ? {} : { tenant }),
        ...(top === undefined ? {} : { topic: top }),
        ...(valAt === undefined ? {} : { validAtMs: valAt }),
      });
      return yield* Console.log(JSON.stringify(report, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Query distilled trace memories with bi-temporal filtering, tenant partitioning, and optional hybrid BM25 + RaBitQ ANN semantic search"
  )
);

export const memoryCommand = Command.make("memory").pipe(
  Command.withSubcommands([
    traceIngestCommand,
    memoryDistillCommand,
    memoryConsolidateCommand,
    memoryQueryCommand,
    memoryAuditCommand,
    memoryCompileCommand,
  ]),
  Command.withDescription(
    "Ingest, distill, consolidate, query, audit, and compile agent execution trace memories"
  )
);
