import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  analyze,
  BundleError,
  flattenAnalysis,
  hasTopLevelImports,
  lint,
} from "@lionlang/core/analysis";
import {
  readJson,
  run,
  runIncomplete,
  writeJson,
} from "@lionlang/core/evaluation";
import {
  definitionBindings,
  formatSnapshot,
  LogicDatabase,
  loadDatabase,
  relationBindings,
  saveDatabase,
} from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import cliPackageJson from "../package.json";
import { bundleCommand, bundleFile } from "./bundle-command.ts";
import {
  diffDatabases,
  formatDiffCliOutput,
  inspectDatabase,
} from "./db-diff-ops.ts";
import { disCommand, explainCommand } from "./dis-command.ts";
import { formatCliOutput, parseLargeNumberMode } from "./duckbox.ts";
import {
  buildExecutionLimits,
  validateExecutionLimits,
} from "./execution-limits-kernel.ts";
import { buildFmtCommand } from "./fmt-command.ts";
import { holesCommand } from "./holes-command.ts";
import {
  createMonotonicProgressTracker,
  isQueryStatsEnvelope,
  renderMonotonicProgressBar,
  renderQueryStatsTree,
} from "./profiler-tree.ts";
import { launchBuiltRepl } from "./repl-server.ts";
import {
  ingestCommand,
  mcpCommand,
  schemaCommand,
} from "./runtime-commands.ts";
import {
  formatAnalysisFindingsWithCarets,
  formatJsonParseErrorWithCaret,
} from "./span-caret.ts";

const REPO_GIT_ENV_KEYS = new Set<string>([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
]);

const cleanGitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !REPO_GIT_ENV_KEYS.has(key))
  ) as NodeJS.ProcessEnv;

const loadGitBaseText = (
  repoRoot: string,
  gitRef: string,
  relPath: string
): string | undefined => {
  try {
    return execFileSync("git", ["show", `${gitRef}:${relPath}`], {
      cwd: repoRoot,
      encoding: "utf8",
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
};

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
    'Evaluate incomplete programs with core typed-hole live membranes (["func/hole", name, schema?, meta?])'
  ),
  Flag.withDefault(false)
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
    port,
  },
  ({ host, port }) => launchBuiltRepl({ host, port, replDirUrl: replDir })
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

const fmtCommand = buildFmtCommand();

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
        const parsed = yield* readJson(text).pipe(
          Effect.mapError(
            (cause) =>
              new Error(
                formatJsonParseErrorWithCaret(text, cause.message, label)
              )
          )
        );
        const program =
          label !== undefined && label !== "-" && hasTopLevelImports(parsed)
            ? (yield* Effect.tryPromise({
                catch: (cause) => cause,
                try: () => bundleFile(label),
              })).program
            : parsed;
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
      const parsed = yield* readJson(text).pipe(
        Effect.mapError(
          (cause) =>
            new Error(
              formatJsonParseErrorWithCaret(text, cause.message, checkLabel)
            )
        )
      );
      let program = parsed;
      if (
        checkLabel !== undefined &&
        checkLabel !== "-" &&
        hasTopLevelImports(parsed)
      ) {
        try {
          program = (yield* Effect.promise(() => bundleFile(checkLabel)))
            .program;
        } catch (cause) {
          if (cause instanceof BundleError) {
            const bundleFindings = [
              { at: cause.pointer, error: cause.message },
            ];
            yield* Console.log(JSON.stringify(bundleFindings, null, 2));
            return yield* new CliError.UserError({ cause });
          }
          return yield* Effect.fail(cause);
        }
      }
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
    function* ({ database: dbOption, derived, file: fileOption }) {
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
      const rendered = formatDiffCliOutput(
        diff as unknown as Record<string, unknown>,
        {
          baseLabel: gitRef ?? beforePath,
          format,
          headLabel:
            afterPath ??
            (hasPreview ? applyFiles.join(",") || "proposal" : beforePath),
        }
      );
      return yield* Console.log(rendered.output);
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Compute the semantic diff between two Lion databases (or --git-base / --apply / --eval), as json or markdown with --derived"
  )
);

export const CLI_SUBCOMMAND_REGISTRY = [
  { command: checkCommand, name: "check" },
  { command: inspectCommand, name: "inspect" },
  { command: diffCommand, name: "diff" },
  { command: fmtCommand, name: "fmt" },
  { command: bundleCommand, name: "bundle" },
  { command: replCommand, name: "repl" },
  { command: workerCommand, name: "worker" },
  { command: holesCommand, name: "holes" },
  { command: schemaCommand, name: "schema" },
  { command: ingestCommand, name: "ingest" },
  { command: mcpCommand, name: "mcp" },
  { command: disCommand, name: "dis" },
  { command: explainCommand, name: "explain" },
] as const;

export const command = evaluateCommand.pipe(
  Command.withSubcommands(
    CLI_SUBCOMMAND_REGISTRY.map((entry) => entry.command)
  ),
  Command.withDescription(
    "Evaluate, check, inspect, diff, format, ingest, and serve MCP for Lion programs"
  )
);

export const program = Command.run(command, { version: VERSION });
