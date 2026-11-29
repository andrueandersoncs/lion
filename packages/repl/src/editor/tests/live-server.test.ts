import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { startLionServer } from "../../../../cli/src/server.ts";
import {
  createLiveServerClient,
  fetchServerSnapshot,
  formatLiveValue,
  LIVE_SERVER_DEMO_SOURCE,
  LIVE_SERVER_FOLLOWUP_FACT,
  parseLionJson,
} from "../use-live-server";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
);

describe("REPL live server integration helpers", () => {
  it("parses and formats arbitrary JSON numbers, arrays, and records losslessly", async () => {
    const samples = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          label: Arbitrary.schema(Schema.String),
          n: smallInt,
        }),
        { count: 20 }
      )
    );
    for (const { label, n } of samples) {
      const value = { items: [n, n + 1], label };
      const parsed = parseLionJson(JSON.stringify(value));
      expect(parsed).toEqual(value);
      expect(JSON.parse(formatLiveValue(parsed))).toEqual(value);
    }
  });

  it("commits the REPL demo program, inspects CALM + Prolly Merkle state, forks/merges branches, and streams SSE deltas against live lion serve", async () => {
    const samples = await Effect.runPromise(
      Arbitrary.sampleEffect(smallInt, { count: 3 })
    );
    for (const extraPoints of samples) {
      const server = await startLionServer({ port: 0 });
      try {
        const client = createLiveServerClient({
          authToken: "",
          baseUrl: server.url,
          tenantId: "",
        });

        const before = await fetchServerSnapshot(client, "main");
        expect(before.revision).toBe(0);
        expect(before.branches).toEqual(["main"]);

        // Commit the REPL Well-Founded + CALM demo program.
        const demo = parseLionJson(LIVE_SERVER_DEMO_SOURCE);
        const committed = await client.commit(demo);
        expect(committed.changed).toBe(true);
        expect(committed.value).toEqual(["b"]);

        const after = await fetchServerSnapshot(client, "main");
        expect(after.revision).toBeGreaterThan(before.revision);
        expect(after.merkle.hash).not.toBe(before.merkle.hash);
        expect(after.calm.confluentRelations).toContain("score");
        expect(after.calm.coordinatedRelations).toContain("win");

        // Start SSE watch for winning positions, then commit the follow-up fact.
        const ac = new AbortController();
        const events: string[] = [];
        const watchTask = (async () => {
          for await (const ev of client.watch(["find", "?x", ["win", "?x"]], {
            signal: ac.signal,
          })) {
            events.push(ev.event);
            if (ev.event === "delta") {
              ac.abort();
              break;
            }
          }
        })();

        for (let i = 0; i < 20 && events.length === 0; i += 1) {
          await new Promise((r) => setTimeout(r, 10));
        }
        await client.commit(parseLionJson(LIVE_SERVER_FOLLOWUP_FACT));
        await watchTask.catch(() => undefined);
        expect(events).toContain("initial");
        expect(events).toContain("delta");

        // Fork a branch, commit a lattice score update, and merge back into main.
        await client.branch({ action: "fork", name: "exp" });
        await client.commit(["fact", ["score", "a", 10 + extraPoints]], {
          branch: "exp",
        });
        const onBranch = await fetchServerSnapshot(client, "exp");
        expect(onBranch.branches).toContain("exp");
        await client.branch({ action: "merge", name: "exp" });

        const merged = await client.eval(["find", "?p", ["score", "a", "?p"]]);
        expect(merged.value).toEqual([10 + extraPoints]);
      } finally {
        await server.close();
      }
    }
  });
});
