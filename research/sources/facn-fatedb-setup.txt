# FateDB Interactive Setup Guide

You are helping a developer create and connect a **FateDB** (`fatedb`) graph database inside their Cloudflare repository.

> Need the full FateDB API, Datalog grammar, schema vocabulary, or projections reference? Fetch `https://fatedb.leostera.dev/llms.txt`.

---

## Step 1 — Inspect the workspace silently first

Before asking the user anything, inspect the current repository so your questions are grounded in what is already here:

1. Check the package manager (`bun.lock` / `bun.lockb` → `bun` & `bunx`; `pnpm-lock.yaml` → `pnpm`; otherwise `npm` & `npx`).
2. Check if this is a monorepo (`workspaces` in root `package.json`) or a single project.
3. Find every existing Cloudflare Worker in the repo by looking for `cloudflare.config.ts`, `cloudflare.config.mjs`, `wrangler.toml`, `wrangler.jsonc`, or `wrangler.json`. Note each Worker's name and file path.
4. Check if `fatedb` is already installed or configured anywhere in the repo.

---

## Step 2 — Ask to scan the app's data model (and check graph fit)

Present what you detected in Step 1 (package manager + any existing Workers) and **ask the user first**:

- *"Would you like me to scan your app's existing data model (SQL/D1 schemas, ORM models, Durable Object/KV state, and domain types) to see whether it's graph-shaped and propose a FateDB migration plan?"*

### If the user says yes:
1. Scan the repo's schemas, migrations, ORM models (Drizzle/Prisma/Kysely/SQLite), DO/KV storage layouts, and domain types.
2. Assess honestly how graph-shaped the data model is:
   - **Strong graph fit:** many-to-many join tables, recursive/hierarchical links, entity-attribute-value (EAV) or sparse JSONB columns, agent memory/context, knowledge catalogs, code/dependency graphs, provenance/audit trails, or permission graphs.
   - **Partial fit:** recommend moving only the graph-shaped domain to FateDB while keeping strictly tabular/transactional ledgers or large binary blobs in D1/R2.
   - **Not graph-shaped:** say so plainly, explain why, and ask if they want FateDB for a new graph-shaped feature instead.
3. For the graph-shaped parts, present a concrete migration proposal before making changes:
   - **Entity & field mapping:** map existing tables/IDs to canonical entity URIs (e.g. `app:user:<id>`), columns to typed fields (`text`, `number`, `decimal`, `boolean`, `date_time`), and foreign keys / join tables to `reference` facts (plus `source` provenance).
   - **Schema strategy:** start schema-free (inferred live from facts) or seed upfront `schema:*` declarations (`schema:class`, `schema:field`, `schema:field:domain`, `schema:field:range`).
   - **Query mapping:** show 1–2 of their real multi-join queries rewritten in concise Datalog.
   - **Downstream views:** note any denormalized caches, search indexes, webhooks, or JSON exports that can become FateDB **projections**.
   - **Cutover plan:** suggest a safe migration path matching their stage (clean cutover for greenfield/dev, or dual-write → one-time backfill script → verify parity → read cutover → retire old tables for production data).
4. Ask the user to approve or adjust the mapping before proceeding to the setup questions below.

---

## Step 3 — Ask the setup questions in one concise batch

Once the data-model check is settled (or skipped), ask the user to confirm:

1. **Database instance name & directory**
   - What should the FateDB Worker be named? (e.g. `my-db`, `onepiece-db` — *note: once deployed with data, the Worker name owns the graph storage and shouldn't be renamed.*)
   - Where in the repo should it live? (e.g. `./<db-name>`, `services/<db-name>`, or `workers/<db-name>`).
2. **Initial graph name(s)**
   - What graph(s) do you want to start with? (e.g. `memory`, `catalog`, `tasks`, `onepiece`).
   - You can start schema-free (FateDB infers schema from your facts live) or declare upfront `schema:*` types — ask if they want an initial schema seed file.
3. **Access for existing Workers in this repo** *(if you found any Workers in Step 1)*
   - List each detected Worker by name and ask:
     - Which of these Workers should be bound to `<db-name>`?
     - For each selected Worker, which graph(s) should it access and with what permissions (`["read"]` vs `["read", "write"]`)?
   - If no Workers were detected yet, ask what first app/client ID (e.g. `my-app`) should be granted access.
4. **Web Control Plane & `/mcp` server (optional)**
   - Do you want to enable the built-in Control Plane UI and `/mcp` endpoint for coding/AI agents?
   - If yes, ask for:
     - Custom hostname on a zone in their Cloudflare account (e.g. `db.example.com`)
     - Cloudflare Access `teamDomain` (e.g. `my-team.cloudflareaccess.com`) and application `aud` tag (or confirm they want placeholder values to fill in after creating the Access app).
   - If no, configure private Worker-to-Worker RPC only (no public URL).
5. **Projections (optional)**
   - Should changes to any graph automatically stream to a Cloudflare Worker (Queues, search index, webhooks) or export clean JSON entity snapshots to an R2 bucket?
6. **Deploy now or keep local first?**
   - Ask whether they want you to scaffold + wire locally only, or also create the `<db-name>-index` R2 bucket and deploy `<db-name>` to Cloudflare right now.

Wait for the user's answers before creating files or running deploy commands.

---

## Step 4 — Scaffold the FateDB instance

Run the FateDB CLI in the chosen parent directory:

```bash
# With Bun
bunx fatedb create <db-name>
cd <db-name> && bun install

# Or with npm
npx fatedb create <db-name>
cd <db-name> && npm install
```

This scaffolds:
- `cloudflare.config.ts` — instance configuration (`grants`, `console`, `projections`)
- `index.ts` — FateDB Worker entrypoint
- `package.json` — scripts (`dev`, `deploy`) and dependencies (`fatedb`, `cf`, `vite`, `@cloudflare/vite-plugin`)

---

## Step 5 — Configure `<db-name>/cloudflare.config.ts`

Update `<db-name>/cloudflare.config.ts` with the grants, optional Console + `/mcp`, and optional projections agreed in Step 3:

```ts
import { defineConfig } from "cf/config";
import { fatedb } from "fatedb/cloudflare";
import * as entrypoint from "./index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: fatedb({
    name: "<db-name>",
    entrypoint,
    grants: {
      // One entry per bound Worker clientId
      "<worker-client-id>": { "<graph-name>": ["read", "write"] },
      // Include if Control Plane & /mcp are enabled:
      console: { "*": ["read", "write"] },
    },
    // Optional: built-in web Control Plane + /mcp behind Cloudflare Access
    console: {
      hostname: "<db.example.com>",
      access: {
        teamDomain: "<my-team>.cloudflareaccess.com",
        aud: "<cloudflare-access-aud>",
      },
    },
    // Optional: reactive projections to Worker RPC sinks or R2 JSON datasets
    // projections: {
    //   "export-json": {
    //     graph: "<graph-name>",
    //     select: {},
    //     sink: { kind: "r2", bucket: "<exports-bucket>", prefix: "entities/" },
    //   },
    // },
  }),
});
```

Remove the `console` block if the user chose private Worker RPC only.

---

## Step 6 — Wire existing Workers in this repo

For each Worker the user selected in Step 3:

1. **Add the Service Binding** in that Worker's `cloudflare.config.ts` (using `bindings` from `cf/config`):

```ts
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "<worker-name>",
    // ...
    bindings: {
      FATEDB: bindings.worker({
        worker: "<db-name>",
        props: { clientId: "<worker-client-id>" },
      }),
    },
  },
});
```

*(If the Worker uses `wrangler.jsonc` / `wrangler.toml`, add a `services` binding targeting `"service": "<db-name>"` and pass `clientId` via `props` where supported, or recommend migrating to `cloudflare.config.ts`.)*

2. **Add `fatedb` to that Worker's dependencies** (for TypeScript types & helpers like `SCHEMA`, `valueType`, `toValue`) if helpful.

3. **Optional local dev wiring (Vite plugin):** If the app uses `@cloudflare/vite-plugin`, you can run the FateDB instance inside the same `cf dev` session with `devInstance`:

```ts
import { cloudflare } from "@cloudflare/vite-plugin";
import { devInstance } from "fatedb/cloudflare";

export default {
  plugins: [
    cloudflare({
      auxiliaryWorkers: [
        devInstance({
          name: "<db-name>",
          grants: { "<worker-client-id>": { "<graph-name>": ["read", "write"] } },
        }),
      ],
    }),
  ],
};
```

4. **Show a typed usage example** wired to the user's chosen `<graph-name>`:

```ts
using graph = await env.FATEDB.getGraph({ graphId: "<graph-name>" });

await graph.transact([
  {
    entity: "item:1",
    field: "app:title",
    value: { type: "text", value: "Hello FateDB" },
    source: "<worker-client-id>",
  },
]);

const answer = await graph.query('app:title(Item, Title)');
// answer.rows -> [{ Item: "item:1", Title: "Hello FateDB" }]
```

---

## Step 7 — Create the R2 bucket & deploy (only if the user approved deploying)

1. Create the index R2 bucket (defaults to `<db-name>-index` unless `bucket` was customized):

```bash
cd <db-name>
./node_modules/.bin/cf r2 buckets create --name <db-name>-index
```

2. Deploy the FateDB instance:

```bash
bun run deploy   # or: npm run deploy
```

3. If the Control Plane & `/mcp` were enabled, remind the user to create a Cloudflare Access application protecting `https://<hostname>` (if not already created), and print:
   - Control Plane URL: `https://<hostname>`
   - MCP endpoint: `https://<hostname>/mcp`
   - Claude Code MCP command: `claude mcp add --transport http fatedb https://<hostname>/mcp`

---

## Step 7 — Summarize clearly for the user

End with a concise summary listing:
- Files created and modified (paths)
- Configured graphs and per-Worker grants
- Commands to run next (local dev, deploy, or MCP connection)
- Link to `https://fatedb.leostera.dev/llms.txt` for Datalog syntax, typed values, upfront schemas, and projections.
