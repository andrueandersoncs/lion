// Live Lion workspace MCP brain:
//
//   bun run mcp:repo                           serve MCP over stdio backed by shared <git-common-dir>/lion-project.sqlite WAL
//   bun run mcp:repo --ephemeral               serve MCP over stdio backed by an isolated in-memory store
//   bun run mcp:repo --serve --port 4150       serve HTTP API + /v1/mcp + /v1/ontology/*
//   bun run mcp:repo --export-ossie <dir>      export Apache Ossie 3-file YAML bundle
//
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { MemoryJournalStore } from "@lionlang/core/logic/journal";
import { openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { serveMcpStdio } from "../cli/src/mcp.ts";
import { startLionServer } from "../cli/src/server.ts";
import { openStoreFromSpec, SqliteObjectStore } from "../cli/src/storage.ts";
import { exportRepoOssie, openRepoBrain } from "./src/mcp-repo.ts";
import { resolveSharedProjectDbPath } from "./src/project-db-collectors.ts";
import { readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const KNOWN_MCP_REPO_FLAGS = [
  "ephemeral",
  "help",
  "no-history",
  "no-research",
  "serve",
] as const;

const MCP_REPO_USAGE = `Usage: bun run mcp:repo [options]

Options:
  --store <path|url>   Override persistent store (default: <git-common-dir>/lion-project.sqlite; supports sqlite://, s3://, file://, or path)
  --ephemeral          Use an isolated in-memory store instead of the shared SQLite WAL
  --serve              Start HTTP API + /v1/mcp + /v1/ontology/* server
  --port <n>           HTTP port for --serve (default: 4150)
  --export-ossie <dir> Export Apache Ossie 3-file YAML bundle and exit
  --no-history         Skip loading history/ notes
  --no-research        Skip loading research/ steps
  --help               Show this help message
`;

const isStoreUrl = (spec: string): boolean =>
  spec.startsWith("sqlite://") ||
  spec.startsWith("s3://") ||
  spec.startsWith("file://");

const openMcpRepoStore = (ephemeral: boolean, storeSpec: string | undefined) =>
  Effect.gen(function* () {
    if (ephemeral) {
      return {
        close: undefined as (() => void) | undefined,
        objectStoreJournal: undefined,
        store: new MemoryJournalStore(),
      };
    }
    if (storeSpec !== undefined && isStoreUrl(storeSpec)) {
      const remote = yield* openStoreFromSpec(storeSpec);
      return {
        close: remote.close,
        objectStoreJournal: remote.journalStore,
        store: remote.journalStore,
      };
    }
    const dbPath = resolveSharedProjectDbPath(REPOSITORY, storeSpec);
    mkdirSync(dirname(dbPath), { recursive: true });
    const sqlite = yield* SqliteObjectStore.open(dbPath);
    const journal = yield* openObjectStoreJournal(sqlite, "project-db/");
    return {
      close: () => sqlite.close(),
      objectStoreJournal: journal,
      store: journal,
    };
  });

const main = Effect.gen(function* () {
  const args = readArguments(process.argv.slice(2), [
    "export-ossie",
    "port",
    "store",
  ]);
  const unknown = args.unknownFlags(KNOWN_MCP_REPO_FLAGS);
  if (unknown.length > 0) {
    console.error(`Unknown option(s): ${unknown.join(", ")}`);
    console.error(MCP_REPO_USAGE);
    process.exit(2);
  }
  if (args.flag("help")) {
    process.stdout.write(MCP_REPO_USAGE);
    return;
  }

  const opened = yield* openMcpRepoStore(
    args.flag("ephemeral"),
    args.option("store")
  );
  const closeStore = opened.close;

  const session = yield* openRepoBrain({
    includeHistory: !args.flag("no-history"),
    includeResearch: !args.flag("no-research"),
    mcpOptions:
      opened.objectStoreJournal === undefined
        ? { store: opened.store }
        : {
            objectStoreJournal: opened.objectStoreJournal,
            store: opened.store,
          },
  });

  const ossieDir = args.option("export-ossie");
  if (ossieDir !== undefined) {
    exportRepoOssie(session, ossieDir);
    closeStore?.();
    console.log(
      `Exported Lion workspace Ossie bundle (semantic_model.yaml, ontology.yaml, mapping.yaml) to ${ossieDir}`
    );
    return;
  }

  if (args.flag("serve")) {
    const port = Number(args.option("port") ?? "4150");
    const server = yield* Effect.promise(() =>
      startLionServer({
        port,
        store: opened.store,
      })
    );
    console.log(
      `Lion workspace MCP/HTTP server listening on ${server.url} (revision ${session.revision})`
    );
    return;
  }

  try {
    yield* serveMcpStdio({ store: opened.store });
  } finally {
    closeStore?.();
  }
});

Effect.runPromise(main);
