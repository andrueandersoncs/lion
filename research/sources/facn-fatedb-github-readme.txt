<p align="center">
  <h1>
    <img src="assets/fatedb.svg#svgView(viewBox(240,240,560,560))" alt="FateDB" width="64" height="64">
    FateDB
  </h1>
</p>

**A self-hosted semantic graph database for Cloudflare Workers.**

Store connected facts with provenance, query relationships across entities with Datalog, and give both your Workers and AI agents fast, consistent access to shared knowledge—running entirely in your own Cloudflare account.

## Why FateDB

Applications and agents rarely need isolated blobs—they need to know *who owns a task, which service it blocks, what changed, and where that fact came from*.

- **Connected facts with provenance:** every fact carries its `source` and is written in atomic, multi-entity transactions. Corrections add new evidence instead of overwriting history.
- **Query relationships, not denormalized copies:** join across entities and fields with a clean, bounded Datalog syntax, returning native JavaScript values (`bigint`, `Date`, `Uint8Array`, strings, booleans, decimals).
- **Read your own writes, scale without tuning:** every write returns a read token so your caller sees its changes immediately, while graphs grow automatically with your workload.
- **Workers-native typed results:** every graph operation returns a plain `Result` (`{ ok: true, value } | { ok: false, error }`) that crosses Workers RPC and Durable Objects unchanged—no error-class loss, no runtime dependencies.
- **Built-in console and agent `/mcp`:** inspect graphs, schemas, and entities, run queries across multiple graphs in the `/query` playground, and let AI agents query your graphs safely in a network-isolated sandbox behind Cloudflare Access.
- **Self-hosted in your account:** deploy an instance like your own Postgres, control per-app read/write grants, and keep every byte in your own Cloudflare account.

## Get started in 60 seconds

Create and deploy your FateDB instance:

```sh
bunx fatedb create my-db
cd my-db
bun install
bun run deploy
```

Bind it to any Worker in your account:

```ts
// cloudflare.config.ts
env: {
  FATEDB: bindings.worker({ worker: "my-db", props: { clientId: "my-app" } }),
},
```

Write facts and query relationships immediately:

```ts
import type FateDBService from "fatedb/server";

type Env = { FATEDB: Service<FateDBService> };

export default {
  async fetch(_request: Request, env: Env): Promise<Response> {
    using graph = await env.FATEDB.getGraph({ graphId: "release-assistant" });

    // Atomic multi-entity write with an idempotency token for safe retries.
    const written = await graph.transact([
      {
        source: "agent:release-assistant",
        entity: "app:service:auth-api",
        field: "app:service:blocked-by",
        value: { type: "reference", value: "app:task:rotate-key" },
      },
      {
        source: "agent:release-assistant",
        entity: "app:task:rotate-key",
        field: "app:task:status",
        value: { type: "text", value: "open" },
      },
      {
        source: "agent:release-assistant",
        entity: "app:task:rotate-key",
        field: "app:task:owner",
        value: { type: "reference", value: "app:person:ari" },
      },
    ], { clientRequestToken: "release:seed-001" });

    if (!written.ok) return Response.json(written.error, { status: 400 });

    // Reads your own writes immediately—no waiting for background indexing.
    const read = await graph.query(
      'app:service:blocked-by(Service, Task), app:task:status(Task, "open"), app:task:owner(Task, Owner)',
    );

    if (!read.ok) return Response.json(read.error, { status: 400 });
    return Response.json({ rows: read.value.rows, watermark: read.value.watermark });
  },
};
```

## What you can build

- **Shared memory for agents across sessions:** people, projects, decisions, documents, and their sources—queryable by both Workers and MCP agents.
- **Operational & team workflows:** tasks, owners, dependencies, incidents, and release readiness with atomic multi-entity updates.
- **Knowledge maps:** rich typed values (arbitrary-size integers, exact decimals, timestamps, binary payloads, references) with descriptive schemas (`schema:*`) that document your domain without blocking writes.

## Handling failures cleanly

Operations never throw on bad input, missing grants, conflicts, or transient outages. Every failure returns a typed `kind` telling your app what to do:

- `invalid`: fix the request (carries `path` and `offset` on parse errors).
- `denied`: the app's binding has no grant for that graph or permission.
- `too-large`: split the write (max 1,000 facts / 1 MB) or narrow the query.
- `conflict`: the `clientRequestToken` was already used with different facts.
- `unavailable`: retry later (honoring `retryAfter` if present); for writes, replay with the same `clientRequestToken` and facts so it commits once.

## Built-in console and MCP for agents

Add a `console` block to your instance's `cloudflare.config.ts` behind Cloudflare Access to get:

- **Graph & entity explorer:** browse graphs, entities, incoming/outgoing references, and live observed schemas.
- **Multi-graph query playground (`/query`):** run Datalog queries across one or several graphs at once with saved queries and history.
- **Agent MCP endpoint (`/mcp`):** agents write short JavaScript queries against a typed read-only API inside a sandbox with no outbound network, scoped to the grants you configure.

## Examples and documentation

- **Package & full API reference:** [`fatedb`](packages/fatedb/README.md) — values, schemas, grants, local `cf dev` Control Plane + `/mcp` (`fatedb/vite`), Vitest plugin (`fatedb/vitest`), HTTP client, and portable Datalog parsers.
- **Quickstart app:** [`examples/quickstart`](examples/quickstart/) — minimal Worker writing and querying a graph over RPC.
- **Shared TODO app:** [`examples/shared-todo`](examples/shared-todo/) — multi-user app with atomic moves, read tokens across requests, and live updates.
- **Design docs:** [`docs/rfds/`](docs/rfds/) — architecture and protocol decisions.

## Status and license

`fatedb@0.12.0` is available on npm and experimental: minor releases before `1.0` may include breaking changes.

MIT — see [LICENSE](LICENSE).
