/**
 * Stdio MCP, JSON Schema generation, and declarative ingestion CLI commands.
 */

import { readFile, writeFile } from "node:fs/promises";
import {
  dirname,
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
  buildExecutionLimits,
  validateExecutionLimits,
} from "./execution-limits-kernel.ts";
import { toUserError } from "./holes-command.ts";
import {
  type CsvDialectOptions,
  type IngestionManifest,
  type IngestionReport,
  ingestCsvText,
  ingestFromDirectory,
} from "./ingest.ts";
import { serveMcpStdio } from "./mcp.ts";
import { formatJsonParseErrorWithCaret } from "./span-caret.ts";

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

const scopeDomainFlag = Flag.String("scope-domain").pipe(
  Flag.withDescription("Optional domain scope identifier"),
  Flag.optional
);

export const mcpCommand = Command.make(
  "mcp",
  {
    maxFacts: maxFactsFlag,
    maxMs: maxMsFlag,
    maxSteps: maxStepsFlag,
    readOnly: serveReadOnlyFlag,
    scopeDomain: scopeDomainFlag,
  },
  (args) =>
    Effect.gen(function* () {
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
      if (args.readOnly) {
        mcpOpts.permissions = { readOnly: true };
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
        "Path to a JSON ingestion manifest or a CSV/TSV file"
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
