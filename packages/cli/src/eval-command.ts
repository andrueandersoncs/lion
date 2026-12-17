/**
 * Root `lion [files...]` evaluation command supporting sequential multi-file
 * execution, atomic `--database` persistence, `--read-only`, `--bind`/`--bind-file`,
 * `--max-steps`/`--fuel`/`--max-ms`, `--incomplete`, `--profile-tree`/`--no-fold`,
 * `--progress`, DuckBox `--format`/`--tty-box`, and automatic top-level `["import", ...]` bundling.
 */

import {
  DatalogEngine,
  defaultEnv,
  type JsonExpr,
  KernelState,
} from "@lionlang/core";
import { liftWireExpr } from "@lionlang/server";
import { bundleFile, hasTopLevelImports } from "./bundle-command.ts";
import type { CliCommandDef, FlagDef } from "./cli-parser.ts";
import { formatCliOutput, parseLargeNumberMode } from "./duckbox.ts";
import {
  collectRuleSources,
  evalOnDatabase,
  parseLionSourceText,
  readBindings,
  readDatabaseOrEmpty,
  readProgramSources,
  writeDatabase,
} from "./eval-helpers.ts";
import {
  buildExecutionLimits,
  createBoundedFuel,
  validateExecutionLimits,
} from "./execution-limits-kernel.ts";
import {
  createMonotonicProgressTracker,
  isQueryStatsEnvelope,
  renderMonotonicProgressBar,
  renderQueryStatsTree,
} from "./profiler-tree.ts";
import { profileQueryExpression } from "./query-profile.ts";

export const ROOT_EVAL_FLAGS: readonly FlagDef[] = [
  {
    alias: "e",
    description: "Lion JSON program given directly on the command line",
    kind: "string",
    name: "eval",
    valueName: "json",
  },
  {
    description:
      "Lion JSON file holding the logic database. Loaded before running and saved afterwards if changed.",
    kind: "string",
    name: "database",
    valueName: "path",
  },
  {
    alias: "r",
    description: "Load --database without writing any changes back to disk",
    kind: "boolean",
    name: "read-only",
  },
  {
    alias: "b",
    description:
      "Bind a top-level name to a JSON value, as name=<json> (repeatable; exact numbers preserved)",
    kind: "string[]",
    name: "bind",
    valueName: "name=json",
  },
  {
    description:
      "Bind a top-level name to the JSON value in a file, as name=<path> (repeatable; exact numbers preserved)",
    kind: "string[]",
    name: "bind-file",
    valueName: "name=path",
  },
  {
    description: "Maximum cooperative evaluation steps/fuel per program",
    kind: "int",
    name: "max-steps",
    valueName: "n",
  },
  {
    description: "Alias for --max-steps: cooperative fuel budget per program",
    kind: "int",
    name: "fuel",
    valueName: "n",
  },
  {
    description:
      "Cooperative wall-clock time limit in milliseconds per program evaluation",
    kind: "int",
    name: "max-ms",
    valueName: "ms",
  },
  {
    description:
      "Output format: json, box, markdown, or csv (raw json is unconditional on non-TTY pipes unless explicitly overridden)",
    kind: "string",
    name: "format",
    valueName: "json|box|markdown|csv",
  },
  {
    default: false,
    description:
      "Enable DuckBox TTY table rendering on interactive terminals (ignored on non-TTY pipes)",
    kind: "boolean",
    name: "tty-box",
  },
  {
    default: 20,
    description:
      "Maximum visible rows before middle-elision in DuckBox/Markdown output",
    kind: "int",
    name: "max-rows",
    valueName: "n",
  },
  {
    default: 0,
    description:
      "Maximum render width in columns for DuckBox/Markdown output (0 = auto)",
    kind: "int",
    name: "max-width",
    valueName: "n",
  },
  {
    default: "footer",
    description: "DuckBox large-number rendering mode: none, footer, or all",
    kind: "string",
    name: "large-numbers",
    valueName: "none|footer|all",
  },
  {
    default: false,
    description:
      "Render a framed Unicode query-stats tree when evaluating a query program",
    kind: "boolean",
    name: "profile-tree",
  },
  {
    default: false,
    description: "Expand all low-heat clauses in --profile-tree output",
    kind: "boolean",
    name: "no-fold",
  },
  {
    default: false,
    description:
      "Display a monotonic progress bar on stderr while evaluating program sources",
    kind: "boolean",
    name: "progress",
  },
  {
    default: false,
    description:
      'Evaluate incomplete programs containing typed holes (["hole", label]) via runIncomplete',
    kind: "boolean",
    name: "incomplete",
  },
];

/** Builds the root `lion` evaluation command handler. */
export const createRootEvalCommand = (
  subcommands: readonly CliCommandDef[]
): CliCommandDef => ({
  args: [
    {
      description:
        "Paths to Lion JSON programs (evaluated in order against one database), or - to read from standard input",
      name: "file",
      optional: true,
      variadic: true,
    },
  ],
  description:
    "Evaluate, check, inspect, diff, format, bundle, ingest, explain, manage DIS stores, and serve MCP for Lion programs",
  flags: ROOT_EVAL_FLAGS,
  name: "lion",
  run: async ({ args: fileList, flags }) => {
    const inline = flags.eval as string | undefined;
    const dbPath = flags.database as string | undefined;
    const readOnly = flags["read-only"] === true;
    const binds = (flags.bind as readonly string[]) ?? [];
    const bindFiles = (flags["bind-file"] as readonly string[]) ?? [];
    const maxStepsVal =
      (flags["max-steps"] as number | undefined) ??
      (flags.fuel as number | undefined);
    const maxMsVal = flags["max-ms"] as number | undefined;
    const formatOpt = flags.format as string | undefined;
    const ttyBox = flags["tty-box"] === true;
    const maxRows = (flags["max-rows"] as number) ?? 20;
    const maxWidth = (flags["max-width"] as number) ?? 0;
    const largeNumbers = (flags["large-numbers"] as string) ?? "footer";
    const profileTree = flags["profile-tree"] === true;
    const noFold = flags["no-fold"] === true;
    const showProgress = flags.progress === true;
    const incompleteMode = flags.incomplete === true;

    const limitErr = validateExecutionLimits(maxStepsVal, maxMsVal, undefined);
    if (limitErr !== undefined) {
      throw new Error(limitErr);
    }
    const execLimits = buildExecutionLimits(maxStepsVal, maxMsVal, undefined);
    const largeNumMode = parseLargeNumberMode(largeNumbers);

    const loaded =
      dbPath === undefined
        ? {
            existed: false,
            ruleSources: new Map<string, JsonExpr>(),
            store: new DatalogEngine(),
          }
        : await readDatabaseOrEmpty(dbPath);
    const { existed, ruleSources, store } = loaded;
    const versionBefore = store.version;

    const bindings = await readBindings(binds, bindFiles);
    const sources = await readProgramSources(fileList, inline);

    let result: unknown;
    let lastExpr: JsonExpr | undefined;
    const tracker = createMonotonicProgressTracker(
      sources.length,
      "evaluating"
    );
    let stepIdx = 0;

    for (const [label, text] of sources) {
      const parsed = parseLionSourceText(
        text,
        label === "-" ? undefined : label
      );
      const resolved =
        label !== undefined && label !== "-" && hasTopLevelImports(parsed)
          ? (await bundleFile(label)).program
          : parsed;
      const lifted = liftWireExpr(resolved);
      collectRuleSources(lifted, ruleSources);
      lastExpr = lifted;

      try {
        result = evalOnDatabase({
          bindings,
          db: store,
          expr: lifted,
          incomplete: incompleteMode,
          ...(execLimits === undefined ? {} : { limits: execLimits }),
        });
      } catch (cause) {
        if (sources.length > 1 && label !== undefined) {
          const msg = cause instanceof Error ? cause.message : String(cause);
          throw new Error(`${label}: ${msg}`);
        }
        throw cause;
      }

      stepIdx += 1;
      if (showProgress) {
        const pState = tracker.advance(stepIdx, label ?? "eval");
        process.stderr.write(`${renderMonotonicProgressBar(pState, {})}\n`);
      }
    }

    if (profileTree) {
      let statsReport = isQueryStatsEnvelope(result) ? result.stats : undefined;
      if (statsReport === undefined && lastExpr !== undefined) {
        const env = defaultEnv();
        for (const [k, v] of Object.entries(bindings)) {
          env.set(k, v);
        }
        const state = new KernelState({
          db: store,
          fuel: createBoundedFuel(execLimits).fuel,
        });
        statsReport = profileQueryExpression(
          store,
          lastExpr,
          env,
          state
        )?.stats;
      }
      if (statsReport === undefined) {
        const formattedOut = formatCliOutput(result, {
          explicitFormat: formatOpt,
          largeNumberMode: largeNumMode,
          maxRows,
          maxWidth,
          ttyOptIn: ttyBox,
        });
        process.stdout.write(`${formattedOut}\n`);
      } else {
        const treeRes = renderQueryStatsTree(statsReport, { noFold });
        process.stdout.write(`${treeRes.rendered}\n`);
      }
    } else {
      const formattedOut = formatCliOutput(result, {
        explicitFormat: formatOpt,
        largeNumberMode: largeNumMode,
        maxRows,
        maxWidth,
        ttyOptIn: ttyBox,
      });
      process.stdout.write(`${formattedOut}\n`);
    }

    if (
      dbPath !== undefined &&
      !readOnly &&
      (!existed || store.version !== versionBefore)
    ) {
      await writeDatabase(dbPath, store, ruleSources);
    }
  },
  subcommands,
});
