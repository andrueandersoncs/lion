import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson, writeJson } from "@lionlang/core/evaluation/reading";
import {
  definitionBindings,
  LogicDatabase,
  relationBindings,
} from "@lionlang/core/logic/database";
import { loadDatabase, saveDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

import {
  buildAnchorCommand,
  buildArtifactCommand,
  buildFmtCommand,
  formatDiffCliOutput,
  loadGitBaseText,
} from "./arch-commands.ts";
import {
  abortCommand,
  checkCertificateCommand,
  docCommand,
  doneCommand,
  editCommand,
  findCommand,
  holesCommand,
  mergeFileCommand,
  moveCommand,
  refsCommand,
  renameCommand,
  skillCommand,
  verifyCommand,
  viewCommand,
} from "./ast-commands.ts";
import { diffDatabases, inspectDatabase } from "./db-diff-ops.ts";
import {
  ingestCommand,
  mcpCommand,
  ossieCommand,
  schemaCommand,
  serveCommand,
} from "./runtime-commands.ts";
import {
  launchBuiltRepl,
  rexCommandFlags,
  runRexSubcommand,
  uiCommand,
} from "./ui-commands.ts";

export const VERSION = "0.25.0";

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
    const out: Record<string, unknown> = {};
    for (const spec of bindFiles) {
      const [name, filePath] = yield* splitBinding("--bind-file", spec);
      const text = yield* Effect.tryPromise({
        try: () => readFile(filePath, "utf8"),
        catch: (cause) => cause,
      });
      out[name] = yield* readJson(text).pipe(
        Effect.mapError((cause) => new Error(`${filePath}: ${cause.message}`))
      );
    }
    for (const spec of binds) {
      const [name, raw] = yield* splitBinding("--bind", spec);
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
      const chunks: Buffer[] = [];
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

/** One form per line, and one fact per line, so saved databases diff well. */
export const formatSnapshot = (program: readonly unknown[]) => {
  const [head, ...forms] = program;
  const lines = forms.map((form) =>
    Array.isArray(form) && form[0] === "fact"
      ? `["fact",\n    ${form
          .slice(1)
          .map((fact) => JSON.stringify(fact))
          .join(",\n    ")}]`
      : JSON.stringify(form)
  );
  return `[${JSON.stringify(head)}${lines.map((line) => `,\n  ${line}`).join("")}]\n`;
};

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
        // A database file that does not exist yet starts empty.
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

const evaluateCommand = Command.make(
  "lion",
  {
    files,
    eval: evalFlag,
    database,
    readOnly: readOnlyFlag,
    bind: bindFlag,
    bindFile: bindFileFlag,
  },
  Effect.fn(
    function* ({
      files: fileList,
      eval: inline,
      database,
      readOnly,
      bind,
      bindFile,
    }) {
      const path = Option.getOrUndefined(database);
      const { existed, store } =
        path === undefined
          ? { existed: false, store: new LogicDatabase() }
          : yield* readDatabase(path);
      const before = store.revision;
      const bindings = yield* readBindings(bind, bindFile);
      const sources = yield* readProgramSources(fileList, inline);
      let result: unknown;
      for (const [label, text] of sources) {
        const program = yield* readJson(text).pipe(
          Effect.mapError((cause) =>
            label === undefined
              ? cause
              : new Error(`${label}: ${cause.message}`)
          )
        );
        result = yield* run(
          program,
          { ...stdlib, ...bindings },
          { database: store }
        ).pipe(
          Effect.mapError((cause) =>
            sources.length > 1 && label !== undefined
              ? new Error(
                  `${label}: ${cause instanceof Error ? cause.message : String(cause)}`
                )
              : cause
          )
        );
      }
      yield* Console.log(yield* writeJson(result, 2));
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
  ({ host, open, port, rex }) =>
    launchBuiltRepl({ host, open, port, replDirUrl: replDir, rex })
).pipe(Command.withDescription("Serve the Lion graph editor"));

// The build writes the worker beside the command, as dist/worker.js. From
// src/ and from dist/ alike, this names that file.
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
    yield* Console.log(script);
  })
).pipe(
  Command.withDescription(
    "Print the Lion evaluator as a Web Worker script, for a page that runs Lion in a browser. It loads a saved database and runs programs against it, as --database does."
  )
);

/**
 * What reading a program without running it finds: each part that would
 * fail when it runs, and each that is wrong though nothing fails, such as a
 * match case no value can reach, with where it stands as a JSON pointer.
 */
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

const claimsFlag = Flag.Boolean("claims").pipe(
  Flag.withDescription(
    "Warn on informal invariant claims in relation descriptions and docstrings"
  ),
  Flag.withDefault(false)
);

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
    function* ({ file, eval: inline, database, bind, bindFile, claims }) {
      const path = Option.getOrUndefined(database);
      const store =
        path === undefined ? undefined : (yield* readDatabase(path)).store;
      const bindings = yield* readBindings(bind, bindFile);
      const text = yield* readProgramSource(file, inline);
      const program = yield* readJson(text);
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
      // What the analysis finds, then what the lints written in Lion find.
      const found = [
        ...findings(program, environment),
        ...(yield* lint(program, declared, store, { claims })),
      ];
      yield* Console.log(JSON.stringify(found, null, 2));
      if (found.some((each) => "error" in each)) {
        return yield* new CliError.UserError({
          cause: new Error("The program has parts that fail when they run."),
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
  {
    file: inspectFile,
    database: checkDatabase,
    derived: derivedFlag,
  },
  Effect.fn(
    function* ({ file: fileOption, database: dbOption, derived }) {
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
      yield* Console.log(yield* writeJson(summary, 2));
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Summarize a saved Lion database's relations, columns, keys, merges, schemas, invariants, and counts as JSON without modifying it"
  )
);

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
      Flag.withDefault("https://lionlang.org/view.html")
    ),
  },
  Effect.fn(
    function* ({
      before: beforePath,
      after: afterOption,
      apply: applyFiles,
      eval: inline,
      derived,
      bind,
      bindFile,
      format,
      gitBase,
      evidenceBefore,
      evidenceAfter,
      link,
      viewerUrl,
    }) {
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
        for (const [label, text] of sources) {
          const program = yield* readJson(text).pipe(
            Effect.mapError((cause) =>
              label === undefined
                ? cause
                : new Error(`${label}: ${cause.message}`)
            )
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
      yield* Console.log(rendered.output);
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Compute the semantic diff between two Lion databases (or --git-base / --apply / --eval), as json or markdown with --derived and --link"
  )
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

// Symlink-safe code-snippet anchor + two-sided reflexion verifier, and canonical formatter (supporting evidence.json)
const anchorCommand = buildAnchorCommand();
const fmtCommand = buildFmtCommand();

const rexCommand = Command.make("rex", rexCommandFlags, runRexSubcommand).pipe(
  Command.withDescription(
    "Integrate Lion with Superlogical Rex (status, setup, remove, lua, bridge)"
  )
);

/** Declarative single-source registry of all top-level `lion` subcommands (audited by `policy/invariants/cli-docs-parity.json`). */
export const CLI_SUBCOMMAND_REGISTRY = [
  { command: replCommand, name: "repl" },
  { command: workerCommand, name: "worker" },
  { command: artifactCommand, name: "artifact" },
  { command: uiCommand, name: "ui" },
  { command: anchorCommand, name: "anchor" },
  { command: fmtCommand, name: "fmt" },
  { command: checkCommand, name: "check" },
  { command: viewCommand, name: "view" },
  { command: holesCommand, name: "holes" },
  { command: editCommand, name: "edit" },
  { command: doneCommand, name: "done" },
  { command: abortCommand, name: "abort" },
  { command: renameCommand, name: "rename" },
  { command: moveCommand, name: "move" },
  { command: findCommand, name: "find" },
  { command: refsCommand, name: "refs" },
  { command: mergeFileCommand, name: "merge-file" },
  { command: verifyCommand, name: "verify" },
  { command: checkCertificateCommand, name: "check-certificate" },
  { command: docCommand, name: "doc" },
  { command: skillCommand, name: "skill" },
  { command: rexCommand, name: "rex" },
  { command: schemaCommand, name: "schema" },
  { command: ossieCommand, name: "ossie" },
  { command: ingestCommand, name: "ingest" },
  { command: inspectCommand, name: "inspect" },
  { command: diffCommand, name: "diff" },
  { command: serveCommand, name: "serve" },
  { command: mcpCommand, name: "mcp" },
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
