import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";
import { startLionServer } from "../server.ts";
import { serveBuiltRepl } from "../ui-commands.ts";

const TRAILING_SLASH_RE = /\/$/;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

describe("@lionlang/cli Rex MCP tools & /rex/callback HTTP route properties", () => {
  it.effect.prop(
    "MCP lion_rex_propose_write enforces unsafe_rex_write invariants across owner/process/approval triples",
    {
      approved: pick([true, false]),
      owner: pick<"lion" | "user">(["lion", "user"]),
      proc: pick(["bun", "zsh", "ssh", "mosh", "sudo"]),
    },
    ({ approved, owner, proc }) =>
      Effect.promise(async () => {
        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        const res = await Effect.runPromise(
          handleMcpRequest(session, {
            id: 1,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                blockId: "block:test-1",
                data: "echo ok\r",
                execute: false,
                owner,
                process: proc,
                sessionId: "session:test",
                userApproved: approved,
              },
              name: "lion_rex_propose_write",
            },
          })
        );
        expect(res?.error).toBeUndefined();
        const text = (
          res?.result as {
            readonly content: readonly { readonly text: string }[];
          }
        ).content[0]?.text;
        const parsed = JSON.parse(text ?? "{}") as {
          readonly allowed: boolean;
          readonly proofValid: boolean;
        };
        const isSensitive = ["ssh", "mosh", "sudo"].includes(proc);
        const expected = approved || (owner === "lion" && !isSensitive);
        expect(parsed.allowed).toBe(expected);
        expect(parsed.proofValid).toBe(true);
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "POST /rex/callback commits provenance-tracked rex_callback_event facts to the server journal",
    {
      blockNum: int(1, 999),
      source: pick(["review-ui", "research-explorer", "rex-canvas"]),
    },
    ({ blockNum, source }) =>
      Effect.promise(async () => {
        const srv = await startLionServer({ host: "127.0.0.1", port: 0 });
        try {
          const blockId = `block:${blockNum}`;
          const res = await fetch(`${srv.url}/rex/callback`, {
            body: JSON.stringify({
              block_id: blockId,
              payload: { action: "approve", blockNum },
              session_id: "session:cb",
              source,
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(res.status).toBe(200);
          const rows = (await Effect.runPromise(
            srv.session.evalReadOnly([
              "query",
              [
                "rex_callback_event",
                "?id",
                "?sid",
                "?bid",
                "?src",
                "?payload",
                "?ts",
              ],
            ])
          )) as {
            readonly value: readonly {
              readonly bid: string;
              readonly src: string;
            }[];
          };
          expect(
            rows.value.some((r) => r.bid === blockId && r.src === source)
          ).toBe(true);
        } finally {
          await srv.close();
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "serveBuiltRepl normalizes trailing-slash directory URLs and falls back cleanly on missing assets without ERR_HTTP_HEADERS_SENT",
    {
      missingAsset: pick([
        "favicon.ico",
        "missing.png",
        "nested/unknown-route",
      ]),
      withTrailingSlash: pick([true, false]),
    },
    ({ missingAsset, withTrailingSlash }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-repl-url-"));
        writeFileSync(
          join(dir, "index.html"),
          "<!doctype html><h1>ok</h1>",
          "utf8"
        );
        const baseHref = pathToFileURL(dir).href.replace(TRAILING_SLASH_RE, "");
        const dirUrl = new URL(withTrailingSlash ? `${baseHref}/` : baseHref);
        const server = await serveBuiltRepl(dirUrl, "127.0.0.1", 0);
        const addr = server.address();
        const port = typeof addr === "object" && addr !== null ? addr.port : 0;
        const headers = { connection: "close" };
        try {
          const res = await fetch(`http://127.0.0.1:${port}/`, { headers });
          expect(res.status).toBe(200);
          expect(await res.text()).toContain("<h1>ok</h1>");

          const missingRes = await fetch(
            `http://127.0.0.1:${port}/${missingAsset}`,
            { headers }
          );
          expect(missingRes.status).toBe(200);
          expect(await missingRes.text()).toContain("<h1>ok</h1>");

          const afterRes = await fetch(`http://127.0.0.1:${port}/`, {
            headers,
          });
          expect(afterRes.status).toBe(200);
        } finally {
          server.closeAllConnections?.();
          await new Promise<void>((ok) => server.close(() => ok()));
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
