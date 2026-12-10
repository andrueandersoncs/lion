import { readFile, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { runIncomplete } from "@lionlang/core/evaluation/incomplete";
import { readJson, writeJson } from "@lionlang/core/evaluation/reading";
import {
  definitionBindings,
  LogicDatabase,
  relationBindings,
} from "@lionlang/core/logic/database";
import {
  formatSnapshot,
  loadDatabase,
  saveDatabase,
} from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import cliPackageJson from "../package.json";
import {
  buildAnchorCommand,
  buildArtifactCommand,
  buildFmtCommand,
  formatDiffCliOutput,
  loadGitBaseText,
} from "./arch-commands.ts";
import {
  astCommand,
  docCommand,
  holesCommand,
  skillCommand,
  verifyCommand,
} from "./ast-commands.ts";
import { diffDatabases, inspectDatabase } from "./db-diff-ops.ts";
import {
  formatCliOutput,
  formatCliTableOutput,
  parseLargeNumberMode,
} from "./duckbox.ts";
import {
  buildExecutionLimits,
  validateExecutionLimits,
} from "./execution-limits-kernel.ts";
import { hookCommand } from "./hook-commands.ts";
import { memoryCommand } from "./memory-commands.ts";
import {
  createMonotonicProgressTracker,
  isQueryStatsEnvelope,
  renderMonotonicProgressBar,
  renderQueryStatsTree,
} from "./profiler-tree.ts";
import {
  contractDiffCommand,
  ingestCommand,
  mcpCommand,
  ossieCommand,
  schemaCommand,
  serveCommand,
} from "./runtime-commands.ts";
import {
  formatAnalysisFindingsWithCarets,
  formatJsonParseErrorWithCaret,
} from "./span-caret.ts";
import {
  summarizeDatabase,
  summarizeProfilesToTable,
  summarizeRecords,
  summarizeTextFile,
} from "./summarize.ts";
import {
  launchBuiltRepl,
  rexCommandFlags,
  runRexSubcommand,
  uiCommand,
} from "./ui-commands.ts";

export { checkHooks, installHooks, uninstallHooks } from "./hook-install.ts";
export {
  DEFAULT_CONTRIBUTORS,
  type HookContribution,
  type HookContributor,
  type HookRunOptions,
  type HookRunResult,
  runContributors,
} from "./hook-runner.ts";

export const VERSION: string = cliPackageJson.version;

const file = Argument.String("file").pipe(
  Argument.withDescription(
    "Path to a Lion JSON program, or - to read from standard input"
  ),
  Argument.optional
);

const files = Argument.String("file").pipe(
  Argument.withDescription(
    "Paths to Lion JSON programs (evaluated in order against one database), or - to read from standard input"
  ),
  Argument.atLeast(0)
);

const inspectFile = Argument.String("file").pipe(
  Argument.withDescription("Path to a saved Lion database file to inspect"),
  Argument.optional
);

const diffBeforeFile = Argument.String("before").pipe(
  Argument.withDescription("Path to the base Lion database file")
);

const diffAfterFile = Argument.String("after").pipe(
  Argument.withDescription(
    "Path to the updated Lion database file (omit when using --apply or --eval)"
  ),
  Argument.optional
);

const applyFlag = Flag.String("apply").pipe(
  Flag.withAlias("a"),
  Flag.withDescription(
    "Lion program file to apply in memory to the base database to preview its semantic diff (repeatable; never modifies disk)"
  ),
  Flag.atLeast(0)
);

const evalFlag = Flag.String("eval").pipe(
  Flag.withAlias("e"),
  Flag.withDescription("Lion JSON program given directly on the command line"),
  Flag.optional
);

const database = Flag.String("database").pipe(
  Flag.withDescription(
    "Lion JSON file that holds the logic database. It is loaded before the program runs and saved afterwards if changed."
  ),
  Flag.optional
);

const readOnlyFlag = Flag.Boolean("read-only").pipe(
  Flag.withAlias("r"),
  Flag.withDescription(
    "Load --database without writing any changes back to disk"
  ),
  Flag.withDefault(false)
);

const derivedFlag = Flag.Boolean("derived").pipe(
  Flag.withAlias("d"),
  Flag.withDescription(
    "Also evaluate rules to include total row counts (facts plus derived rows) per relation"
  ),
  Flag.withDefault(false)
);

const checkDatabase = Flag.String("database").pipe(
  Flag.withDescription(
    "Lion JSON file whose relations and schemas are in scope while checking the program. Never modified."
  ),
  Flag.optional
);

const bindFlag = Flag.String("bind").pipe(
  Flag.withAlias("b"),
  Flag.withDescription(
    "Bind a top-level name to a JSON value, as name=<json> (repeatable; exact numbers preserved)"
  ),
  Flag.atLeast(0)
);

const bindFileFlag = Flag.String("bind-file").pipe(
  Flag.withDescription(
    "Bind a top-level name to the JSON value in a file, as name=<path> (repeatable; exact numbers preserved)"
  ),
  Flag.atLeast(0)
);

const evalMaxStepsFlag = Flag.Int("max-steps").pipe(
  Flag.withDescription("Maximum cooperative evaluation steps per program"),
  Flag.optional
);

const outputFormatFlag = Flag.String("format").pipe(
  Flag.withDescription(
    "Output format: json, box, markdown, or csv (raw json is unconditional on non-TTY pipes unless explicitly overridden)"
  ),
  Flag.optional
);

const evalMaxMsFlag = Flag.Int("max-ms").pipe(
  Flag.withDescription(
    "Cooperative wall-clock time limit in milliseconds per program evaluation"
  ),
  Flag.optional
);

const ttyBoxFlag = Flag.Boolean("tty-box").pipe(
  Flag.withDescription(
    "Enable DuckBox TTY table rendering on interactive terminals (ignored on non-TTY pipes)"
  ),
  Flag.withDefault(false)
);

const maxRowsFlag = Flag.Int("max-rows").pipe(
  Flag.withDescription(
    "Maximum visible rows before middle-elision in DuckBox/Markdown output"
  ),
  Flag.withDefault(20)
);

const maxWidthFlag = Flag.Int("max-width").pipe(
  Flag.withDescription(
    "Maximum render width in columns for DuckBox/Markdown output (0 = auto)"
  ),
  Flag.withDefault(0)
);

const largeNumbersFlag = Flag.String("large-numbers").pipe(
  Flag.withDescription(
    "DuckBox large-number rendering mode: none, footer, or all"
  ),
  Flag.withDefault("footer")
);

const profileTreeFlag = Flag.Boolean("profile-tree").pipe(
  Flag.withDescription(
    "Render a framed Unicode query-stats tree when evaluating query(..., { stats: true })"
  ),
  Flag.withDefault(false)
);

const noFoldFlag = Flag.Boolean("no-fold").pipe(
  Flag.withDescription("Expand all low-heat clauses in --profile-tree output"),
  Flag.withDefault(false)
);

const progressFlag = Flag.Boolean("progress").pipe(
  Flag.withDescription(
    "Display a monotonic progress bar on stderr while evaluating program sources"
  ),
  Flag.withDefault(false)
);

const incompleteFlag = Flag.Boolean("incomplete").pipe(
  Flag.withDescription(
    'Evaluate incomplete programs with core typed-hole live membranes (func/hole, ?, ??, ["hole", ...])'
  ),
  Flag.withDefault(false)
);

const summarizeFile = Argument.String("file").pipe(
  Argument.withDescription(
    "Path to a saved Lion database, CSV/TSV, JSON, or JSONL file to summarize"
  ),
  Argument.optional
);

const summarizeRelationFlag = Flag.String("relation").pipe(
  Flag.withDescription(
    "Limit lion summarize to one named relation in a Lion database"
  ),
  Flag.optional
);

const host = Flag.String("host").pipe(
  Flag.withDescription("Host address for the graph editor"),
  Flag.withDefault("127.0.0.1")
);

const port = Flag.Int("port").pipe(
  Flag.withDescription("Port for the graph editor"),
  Flag.withDefault(3000)
);

const replDir = new URL("./repl/", import.meta.url);

const replCommand = Command.make(
  "repl",
  {
    host,
    open: Flag.Boolean("open").pipe(
      Flag.withDescription("Open URL via rex-open / rex open"),
      Flag.withDefault(false)
    ),
    port,
    rex: Flag.Boolean("rex").pipe(
      Flag.withDescription("Start local Rex infinite-canvas bridge"),
      Flag.withDefault(false)
    ),
  },
  (__p0) => {
    const host = __p0.host;
    const open = __p0.open;
    const port = __p0.port;
    const rex = __p0.rex;
    return launchBuiltRepl({ host, open, port, replDirUrl: replDir, rex });
  }
).pipe(Command.withDescription("Serve the Lion graph editor"));

const workerScript = new URL("../dist/worker.js", import.meta.url);

const workerCommand = Command.make(
  "worker",
  {},
  Effect.fn(function* () {
    const script = yield* Effect.tryPromise({
      try: () => readFile(fileURLToPath(workerScript), "utf8"),
      catch: () =>
        new CliError.UserError({
          cause: new Error(
            `This lion command has no worker at ${fileURLToPath(workerScript)}: build it with \`bun run --cwd packages/cli build\`.`
          ),
        }),
    });
    return yield* Console.log(script);
  })
).pipe(
  Command.withDescription(
    "Print the Lion evaluator as a Web Worker script, for a page that runs Lion in a browser. It loads a saved database and runs programs against it, as --database does."
  )
);

const claimsFlag = Flag.Boolean("claims").pipe(
  Flag.withDescription(
    "Warn on informal invariant claims in relation descriptions and docstrings"
  ),
  Flag.withDefault(false)
);

const artifactRuntimeScript = new URL(
  "../dist/artifact-runtime.js",
  import.meta.url
);

const artifactStylesFile = new URL(
  "../dist/artifact-styles.css",
  import.meta.url
);

const artifactCommand = buildArtifactCommand({
  runtimeScriptUrl: artifactRuntimeScript,
  stylesFileUrl: artifactStylesFile,
  version: VERSION,
});

const anchorCommand = buildAnchorCommand();

const fmtCommand = buildFmtCommand();

const rexCommand = Command.make("rex", rexCommandFlags, runRexSubcommand).pipe(
  Command.withDescription(
    "Integrate Lion with Superlogical Rex (status, setup, remove, lua, bridge)"
  )
);

const splitBinding = (flag: string, spec: string) => {
  const eq = spec.indexOf("=");
  const name = eq <= 0 ? "" : spec.slice(0, eq);
  return name.length === 0 || name === "__proto__"
    ? Effect.fail(
        new Error(
          `Invalid ${flag} ${JSON.stringify(spec)}: expected name=value with a valid name.`
        )
      )
    : Effect.succeed([name, spec.slice(eq + 1)] as const);
};

const readBindings = (binds: readonly string[], bindFiles: readonly string[]) =>
  Effect.gen(function* () {
    const out: Record<string, unknown> = {} as Record<string, unknown>;
    for (const spec of bindFiles) {
      const __d2 = yield* splitBinding("--bind-file", spec);
      const name = __d2[0];
      const filePath = __d2[1];
      const text = yield* Effect.tryPromise({
        try: () => readFile(filePath, "utf8"),
        catch: (cause) => cause,
      });
      out[name] = yield* readJson(text).pipe(
        Effect.mapError((cause) => new Error(`${filePath}: ${cause.message}`))
      );
    }
    for (const spec of binds) {
      const __d3 = yield* splitBinding("--bind", spec);
      const name = __d3[0];
      const raw = __d3[1];
      out[name] = yield* readJson(raw).pipe(
        Effect.mapError(
          (cause) => new Error(`--bind ${name}: ${cause.message}`)
        )
      );
    }
    return out;
  });

const readStdin = () =>
  Effect.tryPromise({
    try: async () => {
      const chunks: Buffer[] = [] as Buffer[];
      for await (const chunk of process.stdin) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      return Buffer.concat(chunks).toString("utf8");
    },
    catch: (cause) => cause,
  });

const readProgramSource = (
  fileOption: Option.Option<string>,
  evalOption: Option.Option<string>
) => {
  const filePath = Option.getOrUndefined(fileOption);
  const inline = Option.getOrUndefined(evalOption);
  if (filePath !== undefined && inline !== undefined) {
    return Effect.fail(
      new Error("Give either a program file or --eval, not both.")
    );
  }
  if (inline !== undefined) {
    return Effect.succeed(inline);
  }
  if (filePath === "-") {
    return readStdin();
  }
  if (filePath !== undefined) {
    return Effect.tryPromise({
      try: () => readFile(filePath, "utf8"),
      catch: (cause) => cause,
    });
  }
  if (!process.stdin.isTTY) {
    return readStdin();
  }
  return Effect.fail(
    new Error("Give a program file, - for standard input, or --eval '<json>'.")
  );
};

const readProgramSources = (
  fileList: readonly string[],
  evalOption: Option.Option<string>
): Effect.Effect<
  readonly (readonly [string | undefined, string])[],
  unknown
> => {
  const inline = Option.getOrUndefined(evalOption);
  if (fileList.length > 0 && inline !== undefined) {
    return Effect.fail(
      new Error("Give either a program file or --eval, not both.")
    );
  }
  if (inline !== undefined) {
    return Effect.succeed([[undefined, inline]]);
  }
  if (fileList.length === 0) {
    if (!process.stdin.isTTY) {
      return Effect.map(readStdin(), (text) => [[undefined, text]] as const);
    }
    return Effect.fail(
      new Error(
        "Give a program file, - for standard input, or --eval '<json>'."
      )
    );
  }
  return Effect.forEach(fileList, (filePath) =>
    filePath === "-"
      ? Effect.map(readStdin(), (text) => ["-", text] as const)
      : Effect.tryPromise({
          try: () => readFile(filePath, "utf8"),
          catch: (cause) => cause,
        }).pipe(Effect.map((text) => [filePath, text] as const))
  );
};

export const withOptionalLabel =
  (label: string | undefined) =>
  (cause: Error): Error =>
    label === undefined ? cause : new Error(`${label}: ${cause.message}`);

const loadExistingDatabase = (path: string) =>
  Effect.tryPromise({
    try: () => readFile(path, "utf8"),
    catch: (cause) => cause,
  }).pipe(
    Effect.flatMap((text) =>
      readJson(text).pipe(
        Effect.mapError((cause) => new Error(`${path}: ${cause.message}`)),
        Effect.flatMap((saved) => loadDatabase(saved, stdlib))
      )
    )
  );

const readDatabase = (path: string) =>
  Effect.tryPromise({
    try: () => readFile(path, "utf8"),
    catch: (cause) => cause,
  }).pipe(
    Effect.option,
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.succeed({ existed: false, store: new LogicDatabase() }),
        onSome: (text) =>
          readJson(text).pipe(
            Effect.mapError((cause) => new Error(`${path}: ${cause.message}`)),
            Effect.flatMap((saved) => loadDatabase(saved, stdlib)),
            Effect.map((store) => ({ existed: true, store }))
          ),
      })
    )
  );

const writeDatabase = (path: string, store: LogicDatabase) =>
  saveDatabase(store).pipe(
    Effect.flatMap((saved) =>
      Effect.tryPromise({
        try: () => writeFile(path, formatSnapshot(saved)),
        catch: (cause) => cause,
      })
    )
  );

export const findings = (
  program: unknown,
  environment: Readonly<Record<string, unknown>> = stdlib
) =>
  flattenAnalysis(analyze(program as never, environment)).flatMap((node) => [
    ...(node.diagnostic === undefined
      ? []
      : [{ at: node.pointer, error: node.diagnostic }]),
    ...(node.warning === undefined
      ? []
      : [{ at: node.pointer, warning: node.warning }]),
  ]);

const readBaselineModelForLink = (
  link: boolean,
  gitRef: string | undefined,
  beforePath: string
): Effect.Effect<unknown> =>
  Effect.gen(function* () {
    if (!link) {
      return undefined;
    }
    const rawBase =
      gitRef === undefined
        ? yield* Effect.tryPromise(() => readFile(beforePath, "utf8")).pipe(
            Effect.orElseSucceed(() => undefined)
          )
        : loadGitBaseText(process.cwd(), gitRef, beforePath);
    if (rawBase === undefined) {
      return undefined;
    }
    return yield* Effect.try(() => JSON.parse(rawBase)).pipe(
      Effect.orElseSucceed(() => undefined)
    );
  });

/** Loads column summary profiles for lion summarize from --eval, a CSV/TSV/JSON/JSONL file, or a saved Lion database. */
const loadSummarizeProfiles = (
  filePath: string | undefined,
  dbPath: string | undefined,
  inline: string | undefined,
  relation: string | undefined,
  derived: boolean,
  bind: readonly string[],
  bindFile: readonly string[]
): Effect.Effect<
  readonly import("@lionlang/ui/duckbox").SummarizeColumnProfile[],
  unknown
> =>
  Effect.gen(function* () {
    if (inline !== undefined) {
      const store =
        dbPath === undefined
          ? new LogicDatabase()
          : (yield* readDatabase(dbPath)).store;
      const bindings = yield* readBindings(bind, bindFile);
      const program = yield* readJson(inline).pipe(
        Effect.mapError(
          (cause) =>
            new Error(
              formatJsonParseErrorWithCaret(inline, cause.message, undefined)
            )
        )
      );
      const val = yield* run(
        program,
        { ...stdlib, ...bindings },
        { database: store }
      );
      if (Array.isArray(val)) {
        const recs = val.map((item) =>
          typeof item === "object" && item !== null && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : { value: item }
        );
        return summarizeRecords(recs, relation);
      }
      if (typeof val === "object" && val !== null) {
        return summarizeRecords([val as Record<string, unknown>], relation);
      }
      return summarizeRecords([{ value: val }], relation);
    }
    const target = filePath ?? dbPath;
    if (target === undefined) {
      return yield* Effect.fail(
        new Error(
          "Give a database, CSV/TSV/JSON/JSONL file, --database <path>, or --eval '<json>' to summarize."
        )
      );
    }
    const ext = extname(target).toLowerCase();
    if (
      ext === ".csv" ||
      ext === ".tsv" ||
      ext === ".jsonl" ||
      ext === ".ndjson"
    ) {
      const rawText = yield* Effect.tryPromise({
        catch: (cause) => cause,
        try: () => readFile(target, "utf8"),
      });
      return summarizeTextFile(rawText, ext, target);
    }
    const loadedDb = yield* loadExistingDatabase(target).pipe(Effect.option);
    if (Option.isSome(loadedDb)) {
      return yield* summarizeDatabase(loadedDb.value, { derived, relation });
    }
    const jsonText = yield* Effect.tryPromise({
      catch: (cause) => cause,
      try: () => readFile(target, "utf8"),
    });
    return summarizeTextFile(jsonText, ".json", target);
  });

const evaluateCommand = Command.make(
  "lion",
  {
    files,
    eval: evalFlag,
    database,
    readOnly: readOnlyFlag,
    bind: bindFlag,
    bindFile: bindFileFlag,
    maxSteps: evalMaxStepsFlag,
    maxMs: evalMaxMsFlag,
    format: outputFormatFlag,
    ttyBox: ttyBoxFlag,
    maxRows: maxRowsFlag,
    maxWidth: maxWidthFlag,
    largeNumbers: largeNumbersFlag,
    profileTree: profileTreeFlag,
    noFold: noFoldFlag,
    progress: progressFlag,
    incomplete: incompleteFlag,
  },
  Effect.fn(
    function* (__p0) {
      const fileList = __p0.files;
      const inline = __p0.eval;
      const database = __p0.database;
      const readOnly = __p0.readOnly;
      const bind = __p0.bind;
      const bindFile = __p0.bindFile;
      const formatOpt = __p0.format;
      const ttyBox = __p0.ttyBox;
      const maxRows = __p0.maxRows;
      const maxWidth = __p0.maxWidth;
      const largeNumbers = __p0.largeNumbers;
      const profileTree = __p0.profileTree;
      const noFold = __p0.noFold;
      const showProgress = __p0.progress;
      const incompleteMode = __p0.incomplete;
      const maxStepsVal = Option.getOrUndefined(__p0.maxSteps);
      const maxMsVal = Option.getOrUndefined(__p0.maxMs);
      const limitErr = validateExecutionLimits(
        maxStepsVal,
        maxMsVal,
        undefined
      );
      if (limitErr !== undefined) {
        return yield* Effect.fail(new Error(limitErr));
      }
      const execLimits = buildExecutionLimits(maxStepsVal, maxMsVal, undefined);
      const path = Option.getOrUndefined(database);
      const __d4 =
        path === undefined
          ? { existed: false, store: new LogicDatabase() }
          : yield* readDatabase(path);
      const existed = __d4.existed;
      const store = __d4.store;
      const before = store.revision;
      const bindings = yield* readBindings(bind, bindFile);
      const sources = yield* readProgramSources(fileList, inline);
      let result: unknown;
      const tracker = createMonotonicProgressTracker(
        sources.length,
        "evaluating"
      );
      let stepIdx = 0;
      for (const __item5 of sources) {
        const label = __item5[0];
        const text = __item5[1];
        const program = yield* readJson(text).pipe(
          Effect.mapError(
            (cause) =>
              new Error(
                formatJsonParseErrorWithCaret(text, cause.message, label)
              )
          )
        );
        result = yield* (
          incompleteMode
            ? runIncomplete(
                program,
                { ...stdlib, ...bindings },
                execLimits === undefined
                  ? { database: store }
                  : { database: store, limits: execLimits }
              )
            : run(
                program,
                { ...stdlib, ...bindings },
                execLimits === undefined
                  ? { database: store }
                  : { database: store, limits: execLimits }
              )
        ).pipe(
          Effect.mapError((cause) =>
            sources.length > 1 && label !== undefined
              ? new Error(
                  `${label}: ${cause instanceof Error ? cause.message : String(cause)}`
                )
              : cause
          )
        );
        stepIdx += 1;
        if (showProgress) {
          const pState = tracker.advance(stepIdx, label ?? "eval");
          yield* Console.error(renderMonotonicProgressBar(pState, {}));
        }
      }
      if (profileTree && isQueryStatsEnvelope(result)) {
        const treeRes = renderQueryStatsTree(result.stats, { noFold });
        yield* Console.log(treeRes.rendered);
      } else {
        const formattedOut = yield* formatCliOutput(result, {
          explicitFormat: Option.getOrUndefined(formatOpt),
          largeNumberMode: parseLargeNumberMode(largeNumbers),
          maxRows,
          maxWidth,
          ttyOptIn: ttyBox,
        });
        yield* Console.log(formattedOut);
      }
      if (
        path !== undefined &&
        !readOnly &&
        (!existed || store.revision !== before)
      ) {
        yield* writeDatabase(path, store);
      }
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(Command.withDescription("Evaluate one or more Lion JSON programs"));

const checkCommand = Command.make(
  "check",
  {
    file,
    eval: evalFlag,
    database: checkDatabase,
    bind: bindFlag,
    bindFile: bindFileFlag,
    claims: claimsFlag,
  },
  Effect.fn(
    function* (__p0) {
      const file = __p0.file;
      const inline = __p0.eval;
      const database = __p0.database;
      const bind = __p0.bind;
      const bindFile = __p0.bindFile;
      const claims = __p0.claims;
      const path = Option.getOrUndefined(database);
      const store =
        path === undefined ? undefined : (yield* readDatabase(path)).store;
      const bindings = yield* readBindings(bind, bindFile);
      const text = yield* readProgramSource(file, inline);
      const checkLabel = Option.getOrUndefined(file);
      const program = yield* readJson(text).pipe(
        Effect.mapError(
          (cause) =>
            new Error(
              formatJsonParseErrorWithCaret(text, cause.message, checkLabel)
            )
        )
      );
      const environment = {
        ...stdlib,
        ...(store === undefined
          ? {}
          : {
              ...relationBindings(store),
              ...Object.fromEntries(store.schemas),
              ...definitionBindings(store),
            }),
        ...bindings,
      };
      const declared = store === undefined ? [] : [...store.relations.keys()];
      const found = [
        ...findings(program, environment),
        ...(yield* lint(program, declared, store, { claims })),
      ];
      yield* Console.log(JSON.stringify(found, null, 2));
      if (found.some((each) => "error" in each)) {
        const caretSummary = formatAnalysisFindingsWithCarets(
          text,
          found,
          checkLabel
        );
        return yield* new CliError.UserError({
          cause: new Error(
            caretSummary.length > 0
              ? `${"The program has parts that fail when they run.\n"}${caretSummary}`
              : "The program has parts that fail when they run."
          ),
        });
      }
    },
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : new CliError.UserError({ cause })
    )
  )
).pipe(
  Command.withDescription(
    "Read a Lion JSON program without running it, and print what is wrong with it: parts that fail when they run, parts that are wrong though nothing fails, such as a match case no value can reach, and what the lints written as Lion rules find, such as a list written as a call"
  )
);

const inspectCommand = Command.make(
  "inspect",
  { file: inspectFile, database: checkDatabase, derived: derivedFlag },
  Effect.fn(
    function* (__p0) {
      const fileOption = __p0.file;
      const dbOption = __p0.database;
      const derived = __p0.derived;
      const filePath = Option.getOrUndefined(fileOption);
      const dbPath = Option.getOrUndefined(dbOption);
      if (filePath !== undefined && dbPath !== undefined) {
        return yield* Effect.fail(
          new Error("Give either a database file or --database, not both.")
        );
      }
      const target = filePath ?? dbPath;
      if (target === undefined) {
        return yield* Effect.fail(
          new Error(
            "Give a database file to inspect, as `lion inspect model.json`."
          )
        );
      }
      const store = yield* loadExistingDatabase(target);
      const summary = yield* inspectDatabase(store, { derived });
      return yield* Console.log(yield* writeJson(summary, 2));
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Summarize a saved Lion database's relations, columns, keys, merges, schemas, invariants, and counts as JSON without modifying it"
  )
);

const summarizeCommand = Command.make(
  "summarize",
  {
    file: summarizeFile,
    database: checkDatabase,
    relation: summarizeRelationFlag,
    derived: derivedFlag,
    eval: evalFlag,
    bind: bindFlag,
    bindFile: bindFileFlag,
    format: outputFormatFlag,
    ttyBox: ttyBoxFlag,
    maxRows: maxRowsFlag,
    maxWidth: maxWidthFlag,
    largeNumbers: largeNumbersFlag,
  },
  Effect.fn(
    function* (__p0) {
      const filePath = Option.getOrUndefined(__p0.file);
      const dbPath = Option.getOrUndefined(__p0.database);
      const inline = Option.getOrUndefined(__p0.eval);
      const relation = Option.getOrUndefined(__p0.relation);
      const profiles = yield* loadSummarizeProfiles(
        filePath,
        dbPath,
        inline,
        relation,
        __p0.derived,
        __p0.bind,
        __p0.bindFile
      );
      const title = relation ?? filePath ?? dbPath ?? "Summary";
      const table = summarizeProfilesToTable(profiles, title);
      const out = yield* formatCliTableOutput(table, profiles, {
        explicitFormat: Option.getOrUndefined(__p0.format),
        largeNumberMode: parseLargeNumberMode(__p0.largeNumbers),
        maxRows: __p0.maxRows,
        maxWidth: __p0.maxWidth,
        title,
        ttyOptIn: __p0.ttyBox,
      });
      return yield* Console.log(out);
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Profile columns of a Lion database, query (--eval), or CSV/TSV/JSON/JSONL file (min, max, distinct, avg, std, q25, q50, q75, count, null_percentage)"
  )
);

const diffCommand = Command.make(
  "diff",
  {
    before: diffBeforeFile,
    after: diffAfterFile,
    apply: applyFlag,
    eval: evalFlag,
    derived: derivedFlag,
    bind: bindFlag,
    bindFile: bindFileFlag,
    format: Flag.String("format").pipe(
      Flag.withDescription("json or markdown"),
      Flag.withDefault("json")
    ),
    gitBase: Flag.String("git-base").pipe(
      Flag.withDescription("Git base ref for PR diff"),
      Flag.optional
    ),
    evidenceBefore: Flag.String("evidence-before").pipe(Flag.optional),
    evidenceAfter: Flag.String("evidence-after").pipe(Flag.optional),
    link: Flag.Boolean("link").pipe(Flag.withDefault(false)),
    viewerUrl: Flag.String("viewer-url").pipe(
      Flag.withDefault("https://lionlang.dev/view.html")
    ),
  },
  Effect.fn(
    function* (__p0) {
      const beforePath = __p0.before;
      const afterOption = __p0.after;
      const applyFiles = __p0.apply;
      const inline = __p0.eval;
      const derived = __p0.derived;
      const bind = __p0.bind;
      const bindFile = __p0.bindFile;
      const format = __p0.format;
      const gitBase = __p0.gitBase;
      const evidenceBefore = __p0.evidenceBefore;
      const evidenceAfter = __p0.evidenceAfter;
      const link = __p0.link;
      const viewerUrl = __p0.viewerUrl;
      const afterPath = Option.getOrUndefined(afterOption);
      const gitRef = Option.getOrUndefined(gitBase);
      const hasPreview = applyFiles.length > 0 || Option.isSome(inline);
      if (afterPath !== undefined && hasPreview) {
        return yield* Effect.fail(
          new Error(
            "Give either a second database file or --apply/--eval, not both."
          )
        );
      }
      if (afterPath === undefined && !hasPreview && gitRef === undefined) {
        return yield* Effect.fail(
          new Error(
            "Give a second database file, --git-base <ref>, or --apply/--eval."
          )
        );
      }
      let beforeStore: LogicDatabase;
      let afterStore: LogicDatabase;
      if (gitRef !== undefined) {
        afterStore = yield* loadExistingDatabase(beforePath);
        const baseText = loadGitBaseText(process.cwd(), gitRef, beforePath);
        beforeStore =
          baseText === undefined
            ? new LogicDatabase()
            : yield* readJson(baseText).pipe(
                Effect.flatMap((saved) => loadDatabase(saved, stdlib))
              );
      } else if (afterPath === undefined) {
        beforeStore = yield* loadExistingDatabase(beforePath);
        afterStore = yield* loadExistingDatabase(beforePath);
        const bindings = yield* readBindings(bind, bindFile);
        const sources = yield* readProgramSources(applyFiles, inline);
        for (const __item6 of sources) {
          const label = __item6[0];
          const text = __item6[1];
          const program = yield* readJson(text).pipe(
            Effect.mapError(withOptionalLabel(label))
          );
          yield* run(
            program,
            { ...stdlib, ...bindings },
            { database: afterStore }
          );
        }
      } else {
        beforeStore = yield* loadExistingDatabase(beforePath);
        afterStore = yield* loadExistingDatabase(afterPath);
      }
      const diff = yield* diffDatabases(beforeStore, afterStore, { derived });
      const baselineModel = yield* readBaselineModelForLink(
        link,
        gitRef,
        beforePath
      );
      const rendered = formatDiffCliOutput(
        diff as unknown as Record<string, unknown>,
        {
          afterEvidencePath: Option.getOrUndefined(evidenceAfter),
          baseLabel: gitRef ?? beforePath,
          baselineModel,
          beforeEvidencePath: Option.getOrUndefined(evidenceBefore),
          format,
          gitBase: gitRef,
          headLabel:
            afterPath ??
            (hasPreview ? applyFiles.join(",") || "proposal" : beforePath),
          link,
          lionVersion: VERSION,
          viewerUrl,
        }
      );
      if (rendered.warning !== undefined) {
        yield* Console.error(rendered.warning);
      }
      return yield* Console.log(rendered.output);
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Compute the semantic diff between two Lion databases (or --git-base / --apply / --eval), as json or markdown with --derived and --link"
  )
);

export const CLI_SUBCOMMAND_REGISTRY = [
  { command: replCommand, name: "repl" },
  { command: workerCommand, name: "worker" },
  { command: artifactCommand, name: "artifact" },
  { command: uiCommand, name: "ui" },
  { command: anchorCommand, name: "anchor" },
  { command: fmtCommand, name: "fmt" },
  { command: checkCommand, name: "check" },
  { command: holesCommand, name: "holes" },
  { command: astCommand, name: "ast" },
  { command: verifyCommand, name: "verify" },
  { command: docCommand, name: "doc" },
  { command: skillCommand, name: "skill" },
  { command: rexCommand, name: "rex" },
  { command: schemaCommand, name: "schema" },
  { command: ossieCommand, name: "ossie" },
  { command: ingestCommand, name: "ingest" },
  { command: contractDiffCommand, name: "contract-diff" },
  { command: memoryCommand, name: "memory" },
  { command: inspectCommand, name: "inspect" },
  { command: summarizeCommand, name: "summarize" },
  { command: diffCommand, name: "diff" },
  { command: serveCommand, name: "serve" },
  { command: mcpCommand, name: "mcp" },
  { command: hookCommand, name: "hook" },
] as const;

export const command = evaluateCommand.pipe(
  Command.withSubcommands(
    CLI_SUBCOMMAND_REGISTRY.map((entry) => entry.command)
  ),
  Command.withDescription(
    "Evaluate Lion programs, inspect and diff databases, serve the graph editor or HTTP/MCP server, and print Lion for a browser"
  )
);

export const program = Command.run(command, { version: VERSION });
