/**
 * CLI commands for Distributed Index Space (`lion dis <subcommand>`) and static DP query cost plans (`lion explain`).
 */

import { readFile } from "node:fs/promises";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { readJson, run, writeJson } from "@lionlang/core/evaluation";
import {
  type DistributedStore,
  gcDistributedStore,
  LogicDatabase,
  openDistributedStore,
  type QueryExplainPlan,
} from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { openObjectStoreFromSpec } from "@lionlang/store";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { toUserError } from "./holes-command.ts";
import { normalizeQueryFormWithExplain } from "./mcp-protocol.ts";
import { readDatabaseOrEmpty } from "./runtime-commands.ts";

const URI_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//;

/** Normalizes a CLI `--store` specifier into a canonical `file://` or `sqlite://` URI. */
export const normalizeDisStoreSpec = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed === "") {
    throw new Error(
      "`--store` must be a non-empty file://, sqlite://, or local path."
    );
  }
  const schemeMatch = URI_SCHEME_RE.exec(trimmed);
  if (schemeMatch !== null) {
    const scheme = schemeMatch[1]?.toLowerCase();
    if (scheme === "file" || scheme === "sqlite") {
      return trimmed;
    }
    throw new Error(
      `Unsupported --store scheme "${scheme}://". Supported CLI schemes: file://, sqlite://, or a local path.`
    );
  }
  if (trimmed === ":memory:") {
    return "sqlite://:memory:";
  }
  const abs = resolvePath(trimmed);
  if (
    abs.endsWith(".sqlite") ||
    abs.endsWith(".sqlite3") ||
    abs.endsWith(".db")
  ) {
    return `sqlite://${abs}`;
  }
  return pathToFileURL(abs).href;
};

/** Runs an Effect against an opened `DistributedStore`, always closing any underlying handle. */
export const withDisStore = <A>(
  storeSpec: string,
  fn: (store: DistributedStore) => Effect.Effect<A, unknown>
): Effect.Effect<A, unknown> =>
  Effect.gen(function* () {
    const opened = yield* openObjectStoreFromSpec(
      normalizeDisStoreSpec(storeSpec)
    );
    const store = openDistributedStore(opened.objectStore, {
      prefix: opened.prefix,
    });
    return yield* fn(store).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          opened.close?.();
        })
      )
    );
  });

/** Formats a static `QueryExplainPlan` into a readable multi-line operator plan. */
export const formatExplainPlanText = (plan: QueryExplainPlan): string => {
  const lines: string[] = [
    `EXPLAIN outputs=[${plan.outputs.join(", ")}] estRows=${plan.totalEstimatedRows.toFixed(1)} estCost=${plan.totalEstimatedCost.toFixed(1)} magicSets=${plan.usesMagicSets}`,
  ];
  for (const branch of plan.branches) {
    lines.push(
      `  Branch #${branch.branchIndex} (estRows=${branch.estimatedRows.toFixed(1)}, estCost=${branch.estimatedCost.toFixed(1)}):`
    );
    for (const [idx, step] of branch.steps.entries()) {
      const idxLabel =
        step.indexUsed === undefined ? "" : ` index=${step.indexUsed}`;
      const keyLabel = step.keyLookup ? " [key]" : "";
      lines.push(
        `    ${idx + 1}. ${step.operator}${keyLabel}${idxLabel}  ${step.clause}  (rows≈${step.estimatedRows.toFixed(1)}, cost≈${step.estimatedCost.toFixed(1)}, out=[${step.outputVars.join(", ")}])`
      );
    }
  }
  for (const warning of plan.warnings) {
    lines.push(`  WARN: ${warning}`);
  }
  return lines.join("\n");
};

const readTextOrStdin = (filePath: string): Effect.Effect<string, unknown> =>
  Effect.tryPromise({
    catch: toUserError,
    try: async () => {
      if (filePath !== "-") {
        return await readFile(filePath, "utf8");
      }
      const chunks: Uint8Array[] = [];
      for await (const chunk of process.stdin) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      return Buffer.concat(chunks).toString("utf8");
    },
  });

const storeFlag = Flag.String("store").pipe(
  Flag.withDescription(
    "Distributed store URI or local path (file://..., sqlite://..., directory, or .sqlite file)"
  )
);

const branchOptFlag = Flag.String("branch").pipe(
  Flag.withDescription("Target DIS branch name (default: main)"),
  Flag.withDefault("main")
);

const dbOptFlag = Flag.String("database").pipe(
  Flag.withDescription("Path to a saved Lion JSON database file"),
  Flag.optional
);

const fileOptFlag = Flag.String("file").pipe(
  Flag.withDescription("Path to a Lion JSON program file to evaluate"),
  Flag.optional
);

const evalOptFlag = Flag.String("eval").pipe(
  Flag.withAlias("e"),
  Flag.withDescription("Inline Lion JSON expression"),
  Flag.optional
);

const disBranchesCommand = Command.make(
  "branches",
  { store: storeFlag },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const heads = yield* store.listBranches();
        const details: Record<string, unknown> = {};
        for (const name of Object.keys(heads).sort()) {
          const commit = yield* store.getCommit(heads[name] as string);
          details[name] = {
            commitId: commit.commitId,
            fusedRoots: commit.fusedRoots !== undefined,
            parents: commit.parents,
            relationCount: Object.keys(commit.relationRoots).length,
            timestampMs: commit.timestampMs,
            tx: commit.tx,
          };
        }
        return yield* Console.log(
          yield* writeJson(
            { branches: details, count: Object.keys(details).length },
            2
          )
        );
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "List all branches and head commits in a Distributed Index Space store"
  )
);

const disCommitCommand = Command.make(
  "commit",
  {
    branch: branchOptFlag,
    commitGraph: Flag.Boolean("commit-graph").pipe(
      Flag.withDescription("Persist commit parent chain (default: true)"),
      Flag.withDefault(true)
    ),
    database: dbOptFlag,
    eval: evalOptFlag,
    file: fileOptFlag,
    fuseRoots: Flag.Boolean("fuse-roots").pipe(
      Flag.withDescription("Inline root ProllyNodes into the commit record"),
      Flag.withDefault(false)
    ),
    store: storeFlag,
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const dbPath = Option.getOrUndefined(args.database);
        const existingHead = yield* store.branchHead(args.branch);
        let db: LogicDatabase;
        if (dbPath !== undefined) {
          db = (yield* readDatabaseOrEmpty(dbPath)).store;
        } else if (existingHead === undefined) {
          db = new LogicDatabase();
        } else {
          db = yield* store.branchAsDb(args.branch, stdlib);
        }
        const filePath = Option.getOrUndefined(args.file);
        const inlineExpr = Option.getOrUndefined(args.eval);
        if (filePath !== undefined) {
          const prog = yield* readJson(yield* readTextOrStdin(filePath));
          yield* run(prog, stdlib, { database: db });
        }
        if (inlineExpr !== undefined) {
          const prog = yield* readJson(inlineExpr);
          yield* run(prog, stdlib, { database: db });
        }
        const record = yield* store.commit(db, {
          branch: args.branch,
          commitGraph: args.commitGraph,
          fuseRoots: args.fuseRoots,
        });
        return yield* Console.log(
          yield* writeJson(
            {
              branch: record.branch,
              commitId: record.commitId,
              fusedRoots: record.fusedRoots !== undefined,
              parents: record.parents,
              relationCount: Object.keys(record.relationRoots).length,
              timestampMs: record.timestampMs,
              tx: record.tx,
            },
            2
          )
        );
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Commit a Lion database or evaluated program onto a DIS branch"
  )
);

const disBranchCommand = Command.make(
  "branch",
  {
    from: Argument.String("from").pipe(
      Argument.withDescription("Source branch name or commit ID")
    ),
    name: Argument.String("name").pipe(
      Argument.withDescription("New branch name to create")
    ),
    store: storeFlag,
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const head = yield* store.branch(args.from, args.name);
        return yield* Console.log(yield* writeJson(head, 2));
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Create an O(1) zero-copy DIS branch from an existing branch or commit ID"
  )
);

const disDeleteBranchCommand = Command.make(
  "delete-branch",
  {
    name: Argument.String("name").pipe(
      Argument.withDescription("Branch name to delete (cannot be main)")
    ),
    store: storeFlag,
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        yield* store.deleteBranch(args.name);
        return yield* Console.log(
          yield* writeJson({ deleted: args.name, ok: true }, 2)
        );
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(Command.withDescription("Delete a non-protected DIS branch"));

const disDiffCommand = Command.make(
  "diff",
  {
    from: Argument.String("from").pipe(
      Argument.withDescription("Base branch name or commit ID")
    ),
    store: storeFlag,
    to: Argument.String("to").pipe(
      Argument.withDescription("Target branch name or commit ID")
    ),
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const fromCommit = yield* store.resolveRef(args.from);
        const toCommit = yield* store.resolveRef(args.to);
        const diff = yield* store.diffCommits(
          fromCommit.commitId,
          toCommit.commitId
        );
        return yield* Console.log(yield* writeJson(diff, 2));
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Compute an O(delta) structural Merkle Prolly diff between two DIS refs"
  )
);

const disMergeCommand = Command.make(
  "merge",
  {
    allowCoordinated: Flag.Boolean("allow-coordinated").pipe(
      Flag.withDescription(
        "Permit merging non-monotonic CALM relations (default: false)"
      ),
      Flag.withDefault(false)
    ),
    source: Argument.String("source").pipe(
      Argument.withDescription("Source branch to merge from")
    ),
    store: storeFlag,
    target: Argument.String("target").pipe(
      Argument.withDescription("Target branch to merge into")
    ),
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const res = yield* store.mergeBranch(args.source, args.target, stdlib, {
          allowCoordinated: args.allowCoordinated,
        });
        return yield* Console.log(
          yield* writeJson(
            {
              calmConfluent: res.calmConfluent,
              commitId: res.commit.commitId,
              lcaCommitId: res.lcaCommitId ?? null,
              mergedRelations: res.mergedRelations,
              tx: res.commit.tx,
            },
            2
          )
        );
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Perform a CALM-guarded 3-way merge of two DIS branches"
  )
);

const disAuditCommand = Command.make(
  "audit",
  {
    deep: Flag.Boolean("deep").pipe(
      Flag.withDescription(
        "Verify SHA-256 content hashes of all reachable Prolly blocks"
      ),
      Flag.withDefault(false)
    ),
    ref: Argument.String("ref").pipe(
      Argument.withDescription("Branch name or commit ID (default: main)"),
      Argument.withDefault("main")
    ),
    store: storeFlag,
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const report = yield* store.verifyCommitChain(args.ref, {
          deep: args.deep,
        });
        yield* Console.log(yield* writeJson(report, 2));
        if (report.outcome !== "ok") {
          return yield* Effect.fail(
            new Error(
              `DIS audit failed (${report.outcome}) with ${report.issues.length} issue(s).`
            )
          );
        }
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Verify cryptographic Merkle DAG and Prolly block integrity for a DIS ref"
  )
);

const disGcCommand = Command.make(
  "gc",
  {
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription(
        "Report reclaimable blocks/commits without deleting"
      ),
      Flag.withDefault(false)
    ),
    maxHistoryDepth: Flag.Int("max-history-depth").pipe(
      Flag.withDescription("Maximum ancestor commit depth retained per branch"),
      Flag.optional
    ),
    store: storeFlag,
  },
  (args) =>
    withDisStore(args.store, (store) =>
      Effect.gen(function* () {
        const depth = Option.getOrUndefined(args.maxHistoryDepth);
        const report = yield* gcDistributedStore(store, {
          dryRun: args.dryRun,
          ...(depth === undefined ? {} : { maxHistoryDepth: depth }),
        });
        return yield* Console.log(yield* writeJson(report, 2));
      })
    ).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Mark-and-sweep garbage collection of unreachable DIS commits and Prolly blocks"
  )
);

export const disCommand = Command.make("dis").pipe(
  Command.withSubcommands([
    disBranchesCommand,
    disCommitCommand,
    disBranchCommand,
    disDeleteBranchCommand,
    disDiffCommand,
    disMergeCommand,
    disAuditCommand,
    disGcCommand,
  ]),
  Command.withDescription(
    "Manage Distributed Index Space (DIS) branches, commits, diffs, CALM merges, cryptographic audits, and GC"
  )
);

export const explainCommand = Command.make(
  "explain",
  {
    database: dbOptFlag,
    eval: evalOptFlag,
    file: Argument.String("file").pipe(
      Argument.withDescription(
        "Path to a Lion query JSON file, or - for stdin"
      ),
      Argument.optional
    ),
    format: Flag.String("format").pipe(
      Flag.withDescription("Output format: text or json (default: text)"),
      Flag.withDefault("text")
    ),
  },
  (args) =>
    Effect.gen(function* () {
      if (args.format !== "text" && args.format !== "json") {
        return yield* Effect.fail(
          new Error(
            `Invalid --format "${args.format}". Expected "text" or "json".`
          )
        );
      }
      const filePath = Option.getOrUndefined(args.file);
      const inlineExpr = Option.getOrUndefined(args.eval);
      if (filePath === undefined && inlineExpr === undefined) {
        return yield* Effect.fail(
          new Error(
            'Give a query file or -e/--eval expression, e.g. `lion explain --database db.json -e \'["edge","?a","?b"]\'`.'
          )
        );
      }
      if (filePath !== undefined && inlineExpr !== undefined) {
        return yield* Effect.fail(
          new Error("Give either a query file or --eval, not both.")
        );
      }
      const dbPath = Option.getOrUndefined(args.database);
      const db =
        dbPath === undefined
          ? new LogicDatabase()
          : (yield* readDatabaseOrEmpty(dbPath)).store;
      const text = inlineExpr ?? (yield* readTextOrStdin(filePath as string));
      const parsed = yield* readJson(text);
      const explainForm = normalizeQueryFormWithExplain(parsed, true);
      const plan = yield* run(explainForm, stdlib, {
        database: db,
      });
      if (
        typeof plan !== "object" ||
        plan === null ||
        !Array.isArray((plan as QueryExplainPlan).branches) ||
        !Array.isArray((plan as QueryExplainPlan).outputs)
      ) {
        return yield* Effect.fail(
          new Error("Expression did not produce a valid EXPLAIN query plan.")
        );
      }
      const typedPlan = plan as QueryExplainPlan;
      const output =
        args.format === "json"
          ? yield* writeJson(typedPlan, 2)
          : formatExplainPlanText(typedPlan);
      return yield* Console.log(output);
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Print the static DP cost-based EXPLAIN plan for a Lion query or find expression without executing it"
  )
);
