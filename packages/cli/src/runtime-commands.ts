/**
 * Stdio MCP (`lion mcp`), JSON Schema generation (`lion schema`),
 * declarative ingestion (`lion ingest`), and browser Web Worker (`lion worker`) commands.
 */

import { readFile } from "node:fs/promises";
import {
  dirname,
  relative as relativePath,
  resolve as resolvePath,
} from "node:path";
import { fileURLToPath } from "node:url";
import {
  keyCmp,
  lionProgramJsonSchema,
  type ProgramSchemaMode,
} from "@lionlang/core";
import { liftWireExpr } from "@lionlang/server";
import type { CliCommandDef } from "./cli-parser.ts";
import {
  evalOnDatabase,
  readDatabaseOrEmpty,
  writeDatabase,
} from "./eval-helpers.ts";
import { validateExecutionLimits } from "./execution-limits-kernel.ts";
import {
  type CsvDialectOptions,
  type IngestionManifest,
  type IngestionReport,
  ingestCsvText,
  ingestFromDirectory,
} from "./ingest.ts";
import { type LionMcpOptions, serveMcpStdio } from "./mcp.ts";
import { formatJsonParseErrorWithCaret } from "./span-caret.ts";

export { readDatabaseOrEmpty } from "./eval-helpers.ts";

const workerScriptUrl = new URL("../dist/worker.js", import.meta.url);

export const workerCommand: CliCommandDef = {
  description:
    "Print the Lion evaluator as a Web Worker script, for a page that runs Lion in a browser",
  name: "worker",
  run: async () => {
    const workerPath = fileURLToPath(workerScriptUrl);
    let script: string;
    try {
      script = await readFile(workerPath, "utf8");
    } catch {
      throw new Error(
        `This lion command has no worker at ${workerPath}: build it with \`bun run --cwd packages/cli build\`.`
      );
    }
    process.stdout.write(`${script}\n`);
  },
};

export const mcpCommand: CliCommandDef = {
  description:
    "Run a Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio",
  flags: [
    {
      description: "Maximum evaluation fuel/steps per request",
      kind: "int",
      name: "fuel",
      valueName: "n",
    },
    {
      description:
        "Cooperative wall-clock time limit in milliseconds per request",
      kind: "int",
      name: "max-ms",
      valueName: "ms",
    },
    {
      description: "Maximum base facts allowed in the database",
      kind: "int",
      name: "max-facts",
      valueName: "n",
    },
    {
      default: false,
      description: "Disallow all persistent database mutations",
      kind: "boolean",
      name: "read-only",
    },
    {
      description: "Optional domain scope identifier",
      kind: "string",
      name: "scope-domain",
      valueName: "name",
    },
  ],
  name: "mcp",
  run: async ({ flags }) => {
    const maxStepsVal = flags.fuel as number | undefined;
    const maxMsVal = flags["max-ms"] as number | undefined;
    const maxFactsVal = flags["max-facts"] as number | undefined;
    const scopeDomainVal = flags["scope-domain"] as string | undefined;
    const limitErr = validateExecutionLimits(
      maxStepsVal,
      maxMsVal,
      maxFactsVal
    );
    if (limitErr !== undefined) {
      throw new Error(limitErr);
    }
    const opts: LionMcpOptions = {
      ...(maxStepsVal === undefined ? {} : { fuelBudget: maxStepsVal }),
      ...(maxMsVal === undefined ? {} : { maxDurationMs: maxMsVal }),
      ...(maxFactsVal === undefined ? {} : { maxFacts: maxFactsVal }),
      ...(flags["read-only"] === true ? { readOnly: true } : {}),
      ...(scopeDomainVal === undefined ? {} : { scopeDomain: scopeDomainVal }),
    };
    await serveMcpStdio(opts);
  },
};

const enrichSchemaForDatabase = (
  schema: Record<string, unknown>,
  relations: readonly string[],
  strict: boolean
): Record<string, unknown> => {
  if (relations.length === 0 && !strict) {
    return schema;
  }
  const defs = schema.$defs as
    | { readonly expr?: { readonly oneOf?: readonly unknown[] } }
    | undefined;
  const oneOf = defs?.expr?.oneOf;
  if (!Array.isArray(oneOf)) {
    return schema;
  }
  const nextOneOf = oneOf.map((branch) => {
    if (
      typeof branch !== "object" ||
      branch === null ||
      (branch as { readonly type?: unknown }).type !== "array"
    ) {
      return branch;
    }
    const arrBranch = branch as {
      readonly items?: unknown;
      readonly prefixItems?: readonly {
        readonly oneOf?: readonly Record<string, unknown>[];
      }[];
      readonly type: "array";
    };
    const firstPrefix = arrBranch.prefixItems?.[0];
    const headChoices = firstPrefix?.oneOf;
    if (!Array.isArray(headChoices)) {
      return branch;
    }
    const enumChoice = headChoices.find((c) => Array.isArray(c.enum));
    const baseEnum = Array.isArray(enumChoice?.enum)
      ? (enumChoice.enum as readonly string[])
      : [];
    const mergedEnum = [...new Set([...baseEnum, ...relations])].sort(keyCmp);
    const headSchema = strict
      ? { enum: mergedEnum }
      : {
          oneOf: [
            { enum: mergedEnum },
            ...headChoices.filter((c) => !Array.isArray(c.enum)),
          ],
        };
    return {
      ...arrBranch,
      prefixItems: [headSchema],
    };
  });
  return {
    ...schema,
    $defs: {
      ...(defs ?? {}),
      expr: {
        ...(defs?.expr ?? {}),
        oneOf: nextOneOf,
      },
    },
  };
};

export const schemaCommand: CliCommandDef = {
  description:
    "Emit a Draft 2020-12 JSON Schema for valid Lion programs (optionally tailored to a --database)",
  flags: [
    {
      description: "Path to a saved Lion database file",
      kind: "string",
      name: "database",
      valueName: "path",
    },
    {
      default: "full",
      description:
        "Constrained-decoding schema mode: full, query, or mutation (default: full)",
      kind: "string",
      name: "mode",
      valueName: "full|query|mutation",
    },
    {
      default: false,
      description:
        "Restrict array call heads strictly to known special forms, primitives, and declared relations",
      kind: "boolean",
      name: "strict",
    },
  ],
  name: "schema",
  run: async ({ flags }) => {
    const rawMode = (flags.mode as string) ?? "full";
    if (rawMode !== "full" && rawMode !== "query" && rawMode !== "mutation") {
      throw new Error(
        `Invalid --mode "${rawMode}". Expected full, query, or mutation.`
      );
    }
    const resolvedMode: ProgramSchemaMode = rawMode;
    const dbPath = flags.database as string | undefined;
    const strict = flags.strict === true;
    const relations =
      dbPath === undefined
        ? []
        : [...(await readDatabaseOrEmpty(dbPath)).store.schemas.keys()].sort(
            keyCmp
          );
    const base = lionProgramJsonSchema(resolvedMode);
    const generated = enrichSchemaForDatabase(base, relations, strict);
    process.stdout.write(`${JSON.stringify(generated, null, 2)}\n`);
  },
};

export const ingestCommand: CliCommandDef = {
  args: [
    {
      description: "Path to a JSON ingestion manifest or a CSV/TSV file",
      name: "manifest",
    },
  ],
  description:
    "Ingest JSON, JSONL, CSV, or TSV sources declaratively into canonical Lion relations and facts",
  flags: [
    {
      default: false,
      description:
        "Ingest a standalone CSV/TSV file (auto-enabled for .csv/.tsv paths)",
      kind: "boolean",
      name: "csv",
    },
    {
      description: "Path to a saved Lion database file to update",
      kind: "string",
      name: "database",
      valueName: "path",
    },
    {
      description: "Optional explicit CSV/TSV delimiter",
      kind: "string",
      name: "delimiter",
      valueName: "char",
    },
    {
      default: false,
      description:
        "Treat the first CSV/TSV row as data rather than column headers",
      kind: "boolean",
      name: "no-header",
    },
    {
      default: false,
      description:
        "Print the generated Lion program instead of the JSON summary",
      kind: "boolean",
      name: "program",
    },
    {
      description:
        "Target Lion relation name when ingesting a standalone CSV/TSV file (default: csv_row)",
      kind: "string",
      name: "relation",
      valueName: "name",
    },
    {
      description:
        "Directory to scan for ingestion sources (defaults to the manifest file's directory)",
      kind: "string",
      name: "root",
      valueName: "dir",
    },
  ],
  name: "ingest",
  run: async ({ args, flags }) => {
    const manifestPath = args[0] as string;
    const rawInput = await readFile(manifestPath, "utf8");
    const isCsvMode =
      flags.csv === true ||
      manifestPath.endsWith(".csv") ||
      manifestPath.endsWith(".tsv");

    let report: IngestionReport;
    if (isCsvMode) {
      const delimOpt = flags.delimiter as string | undefined;
      const relOpt = flags.relation as string | undefined;
      const csvOpts: CsvDialectOptions = {
        ...(delimOpt === undefined ? {} : { delimiter: delimOpt }),
        ...(flags["no-header"] === true ? { hasHeader: false } : {}),
      };
      report = ingestCsvText(rawInput, {
        csv: csvOpts,
        ...(relOpt === undefined ? {} : { relation: relOpt }),
        sourcePath: manifestPath,
      });
    } else {
      let parsedManifest: IngestionManifest;
      try {
        parsedManifest = JSON.parse(rawInput) as IngestionManifest;
      } catch (cause) {
        throw new Error(
          formatJsonParseErrorWithCaret(
            rawInput,
            cause instanceof Error ? cause.message : String(cause),
            manifestPath
          )
        );
      }
      const absManifest = resolvePath(manifestPath);
      const rootOpt = flags.root as string | undefined;
      const rootDir = resolvePath(rootOpt ?? dirname(absManifest));
      const manifestRel = relativePath(rootDir, absManifest).replaceAll(
        "\\",
        "/"
      );
      const excludes =
        !manifestRel.startsWith("..") && manifestRel.length > 0
          ? [manifestRel]
          : [];
      report = await ingestFromDirectory(parsedManifest, rootDir, excludes);
    }

    const dbPath = flags.database as string | undefined;
    if (dbPath !== undefined) {
      const loaded = await readDatabaseOrEmpty(dbPath);
      evalOnDatabase({
        db: loaded.store,
        expr: liftWireExpr(report.lionProgram),
      });
      await writeDatabase(dbPath, loaded.store, loaded.ruleSources);
      process.stdout.write(
        `${JSON.stringify(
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
        )}\n`
      );
      return;
    }

    if (flags.program === true) {
      process.stdout.write(`${JSON.stringify(report.lionProgram, null, 2)}\n`);
      return;
    }

    process.stdout.write(
      `${JSON.stringify(
        {
          filesRead: report.filesRead,
          ok: report.ok,
          rejectCount: report.rejectCount,
          rejects: report.rejects,
          rowsIngested: report.rows.length,
        },
        null,
        2
      )}\n`
    );
  },
};
