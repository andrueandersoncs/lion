/**
 * Minimal Cloudflare Workers Durable Object actor hosting an isolated,
 * durable Lion logic database backed by `DurableObjectObjectStore`.
 *
 * Deploy as a Durable Object class in Cloudflare Workers, or run directly
 * locally with `bun run packages/examples/cloudflare-do.ts` to execute an
 * end-to-end smoke run over an in-memory `DurableObjectStorageLike` harness.
 */
import { decodeWire, stringifyWire } from "@lionlang/core/evaluation/wire";
import { analyzeCalm } from "@lionlang/core/logic/calm";
import {
  type JournaledDatabase,
  openJournal,
} from "@lionlang/core/logic/journal";
import {
  DurableObjectObjectStore,
  type DurableObjectStorageLike,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  classifyDoRoute,
  doTenantStoragePrefix,
  isMutatingDoAction,
} from "./cloudflare-do-kernel.ts";

export interface DurableObjectStateLike {
  readonly id: { readonly toString: () => string };
  readonly storage: DurableObjectStorageLike;
}

const jsonResponse = (
  body: unknown,
  status = 200,
  mutating = false
): Response =>
  new Response(stringifyWire(body), {
    headers: {
      "cache-control": mutating ? "no-store" : "private, no-cache",
      "content-type": "application/json; charset=utf-8",
    },
    status,
  });

/**
 * Per-tenant Lion Durable Object actor:
 * - Hydrates lazily from its Prolly checkpoint + WAL tail on first request
 * - Serves `POST /commit`, `POST /eval`, `GET /merkle`, `POST /prolly/blocks`,
 *   `GET /calm`, and `POST /compact`
 * - Uses Cloudflare's transactional KV storage for atomic epoch fencing
 */
export class LionTenantActor {
  private readonly state: DurableObjectStateLike;
  private journalPromise: Promise<JournaledDatabase> | undefined;

  constructor(state: DurableObjectStateLike) {
    this.state = state;
  }

  private getJournal(): Promise<JournaledDatabase> {
    const state = this.state;
    this.journalPromise ??= Effect.runPromise(
      Effect.gen(function* () {
        const objectStore = new DurableObjectObjectStore(state.storage);
        const store = yield* openObjectStoreJournal(
          objectStore,
          doTenantStoragePrefix(state.id.toString())
        );
        return yield* openJournal(store, { ...safeStdlib });
      })
    );
    return this.journalPromise;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const journal = await this.getJournal();

    const route = classifyDoRoute(request.method, url.pathname);
    const mutating = isMutatingDoAction(route);
    if (route === "merkle") {
      const root = await Effect.runPromise(journal.merkleRoot());
      return jsonResponse(
        { ...root, revision: journal.revision },
        200,
        mutating
      );
    }
    if (route === "calm") {
      return jsonResponse(
        {
          ...analyzeCalm(journal.database),
          revision: journal.revision,
        },
        200,
        mutating
      );
    }
    if (route === "prolly_blocks") {
      const { hashes } = (await request.json()) as {
        readonly hashes: string[];
      };
      const blocks = await Effect.runPromise(journal.getProllyBlocks(hashes));
      return jsonResponse(
        { blocks, revision: journal.revision },
        200,
        mutating
      );
    }
    if (route === "compact") {
      const checkpoint = await Effect.runPromise(journal.compact());
      return jsonResponse(
        {
          checkpointRevision: checkpoint.revision,
          prollyRoot: checkpoint.prollyRoot,
        },
        200,
        mutating
      );
    }
    if (route === "eval") {
      const { program } = (await request.json()) as {
        readonly program: unknown;
      };
      const decoded = await Effect.runPromise(decodeWire(program));
      const value = await Effect.runPromise(journal.read(decoded));
      return jsonResponse({ revision: journal.revision, value }, 200, mutating);
    }
    if (route === "commit") {
      const body = (await request.json()) as {
        readonly expectedRevision?: number;
        readonly program: unknown;
      };
      const decoded = await Effect.runPromise(decodeWire(body.program));
      const committed = await Effect.runPromise(
        journal.commit(decoded, {
          ...(body.expectedRevision === undefined
            ? {}
            : { expectedRevision: body.expectedRevision }),
        })
      );
      return jsonResponse(
        {
          changed: committed.changed,
          revision: committed.revision,
          value: committed.value,
        },
        200,
        mutating
      );
    }
    return jsonResponse({ error: `Not found: ${url.pathname}` }, 404);
  }
}

const makeMemoryDurableStorage = (): DurableObjectStorageLike => {
  const kv = new Map<string, Uint8Array>();
  const storage: DurableObjectStorageLike = {
    delete: (k) => kv.delete(k),
    get: <T = Uint8Array>(k: string) => kv.get(k) as T | undefined,
    list: <T = Uint8Array>(opts?: { readonly prefix?: string }) => {
      const prefix = opts?.prefix ?? "";
      const out = new Map<string, T>();
      for (const [k, v] of kv) {
        if (k.startsWith(prefix)) {
          out.set(k, v as T);
        }
      }
      return out;
    },
    put: (k, v) => {
      kv.set(k, new Uint8Array(v));
    },
    transaction: (closure) => closure(storage),
  };
  return storage;
};

if (import.meta.main) {
  const storage = makeMemoryDurableStorage();
  const state: DurableObjectStateLike = {
    id: { toString: () => "acme" },
    storage,
  };
  const actor1 = new LionTenantActor(state);
  await actor1.fetch(
    new Request("https://do.internal/commit", {
      body: JSON.stringify({
        program: [
          "begin",
          [
            "relation",
            "score",
            ["player", "points"],
            { key: ["player"], merge: { points: "aggregate/max" } },
          ],
          ["fact", ["score", "ada", 42], ["score", "grace", 99]],
        ],
      }),
      method: "POST",
    })
  );
  const compactRes = await (
    await actor1.fetch(
      new Request("https://do.internal/compact", { method: "POST" })
    )
  ).json();

  // Simulate Durable Object hibernation + cold wakeup on a fresh instance.
  const actor2 = new LionTenantActor(state);
  const queryRes = await (
    await actor2.fetch(
      new Request("https://do.internal/eval", {
        body: JSON.stringify({
          program: ["query", ["score", "?p", "?pts"], { order: "p" }],
        }),
        method: "POST",
      })
    )
  ).json();
  const calmRes = await (
    await actor2.fetch(new Request("https://do.internal/calm"))
  ).json();

  console.log(
    JSON.stringify(
      { calm: calmRes, compact: compactRes, afterWakeup: queryRes },
      null,
      2
    )
  );
}
