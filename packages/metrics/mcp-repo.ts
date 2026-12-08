// Generated from specs/metrics/mcp-repo-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live Lion Unified Project Database MCP/HTTP server CLI with live projectDbPermissionsForRole ACLs, SWMR ReadReplica mode (--replica), bounded compactEvery/spillThreshold, and single-pass WAL startup.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { MemoryJournalStore } from "@lionlang/core/logic/journal";
import { ObjectStoreJournalStore, openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { serveMcpStdio } from "../cli/src/mcp.ts";
import { startLionServer } from "../cli/src/server.ts";
import { openStoreFromSpec, SqliteObjectStore } from "../cli/src/storage.ts";
import { exportRepoOssie, openRepoBrain, projectDbPermissionsForRole } from "./src/mcp-repo.ts";
import { resolveSharedProjectDbPath } from "./src/project-db-collectors.ts";
import { canRoleRefreshDerivedFacts, clampCompactEvery, clampSpillThreshold, normalizeProjectDbRole } from "./src/reactive-journal-kernel.ts";
import { parseOptionalNum, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const KNOWN_MCP_REPO_FLAGS = ["ephemeral", "help", "no-history", "no-research", "replica", "serve"] as const;

const MCP_REPO_USAGE = "Usage: bun run mcp:repo [options]\n\nOptions:\n  --store <path|url>       Override persistent store (default: <git-common-dir>/lion-project.sqlite; supports sqlite://, s3://, file://, or path)\n  --ephemeral              Use an isolated in-memory store instead of the shared SQLite WAL\n  --replica                Open as a zero-contention read-only SWMR ReadReplica\n  --role <role>            Enforce DatabasePermissions role ACL (admin|conductor|evaluator|worker; default: admin)\n  --compact-every <n>      Auto-compact journal every N revisions (default: 20; 0 on replica)\n  --spill-threshold <n>    Spill relations above N facts to Prolly spines (default: 5000; 0 on replica)\n  --serve                  Start HTTP API + /v1/mcp + /v1/ontology/* server\n  --port <n>               HTTP port for --serve (default: 4150)\n  --export-ossie <dir>     Export Apache Ossie 3-file YAML bundle and exit\n  --no-history             Skip loading history/ notes\n  --no-research            Skip loading research/ steps\n  --help                   Show this help message\n";

const isStoreUrl = (spec: string): boolean =>
  spec.startsWith("sqlite://") || spec.startsWith("s3://") || spec.startsWith("file://");

const openMcpRepoStore = (ephemeral: boolean, storeSpec: string | undefined, readOnly: boolean = false) =>
  Effect.gen(function* () {
  if (ephemeral) {
    {
      return { "close": (undefined as (() => void) | undefined), "objectStoreJournal": undefined, "store": new MemoryJournalStore() };
    }
  }
  if ((storeSpec !== undefined) && isStoreUrl(storeSpec)) {
    {
      const remote = yield* openStoreFromSpec(storeSpec, { "replica": readOnly });
      return { "close": remote.close, "objectStoreJournal": remote.journalStore, "store": remote.journalStore };
    }
  }
  const dbPath = resolveSharedProjectDbPath(REPOSITORY, storeSpec);
  mkdirSync(dirname(dbPath), { "recursive": true });
  const sqlite = yield* SqliteObjectStore.open(dbPath);
  const journal = readOnly ? new ObjectStoreJournalStore(sqlite, "project-db/") : (yield* openObjectStoreJournal(sqlite, "project-db/"));
  return { "close": (() => sqlite.close()), "objectStoreJournal": journal, "store": journal };
});

const main = Effect.gen(function* () {
  const args = readArguments(process.argv.slice(2), ["compact-every", "export-ossie", "port", "role", "spill-threshold", "store"]);
  const unknown = args.unknownFlags(KNOWN_MCP_REPO_FLAGS);
  if (unknown.length > 0) {
    {
      console.error(`Unknown option(s): ${unknown.join(", ")}`);
      console.error(MCP_REPO_USAGE);
      process.exit(2);
    }
  }
  if (args.flag("help")) {
    {
      process.stdout.write(MCP_REPO_USAGE);
      return;
    }
  }
  const isReplica = args.flag("replica");
  const rawRole = args.option("role") ?? (process.env.LION_PROJECT_DB_ROLE ?? "");
  const role = normalizeProjectDbRole(rawRole);
  const permissions = projectDbPermissionsForRole(role);
  const compactEvery = clampCompactEvery(isReplica, (parseOptionalNum(args.option("compact-every")) ?? 20));
  const spillThreshold = clampSpillThreshold(isReplica, (parseOptionalNum(args.option("spill-threshold")) ?? 5000));
  const opened = yield* openMcpRepoStore(args.flag("ephemeral"), args.option("store"), isReplica);
  const closeStore = opened.close;
  const baseMcpOptions = { compactEvery, permissions, "replica": isReplica, spillThreshold, "store": opened.store, ...((opened.objectStoreJournal === undefined ? {  } : { "objectStoreJournal": opened.objectStoreJournal })) };
  const ossieDir = args.option("export-ossie");
  if (ossieDir !== undefined) {
    {
      const ossieSession = yield* openRepoBrain({ "includeHistory": !(args.flag("no-history")), "includeResearch": !(args.flag("no-research")), "mcpOptions": baseMcpOptions, "readOnly": isReplica, role });
      exportRepoOssie(ossieSession, ossieDir);
      (closeStore)?.();
      console.log(`Exported Lion workspace Ossie bundle (semantic_model.yaml, ontology.yaml, mapping.yaml) to ${ossieDir}`);
      return;
    }
  }
  let bootRevision: number = 0;
  if (!(isReplica) && canRoleRefreshDerivedFacts(role)) {
    {
      const seeded = yield* openRepoBrain({ "includeHistory": !(args.flag("no-history")), "includeResearch": !(args.flag("no-research")), "mcpOptions": baseMcpOptions, role });
      bootRevision = seeded.revision;
    }
  }
  if (args.flag("serve")) {
    {
      const port = Number((args.option("port") ?? "4150"));
      const server = yield* Effect.promise((() => startLionServer({ ...(baseMcpOptions), port })));
      console.log(`Lion workspace MCP/HTTP server listening on ${server.url} (role=${role}, replica=${isReplica}, revision=${bootRevision > 0 ? bootRevision : server.session.revision})`);
      return;
    }
  }
  try {
    {
      yield* serveMcpStdio(baseMcpOptions);
    }
  } finally {
    {
      (closeStore)?.();
    }
  }
});

Effect.runPromise(main);
