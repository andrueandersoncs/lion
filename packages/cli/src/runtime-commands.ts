/**
 * Server (HTTP/SSE/MCP), stdio MCP, JSON Schema generation, Apache Ossie export/import, and declarative ingestion CLI commands.
 */

import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  dirname,
  join as joinPath,
  relative as relativePath,
  resolve as resolvePath,
} from "node:path";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson, writeJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  lionProgramJsonSchema,
  type ProgramSchemaMode,
} from "@lionlang/core/logic/json-schema";
import { loadDatabase, saveDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import {
  computeArchitectureDiffBlastRadius,
  contractReportToCatalogSnapshot,
  renderArchitectureDiffMarkdown,
} from "./arch-diff.ts";
import {
  buildExecutionLimits,
  validateExecutionLimits,
} from "./execution-limits-kernel.ts";
import { toUserError } from "./holes-command.ts";
import {
  type CsvDialectOptions,
  type IngestionManifest,
  type IngestionReport,
  ingestContractSpecFromFile,
  ingestCsvText,
  ingestFromDirectory,
} from "./ingest.ts";
import { serveMcpStdio } from "./mcp.ts";
import { startLionServer } from "./server.ts";
import { formatJsonParseErrorWithCaret } from "./span-caret.ts";
import { openStoreFromSpec } from "./storage.ts";

const contentHashForLive = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

export const readDatabaseOrEmpty = (
  path: string
): Effect.Effect<
  { readonly existed: boolean; readonly store: LogicDatabase },
  unknown
> => {
  return Effect.gen(function* () {
    const text = yield* Effect.tryPromise({
      catch: (cause) => cause,
      try: async () => {
        try {
          return await readFile(path, "utf8");
        } catch (err) {
          if (
            typeof err === "object" &&
            err !== null &&
            !Array.isArray(err) &&
            !(err === null) &&
            (err as { readonly code?: string }).code === "ENOENT"
          ) {
            return undefined;
          }
          throw err;
        }
      },
    });
    if (text === undefined) {
      return { existed: false, store: new LogicDatabase() };
    }
    const saved = yield* readJson(text);
    const store = yield* loadDatabase(saved, stdlib);
    return { existed: true, store };
  });
};

const dbOptFlag = Flag.String("database").pipe(
  Flag.withDescription("Path to a saved Lion database file"),
  Flag.optional
);

const maxStepsFlag = Flag.Int("max-steps").pipe(
  Flag.withDescription("Maximum evaluation steps per request"),
  Flag.optional
);

const maxMsFlag = Flag.Int("max-ms").pipe(
  Flag.withDescription(
    "Cooperative wall-clock time limit in milliseconds per request"
  ),
  Flag.optional
);

const maxFactsFlag = Flag.Int("max-facts").pipe(
  Flag.withDescription("Maximum base facts allowed in the database"),
  Flag.optional
);

const serveReadOnlyFlag = Flag.Boolean("read-only").pipe(
  Flag.withDescription("Disallow all persistent database mutations"),
  Flag.withDefault(false)
);

const storeFlag = Flag.String("store").pipe(
  Flag.withDescription(
    "Durable object store backing the journal: local dir, file:///path, sqlite:///path.db, or sqlite://:memory:"
  ),
  Flag.optional
);

const replicaFlag = Flag.Boolean("replica").pipe(
  Flag.withDescription(
    "Run as a read-only SWMR replica tailing --store without fencing the writer"
  ),
  Flag.withDefault(false)
);

const scopeDomainFlag = Flag.String("scope-domain").pipe(
  Flag.withDescription("Optional domain scope identifier"),
  Flag.optional
);

export const serveCommand = Command.make(
  "serve",
  {
    allowInsecureNoAuth: Flag.Boolean("allow-insecure-no-auth").pipe(
      Flag.withDefault(false)
    ),
    scopeDomain: scopeDomainFlag,
    authToken: Flag.String("auth-token").pipe(Flag.optional),
    compactEvery: Flag.Int("compact-every").pipe(Flag.withDefault(0)),
    corsOrigins: Flag.String("cors-origin").pipe(
      Flag.withDescription(
        'Exact browser Origin to allow via CORS (repeatable; never "*")'
      ),
      Flag.atLeast(0)
    ),
    groupCommitMs: Flag.Int("group-commit-ms").pipe(Flag.withDefault(0)),
    host: Flag.String("host").pipe(Flag.withDefault("127.0.0.1")),
    live: Flag.String("live").pipe(Flag.optional),
    maxBodyBytes: Flag.Int("max-body-bytes").pipe(Flag.optional),
    maxFacts: maxFactsFlag,
    maxMs: maxMsFlag,
    maxSteps: maxStepsFlag,
    peerSyncMs: Flag.Int("peer-sync-ms").pipe(Flag.withDefault(5000)),
    peers: Flag.String("peer").pipe(Flag.atLeast(0)),
    port: Flag.Int("port").pipe(Flag.withDefault(4100)),
    readOnly: serveReadOnlyFlag,
    replica: replicaFlag,
    store: storeFlag,
    syncMs: Flag.Int("sync-ms").pipe(Flag.withDefault(1000)),
  },
  (args) =>
    Effect.gen(function* () {
      if (args.port < 1 || args.port > 65_535) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error("Port must be between 1 and 65535."),
          })
        );
      }
      const storeSpec = Option.getOrUndefined(args.store);
      if (args.replica && storeSpec === undefined) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error("--replica requires --store <path-or-url>."),
          })
        );
      }
      const opened =
        storeSpec === undefined
          ? undefined
          : yield* openStoreFromSpec(storeSpec, {
              replica: args.replica,
            }).pipe(Effect.mapError(toUserError));
      const livePath = Option.getOrUndefined(args.live);
      if (livePath !== undefined) {
        const initialText = yield* Effect.tryPromise({
          catch: toUserError,
          try: () => readFile(livePath, "utf8"),
        });
        const liveHash = contentHashForLive(initialText);
        const parsedLive = yield* readJson(initialText).pipe(
          Effect.mapError(toUserError)
        );
        const nodes = flattenAnalysis(
          analyze(parsedLive as LionExpressionType, stdlib)
        );
        const ok = nodes.every((n) => n.diagnostic === undefined);
        yield* Console.log(
          JSON.stringify({
            liveHotSwap: {
              file: livePath,
              hash: liveHash,
              verified: ok,
            },
          })
        );
      }
      const maxStepsVal = Option.getOrUndefined(args.maxSteps);
      const maxMsVal = Option.getOrUndefined(args.maxMs);
      const maxFactsVal = Option.getOrUndefined(args.maxFacts);
      const serveLimitErr = validateExecutionLimits(
        maxStepsVal,
        maxMsVal,
        maxFactsVal
      );
      if (serveLimitErr !== undefined) {
        return yield* Effect.fail(
          new CliError.UserError({ cause: new Error(serveLimitErr) })
        );
      }
      const limitsObj = buildExecutionLimits(
        maxStepsVal,
        maxMsVal,
        maxFactsVal
      );
      const serverOpts: Record<string, unknown> = {
        host: args.host,
        port: args.port,
      };
      if (args.allowInsecureNoAuth) {
        serverOpts.allowInsecureNoAuth = true;
      }
      const resolvedAuth =
        Option.getOrUndefined(args.authToken) ?? process.env.LION_AUTH_TOKEN;
      let autoTokenPath: string | undefined;
      if (resolvedAuth !== undefined) {
        serverOpts.authToken = resolvedAuth;
      } else if (!args.allowInsecureNoAuth) {
        const generatedAuth = randomBytes(24).toString("base64url");
        const tokDir = joinPath(tmpdir(), "lion-serve");
        const tokFile = joinPath(tokDir, `token-${args.port}`);
        yield* Effect.tryPromise({
          catch: toUserError,
          try: async () => {
            await mkdir(tokDir, { mode: 448, recursive: true });
            await writeFile(tokFile, `${generatedAuth}\n`, {
              encoding: "utf8",
              mode: 384,
            });
            return await chmod(tokFile, 384);
          },
        });
        autoTokenPath = tokFile;
        serverOpts.authToken = generatedAuth;
      }
      if (args.corsOrigins.length > 0) {
        serverOpts.corsOrigins = args.corsOrigins;
      }
      if (args.compactEvery > 0) {
        serverOpts.compactEvery = args.compactEvery;
      }
      if (args.groupCommitMs > 0) {
        serverOpts.groupCommitMs = args.groupCommitMs;
      }
      const maxBodyVal = Option.getOrUndefined(args.maxBodyBytes);
      if (maxBodyVal !== undefined) {
        serverOpts.maxBodyBytes = maxBodyVal;
      }
      if (limitsObj !== undefined) {
        serverOpts.limits = limitsObj;
      }
      if (opened !== undefined) {
        serverOpts.objectStoreJournal = opened.journalStore;
        serverOpts.store = opened.journalStore;
      }
      if (args.peers.length > 0) {
        serverOpts.peerSyncMs = args.peerSyncMs;
        serverOpts.peers = args.peers;
      }
      if (args.readOnly || args.replica) {
        serverOpts.permissions = { readOnly: true };
      }
      if (args.replica) {
        serverOpts.replica = true;
        serverOpts.replicaSyncMs = args.syncMs;
      }
      const serveScopeVal = Option.getOrUndefined(args.scopeDomain);
      if (serveScopeVal !== undefined && serveScopeVal.length > 0) {
        serverOpts.scopeDomain = serveScopeVal;
      }
      const running = yield* Effect.tryPromise({
        catch: toUserError,
        try: () =>
          startLionServer(
            serverOpts as unknown as Parameters<typeof startLionServer>[0]
          ),
      });
      yield* Console.log(
        `Lion server (${running.session.mode}) listening at ${running.url}${autoTokenPath === undefined ? "" : ` (bearer token mode 0600: ${autoTokenPath})`}`
      );
      return yield* Effect.never;
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Serve a sandboxed, journaled Lion HTTP + SSE + Streamable MCP API"
  )
);

export const mcpCommand = Command.make(
  "mcp",
  {
    maxFacts: maxFactsFlag,
    maxMs: maxMsFlag,
    maxSteps: maxStepsFlag,
    readOnly: serveReadOnlyFlag,
    replica: replicaFlag,
    scopeDomain: scopeDomainFlag,
    store: storeFlag,
  },
  (args) =>
    Effect.gen(function* () {
      const storeSpec = Option.getOrUndefined(args.store);
      if (args.replica && storeSpec === undefined) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error("--replica requires --store <path-or-url>."),
          })
        );
      }
      const opened =
        storeSpec === undefined
          ? undefined
          : yield* openStoreFromSpec(storeSpec, { replica: args.replica }).pipe(
              Effect.mapError(toUserError)
            );
      const maxStepsVal = Option.getOrUndefined(args.maxSteps);
      const maxMsVal = Option.getOrUndefined(args.maxMs);
      const maxFactsVal = Option.getOrUndefined(args.maxFacts);
      const mcpLimitErr = validateExecutionLimits(
        maxStepsVal,
        maxMsVal,
        maxFactsVal
      );
      if (mcpLimitErr !== undefined) {
        return yield* Effect.fail(
          new CliError.UserError({ cause: new Error(mcpLimitErr) })
        );
      }
      const mcpLimits = buildExecutionLimits(
        maxStepsVal,
        maxMsVal,
        maxFactsVal
      );
      const mcpOpts: Record<string, unknown> = {};
      if (mcpLimits !== undefined) {
        mcpOpts.limits = mcpLimits;
      }
      if (opened !== undefined) {
        mcpOpts.objectStoreJournal = opened.journalStore;
        mcpOpts.store = opened.journalStore;
      }
      if (args.readOnly || args.replica) {
        mcpOpts.permissions = { readOnly: true };
      }
      if (args.replica) {
        mcpOpts.replica = true;
      }
      const mcpScopeVal = Option.getOrUndefined(args.scopeDomain);
      if (mcpScopeVal !== undefined && mcpScopeVal.length > 0) {
        mcpOpts.scopeDomain = mcpScopeVal;
      }
      return yield* serveMcpStdio(
        mcpOpts as unknown as Parameters<typeof serveMcpStdio>[0]
      ).pipe(Effect.mapError(toUserError));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Run a Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio"
  )
);

export const schemaCommand = Command.make(
  "schema",
  {
    database: dbOptFlag,
    mode: Flag.String("mode").pipe(
      Flag.withDescription(
        "Constrained-decoding schema mode: full, query, or mutation (default: full)"
      ),
      Flag.withDefault("full")
    ),
    strict: Flag.Boolean("strict").pipe(
      Flag.withDescription(
        "Restrict array call heads strictly to known special forms, library functions, and declared relations/schemas"
      ),
      Flag.withDefault(false)
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const resolvedMode = (
        args.mode === "query" || args.mode === "mutation" ? args.mode : "full"
      ) as ProgramSchemaMode;
      const dbPath = Option.getOrUndefined(args.database);
      const store =
        dbPath === undefined
          ? undefined
          : (yield* readDatabaseOrEmpty(dbPath)).store;
      const schemaOpts = {
        functions: Object.keys(stdlib),
        mode: resolvedMode,
      } as Record<string, unknown>;
      if (!(store === undefined)) {
        schemaOpts.database = store;
      }
      if (args.strict) {
        schemaOpts.strictCalls = true;
      }
      const generated = lionProgramJsonSchema(
        schemaOpts as unknown as Parameters<typeof lionProgramJsonSchema>[0]
      );
      return yield* Console.log(JSON.stringify(generated, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Emit a Draft 2020-12 JSON Schema for valid Lion programs (optionally tailored to a --database)"
  )
);

export const ingestCommand = Command.make(
  "ingest",
  {
    contract: Flag.Boolean("contract").pipe(
      Flag.withDescription(
        "Ingest an AsyncAPI 3.0, OpenAPI 3.1, Apache Avro 1.12, or JSON Schema contract file (JSON or YAML) with safe root-contained local $ref resolution"
      ),
      Flag.withDefault(false)
    ),
    csv: Flag.Boolean("csv").pipe(
      Flag.withDescription(
        "Ingest a standalone CSV/TSV file (auto-enabled for .csv/.tsv paths)"
      ),
      Flag.withDefault(false)
    ),
    database: dbOptFlag,
    delimiter: Flag.String("delimiter").pipe(
      Flag.withDescription("Optional explicit CSV/TSV delimiter"),
      Flag.optional
    ),
    manifest: Argument.String("manifest").pipe(
      Argument.withDescription(
        "Path to a JSON ingestion manifest, a CSV/TSV file, or a contract file (with --contract)"
      )
    ),
    noHeader: Flag.Boolean("no-header").pipe(
      Flag.withDescription(
        "Treat the first CSV/TSV row as data rather than column headers"
      ),
      Flag.withDefault(false)
    ),
    printProgram: Flag.Boolean("program").pipe(
      Flag.withDescription(
        "Print the generated Lion program instead of the JSON summary"
      ),
      Flag.withDefault(false)
    ),
    relation: Flag.String("relation").pipe(
      Flag.withDescription(
        "Target Lion relation name when ingesting a standalone CSV/TSV file (default: csv_row)"
      ),
      Flag.optional
    ),
    root: Flag.String("root").pipe(
      Flag.withDescription(
        "Directory to scan for ingestion sources (defaults to the manifest file's directory)"
      ),
      Flag.optional
    ),
  },
  (args) =>
    Effect.gen(function* () {
      if (args.contract) {
        const cReport = yield* Effect.try({
          catch: toUserError,
          try: () =>
            ingestContractSpecFromFile(
              args.manifest,
              Option.getOrUndefined(args.root)
            ),
        });
        const cDbPath = Option.getOrUndefined(args.database);
        if (cDbPath !== undefined) {
          const cLoaded = yield* readDatabaseOrEmpty(cDbPath);
          yield* run(cReport.lionProgram, stdlib, { database: cLoaded.store });
          const cSaved = yield* saveDatabase(cLoaded.store);
          const cJson = yield* writeJson(cSaved);
          yield* Effect.tryPromise({
            catch: toUserError,
            try: () => writeFile(cDbPath, `${cJson}\n`, "utf8"),
          });
          yield* Console.log(
            JSON.stringify(
              {
                database: cDbPath,
                edges: cReport.edges,
                findings: cReport.findings,
                kind: cReport.kind,
                messages: cReport.messages.length,
                services: cReport.services,
                sha256: cReport.sha256,
                sourceUri: cReport.sourceUri,
              },
              null,
              2
            )
          );
          return;
        }
        if (args.printProgram) {
          yield* Console.log(JSON.stringify(cReport.lionProgram, null, 2));
          return;
        }
        yield* Console.log(
          JSON.stringify(
            {
              edges: cReport.edges,
              findings: cReport.findings,
              kind: cReport.kind,
              messages: cReport.messages.length,
              schemas: Object.keys(cReport.schemas),
              services: cReport.services,
              sha256: cReport.sha256,
              sourceUri: cReport.sourceUri,
            },
            null,
            2
          )
        );
        return;
      }
      const rawInput = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.manifest, "utf8"),
      });
      const isCsvMode =
        args.csv ||
        args.manifest.endsWith(".csv") ||
        args.manifest.endsWith(".tsv");
      let report: IngestionReport;
      if (isCsvMode) {
        const delimOpt = Option.getOrUndefined(args.delimiter);
        const relOpt = Option.getOrUndefined(args.relation);
        const csvOpts: CsvDialectOptions = {
          ...(delimOpt === undefined ? {} : { delimiter: delimOpt }),
          ...(args.noHeader ? { hasHeader: false } : {}),
        };
        report = yield* ingestCsvText(rawInput, {
          csv: csvOpts,
          ...(relOpt === undefined ? {} : { relation: relOpt }),
          sourcePath: args.manifest,
        });
      } else {
        const parsedManifest = yield* Effect.try({
          catch: (cause) =>
            toUserError(
              new Error(
                formatJsonParseErrorWithCaret(
                  rawInput,
                  cause instanceof Error ? cause.message : String(cause),
                  args.manifest
                )
              )
            ),
          try: () => JSON.parse(rawInput) as IngestionManifest,
        });
        const absManifest = resolvePath(args.manifest);
        const rootDir = resolvePath(
          Option.getOrElse(args.root, () => dirname(absManifest))
        );
        const manifestRel = relativePath(rootDir, absManifest).replaceAll(
          "\\",
          "/"
        );
        const excludes =
          !manifestRel.startsWith("..") && manifestRel.length > 0
            ? [manifestRel]
            : [];
        report = yield* ingestFromDirectory(parsedManifest, rootDir, excludes);
      }
      const dbPath = Option.getOrUndefined(args.database);
      if (dbPath !== undefined) {
        const loaded = yield* readDatabaseOrEmpty(dbPath);
        yield* run(report.lionProgram, stdlib, { database: loaded.store });
        const saved = yield* saveDatabase(loaded.store);
        const jsonText = yield* writeJson(saved);
        yield* Effect.tryPromise({
          catch: toUserError,
          try: () => writeFile(dbPath, `${jsonText}\n`, "utf8"),
        });
        yield* Console.log(
          JSON.stringify(
            {
              database: dbPath,
              filesRead: report.filesRead,
              ok: report.ok,
              rejectCount: report.rejectCount,
              rejects: report.rejects,
              rowsIngested: report.rows.length,
            },
            null,
            2
          )
        );
        return;
      }
      if (args.printProgram) {
        yield* Console.log(JSON.stringify(report.lionProgram, null, 2));
        return;
      }
      return yield* Console.log(
        JSON.stringify(
          {
            filesRead: report.filesRead,
            ok: report.ok,
            rejectCount: report.rejectCount,
            rejects: report.rejects,
            rowsIngested: report.rows.length,
          },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Ingest JSON, JSONL, CSV, TSV, or contract sources declaratively into Lion"
  )
);

export const contractDiffCommand = Command.make(
  "contract-diff",
  {
    baseline: Argument.String("baseline").pipe(
      Argument.withDescription(
        "Path to baseline contract file (AsyncAPI, OpenAPI, Avro, or JSON Schema in JSON or YAML)"
      )
    ),
    failOnBreaking: Flag.Boolean("fail-on-breaking").pipe(
      Flag.withDescription(
        "Exit non-zero if breaking schema or topology changes are detected (default: true)"
      ),
      Flag.withDefault(true)
    ),
    markdown: Flag.Boolean("markdown").pipe(
      Flag.withDescription(
        "Render blast-radius report as PR Markdown instead of JSON"
      ),
      Flag.withDefault(false)
    ),
    proposed: Argument.String("proposed").pipe(
      Argument.withDescription(
        "Path to proposed contract file (AsyncAPI, OpenAPI, Avro, or JSON Schema in JSON or YAML)"
      )
    ),
    root: Flag.String("root").pipe(
      Flag.withDescription(
        "Root directory boundary for symlink-safe local $ref resolution"
      ),
      Flag.optional
    ),
    strategy: Flag.String("strategy").pipe(
      Flag.withDescription(
        "Directional compatibility strategy: BACKWARD, FORWARD, FULL, or NONE (default: BACKWARD)"
      ),
      Flag.withDefault("BACKWARD")
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const rootOpt = Option.getOrUndefined(args.root);
      const baseReport = yield* Effect.try({
        catch: toUserError,
        try: () => ingestContractSpecFromFile(args.baseline, rootOpt),
      });
      const propReport = yield* Effect.try({
        catch: toUserError,
        try: () => ingestContractSpecFromFile(args.proposed, rootOpt),
      });
      const baseSnap = contractReportToCatalogSnapshot(baseReport);
      const propSnap = contractReportToCatalogSnapshot(propReport);
      const diffReport = computeArchitectureDiffBlastRadius(
        baseSnap,
        propSnap,
        args.strategy
      );
      if (args.markdown) {
        yield* Console.log(renderArchitectureDiffMarkdown(diffReport));
      } else {
        yield* Console.log(JSON.stringify(diffReport, null, 2));
      }
      if (args.failOnBreaking && diffReport.breakingCount > 0) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              `Detected ${diffReport.breakingCount} breaking contract change(s) under ${diffReport.strategy}.`
            ),
          })
        );
      }
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Diff two AsyncAPI, OpenAPI, Avro, or JSON Schema contracts (JSON or YAML) for directional BACKWARD/FORWARD/FULL breaking changes and blast radius"
  )
);
