import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import {
  dirname,
  join as joinPath,
  relative as relativePath,
  resolve as resolvePath,
} from "node:path";
import { fileURLToPath } from "node:url";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { extractHoles, lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson, writeJson } from "@lionlang/core/evaluation/reading";
import { headsOf } from "@lionlang/core/logic/compile";
import {
  definitionBindings,
  LogicDatabase,
  mergeOption,
  relationBindings,
  writtenRules,
} from "@lionlang/core/logic/database";
import {
  lionProgramJsonSchema,
  type ProgramSchemaMode,
} from "@lionlang/core/logic/json-schema";
import { keyColumns } from "@lionlang/core/logic/model";
import { loadDatabase, saveDatabase } from "@lionlang/core/logic/snapshot";
import {
  compareValues,
  render,
  schemaOf,
  valueKey,
} from "@lionlang/core/logic/terms";
import { stdlib } from "@lionlang/core/modules";
import { createOsc7501Reporter } from "@lionlang/rex";
import { buildPublicArtifactHtml } from "@lionlang/ui/artifact";
import { Console, Effect, Option } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

import {
  checkCertificateFile,
  checkedEdit,
  contentHashForLive,
  finalizePendingEdit,
  findDefinitions,
  findReferences,
  installSkills,
  lookupDoc,
  mergeJsonAst,
  moveDefinition,
  renameSymbol,
  verifyProgramFile,
  viewProgram,
} from "./ast-tools.ts";
import { type IngestionManifest, ingestFromDirectory } from "./ingest.ts";
import { serveMcpStdio } from "./mcp.ts";
import {
  exportOssieBundle,
  importOssieBundle,
  OSSIE_EXPORT_FILES,
} from "./ossie.ts";
import { startLionServer } from "./server.ts";
import { openObjectStoreFromSpec, openStoreFromSpec } from "./storage.ts";
import {
  launchBuiltRepl,
  reportServeOsc,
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

const ruleCountsByRelation = (store: LogicDatabase) => {
  const byRelation = new Map<string, Set<unknown>>();
  const allRules = new Set<unknown>();
  for (const rule of writtenRules(store.rules)) {
    if (rule.given) {
      continue;
    }
    allRules.add(rule.source);
    for (const head of headsOf(rule)) {
      const set = byRelation.get(head.relation.name) ?? new Set<unknown>();
      set.add(rule.source);
      byRelation.set(head.relation.name, set);
    }
  }
  return { byRelation, total: allRules.size };
};

const derivedRowCount = (
  store: LogicDatabase,
  relation: Parameters<typeof mergeOption>[0]
) =>
  Effect.map(
    run(
      ["query", [relation.name, ...relation.columns.map((_, at) => `?c${at}`)]],
      stdlib,
      { database: store }
    ),
    (found) => (Array.isArray(found) ? found.length : 0)
  );

export interface DatabaseSummary {
  readonly counts: {
    readonly facts: number;
    readonly invariants: number;
    readonly relations: number;
    readonly rules: number;
    readonly schemas: number;
  };
  readonly invariants: readonly {
    readonly assert: "none" | "some";
    readonly goal: unknown;
  }[];
  readonly relations: readonly {
    readonly columns: readonly string[];
    readonly facts: number;
    readonly key?: readonly string[];
    readonly merge?: Record<string, unknown>;
    readonly name: string;
    readonly rows?: number;
    readonly rules: number;
  }[];
  readonly schemas: readonly {
    readonly name: string;
    readonly shape: unknown;
  }[];
}

/** Structured ontology summary of a saved logic database. */
export const inspectDatabase = (
  store: LogicDatabase,
  options: { readonly derived?: boolean } = {}
): Effect.Effect<DatabaseSummary, unknown> =>
  Effect.gen(function* () {
    const { byRelation, total: totalRules } = ruleCountsByRelation(store);
    const sortedRelations = [...store.relations.values()].sort((a, b) =>
      a.name < b.name ? -1 : Number(a.name > b.name)
    );
    const relations = yield* Effect.forEach(sortedRelations, (relation) =>
      Effect.gen(function* () {
        const facts = store.facts.get(relation.name)?.size ?? 0;
        const merge = mergeOption(relation);
        const rows = options.derived
          ? yield* derivedRowCount(store, relation)
          : undefined;
        return {
          name: relation.name,
          columns: relation.columns,
          ...(relation.key === undefined
            ? {}
            : {
                key: keyColumns(relation).filter(
                  (col): col is string => col !== undefined
                ),
              }),
          ...(merge === undefined ? {} : { merge }),
          facts,
          rules: byRelation.get(relation.name)?.size ?? 0,
          ...(rows === undefined ? {} : { rows }),
        };
      })
    );
    const totalFacts = relations.reduce((acc, item) => acc + item.facts, 0);
    const schemas = [...store.schemas.entries()]
      .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
      .map(([name, fn]) => ({
        name,
        shape: render(schemaOf(fn)?.definition),
      }));
    const invariants = store.invariants.map(({ assert, goal }) => ({
      assert,
      goal: render(goal),
    }));
    return {
      relations,
      schemas,
      invariants,
      counts: {
        relations: relations.length,
        schemas: schemas.length,
        facts: totalFacts,
        rules: totalRules,
        invariants: invariants.length,
      },
    };
  });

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

interface RelationSpec {
  readonly columns: readonly string[];
  readonly key?: readonly string[];
  readonly merge?: Record<string, unknown>;
}

export interface RowDelta {
  readonly added: readonly (readonly unknown[])[];
  readonly removed: readonly (readonly unknown[])[];
}

export interface DatabaseDiff {
  readonly counts: {
    readonly derivedAdded?: number;
    readonly derivedRemoved?: number;
    readonly factsAdded: number;
    readonly factsRemoved: number;
    readonly invariantsAdded: number;
    readonly invariantsRemoved: number;
    readonly relationsAdded: number;
    readonly relationsChanged: number;
    readonly relationsRemoved: number;
    readonly rulesAdded: number;
    readonly rulesRemoved: number;
    readonly schemasAdded: number;
    readonly schemasChanged: number;
    readonly schemasRemoved: number;
  };
  readonly derived?: Readonly<Record<string, RowDelta>>;
  readonly facts: Readonly<Record<string, RowDelta>>;
  readonly invariants: {
    readonly added: readonly {
      readonly assert: "none" | "some";
      readonly goal: unknown;
    }[];
    readonly removed: readonly {
      readonly assert: "none" | "some";
      readonly goal: unknown;
    }[];
  };
  readonly relations: {
    readonly added: readonly string[];
    readonly changed: readonly {
      readonly after: RelationSpec;
      readonly before: RelationSpec;
      readonly name: string;
    }[];
    readonly removed: readonly string[];
  };
  readonly rules: {
    readonly added: readonly unknown[];
    readonly removed: readonly unknown[];
  };
  readonly schemas: {
    readonly added: readonly string[];
    readonly changed: readonly string[];
    readonly removed: readonly string[];
  };
}

const relationSpec = (
  relation: Parameters<typeof mergeOption>[0]
): RelationSpec => {
  const merge = mergeOption(relation);
  return {
    columns: relation.columns,
    ...(relation.key === undefined
      ? {}
      : {
          key: keyColumns(relation).filter(
            (col): col is string => col !== undefined
          ),
        }),
    ...(merge === undefined ? {} : { merge }),
  };
};

const diffTupleMaps = (
  beforeRows: ReadonlyMap<string, readonly unknown[]>,
  afterRows: ReadonlyMap<string, readonly unknown[]>
): RowDelta | undefined => {
  const added: (readonly unknown[])[] = [];
  const removed: (readonly unknown[])[] = [];
  for (const [key, tuple] of afterRows) {
    if (!beforeRows.has(key)) {
      added.push(tuple);
    }
  }
  for (const [key, tuple] of beforeRows) {
    if (!afterRows.has(key)) {
      removed.push(tuple);
    }
  }
  if (added.length === 0 && removed.length === 0) {
    return undefined;
  }
  return {
    added: added.sort(compareValues),
    removed: removed.sort(compareValues),
  };
};

const baseRowsOf = (
  store: LogicDatabase,
  name: string
): ReadonlyMap<string, readonly unknown[]> => {
  const rows = new Map<string, readonly unknown[]>();
  const set = store.facts.get(name);
  if (set !== undefined) {
    for (const tuple of set.values()) {
      rows.set(valueKey(tuple), tuple);
    }
  }
  return rows;
};

const derivedRowsOf = (
  store: LogicDatabase,
  name: string
): Effect.Effect<ReadonlyMap<string, readonly unknown[]>, unknown> => {
  const relation = store.relations.get(name);
  if (relation === undefined) {
    return Effect.succeed(new Map());
  }
  const vars = relation.columns.map((_, at) => `?c${at}`);
  return Effect.map(
    run(["find", ["array/make", ...vars], [relation.name, ...vars]], stdlib, {
      database: store,
    }),
    (found) => {
      const rows = new Map<string, readonly unknown[]>();
      if (Array.isArray(found)) {
        for (const tuple of found as readonly (readonly unknown[])[]) {
          rows.set(valueKey(tuple), tuple);
        }
      }
      return rows;
    }
  );
};

const userRulesMap = (store: LogicDatabase) => {
  const map = new Map<string, unknown>();
  for (const rule of writtenRules(store.rules)) {
    if (rule.given) {
      continue;
    }
    map.set(valueKey(rule.source), rule.source);
  }
  return map;
};

const invariantsMap = (store: LogicDatabase) => {
  const map = new Map<
    string,
    { readonly assert: "none" | "some"; readonly goal: unknown }
  >();
  for (const { assert, goal } of store.invariants) {
    const entry = { assert, goal: render(goal) };
    map.set(valueKey(entry), entry);
  }
  return map;
};

const diffRelations = (
  before: LogicDatabase,
  after: LogicDatabase,
  names: readonly string[]
) => {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: {
    readonly after: RelationSpec;
    readonly before: RelationSpec;
    readonly name: string;
  }[] = [];
  for (const name of names) {
    const prev = before.relations.get(name);
    const next = after.relations.get(name);
    if (prev === undefined && next !== undefined) {
      added.push(name);
    } else if (prev !== undefined && next === undefined) {
      removed.push(name);
    } else if (prev !== undefined && next !== undefined) {
      const beforeSpec = relationSpec(prev);
      const afterSpec = relationSpec(next);
      if (valueKey(beforeSpec) !== valueKey(afterSpec)) {
        changed.push({ name, before: beforeSpec, after: afterSpec });
      }
    }
  }
  return { added, removed, changed };
};

const diffSchemas = (before: LogicDatabase, after: LogicDatabase) => {
  const names = [
    ...new Set([...before.schemas.keys(), ...after.schemas.keys()]),
  ].sort();
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const name of names) {
    const prev = before.schemas.get(name);
    const next = after.schemas.get(name);
    if (prev === undefined && next !== undefined) {
      added.push(name);
    } else if (prev !== undefined && next === undefined) {
      removed.push(name);
    } else if (
      prev !== undefined &&
      next !== undefined &&
      valueKey(render(schemaOf(prev)?.definition)) !==
        valueKey(render(schemaOf(next)?.definition))
    ) {
      changed.push(name);
    }
  }
  return { added, removed, changed };
};

const diffEntries = <T>(
  prev: ReadonlyMap<string, T>,
  next: ReadonlyMap<string, T>
) => ({
  added: [...next.entries()]
    .filter(([key]) => !prev.has(key))
    .map(([, item]) => item)
    .sort(compareValues),
  removed: [...prev.entries()]
    .filter(([key]) => !next.has(key))
    .map(([, item]) => item)
    .sort(compareValues),
});

const diffBaseFacts = (
  before: LogicDatabase,
  after: LogicDatabase,
  names: readonly string[]
) => {
  const facts: Record<string, RowDelta> = {};
  let added = 0;
  let removed = 0;
  for (const name of names) {
    const delta = diffTupleMaps(
      baseRowsOf(before, name),
      baseRowsOf(after, name)
    );
    if (delta !== undefined) {
      facts[name] = delta;
      added += delta.added.length;
      removed += delta.removed.length;
    }
  }
  return { facts, added, removed };
};

const diffDerivedRows = (
  before: LogicDatabase,
  after: LogicDatabase,
  names: readonly string[]
) =>
  Effect.gen(function* () {
    const derived: Record<string, RowDelta> = {};
    let added = 0;
    let removed = 0;
    for (const name of names) {
      const delta = diffTupleMaps(
        yield* derivedRowsOf(before, name),
        yield* derivedRowsOf(after, name)
      );
      if (delta !== undefined) {
        derived[name] = delta;
        added += delta.added.length;
        removed += delta.removed.length;
      }
    }
    return { derived, added, removed };
  });

/** Semantic diff between two Lion databases (ontology, rules, invariants, facts, and optionally derived rows). */
export const diffDatabases = (
  before: LogicDatabase,
  after: LogicDatabase,
  options: { readonly derived?: boolean } = {}
): Effect.Effect<DatabaseDiff, unknown> =>
  Effect.gen(function* () {
    const relationNames = [
      ...new Set([...before.relations.keys(), ...after.relations.keys()]),
    ].sort();
    const relations = diffRelations(before, after, relationNames);
    const schemas = diffSchemas(before, after);
    const rules = diffEntries(userRulesMap(before), userRulesMap(after));
    const invariants = diffEntries(invariantsMap(before), invariantsMap(after));
    const base = diffBaseFacts(before, after, relationNames);
    const derived = options.derived
      ? yield* diffDerivedRows(before, after, relationNames)
      : undefined;

    return {
      relations,
      schemas,
      rules,
      invariants,
      facts: base.facts,
      ...(derived === undefined ? {} : { derived: derived.derived }),
      counts: {
        relationsAdded: relations.added.length,
        relationsRemoved: relations.removed.length,
        relationsChanged: relations.changed.length,
        schemasAdded: schemas.added.length,
        schemasRemoved: schemas.removed.length,
        schemasChanged: schemas.changed.length,
        rulesAdded: rules.added.length,
        rulesRemoved: rules.removed.length,
        invariantsAdded: invariants.added.length,
        invariantsRemoved: invariants.removed.length,
        factsAdded: base.added,
        factsRemoved: base.removed,
        ...(derived === undefined
          ? {}
          : { derivedAdded: derived.added, derivedRemoved: derived.removed }),
      },
    };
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
    }) {
      const afterPath = Option.getOrUndefined(afterOption);
      const hasPreview = applyFiles.length > 0 || Option.isSome(inline);
      if (afterPath !== undefined && hasPreview) {
        return yield* Effect.fail(
          new Error(
            "Give either a second database file or --apply/--eval, not both."
          )
        );
      }
      if (afterPath === undefined && !hasPreview) {
        return yield* Effect.fail(
          new Error(
            "Give a second database file to compare against, or pass --apply <file> or --eval '<json>' to preview changes."
          )
        );
      }
      const beforeStore = yield* loadExistingDatabase(beforePath);
      let afterStore: LogicDatabase;
      if (afterPath === undefined) {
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
        afterStore = yield* loadExistingDatabase(afterPath);
      }
      const diff = yield* diffDatabases(beforeStore, afterStore, { derived });
      yield* Console.log(yield* writeJson(diff, 2));
    },
    Effect.mapError((cause) => new CliError.UserError({ cause }))
  )
).pipe(
  Command.withDescription(
    "Compute the semantic diff between two Lion databases (or preview the impact of --apply/--eval steps in memory), including derived conclusions with --derived"
  )
);

const maxStepsFlag = Flag.Int("max-steps").pipe(
  Flag.withDescription("Maximum evaluation steps per request"),
  Flag.optional
);
const maxFactsFlag = Flag.Int("max-facts").pipe(
  Flag.withDescription("Maximum base facts allowed in the database"),
  Flag.optional
);
const servePort = Flag.Int("port").pipe(
  Flag.withDescription("Port for the Lion HTTP/SSE/MCP server"),
  Flag.withDefault(4100)
);
const serveReadOnly = Flag.Boolean("read-only").pipe(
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
const syncMsFlag = Flag.Int("sync-ms").pipe(
  Flag.withDescription(
    "Background WAL sync interval in milliseconds when running with --replica (0 disables polling)"
  ),
  Flag.withDefault(1000)
);
const multiTenantFlag = Flag.Boolean("multi-tenant").pipe(
  Flag.withDescription(
    "Enable multi-tenant actor routing (/v1/tenants/:id/...) with automatic hibernation"
  ),
  Flag.withDefault(false)
);
const idleMsFlag = Flag.Int("idle-ms").pipe(
  Flag.withDescription(
    "Idle timeout in milliseconds before hibernating inactive tenants when --multi-tenant is enabled"
  ),
  Flag.withDefault(60_000)
);
const maxTenantsFlag = Flag.Int("max-tenants").pipe(
  Flag.withDescription(
    "Maximum concurrently active tenants kept in memory before LRU hibernation"
  ),
  Flag.withDefault(128)
);
const authTokenFlag = Flag.String("auth-token").pipe(
  Flag.withDescription(
    "Require Authorization: Bearer <token> on all routes except /health (also reads LION_AUTH_TOKEN)"
  ),
  Flag.optional
);
const groupCommitMsFlag = Flag.Int("group-commit-ms").pipe(
  Flag.withDescription(
    "Coalesce concurrent commits within this window in ms into a single batched WAL write (0 disables)"
  ),
  Flag.withDefault(0)
);
const compactEveryFlag = Flag.Int("compact-every").pipe(
  Flag.withDescription(
    "Automatically compact the journal into a Prolly checkpoint every N commits (0 disables)"
  ),
  Flag.withDefault(0)
);
const peerFlag = Flag.String("peer").pipe(
  Flag.withDescription(
    "Peer Lion server URL for background Prolly anti-entropy gossip (repeatable)"
  ),
  Flag.atLeast(0)
);
const peerSyncMsFlag = Flag.Int("peer-sync-ms").pipe(
  Flag.withDescription(
    "Background anti-entropy gossip interval in ms when --peer is set"
  ),
  Flag.withDefault(5000)
);
const spillThresholdFlag = Flag.Int("spill-threshold").pipe(
  Flag.withDescription(
    "Automatically spill any base relation reaching this many facts into an out-of-core LsmSpine (0 disables)"
  ),
  Flag.withDefault(0)
);
const quorumNodeFlag = Flag.String("quorum-node").pipe(
  Flag.withDescription(
    "Enable Raft-style Quorum WAL consensus with this node ID (pair with --quorum-peer id=url)"
  ),
  Flag.optional
);
const quorumPeerFlag = Flag.String("quorum-peer").pipe(
  Flag.withDescription(
    "Quorum cluster member entry as id=url (repeatable; include every node in the cluster)"
  ),
  Flag.atLeast(0)
);
const allowInsecureNoAuthFlag = Flag.Boolean("allow-insecure-no-auth").pipe(
  Flag.withDescription(
    "Allow binding to a non-loopback host without --auth-token (fail-closed by default)"
  ),
  Flag.withDefault(false)
);
const cacheDirFlag = Flag.String("cache-dir").pipe(
  Flag.withDescription(
    "Optional local disk read-through cache directory for --store (non-authoritative, SIEVE evicted)"
  ),
  Flag.optional
);
const maxBodyBytesFlag = Flag.Int("max-body-bytes").pipe(
  Flag.withDescription(
    "Maximum HTTP request body size in bytes before returning 413 (default 64 MiB)"
  ),
  Flag.optional
);

const parseQuorumPeers = (
  nodeId: string | undefined,
  rawPeers: readonly string[]
):
  | { readonly nodeId: string; readonly peers: Record<string, string> }
  | undefined => {
  if (nodeId === undefined) {
    return undefined;
  }
  const peers: Record<string, string> = {};
  for (const entry of rawPeers) {
    const eq = entry.indexOf("=");
    if (eq > 0 && eq < entry.length - 1) {
      peers[entry.slice(0, eq).trim()] = entry.slice(eq + 1).trim();
    }
  }
  return { nodeId, peers };
};

const buildServeOptions = (params: {
  readonly allowInsecureNoAuth: boolean;
  readonly authToken: Option.Option<string>;
  readonly compactEvery: number;
  readonly groupCommitMs: number;
  readonly host: string;
  readonly idleMs: number;
  readonly limits:
    | { readonly maxFacts?: number; readonly maxSteps?: number }
    | undefined;
  readonly maxBodyBytes: Option.Option<number>;
  readonly maxTenants: number;
  readonly multiTenant: boolean;
  readonly opened:
    | Effect.Success<ReturnType<typeof openStoreFromSpec>>
    | undefined;
  readonly openedMulti:
    | Effect.Success<ReturnType<typeof openObjectStoreFromSpec>>
    | undefined;
  readonly peerSyncMs: number;
  readonly peers: readonly string[];
  readonly port: number;
  readonly quorum:
    | {
        readonly nodeId: string;
        readonly peers: Readonly<Record<string, string>>;
      }
    | undefined;
  readonly readOnly: boolean;
  readonly replica: boolean;
  readonly spillThreshold: number;
  readonly syncMs: number;
}) => {
  const resolvedAuth =
    Option.getOrUndefined(params.authToken) ?? process.env.LION_AUTH_TOKEN;
  const maxBodyBytes = Option.getOrUndefined(params.maxBodyBytes);
  return {
    ...(params.allowInsecureNoAuth ? { allowInsecureNoAuth: true } : {}),
    ...(resolvedAuth === undefined ? {} : { authToken: resolvedAuth }),
    ...(params.compactEvery > 0 ? { compactEvery: params.compactEvery } : {}),
    ...(params.groupCommitMs > 0
      ? { groupCommitMs: params.groupCommitMs }
      : {}),
    host: params.host,
    ...(maxBodyBytes === undefined ? {} : { maxBodyBytes }),
    ...(params.multiTenant
      ? {
          idleTimeoutMs: params.idleMs,
          maxActiveTenants: params.maxTenants,
          multiTenant: true,
          ...(params.openedMulti === undefined
            ? {}
            : { objectStore: params.openedMulti.objectStore }),
        }
      : {}),
    ...(params.limits === undefined ? {} : { limits: params.limits }),
    ...(params.opened === undefined
      ? {}
      : {
          objectStoreJournal: params.opened.journalStore,
          store: params.opened.journalStore,
        }),
    ...(params.peers.length > 0
      ? { peerSyncMs: params.peerSyncMs, peers: params.peers }
      : {}),
    ...(params.readOnly || params.replica
      ? { permissions: { readOnly: true } }
      : {}),
    port: params.port,
    ...(params.quorum === undefined ? {} : { quorum: params.quorum }),
    ...(params.replica ? { replica: true, replicaSyncMs: params.syncMs } : {}),
    ...(params.spillThreshold > 0
      ? { spillThreshold: params.spillThreshold }
      : {}),
  };
};

const liveFlag = Flag.String("live").pipe(
  Flag.withDescription(
    "Watch a Lion JSON program file, verify edits, and hot-swap verified updates live"
  ),
  Flag.optional
);

const serveCommand = Command.make(
  "serve",
  {
    allowInsecureNoAuth: allowInsecureNoAuthFlag,
    authToken: authTokenFlag,
    cacheDir: cacheDirFlag,
    compactEvery: compactEveryFlag,
    groupCommitMs: groupCommitMsFlag,
    host,
    idleMs: idleMsFlag,
    live: liveFlag,
    maxBodyBytes: maxBodyBytesFlag,
    maxFacts: maxFactsFlag,
    maxSteps: maxStepsFlag,
    maxTenants: maxTenantsFlag,
    multiTenant: multiTenantFlag,
    peerSyncMs: peerSyncMsFlag,
    peers: peerFlag,
    port: servePort,
    quorumNode: quorumNodeFlag,
    quorumPeers: quorumPeerFlag,
    readOnly: serveReadOnly,
    replica: replicaFlag,
    spillThreshold: spillThresholdFlag,
    store: storeFlag,
    syncMs: syncMsFlag,
  },
  Effect.fn(function* ({
    allowInsecureNoAuth,
    authToken,
    cacheDir,
    compactEvery,
    groupCommitMs,
    host,
    idleMs,
    live,
    maxBodyBytes,
    maxFacts,
    maxSteps,
    maxTenants,
    multiTenant,
    peerSyncMs,
    peers,
    port,
    quorumNode,
    quorumPeers,
    readOnly,
    replica,
    spillThreshold,
    store,
    syncMs,
  }) {
    if (port < 1 || port > 65_535) {
      return yield* new CliError.UserError({
        cause: new Error("Port must be between 1 and 65535."),
      });
    }
    const storeSpec = Option.getOrUndefined(store);
    const resolvedCacheDir = Option.getOrUndefined(cacheDir);
    if (replica && storeSpec === undefined) {
      return yield* new CliError.UserError({
        cause: new Error("--replica requires --store <path-or-url>."),
      });
    }
    const openedMulti =
      multiTenant && storeSpec !== undefined
        ? yield* openObjectStoreFromSpec(storeSpec, {
            ...(resolvedCacheDir === undefined
              ? {}
              : { cacheDir: resolvedCacheDir }),
          }).pipe(Effect.mapError((cause) => new CliError.UserError({ cause })))
        : undefined;
    const opened =
      !multiTenant && storeSpec !== undefined
        ? yield* openStoreFromSpec(storeSpec, {
            ...(resolvedCacheDir === undefined
              ? {}
              : { cacheDir: resolvedCacheDir }),
            replica,
          }).pipe(Effect.mapError((cause) => new CliError.UserError({ cause })))
        : undefined;
    const livePath = Option.getOrUndefined(live);
    if (livePath !== undefined) {
      const initialText = yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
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
    const maxStepsVal = Option.getOrUndefined(maxSteps);
    const maxFactsVal = Option.getOrUndefined(maxFacts);
    const limits =
      maxStepsVal !== undefined || maxFactsVal !== undefined
        ? {
            ...(maxStepsVal === undefined ? {} : { maxSteps: maxStepsVal }),
            ...(maxFactsVal === undefined ? {} : { maxFacts: maxFactsVal }),
          }
        : undefined;
    const serverOpts = buildServeOptions({
      allowInsecureNoAuth,
      authToken,
      compactEvery,
      groupCommitMs,
      host,
      idleMs,
      limits,
      maxBodyBytes,
      maxTenants,
      multiTenant,
      opened,
      openedMulti,
      peerSyncMs,
      peers,
      port,
      quorum: parseQuorumPeers(Option.getOrUndefined(quorumNode), quorumPeers),
      readOnly,
      replica,
      spillThreshold,
      syncMs,
    });
    const running = yield* Effect.tryPromise({
      try: () => startLionServer(serverOpts),
      catch: (cause) => new CliError.UserError({ cause }),
    });
    reportServeOsc(running.url, storeSpec, host, port);
    const modeLabel = multiTenant ? "multi-tenant" : running.session.mode;
    yield* Console.log(
      `Lion server (${modeLabel}) listening at ${running.url}`
    );
    return yield* Effect.never;
  })
).pipe(
  Command.withDescription(
    "Serve a sandboxed, journaled Lion HTTP + SSE + Streamable MCP API (with --store, --replica, --multi-tenant, --group-commit-ms, --compact-every, --peer gossip, and --auth-token)"
  )
);

const mcpCommand = Command.make(
  "mcp",
  {
    maxFacts: maxFactsFlag,
    maxSteps: maxStepsFlag,
    readOnly: serveReadOnly,
    replica: replicaFlag,
    store: storeFlag,
  },
  Effect.fn(function* ({ maxFacts, maxSteps, readOnly, replica, store }) {
    const storeSpec = Option.getOrUndefined(store);
    if (replica && storeSpec === undefined) {
      return yield* new CliError.UserError({
        cause: new Error("--replica requires --store <path-or-s3-url>."),
      });
    }
    const opened =
      storeSpec === undefined
        ? undefined
        : yield* openStoreFromSpec(storeSpec, { replica }).pipe(
            Effect.mapError((cause) => new CliError.UserError({ cause }))
          );
    const maxStepsVal = Option.getOrUndefined(maxSteps);
    const maxFactsVal = Option.getOrUndefined(maxFacts);
    const limits =
      maxStepsVal !== undefined || maxFactsVal !== undefined
        ? {
            ...(maxStepsVal === undefined ? {} : { maxSteps: maxStepsVal }),
            ...(maxFactsVal === undefined ? {} : { maxFacts: maxFactsVal }),
          }
        : undefined;
    yield* serveMcpStdio({
      ...(limits === undefined ? {} : { limits }),
      ...(opened === undefined
        ? {}
        : {
            objectStoreJournal: opened.journalStore,
            store: opened.journalStore,
          }),
      ...(readOnly || replica ? { permissions: { readOnly: true } } : {}),
      ...(replica ? { replica: true } : {}),
    }).pipe(Effect.mapError((cause) => new CliError.UserError({ cause })));
  })
).pipe(
  Command.withDescription(
    "Run a Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio (with optional --store durability and --replica SWMR mode)"
  )
);

const schemaModeFlag = Flag.String("mode").pipe(
  Flag.withDescription(
    "Constrained-decoding schema mode: full, query, or mutation (default: full)"
  ),
  Flag.withDefault("full")
);

const strictCallsFlag = Flag.Boolean("strict").pipe(
  Flag.withDescription(
    "Restrict array call heads strictly to known special forms, library functions, and declared relations/schemas"
  ),
  Flag.withDefault(false)
);

const schemaCommand = Command.make(
  "schema",
  {
    database: checkDatabase,
    mode: schemaModeFlag,
    strict: strictCallsFlag,
  },
  Effect.fn(
    function* ({ database, mode, strict }) {
      const resolvedMode: ProgramSchemaMode =
        mode === "query" || mode === "mutation" ? mode : "full";
      const path = Option.getOrUndefined(database);
      const store =
        path === undefined ? undefined : (yield* readDatabase(path)).store;
      const generated = lionProgramJsonSchema({
        ...(store === undefined ? {} : { database: store }),
        functions: Object.keys(stdlib),
        mode: resolvedMode,
        ...(strict ? { strictCalls: true } : {}),
      });
      yield* Console.log(JSON.stringify(generated, null, 2));
    },
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : new CliError.UserError({ cause })
    )
  )
).pipe(
  Command.withDescription(
    "Emit a Draft 2020-12 JSON Schema for valid Lion programs (optionally tailored to a --database)"
  )
);

const ossieOutDirFlag = Flag.String("out-dir").pipe(
  Flag.withDescription(
    "Directory to write semantic_model.yaml, ontology.yaml, and mapping.yaml (prints JSON bundle to stdout when omitted)"
  ),
  Flag.optional
);

const ossieModelNameFlag = Flag.String("model-name").pipe(
  Flag.withDescription("Semantic model name for Apache Ossie export"),
  Flag.withDefault("lion")
);

const ossieExportCommand = Command.make(
  "export",
  {
    database: checkDatabase,
    modelName: ossieModelNameFlag,
    outDir: ossieOutDirFlag,
  },
  Effect.fn(
    function* ({ database, modelName, outDir }) {
      const dbPath = Option.getOrUndefined(database);
      if (dbPath === undefined) {
        return yield* new CliError.UserError({
          cause: new Error(
            "Provide --database <path> to export an Apache Ossie bundle."
          ),
        });
      }
      const { store } = yield* readDatabase(dbPath);
      const bundle = exportOssieBundle(store, { modelName });
      const dir = Option.getOrUndefined(outDir);
      if (dir === undefined) {
        yield* Console.log(JSON.stringify(bundle, null, 2));
        return;
      }
      yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: async () => {
          await mkdir(dir, { recursive: true });
          for (const filename of OSSIE_EXPORT_FILES) {
            await writeFile(joinPath(dir, filename), bundle[filename], "utf8");
          }
        },
      });
      yield* Console.log(
        JSON.stringify({ files: OSSIE_EXPORT_FILES, outDir: dir }, null, 2)
      );
    },
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : new CliError.UserError({ cause })
    )
  )
).pipe(
  Command.withDescription(
    "Export a Lion database ontology as an Apache Ossie 3-file YAML bundle"
  )
);

const ossieSourceArg = Argument.String("source").pipe(
  Argument.withDescription(
    "Path to an Apache Ossie directory (containing semantic_model.yaml) or a single semantic_model.yaml file"
  )
);

const readOssieBundleFromPath = async (sourcePath: string) => {
  const info = await stat(sourcePath);
  if (!info.isDirectory()) {
    const semanticYaml = await readFile(sourcePath, "utf8");
    return { "semantic_model.yaml": semanticYaml };
  }
  const readOptional = async (name: string) => {
    try {
      return await readFile(joinPath(sourcePath, name), "utf8");
    } catch {
      return undefined;
    }
  };
  const semanticYaml = await readFile(
    joinPath(sourcePath, "semantic_model.yaml"),
    "utf8"
  );
  const ontologyYaml = await readOptional("ontology.yaml");
  const mappingYaml = await readOptional("mapping.yaml");
  return {
    ...(mappingYaml === undefined ? {} : { "mapping.yaml": mappingYaml }),
    ...(ontologyYaml === undefined ? {} : { "ontology.yaml": ontologyYaml }),
    "semantic_model.yaml": semanticYaml,
  };
};

const ossieImportCommand = Command.make(
  "import",
  {
    database: checkDatabase,
    source: ossieSourceArg,
  },
  Effect.fn(
    function* ({ database, source }) {
      const bundle = yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () => readOssieBundleFromPath(source),
      });
      const { program: lionProgram, relations } = yield* Effect.try({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () => importOssieBundle(bundle),
      });
      const dbPath = Option.getOrUndefined(database);
      if (dbPath === undefined) {
        yield* Console.log(JSON.stringify(lionProgram, null, 2));
        return;
      }
      const { store } = yield* readDatabase(dbPath);
      yield* run(lionProgram, stdlib, { database: store });
      const saved = yield* saveDatabase(store);
      yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () => writeFile(dbPath, `${writeJson(saved)}\n`, "utf8"),
      });
      yield* Console.log(
        JSON.stringify(
          { database: dbPath, importedRelations: relations },
          null,
          2
        )
      );
    },
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : new CliError.UserError({ cause })
    )
  )
).pipe(
  Command.withDescription(
    "Import an Apache Ossie YAML bundle into Lion relation declarations (or apply to --database)"
  )
);

const ossieCommand = Command.make("ossie").pipe(
  Command.withSubcommands([ossieExportCommand, ossieImportCommand]),
  Command.withDescription(
    "Export or import Apache Ossie (Open Semantic Interchange) YAML bundles"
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

const artifactOutFlag = Flag.String("out").pipe(
  Flag.withAlias("o"),
  Flag.withDescription("Write the generated HTML artifact to this file path"),
  Flag.optional
);

const artifactTitleFlag = Flag.String("title").pipe(
  Flag.withDescription("HTML document title for the public artifact"),
  Flag.withDefault("Lion Public Artifact")
);

const artifactDescriptionFlag = Flag.String("description").pipe(
  Flag.withDescription("Short meta description for shared link previews"),
  Flag.optional
);

const artifactThemeFlag = Flag.String("theme").pipe(
  Flag.withDescription("Color theme preset: dark or light"),
  Flag.withDefault("dark")
);

const artifactRuntimeSrcFlag = Flag.String("runtime-src").pipe(
  Flag.withDescription(
    "External URL for lion-artifact-runtime.js (omit to inline the full runtime for offline single-file HTML)"
  ),
  Flag.optional
);

const artifactCommand = Command.make(
  "artifact",
  {
    description: artifactDescriptionFlag,
    file,
    out: artifactOutFlag,
    runtimeSrc: artifactRuntimeSrcFlag,
    theme: artifactThemeFlag,
    title: artifactTitleFlag,
  },
  Effect.fn(
    function* ({ description, file, out, runtimeSrc, theme, title }) {
      const sourcePath = Option.getOrUndefined(file);
      if (sourcePath === undefined) {
        return yield* Effect.fail(
          new CliError.UserError({
            cause: new Error("Provide a Lion JSON program path or - for stdin"),
          })
        );
      }
      const rawJson = yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () =>
          sourcePath === "-"
            ? new Response(process.stdin).text()
            : readFile(sourcePath, "utf8"),
      });
      const parsed = yield* readJson(rawJson);
      const css = yield* Effect.tryPromise({
        catch: () =>
          new CliError.UserError({
            cause: new Error(
              `Missing artifact styles at ${fileURLToPath(artifactStylesFile)}: run \`bun run --cwd packages/cli build\`.`
            ),
          }),
        try: () => readFile(fileURLToPath(artifactStylesFile), "utf8"),
      });
      const extRuntime = Option.getOrUndefined(runtimeSrc);
      const inlineRuntimeJs =
        extRuntime === undefined
          ? yield* Effect.tryPromise({
              catch: () =>
                new CliError.UserError({
                  cause: new Error(
                    `Missing artifact runtime at ${fileURLToPath(artifactRuntimeScript)}: run \`bun run --cwd packages/cli build\`.`
                  ),
                }),
              try: () => readFile(fileURLToPath(artifactRuntimeScript), "utf8"),
            })
          : undefined;

      const html = buildPublicArtifactHtml({
        css,
        ...(Option.isSome(description)
          ? { description: description.value }
          : {}),
        ...(inlineRuntimeJs === undefined ? {} : { inlineRuntimeJs }),
        program: parsed,
        ...(extRuntime === undefined ? {} : { runtimeScriptUrl: extRuntime }),
        theme: theme === "light" ? "light" : "dark",
        title,
      });

      const outPath = Option.getOrUndefined(out);
      if (outPath === undefined) {
        yield* Console.log(html);
        return;
      }
      yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () => writeFile(outPath, html, "utf8"),
      });
      yield* Console.log(
        JSON.stringify({ bytes: Buffer.byteLength(html, "utf8"), out: outPath })
      );
    },
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : new CliError.UserError({ cause })
    )
  )
).pipe(
  Command.withDescription(
    "Export a Lion UI program as a standalone shareable public HTML artifact"
  )
);

const ingestManifestArg = Argument.String("manifest").pipe(
  Argument.withDescription(
    "Path to a JSON ingestion manifest declaring target relation, sources, landmarks, and checks"
  )
);

const ingestRootFlag = Flag.String("root").pipe(
  Flag.withDescription(
    "Directory to scan for ingestion sources (defaults to the manifest file's directory)"
  ),
  Flag.optional
);

const ingestProgramFlag = Flag.Boolean("program").pipe(
  Flag.withDescription(
    "Print the generated Lion program (rows + ingest_finding facts) instead of the JSON summary"
  ),
  Flag.withDefault(false)
);

const ingestCommand = Command.make(
  "ingest",
  {
    database: checkDatabase,
    manifest: ingestManifestArg,
    printProgram: ingestProgramFlag,
    root: ingestRootFlag,
  },
  Effect.fn(
    function* ({ database, manifest: manifestPath, printProgram, root }) {
      const rawManifest = yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () => readFile(manifestPath, "utf8"),
      });
      const parsedManifest = yield* Effect.try({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () => JSON.parse(rawManifest) as IngestionManifest,
      });
      const absManifest = resolvePath(manifestPath);
      const rootDir = resolvePath(
        Option.getOrElse(root, () => dirname(absManifest))
      );
      const manifestRel = relativePath(rootDir, absManifest).replaceAll(
        "\\",
        "/"
      );
      const excludes =
        !manifestRel.startsWith("..") && manifestRel.length > 0
          ? [manifestRel]
          : [];
      const report = yield* ingestFromDirectory(
        parsedManifest,
        rootDir,
        excludes
      );

      const dbPath = Option.getOrUndefined(database);
      if (dbPath !== undefined) {
        const { store } = yield* readDatabase(dbPath);
        yield* run(report.lionProgram, stdlib, { database: store });
        const saved = yield* saveDatabase(store);
        yield* Effect.tryPromise({
          catch: (cause) => new CliError.UserError({ cause }),
          try: () => writeFile(dbPath, `${writeJson(saved)}\n`, "utf8"),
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
              rowsIngested: report.rows.length,
            },
            null,
            2
          )
        );
        return;
      }

      if (printProgram) {
        yield* Console.log(JSON.stringify(report.lionProgram, null, 2));
        return;
      }

      yield* Console.log(
        JSON.stringify(
          {
            diagnosticCount: report.diagnosticCount,
            findings: report.findings,
            lossCount: report.lossCount,
            ok: report.ok,
            quiet: report.quiet,
            rowsIngested: report.rows.length,
          },
          null,
          2
        )
      );
    },
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : new CliError.UserError({ cause })
    )
  )
).pipe(
  Command.withDescription(
    "Ingest JSON/JSONL sources declaratively with non-aborting completeness and diagnostic findings"
  )
);

const viewCommand = Command.make(
  "view",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Path to a Lion JSON program")
    ),
    level: Flag.Int("level").pipe(
      Flag.withDescription("Disclosure level: 0=map, 1=interfaces, 2=source"),
      Flag.withDefault(0)
    ),
    proofs: Flag.Boolean("proofs").pipe(
      Flag.withDescription("Show proof/* forms in level 2 source view"),
      Flag.withDefault(false)
    ),
    select: Flag.String("select").pipe(
      Flag.withDescription(
        "Selector: name, prefix*, slice:Name, or comma-separated"
      ),
      Flag.optional
    ),
  },
  Effect.fn(function* ({ file: filePath, level, proofs, select }) {
    const raw = yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () => readFile(filePath, "utf8"),
    });
    const program = yield* readJson(raw).pipe(
      Effect.mapError((cause) => new CliError.UserError({ cause }))
    );
    let clamped: 0 | 1 | 2 = 2;
    if (level <= 0) {
      clamped = 0;
    } else if (level === 1) {
      clamped = 1;
    }
    yield* Console.log(
      viewProgram(program, {
        level: clamped,
        proofs,
        select: Option.getOrUndefined(select),
      })
    );
  })
).pipe(
  Command.withDescription(
    "Inspect a Lion JSON program at progressive levels of detail (0=map, 1=interfaces, 2=source) or dependency slice"
  )
);

const holesCommand = Command.make(
  "holes",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Path to a Lion JSON program")
    ),
  },
  Effect.fn(function* ({ file: filePath }) {
    const raw = yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () => readFile(filePath, "utf8"),
    });
    const program = yield* readJson(raw).pipe(
      Effect.mapError((cause) => new CliError.UserError({ cause }))
    );
    yield* Console.log(JSON.stringify(extractHoles(program), null, 2));
  })
).pipe(
  Command.withDescription(
    "List all unfilled typed, pending-change, and merge-conflict func/hole expressions in a Lion JSON program"
  )
);

const editCommand = Command.make(
  "edit",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Target Lion JSON program file to edit")
    ),
    form: Flag.String("form").pipe(
      Flag.withDescription("Replacement or new Lion JSON form"),
      Flag.optional
    ),
    name: Flag.String("name").pipe(
      Flag.withDescription("Definition name to replace"),
      Flag.optional
    ),
    pending: Flag.Boolean("pending").pipe(
      Flag.withDescription(
        "Convert broken call sites on arity change into pending_N holes"
      ),
      Flag.withDefault(false)
    ),
    proofs: Flag.Boolean("proofs").pipe(
      Flag.withDescription("Replace hidden proof material explicitly"),
      Flag.withDefault(false)
    ),
    rm: Flag.String("rm").pipe(
      Flag.withDescription("Remove definition by name"),
      Flag.optional
    ),
  },
  Effect.fn(function* ({ file: filePath, form, name, pending, proofs, rm }) {
    const remove = Option.getOrUndefined(rm);
    const formText = Option.getOrUndefined(form);
    const incoming =
      remove === undefined
        ? yield* readJson(formText ?? "").pipe(
            Effect.mapError((cause) => new CliError.UserError({ cause }))
          )
        : null;
    const res = yield* checkedEdit(filePath, incoming, {
      name: Option.getOrUndefined(name),
      pending,
      proofs,
      remove,
    });
    yield* Console.log(JSON.stringify(res, null, 2));
    if (!res.ok) {
      return yield* new CliError.UserError({
        cause: new Error("Edit rejected; original file untouched."),
      });
    }
  })
).pipe(
  Command.withDescription(
    "Atomically check and replace, add, or remove a top-level Lion definition (saving rejected edits to .lion/rejected/)"
  )
);

const doneCommand = Command.make(
  "done",
  {
    dir: Flag.String("dir").pipe(
      Flag.withDescription("Workspace directory containing .lion/pending.json"),
      Flag.withDefault(".")
    ),
  },
  Effect.fn(function* ({ dir }) {
    const res = finalizePendingEdit(dir, "done");
    yield* Console.log(JSON.stringify(res, null, 2));
    if (!res.ok) {
      return yield* new CliError.UserError({ cause: new Error(res.message) });
    }
  })
).pipe(
  Command.withDescription(
    "Finalize a pending refactoring change once all pending holes are filled"
  )
);

const abortCommand = Command.make(
  "abort",
  {
    dir: Flag.String("dir").pipe(
      Flag.withDescription("Workspace directory containing .lion/pending.json"),
      Flag.withDefault(".")
    ),
  },
  Effect.fn(function* ({ dir }) {
    const res = finalizePendingEdit(dir, "abort");
    yield* Console.log(JSON.stringify(res, null, 2));
    if (!res.ok) {
      return yield* new CliError.UserError({ cause: new Error(res.message) });
    }
  })
).pipe(
  Command.withDescription(
    "Abort a pending refactoring change and restore the backup"
  )
);

const renameCommand = Command.make(
  "rename",
  {
    file: Argument.String("file"),
    oldName: Argument.String("old"),
    newName: Argument.String("new"),
  },
  Effect.fn(function* ({ file: filePath, oldName, newName }) {
    const raw = yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () => readFile(filePath, "utf8"),
    });
    const program = yield* readJson(raw).pipe(
      Effect.mapError((cause) => new CliError.UserError({ cause }))
    );
    const updated = renameSymbol(program, oldName, newName);
    yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () =>
        writeFile(filePath, `${JSON.stringify(updated, null, 2)}\n`, "utf8"),
    });
    yield* Console.log(
      JSON.stringify({ file: filePath, from: oldName, to: newName }, null, 2)
    );
  })
).pipe(
  Command.withDescription(
    "Semantically rename a symbol in a Lion JSON program respecting quotes and lexical shadowing"
  )
);

const moveCommand = Command.make(
  "move",
  {
    src: Argument.String("src"),
    name: Argument.String("name"),
    dst: Argument.String("dst"),
  },
  Effect.fn(function* ({ src, name, dst }) {
    const srcRaw = yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () => readFile(src, "utf8"),
    });
    const dstRaw = yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () => readFile(dst, "utf8"),
    });
    const srcProg = yield* readJson(srcRaw).pipe(
      Effect.mapError((cause) => new CliError.UserError({ cause }))
    );
    const dstProg = yield* readJson(dstRaw).pipe(
      Effect.mapError((cause) => new CliError.UserError({ cause }))
    );
    const moved = moveDefinition(srcProg, name, dstProg);
    if (!moved.ok) {
      return yield* new CliError.UserError({
        cause: new Error(`Definition "${name}" not found in ${src}.`),
      });
    }
    yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () =>
        Promise.all([
          writeFile(src, `${JSON.stringify(moved.src, null, 2)}\n`, "utf8"),
          writeFile(dst, `${JSON.stringify(moved.dst, null, 2)}\n`, "utf8"),
        ]),
    });
    yield* Console.log(
      JSON.stringify({ dst, moved: name, ok: true, src }, null, 2)
    );
  })
).pipe(
  Command.withDescription(
    "Move a top-level Lion definition from one JSON program file to another"
  )
);

const findCommand = Command.make(
  "find",
  {
    query: Argument.String("query"),
    files: Argument.String("file").pipe(Argument.atLeast(0)),
    kind: Flag.String("kind").pipe(Flag.optional),
  },
  Effect.fn(function* ({ query, files: filePaths, kind }) {
    const hits = findDefinitions(filePaths, query, Option.getOrUndefined(kind));
    yield* Console.log(JSON.stringify(hits, null, 2));
  })
).pipe(
  Command.withDescription(
    "Semantically find Lion definitions across JSON files with hash-stamped AST locations"
  )
);

const refsCommand = Command.make(
  "refs",
  {
    name: Argument.String("name"),
    files: Argument.String("file").pipe(Argument.atLeast(0)),
  },
  Effect.fn(function* ({ name, files: filePaths }) {
    const hits = findReferences(filePaths, name);
    yield* Console.log(JSON.stringify(hits, null, 2));
  })
).pipe(
  Command.withDescription(
    "Find all semantic references to a symbol across Lion JSON files with hash-stamped AST locations"
  )
);

const mergeFileCommand = Command.make(
  "merge-file",
  {
    base: Argument.String("base"),
    ours: Argument.String("ours"),
    theirs: Argument.String("theirs"),
    out: Flag.String("out").pipe(Flag.optional),
  },
  Effect.fn(function* ({ base, ours, theirs, out }) {
    const [bRaw, oRaw, tRaw] = yield* Effect.tryPromise({
      catch: (cause) => new CliError.UserError({ cause }),
      try: () =>
        Promise.all([
          readFile(base, "utf8"),
          readFile(ours, "utf8"),
          readFile(theirs, "utf8"),
        ]),
    });
    const [bProg, oProg, tProg] = yield* Effect.all([
      readJson(bRaw),
      readJson(oRaw),
      readJson(tRaw),
    ]).pipe(Effect.mapError((cause) => new CliError.UserError({ cause })));
    const res = mergeJsonAst(bProg, oProg, tProg);
    const outPath = Option.getOrUndefined(out);
    if (outPath) {
      yield* Effect.tryPromise({
        catch: (cause) => new CliError.UserError({ cause }),
        try: () =>
          writeFile(
            outPath,
            `${JSON.stringify(res.merged, null, 2)}\n`,
            "utf8"
          ),
      });
    }
    yield* Console.log(JSON.stringify(res, null, 2));
    if (!res.ok) {
      return yield* new CliError.UserError({
        cause: new Error(
          `Merge left ${res.conflicts.length} conflict hole(s).`
        ),
      });
    }
  })
).pipe(
  Command.withDescription(
    "Perform a 3-way structural JSON-AST merge, encoding node conflicts as typed func/hole expressions"
  )
);

const verifyCommand = Command.make(
  "verify",
  {
    file: Argument.String("file"),
    requireProven: Flag.Boolean("require-proven").pipe(
      Flag.withDescription(
        "Fail unless every definition meets the proven policy"
      ),
      Flag.withDefault(false)
    ),
    cache: Flag.String("cache").pipe(
      Flag.withDescription(
        "Directory for interface-split content-addressed verdict cache"
      ),
      Flag.optional
    ),
    certify: Flag.String("certify").pipe(
      Flag.withDescription(
        "Write a standalone replayable release certificate JSON file"
      ),
      Flag.optional
    ),
  },
  Effect.fn(function* ({ file: filePath, requireProven, cache, certify }) {
    const osc7501 = createOsc7501Reporter({ app: "lion-verify" });
    osc7501.report({ msg: `Verifying ${filePath}`, state: "working" });
    const res = yield* verifyProgramFile(filePath, {
      cacheDir: Option.getOrUndefined(cache),
      certifyOut: Option.getOrUndefined(certify),
      requireProven,
    });
    osc7501.report({
      msg: res.ok ? `Verified ${filePath}` : `Verification failed: ${filePath}`,
      state: res.ok ? "done" : "error",
    });
    yield* Console.log(JSON.stringify(res, null, 2));
    if (!res.ok) {
      return yield* new CliError.UserError({
        cause: new Error(
          "Verification failed or did not satisfy --require-proven."
        ),
      });
    }
  })
).pipe(
  Command.withDescription(
    "Verify a Lion JSON program with graduated verdicts, interface-split caching, and optional release certificates"
  )
);

const checkCertificateCommand = Command.make(
  "check-certificate",
  {
    certificate: Argument.String("certificate"),
    artifact: Flag.String("artifact").pipe(Flag.optional),
  },
  Effect.fn(function* ({ certificate, artifact }) {
    const res = checkCertificateFile(
      certificate,
      Option.getOrUndefined(artifact)
    );
    yield* Console.log(JSON.stringify(res, null, 2));
    if (!res.valid) {
      return yield* new CliError.UserError({
        cause: new Error(
          `Certificate check failed: ${res.failures.join("; ")}`
        ),
      });
    }
  })
).pipe(
  Command.withDescription(
    "Independently replay and verify a standalone Lion release proof certificate"
  )
);

const docCommand = Command.make(
  "doc",
  {
    topic: Argument.String("topic").pipe(Argument.optional),
  },
  Effect.fn(function* ({ topic }) {
    const repoRoot = resolvePath(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      ".."
    );
    yield* Console.log(lookupDoc(Option.getOrUndefined(topic), repoRoot));
  })
).pipe(
  Command.withDescription(
    "Look up offline Lion documentation and measured stdlib Big-O Cost annotations"
  )
);

const skillCommand = Command.make(
  "skill",
  {
    action: Argument.String("action").pipe(Argument.withDefault("install")),
    dir: Flag.String("dir").pipe(Flag.optional),
    force: Flag.Boolean("force").pipe(Flag.withDefault(false)),
  },
  Effect.fn(function* ({ dir, force }) {
    const repoRoot = resolvePath(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      ".."
    );
    const installed = installSkills({
      dir: Option.getOrUndefined(dir),
      force,
      repoRoot,
    });
    yield* Console.log(JSON.stringify(installed, null, 2));
  })
).pipe(
  Command.withDescription(
    "Install Lion's agent skills (lion-research, lion-reasoning) into coding-agent skill folders"
  )
);

const rexCommand = Command.make("rex", rexCommandFlags, runRexSubcommand).pipe(
  Command.withDescription(
    "Integrate Lion with Superlogical Rex (status, setup, remove, lua, bridge)"
  )
);

export const command = evaluateCommand.pipe(
  Command.withSubcommands([
    replCommand,
    workerCommand,
    artifactCommand,
    uiCommand,
    checkCommand,
    viewCommand,
    holesCommand,
    editCommand,
    doneCommand,
    abortCommand,
    renameCommand,
    moveCommand,
    findCommand,
    refsCommand,
    mergeFileCommand,
    verifyCommand,
    checkCertificateCommand,
    docCommand,
    skillCommand,
    rexCommand,
    schemaCommand,
    ossieCommand,
    ingestCommand,
    inspectCommand,
    diffCommand,
    serveCommand,
    mcpCommand,
  ]),
  Command.withDescription(
    "Evaluate Lion programs, inspect and diff databases, serve the graph editor or HTTP/MCP server, and print Lion for a browser"
  )
);

export const program = Command.run(command, { version: VERSION });
