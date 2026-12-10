/**
 * Read-only analysis, scoped evaluation, receipts, act previews, schema & ontology introspection, full-text search, OSSIE import/export, CALM analysis, and citation-staleness operations for `LionRuntimeSession`.
 */

import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  applyJsonPatches,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { extractHoles, lint } from "@lionlang/core/analysis/lint";
import { LogicError, PermissionError } from "@lionlang/core/errors/evaluation";
import { runWithMetrics } from "@lionlang/core/evaluation/evaluate";
import { runIncomplete } from "@lionlang/core/evaluation/incomplete";
import { countBaseFacts } from "@lionlang/core/evaluation/sandbox";
import { decodeWire, encodeWire } from "@lionlang/core/evaluation/wire";
import { analyzeCalm, type CalmAnalysis } from "@lionlang/core/logic/calm";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import {
  type DescribeRelationOptions,
  describeRelation,
  type SearchRelationOptions,
  searchFulltext,
} from "@lionlang/core/logic/fts";
import type {
  ReadConsistency,
  ReadReplica,
} from "@lionlang/core/logic/journal";
import {
  databaseToJsonSchema,
  lionProgramJsonSchema,
  type ProgramSchemaMode,
} from "@lionlang/core/logic/json-schema";
import {
  checkAnswerable,
  discoverForeignKeys,
  findJoinPath,
  probeEmptyQuery,
  searchOntology,
} from "@lionlang/core/logic/ontology";
import {
  type ActPreview,
  previewActs as previewActsInJournal,
} from "@lionlang/core/logic/reconcile";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";
import {
  computeFactsSinceWritten,
  type FactsSinceWrittenResult,
  type ParsedFactsSinceWrittenArgs,
} from "./citation-ingest.ts";
import {
  buildWriterConsistencyMeta,
  hasConsistencyOptions,
} from "./mcp-protocol.ts";
import type { McpSessionContext } from "./mcp-session-ops.ts";
import { wrapProgramWithDomainScope } from "./mcp-ui-resources.ts";
import {
  exportOssieBundle,
  importOssieBundle,
  type OssieBundle,
} from "./ossie.ts";

export interface EvalReadOnlyOptions {
  readonly allowFallback?: boolean;
  readonly consistency?: ReadConsistency;
  readonly incomplete?: boolean;
  readonly maxStalenessMs?: number;
  readonly minRevision?: number;
  readonly scopeDomain?: string;
}

export interface McpPreviewActsOptions {
  readonly branch?: string;
  readonly wantRelation?: string;
}

export interface McpProgramSchemaOptions {
  readonly branch?: string;
  readonly mode?: ProgramSchemaMode;
  readonly strictCalls?: boolean;
}

export interface McpSearchOntologyOptions {
  readonly branch?: string;
  readonly limit?: number;
  readonly seenRelations?: readonly string[];
}

export interface McpSearchContentOptions {
  readonly allowSpilled?: boolean;
  readonly branch?: string;
  readonly limit?: number;
  readonly relation?: string;
}

export interface McpDescribeRelationOptions {
  readonly branch?: string;
  readonly cursor?: number;
  readonly includeSamples?: boolean;
  readonly limit?: number;
  readonly relation?: string;
}

export interface McpDiscoverForeignKeysOptions {
  readonly branch?: string;
  readonly includeInferred?: boolean;
  readonly minContainment?: number;
}

export interface McpExportOssieOptions {
  readonly branch?: string;
  readonly includeInferredFks?: boolean;
  readonly modelName?: string;
}

export type McpImportOssieBundle =
  | Partial<OssieBundle>
  | {
      readonly mappingYaml?: string;
      readonly ontologyYaml?: string;
      readonly semanticModelYaml: string;
    };

export const resolveEffectiveScopeDomain = (
  pinnedScope: string | undefined,
  requestedScope: string | undefined
): Effect.Effect<string | undefined, PermissionError> => {
  const isPinned =
    pinnedScope !== undefined && pinnedScope !== "" && pinnedScope !== "all";
  const hasReq = requestedScope !== undefined && requestedScope !== "";
  if (isPinned && hasReq && requestedScope !== pinnedScope) {
    return Effect.fail(
      new PermissionError({
        action: "eval",
        message: `Scope denied: requested scopeDomain "${requestedScope}" outside pinned session scope "${pinnedScope}".`,
        target: requestedScope,
      })
    );
  }
  const effective = requestedScope ?? pinnedScope;
  return Effect.succeed(
    effective !== undefined && effective !== "" && effective !== "all"
      ? effective
      : undefined
  );
};

export const checkSession = (
  session: McpSessionContext,
  program: unknown,
  applyFixes = false
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    const decoded = yield* decodeWire(program);
    const db = session.database;
    const env: Record<string, unknown> = {
      ...session.environment,
      ...Object.fromEntries([...db.relations.keys()].map((k) => [k, null])),
      ...Object.fromEntries([...db.schemas.keys()].map((k) => [k, null])),
    };
    const tree = analyze(decoded as LionExpressionType, env);
    const diagnostics = flattenAnalysis(tree)
      .filter((n) => n.diagnostic !== undefined || n.warning !== undefined)
      .map((n) => ({
        at: n.pointer,
        ...(n.diagnostic === undefined ? {} : { error: n.diagnostic }),
        ...(n.warning === undefined ? {} : { warning: n.warning }),
      }));
    const declared = [...db.relations.keys()];
    const lints = yield* lint(decoded, declared, db);
    const fixes = yield* suggestFixes(decoded, { declared, environment: env });
    const holes = extractHoles(decoded);
    const ok = diagnostics.every((d) => d.error === undefined);
    const patched = applyFixes
      ? applyJsonPatches(
          decoded,
          fixes.flatMap((f) => f.patch)
        )
      : undefined;
    return {
      diagnostics,
      fixes,
      holes,
      lints,
      ok,
      ...(patched === undefined ? {} : { patched }),
    };
  });

const evalOnReplica = (
  session: McpSessionContext,
  replica: ReadReplica,
  decoded: unknown,
  options: {
    readonly allowFallback?: boolean;
    readonly consistency?: ReadConsistency;
    readonly maxStalenessMs?: number;
    readonly minRevision?: number;
  }
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    let capturedMetrics: unknown;
    const result = yield* replica.readWithConsistency(decoded, {
      ...(options.allowFallback === undefined
        ? {}
        : { allowFallback: options.allowFallback }),
      ...(options.consistency === undefined
        ? {}
        : { consistency: options.consistency }),
      ...(session.limits === undefined ? {} : { limits: session.limits }),
      ...(options.maxStalenessMs === undefined
        ? {}
        : { maxStalenessMs: options.maxStalenessMs }),
      ...(options.minRevision === undefined
        ? {}
        : { minRevision: options.minRevision }),
      onMetrics: (m) => {
        capturedMetrics = m;
      },
    });
    const diagnostics =
      Array.isArray(result.value) && result.value.length === 0
        ? probeEmptyQuery(replica.database, decoded)
        : [];
    return {
      consistency: result.consistency,
      consistencyFallback: result.consistencyFallback,
      ...(diagnostics.length === 0 ? {} : { diagnostics }),
      ...(result.fallbackReason === undefined
        ? {}
        : { fallbackReason: result.fallbackReason }),
      ...(capturedMetrics === undefined ? {} : { metrics: capturedMetrics }),
      revision: result.revision,
      stalenessMs: result.stalenessMs,
      value: result.value,
    };
  });

const assertMinRevision = (
  revision: number,
  options?: {
    readonly allowFallback?: boolean;
    readonly minRevision?: number;
  }
): Effect.Effect<void, LogicError> => {
  const minRev = options?.minRevision;
  if (
    minRev !== undefined &&
    revision < minRev &&
    options?.allowFallback !== true
  ) {
    return Effect.fail(
      new LogicError({
        message: `Replica revision ${revision} is behind requested minRevision ${minRev}.`,
      })
    );
  }
  return Effect.void;
};

const evalIncompleteTarget = (
  session: McpSessionContext,
  decoded: unknown,
  target: { readonly database: LogicDatabase; readonly revision: number }
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    const report = yield* runIncomplete(decoded, session.environment, {
      database: target.database,
      ...(session.limits === undefined ? {} : { limits: session.limits }),
      permissions: { readOnly: true },
    });
    return {
      holeReport: report,
      revision: target.revision,
      value: encodeWire(report.partialResult),
    };
  });

export const evalReadOnlySession = (
  session: McpSessionContext,
  program: unknown,
  branchName?: string,
  options?: EvalReadOnlyOptions
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    const target = session.resolveReadable(branchName);
    if (target === undefined) {
      return yield* Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    const effectiveScope = yield* resolveEffectiveScopeDomain(
      session.scopeDomain,
      options?.scopeDomain
    );
    const decodedRaw = yield* decodeWire(program);
    const decoded =
      effectiveScope === undefined
        ? decodedRaw
        : wrapProgramWithDomainScope(
            target.database,
            decodedRaw,
            effectiveScope
          );
    const hasConsistency = hasConsistencyOptions(options);
    if (
      session.replica !== undefined &&
      branchName === undefined &&
      hasConsistency &&
      options !== undefined
    ) {
      return yield* evalOnReplica(session, session.replica, decoded, options);
    }
    yield* assertMinRevision(target.revision, options);
    if (options?.incomplete === true) {
      return yield* evalIncompleteTarget(session, decoded, target);
    }
    const evaluated = yield* runWithMetrics(decoded, session.environment, {
      database: target.database,
      ...(session.limits === undefined ? {} : { limits: session.limits }),
      permissions: { readOnly: true },
    });
    const diagnostics =
      Array.isArray(evaluated.value) && evaluated.value.length === 0
        ? probeEmptyQuery(target.database, decoded)
        : [];
    return {
      ...(hasConsistency
        ? buildWriterConsistencyMeta(target.revision, options)
        : {}),
      ...(diagnostics.length === 0 ? {} : { diagnostics }),
      metrics: evaluated.metrics,
      revision: target.revision,
      value: evaluated.value,
    };
  });

export const getCommitReceiptSession = (
  session: McpSessionContext,
  idempotencyKey: string,
  branchName?: string
): Effect.Effect<Record<string, unknown> | undefined, unknown> =>
  Effect.gen(function* () {
    const target = session.resolveReadable(branchName);
    if (target === undefined) {
      return yield* Effect.fail(new Error(`Unknown branch "${branchName}".`));
    }
    const receipt = yield* target.getReceipt(idempotencyKey);
    if (receipt === undefined) {
      return undefined;
    }
    return {
      found: true,
      idempotencyKey: receipt.idempotencyKey,
      revision: receipt.revision,
      value: receipt.value,
    };
  });

export const previewActsSession = (
  session: McpSessionContext,
  program: unknown,
  options: McpPreviewActsOptions = {}
): Effect.Effect<ActPreview & { readonly revision: number }, unknown> =>
  Effect.gen(function* () {
    const target = session.resolveJournal(options.branch);
    if (target === undefined) {
      return yield* Effect.fail(
        new Error(
          options.branch === undefined
            ? "previewActs requires a writer journal."
            : `Unknown branch "${options.branch}".`
        )
      );
    }
    const decoded = yield* decodeWire(program);
    const preview = yield* previewActsInJournal(
      target,
      decoded,
      options.wantRelation === undefined
        ? undefined
        : { wantRelation: options.wantRelation }
    );
    return { ...preview, revision: target.revision };
  });

export const programSchemaSession = (
  session: McpSessionContext,
  options: McpProgramSchemaOptions = {}
) => {
  const target = session.resolveReadable(options.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
  }
  return Effect.succeed(
    lionProgramJsonSchema({
      database: target.database,
      functions: Object.keys(session.environment),
      ...(options.mode === undefined ? {} : { mode: options.mode }),
      ...(options.strictCalls === undefined
        ? {}
        : { strictCalls: options.strictCalls }),
    })
  );
};

export const inspectSession = (
  session: McpSessionContext,
  branchName?: string
) => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  const db = target.database;
  return Effect.succeed({
    branches: [...session.branches.keys()].sort(),
    foreignKeys: discoverForeignKeys(db),
    invariants: db.invariants.length,
    jsonSchemas: databaseToJsonSchema(db),
    mode: session.mode,
    relations: [...db.relations.values()].map((r) => ({
      ...(r.certified === undefined ? {} : { certified: r.certified }),
      columns: r.columns,
      ...(r.description === undefined ? {} : { description: r.description }),
      facts: db.facts.get(r.name)?.size ?? 0,
      ...(r.fulltext === undefined ? {} : { fulltext: r.fulltext }),
      name: r.name,
      ...(r.references === undefined ? {} : { references: r.references }),
      ...(r.synonyms === undefined ? {} : { synonyms: r.synonyms }),
    })),
    revision: target.revision,
    rules: db.rules.length,
    schemas: [...db.schemas.keys()].sort(),
    totalFacts: countBaseFacts(db),
  });
};

export const searchOntologySession = (
  session: McpSessionContext,
  query: string,
  options: McpSearchOntologyOptions = {}
) => {
  const target = session.resolveReadable(options.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
  }
  const hits = searchOntology(target.database, query, {
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.seenRelations === undefined
      ? {}
      : { seenRelations: options.seenRelations }),
  });
  return Effect.succeed({ hits, query, revision: target.revision });
};

export const searchContentSession = (
  session: McpSessionContext,
  query: string,
  options: McpSearchContentOptions = {}
): Effect.Effect<Record<string, unknown>, unknown> => {
  const target = session.resolveReadable(options.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
  }
  const searchOpts: SearchRelationOptions = {
    ...(options.allowSpilled === undefined
      ? {}
      : { allowSpilled: options.allowSpilled }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  };
  const db = target.database;
  const maxHits = options.limit ?? 20;
  return Effect.gen(function* () {
    if (options.relation !== undefined) {
      const hits = yield* searchFulltext(
        db,
        options.relation,
        query,
        searchOpts
      );
      return {
        contentHits: hits.map((h) => ({ ...h, relation: options.relation })),
        query,
        revision: target.revision,
      };
    }
    const combined: Array<
      Record<string, unknown> & {
        readonly relation: string;
        readonly score: number;
      }
    > = [] as Array<
      Record<string, unknown> & {
        readonly relation: string;
        readonly score: number;
      }
    >;
    for (const rel of db.relations.values()) {
      if (rel.fulltext === undefined || rel.fulltext.length === 0) {
        continue;
      }
      const hits = yield* searchFulltext(db, rel.name, query, searchOpts);
      for (const h of hits) {
        combined.push({ ...h, relation: rel.name });
      }
    }
    combined.sort((a, b) =>
      b.score === a.score
        ? a.relation.localeCompare(b.relation)
        : b.score - a.score
    );
    return {
      contentHits: combined.slice(0, maxHits),
      query,
      revision: target.revision,
    };
  });
};

export const describeRelationSession = (
  session: McpSessionContext,
  options: McpDescribeRelationOptions = {}
): Effect.Effect<Record<string, unknown>, unknown> => {
  const target = session.resolveReadable(options.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
  }
  const describeOpts: DescribeRelationOptions = {
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    ...(options.includeSamples === undefined
      ? {}
      : { includeSamples: options.includeSamples }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  };
  return Effect.map(
    describeRelation(target.database, options.relation, describeOpts),
    (result) =>
      Array.isArray(result)
        ? { relations: result, revision: target.revision }
        : { ...result, revision: target.revision }
  );
};

export const checkAnswerableSession = (
  session: McpSessionContext,
  input: string | readonly string[],
  branchName?: string
) => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  return Effect.succeed({
    ...checkAnswerable(target.database, input),
    revision: target.revision,
  });
};

export const discoverForeignKeysSession = (
  session: McpSessionContext,
  options: McpDiscoverForeignKeysOptions = {}
) => {
  const target = session.resolveReadable(options.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
  }
  return Effect.succeed({
    foreignKeys: discoverForeignKeys(target.database, {
      ...(options.includeInferred === undefined
        ? {}
        : { includeInferred: options.includeInferred }),
      ...(options.minContainment === undefined
        ? {}
        : { minContainment: options.minContainment }),
    }),
    revision: target.revision,
  });
};

export const findJoinPathSession = (
  session: McpSessionContext,
  from: string,
  to: string,
  branchName?: string
) => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  const path = findJoinPath(target.database, from, to);
  return Effect.succeed({
    found: path !== undefined,
    from,
    path: path ?? [],
    revision: target.revision,
    to,
  });
};

export const exportOssieSession = (
  session: McpSessionContext,
  options: McpExportOssieOptions = {}
) => {
  const target = session.resolveReadable(options.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${options.branch}".`));
  }
  const files = exportOssieBundle(target.database, {
    ...(options.includeInferredFks === undefined
      ? {}
      : { includeInferredFks: options.includeInferredFks }),
    ...(options.modelName === undefined
      ? {}
      : { modelName: options.modelName }),
  });
  return Effect.succeed({ files, format: "ossie", revision: target.revision });
};

export const importOssieSession = (
  session: McpSessionContext,
  bundle: McpImportOssieBundle,
  branchName?: string
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    const imported = yield* Effect.try({
      catch: (err) => err,
      try: () => importOssieBundle(bundle),
    });
    if (imported.relations.length === 0) {
      return {
        changed: false,
        importedRelations: [],
        revision: session.revision,
      };
    }
    const committed = yield* session.commit(imported.program, {
      ...(branchName === undefined ? {} : { branch: branchName }),
      meta: { format: "ossie", kind: "ossie-import" },
    });
    return { ...committed, importedRelations: imported.relations };
  });

export const calmSession = (
  session: McpSessionContext,
  branchName?: string
): Effect.Effect<CalmAnalysis & { readonly revision: number }, Error> => {
  const target = session.resolveReadable(branchName);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${branchName}".`));
  }
  return Effect.succeed({
    ...analyzeCalm(target.database),
    revision: target.revision,
  });
};

export const factsSinceWrittenSession = (
  session: McpSessionContext,
  args: ParsedFactsSinceWrittenArgs
): Effect.Effect<FactsSinceWrittenResult, Error> => {
  const target = session.resolveReadable(args.branch);
  if (target === undefined) {
    return Effect.fail(new Error(`Unknown branch "${args.branch}".`));
  }
  return Effect.succeed(
    computeFactsSinceWritten(
      target.database,
      args.sinceRevision,
      args.citedFactIds,
      args
    )
  );
};
