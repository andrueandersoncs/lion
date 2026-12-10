/**
 * Server (HTTP/SSE/MCP), stdio MCP, JSON Schema generation, Apache Ossie export/import, and declarative ingestion CLI commands.
 */

import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  dirname,
  join as joinPath,
  relative as relativePath,
  resolve as resolvePath,
} from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson, writeJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  lionProgramJsonSchema,
  type ProgramSchemaMode,
} from "@lionlang/core/logic/json-schema";
import { loadDatabase, saveDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import {
  computeArchitectureDiffBlastRadius,
  contractReportToCatalogSnapshot,
  renderArchitectureDiffMarkdown,
} from "./arch-diff.ts";
import { toUserError } from "./ast-commands.ts";
import { contentHashForLive, verifyProgramFile } from "./ast-tools.ts";
import {
  buildExecutionLimits,
  validateExecutionLimits,
} from "./execution-limits-kernel.ts";
import {
  type CsvDialectOptions,
  type IngestionManifest,
  type IngestionReport,
  ingestContractSpecFromFile,
  ingestCsvText,
  ingestFromDirectory,
} from "./ingest.ts";
import { serveMcpStdio } from "./mcp.ts";
import {
  exportOssieBundle,
  importOssieBundle,
  OSSIE_EXPORT_FILES,
} from "./ossie.ts";
import { startLionServer } from "./server.ts";
import { formatJsonParseErrorWithCaret } from "./span-caret.ts";
import { openObjectStoreFromSpec, openStoreFromSpec } from "./storage.ts";
import {
  type CliTraceSourceFormat,
  type CliTraceTrustTier,
  ingestTraceText,
} from "./trace-ingest.ts";
import { reportServeOsc } from "./ui-commands.ts";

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

const parseQuorumPeers = (
  nodeId: string | undefined,
  rawPeers: readonly string[]
):
  | { readonly nodeId: string; readonly peers: Record<string, string> }
  | undefined => {
  if (nodeId === undefined) {
    return undefined;
  }
  const peers = {} as Record<string, string>;
  for (const entry of rawPeers) {
    const eq = entry.indexOf("=");
    if (eq > 0 && eq < entry.length - 1) {
      peers[entry.slice(0, eq).trim()] = entry.slice(eq + 1).trim();
    }
  }
  return { nodeId, peers };
};

const readOssieBundleFromPath = async (
  sourcePath: string
): Promise<{
  readonly "mapping.yaml"?: string;
  readonly "ontology.yaml"?: string;
  readonly "semantic_model.yaml": string;
}> => {
  const info = await stat(sourcePath);
  if (!info.isDirectory()) {
    const semanticYaml = await readFile(sourcePath, "utf8");
    return { "semantic_model.yaml": semanticYaml };
  }
  const readOptional = async (name: string) => {
    try {
      return await readFile(joinPath(sourcePath, name), "utf8");
    } catch (_err) {
      return undefined;
    }
  };
  const semanticYaml = await readFile(
    joinPath(sourcePath, "semantic_model.yaml"),
    "utf8"
  );
  const ontologyYaml = await readOptional("ontology.yaml");
  const mappingYaml = await readOptional("mapping.yaml");
  const out = { "semantic_model.yaml": semanticYaml } as Record<string, string>;
  if (!(ontologyYaml === undefined)) {
    out["ontology.yaml"] = ontologyYaml;
  }
  if (!(mappingYaml === undefined)) {
    out["mapping.yaml"] = mappingYaml;
  }
  return out as unknown as {
    readonly "mapping.yaml"?: string;
    readonly "ontology.yaml"?: string;
    readonly "semantic_model.yaml": string;
  };
};

const dbOptFlag = Flag.String("database").pipe(
  Flag.withDescription("Path to a saved Lion database file"),
  Flag.optional
);

const operatorTokenFlag = Flag.String("operator-token").pipe(
  Flag.withDescription(
    "Operator approval token enabling lion_memory_approve (falls back to $LION_MCP_OPERATOR_TOKEN)"
  ),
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
    "Durable object store backing the journal: local dir, file:///path, sqlite:///path.db, sqlite://:memory:, or s3://bucket/prefix"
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
  Flag.withDescription(
    "Pin reads and ui:// MCP resources to one domain via native Lion db/filter isolation"
  ),
  Flag.optional
);

export const serveCommand = Command.make(
  "serve",
  {
    allowInsecureNoAuth: Flag.Boolean("allow-insecure-no-auth").pipe(
      Flag.withDefault(false)
    ),
    scopeDomain: scopeDomainFlag,
    operatorToken: operatorTokenFlag,
    authToken: Flag.String("auth-token").pipe(Flag.optional),
    cacheDir: Flag.String("cache-dir").pipe(Flag.optional),
    compactEvery: Flag.Int("compact-every").pipe(Flag.withDefault(0)),
    corsOrigins: Flag.String("cors-origin").pipe(
      Flag.withDescription(
        'Exact browser Origin to allow via CORS (repeatable; never "*")'
      ),
      Flag.atLeast(0)
    ),
    groupCommitMs: Flag.Int("group-commit-ms").pipe(Flag.withDefault(0)),
    host: Flag.String("host").pipe(Flag.withDefault("127.0.0.1")),
    idleMs: Flag.Int("idle-ms").pipe(Flag.withDefault(60_000)),
    live: Flag.String("live").pipe(Flag.optional),
    maxBodyBytes: Flag.Int("max-body-bytes").pipe(Flag.optional),
    maxFacts: maxFactsFlag,
    maxMs: maxMsFlag,
    maxSteps: maxStepsFlag,
    maxTenants: Flag.Int("max-tenants").pipe(Flag.withDefault(128)),
    multiTenant: Flag.Boolean("multi-tenant").pipe(Flag.withDefault(false)),
    peerSyncMs: Flag.Int("peer-sync-ms").pipe(Flag.withDefault(5000)),
    peers: Flag.String("peer").pipe(Flag.atLeast(0)),
    port: Flag.Int("port").pipe(Flag.withDefault(4100)),
    quorumNode: Flag.String("quorum-node").pipe(Flag.optional),
    quorumPeers: Flag.String("quorum-peer").pipe(Flag.atLeast(0)),
    readOnly: serveReadOnlyFlag,
    replica: replicaFlag,
    spillThreshold: Flag.Int("spill-threshold").pipe(Flag.withDefault(0)),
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
      const resolvedCacheDir = Option.getOrUndefined(args.cacheDir);
      if (args.replica && storeSpec === undefined) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error("--replica requires --store <path-or-url>."),
          })
        );
      }
      const multiOpts = {} as Record<string, unknown>;
      if (!(resolvedCacheDir === undefined)) {
        multiOpts.cacheDir = resolvedCacheDir;
      }
      const openedMulti =
        args.multiTenant && !(storeSpec === undefined)
          ? yield* openObjectStoreFromSpec(
              storeSpec,
              multiOpts as { readonly cacheDir?: string }
            ).pipe(Effect.mapError(toUserError))
          : undefined;
      const singleOpts = { replica: args.replica } as Record<string, unknown>;
      if (!(resolvedCacheDir === undefined)) {
        singleOpts.cacheDir = resolvedCacheDir;
      }
      const opened =
        args.multiTenant || storeSpec === undefined
          ? undefined
          : yield* openStoreFromSpec(
              storeSpec,
              singleOpts as {
                readonly cacheDir?: string;
                readonly replica?: boolean;
              }
            ).pipe(Effect.mapError(toUserError));
      const livePath = Option.getOrUndefined(args.live);
      if (!(livePath === undefined)) {
        const initialText = yield* Effect.tryPromise({
          catch: toUserError,
          try: () => readFile(livePath, "utf8"),
        });
        const liveHash = contentHashForLive(initialText);
        const checked = yield* verifyProgramFile(livePath, {});
        yield* Console.log(
          JSON.stringify({
            liveHotSwap: {
              file: livePath,
              hash: liveHash,
              verified: checked.ok,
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
      if (!(serveLimitErr === undefined)) {
        return yield* Effect.fail(
          new CliError.UserError({ cause: new Error(serveLimitErr) })
        );
      }
      const limitsObj = buildExecutionLimits(
        maxStepsVal,
        maxMsVal,
        maxFactsVal
      );
      const serverOpts = { host: args.host, port: args.port } as Record<
        string,
        unknown
      >;
      if (args.allowInsecureNoAuth) {
        serverOpts.allowInsecureNoAuth = true;
      }
      const resolvedAuth =
        Option.getOrUndefined(args.authToken) ?? process.env.LION_AUTH_TOKEN;
      let autoTokenPath: string | undefined;
      if (!(resolvedAuth === undefined)) {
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
      if (!(maxBodyVal === undefined)) {
        serverOpts.maxBodyBytes = maxBodyVal;
      }
      if (args.multiTenant) {
        serverOpts.idleTimeoutMs = args.idleMs;
        serverOpts.maxActiveTenants = args.maxTenants;
        serverOpts.multiTenant = true;
        if (!(openedMulti === undefined)) {
          serverOpts.objectStore = openedMulti.objectStore;
        }
      }
      if (!(limitsObj === undefined)) {
        serverOpts.limits = limitsObj;
      }
      if (!(opened === undefined)) {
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
      const quorumCfg = parseQuorumPeers(
        Option.getOrUndefined(args.quorumNode),
        args.quorumPeers
      );
      if (!(quorumCfg === undefined)) {
        serverOpts.quorum = quorumCfg;
      }
      if (args.replica) {
        serverOpts.replica = true;
        serverOpts.replicaSyncMs = args.syncMs;
      }
      if (args.spillThreshold > 0) {
        serverOpts.spillThreshold = args.spillThreshold;
      }
      const serveScopeVal = Option.getOrUndefined(args.scopeDomain);
      if (!(serveScopeVal === undefined) && serveScopeVal.length > 0) {
        serverOpts.scopeDomain = serveScopeVal;
      }
      const serveOpTokenVal =
        Option.getOrUndefined(args.operatorToken) ??
        process.env.LION_MCP_OPERATOR_TOKEN;
      if (!(serveOpTokenVal === undefined) && serveOpTokenVal.length > 0) {
        serverOpts.operatorToken = serveOpTokenVal;
      }
      const running = yield* Effect.tryPromise({
        catch: toUserError,
        try: () =>
          startLionServer(
            serverOpts as unknown as Parameters<typeof startLionServer>[0]
          ),
      });
      reportServeOsc(running.url, storeSpec, args.host, args.port);
      const modeLabel = args.multiTenant
        ? "multi-tenant"
        : running.session.mode;
      yield* Console.log(
        `Lion server (${modeLabel}) listening at ${running.url}${(autoTokenPath) === undefined ? "" : ` (bearer token mode 0600: ${autoTokenPath})`}`
      );
      return yield* Effect.never;
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Serve a sandboxed, journaled Lion HTTP + SSE + Streamable MCP API (with --store, --replica, --multi-tenant, --group-commit-ms, --compact-every, --peer gossip, and --auth-token)"
  )
);

export const mcpCommand = Command.make(
  "mcp",
  {
    maxFacts: maxFactsFlag,
    maxMs: maxMsFlag,
    maxSteps: maxStepsFlag,
    operatorToken: operatorTokenFlag,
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
            cause: new Error("--replica requires --store <path-or-s3-url>."),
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
      if (!(mcpLimitErr === undefined)) {
        return yield* Effect.fail(
          new CliError.UserError({ cause: new Error(mcpLimitErr) })
        );
      }
      const mcpLimits = buildExecutionLimits(
        maxStepsVal,
        maxMsVal,
        maxFactsVal
      );
      const mcpOpts = {} as Record<string, unknown>;
      if (!(mcpLimits === undefined)) {
        mcpOpts.limits = mcpLimits;
      }
      if (!(opened === undefined)) {
        mcpOpts.objectStoreJournal = opened.journalStore;
        mcpOpts.store = opened.journalStore;
      }
      if (args.readOnly || args.replica) {
        mcpOpts.permissions = { readOnly: true };
      }
      if (args.replica) {
        mcpOpts.replica = true;
      }
      const operatorTokenVal =
        Option.getOrUndefined(args.operatorToken) ??
        process.env.LION_MCP_OPERATOR_TOKEN;
      if (!(operatorTokenVal === undefined) && operatorTokenVal.length > 0) {
        mcpOpts.operatorToken = operatorTokenVal;
      }
      const mcpScopeVal = Option.getOrUndefined(args.scopeDomain);
      if (!(mcpScopeVal === undefined) && mcpScopeVal.length > 0) {
        mcpOpts.scopeDomain = mcpScopeVal;
      }
      return yield* serveMcpStdio(
        mcpOpts as unknown as Parameters<typeof serveMcpStdio>[0]
      ).pipe(Effect.mapError(toUserError));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Run a Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio (with optional --store durability and --replica SWMR mode)"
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

const ossieExportCommand = Command.make(
  "export",
  {
    database: dbOptFlag,
    modelName: Flag.String("model-name").pipe(
      Flag.withDescription("Semantic model name for Apache Ossie export"),
      Flag.withDefault("lion")
    ),
    outDir: Flag.String("out-dir").pipe(
      Flag.withDescription(
        "Directory to write semantic_model.yaml, ontology.yaml, and mapping.yaml (prints JSON bundle to stdout when omitted)"
      ),
      Flag.optional
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const dbPath = Option.getOrUndefined(args.database);
      if (dbPath === undefined) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error(
              "Provide --database <path> to export an Apache Ossie bundle."
            ),
          })
        );
      }
      const loaded = yield* readDatabaseOrEmpty(dbPath);
      const bundle = exportOssieBundle(loaded.store, {
        modelName: args.modelName,
      });
      const dir = Option.getOrUndefined(args.outDir);
      if (dir === undefined) {
        yield* Console.log(JSON.stringify(bundle, null, 2));
        return;
      }
      yield* Effect.tryPromise({
        catch: toUserError,
        try: async () => {
          await mkdir(dir, { recursive: true });
          for (const filename of OSSIE_EXPORT_FILES) {
            await writeFile(joinPath(dir, filename), bundle[filename], "utf8");
          }
        },
      });
      return yield* Console.log(
        JSON.stringify({ files: OSSIE_EXPORT_FILES, outDir: dir }, null, 2)
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Export a Lion database ontology as an Apache Ossie 3-file YAML bundle"
  )
);

const ossieImportCommand = Command.make(
  "import",
  {
    database: dbOptFlag,
    source: Argument.String("source").pipe(
      Argument.withDescription(
        "Path to an Apache Ossie directory (containing semantic_model.yaml) or a single semantic_model.yaml file"
      )
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const bundle = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readOssieBundleFromPath(args.source),
      });
      const imported = yield* Effect.try({
        catch: toUserError,
        try: () => importOssieBundle(bundle),
      });
      const dbPath = Option.getOrUndefined(args.database);
      if (dbPath === undefined) {
        yield* Console.log(JSON.stringify(imported.program, null, 2));
        return;
      }
      const loaded = yield* readDatabaseOrEmpty(dbPath);
      yield* run(imported.program, stdlib, { database: loaded.store });
      const saved = yield* saveDatabase(loaded.store);
      const jsonText = yield* writeJson(saved);
      yield* Effect.tryPromise({
        catch: toUserError,
        try: () => writeFile(dbPath, `${jsonText}\n`, "utf8"),
      });
      return yield* Console.log(
        JSON.stringify(
          { database: dbPath, importedRelations: imported.relations },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Import an Apache Ossie YAML bundle into Lion relation declarations (or apply to --database)"
  )
);

export const ossieCommand = Command.make("ossie").pipe(
  Command.withSubcommands([ossieExportCommand, ossieImportCommand]),
  Command.withDescription(
    "Export or import Apache Ossie (Open Semantic Interchange) YAML bundles"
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
        "Ingest a standalone CSV/TSV file with multi-phase dialect/header/schema sniffing and non-aborting ingest_reject rows (auto-enabled for .csv/.tsv paths)"
      ),
      Flag.withDefault(false)
    ),
    database: dbOptFlag,
    delimiter: Flag.String("delimiter").pipe(
      Flag.withDescription(
        "Optional explicit CSV/TSV delimiter validated against the sniffed dialect via MatchAndReplace"
      ),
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
        "Print the generated Lion program (rows + ingest_finding + ingest_reject facts) instead of the JSON summary"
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
    storeRejects: Flag.Boolean("store-rejects").pipe(
      Flag.withDescription(
        "Record malformed rows into the queryable ingest_reject relation without aborting (default: true)"
      ),
      Flag.withDefault(true)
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
        if (!(cDbPath === undefined)) {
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
      let report = undefined as unknown as IngestionReport;
      if (isCsvMode) {
        const delimOpt = Option.getOrUndefined(args.delimiter);
        const relOpt = Option.getOrUndefined(args.relation);
        const csvOpts = {
          ...(delimOpt === undefined ? {} : { delimiter: delimOpt }),
          ...(args.noHeader ? { hasHeader: false } : {}),
          storeRejects: args.storeRejects,
        } as CsvDialectOptions;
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
      if (!(dbPath === undefined)) {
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
              diagnosticCount: report.diagnosticCount,
              findings: report.findings,
              lossCount: report.lossCount,
              ok: report.ok,
              quiet: report.quiet,
              rejectCount: report.rejectCount,
              rejects: report.rejects,
              rowsIngested: report.rows.length,
              ...(report.sniffedDialects === undefined
                ? {}
                : { sniffedDialects: report.sniffedDialects }),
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
            diagnosticCount: report.diagnosticCount,
            findings: report.findings,
            lossCount: report.lossCount,
            ok: report.ok,
            quiet: report.quiet,
            rejectCount: report.rejectCount,
            rejects: report.rejects,
            rowsIngested: report.rows.length,
            ...(report.sniffedDialects === undefined
              ? {}
              : { sniffedDialects: report.sniffedDialects }),
          },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Ingest JSON, JSONL, CSV, TSV, or contract sources declaratively with multi-phase sniffing and non-aborting ingest_finding + ingest_reject relations"
  )
);

export const traceIngestCommand = Command.make(
  "ingest",
  {
    database: dbOptFlag,
    format: Flag.String("format").pipe(
      Flag.withDescription(
        "Trace source format: auto, atif, otel, lion, or jsonl (default: auto)"
      ),
      Flag.withDefault("auto")
    ),
    keepText: Flag.Boolean("keep-text").pipe(
      Flag.withDescription(
        "Store step text inline (pass --no-keep-text for hash-verified content-addressed spills)"
      ),
      Flag.withDefault(true)
    ),
    printProgram: Flag.Boolean("program").pipe(
      Flag.withDescription(
        "Print the generated Lion trace ingestion program instead of the JSON summary"
      ),
      Flag.withDefault(false)
    ),
    redact: Flag.Boolean("redact").pipe(
      Flag.withDescription(
        "Scrub secrets, API keys, bearer tokens, and private keys before persistence (default: true)"
      ),
      Flag.withDefault(true)
    ),
    runId: Flag.String("run-id").pipe(
      Flag.withDescription("Optional explicit trace run_id override"),
      Flag.optional
    ),
    source: Argument.String("source").pipe(
      Argument.withDescription(
        "Path to an execution trace file (ATIF-v1.6 JSON, OTel GenAI JSON, Lion snapshot JSON, or CLI JSONL transcript)"
      )
    ),
    trustTier: Flag.String("trust-tier").pipe(
      Flag.withDescription(
        "Provenance trust_tier: untrusted, verified_user, or host_attested (default: untrusted)"
      ),
      Flag.withDefault("untrusted")
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const rawText = yield* Effect.tryPromise({
        catch: toUserError,
        try: () => readFile(args.source, "utf8"),
      });
      const fmt = (
        args.format === "atif" ||
        args.format === "otel" ||
        args.format === "lion" ||
        args.format === "jsonl"
          ? args.format
          : "auto"
      ) as CliTraceSourceFormat;
      const tier = (
        args.trustTier === "host_attested" || args.trustTier === "verified_user"
          ? args.trustTier
          : "untrusted"
      ) as CliTraceTrustTier;
      const dbPath = Option.getOrUndefined(args.database);
      const runIdOpt = Option.getOrUndefined(args.runId);
      if (!(dbPath === undefined)) {
        const loaded = yield* readDatabaseOrEmpty(dbPath);
        const includeSchema = !loaded.store.relations.has("trace_run");
        const report = ingestTraceText(rawText, {
          format: fmt,
          includeSchema,
          keepText: args.keepText,
          redact: args.redact,
          ...(runIdOpt === undefined ? {} : { runId: runIdOpt }),
          sourceUri: args.source,
          trustTier: tier,
        });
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
              contentHash: report.contentHash,
              database: dbPath,
              findings: report.findings,
              format: report.format,
              ok: report.ok,
              runId: report.runId,
              screening: report.screening,
              spillCount: report.spillCount,
              stepCount: report.stepCount,
              trustTier: report.trustTier,
            },
            null,
            2
          )
        );
        return;
      }
      const report = ingestTraceText(rawText, {
        format: fmt,
        includeSchema: true,
        keepText: args.keepText,
        redact: args.redact,
        ...(runIdOpt === undefined ? {} : { runId: runIdOpt }),
        sourceUri: args.source,
        trustTier: tier,
      });
      if (args.printProgram) {
        yield* Console.log(JSON.stringify(report.lionProgram, null, 2));
        return;
      }
      return yield* Console.log(
        JSON.stringify(
          {
            contentHash: report.contentHash,
            findings: report.findings,
            format: report.format,
            ok: report.ok,
            runId: report.runId,
            screening: report.screening,
            spillCount: report.spillCount,
            stepCount: report.stepCount,
            trustTier: report.trustTier,
          },
          null,
          2
        )
      );
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Ingest an execution trace (ATIF-v1.6, OpenTelemetry GenAI, Lion snapshot, or CLI JSONL) with secret redaction, SHA-256 hashes, spill handles, and pre-distillation screening"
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
