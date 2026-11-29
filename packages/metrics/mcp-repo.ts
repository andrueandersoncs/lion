// Live Lion workspace MCP brain:
//
//   bun run mcp:repo                           serve MCP over stdio (in-memory or --store <path>)
//   bun run mcp:repo --serve --port 4150       serve HTTP API + /v1/mcp + /v1/ontology/*
//   bun run mcp:repo --export-ossie <dir>      export Apache Ossie 3-file YAML bundle
//
import { Effect } from "effect";
import { serveMcpStdio } from "../cli/src/mcp.ts";
import { startLionServer } from "../cli/src/server.ts";
import { openStoreFromSpec } from "../cli/src/storage.ts";
import { MemoryJournalStore } from "../core/src/logic/journal.ts";
import { exportRepoOssie, openRepoBrain } from "./src/mcp-repo.ts";

const argValue = (flag: string): string | undefined => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const main = Effect.gen(function* () {
  const storeSpec = argValue("--store");
  const store =
    storeSpec === undefined
      ? new MemoryJournalStore()
      : (yield* openStoreFromSpec(storeSpec)).journalStore;
  const session = yield* openRepoBrain({
    includeHistory: !process.argv.includes("--no-history"),
    includeResearch: !process.argv.includes("--no-research"),
    mcpOptions: { store },
  });

  const ossieDir = argValue("--export-ossie");
  if (ossieDir !== undefined) {
    exportRepoOssie(session, ossieDir);
    console.log(
      `Exported Lion workspace Ossie bundle (semantic_model.yaml, ontology.yaml, mapping.yaml) to ${ossieDir}`
    );
    return;
  }

  if (process.argv.includes("--serve")) {
    const port = Number(argValue("--port") ?? "4150");
    const server = yield* Effect.promise(() =>
      startLionServer({
        port,
        store,
      })
    );
    console.log(
      `Lion workspace MCP/HTTP server listening on ${server.url} (revision ${session.revision})`
    );
    return;
  }

  yield* serveMcpStdio({ store });
});

Effect.runPromise(main);
