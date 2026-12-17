import { startLionServer } from "@lionlang/server";
import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { analyzeSource } from "../parse";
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

  it("commits the REPL demo program, inspects CALM + Merkle state, forks/merges branches, and streams SSE deltas against live @lionlang/server", async () => {
    const samples = await Effect.runPromise(
      Arbitrary.sampleEffect(smallInt, { count: 3 })
    );
    for (const extraPoints of samples) {
      const server = await startLionServer({ port: 0 });
      try {
        const client = createLiveServerClient({
          authToken: "",
          baseUrl: server.url,
        });

        const before = await fetchServerSnapshot(client, "main");
        expect(before.revision).toBe(0);
        expect(before.branches).toEqual(["main"]);

        // Commit the REPL Well-Founded + CALM demo program.
        const demo = parseLionJson(LIVE_SERVER_DEMO_SOURCE);
        const committed = await client.commit(demo);
        expect(committed.changed).toBe(true);
        expect(committed.value).toEqual([{ "?x": "b" }]);

        const after = await fetchServerSnapshot(client, "main");
        expect(after.revision).toBeGreaterThan(before.revision);
        expect(after.merkle.hash).not.toBe(before.merkle.hash);
        expect(after.calm.relations).toContain("score");
        expect(after.calm.nonMonotoneRules).toContain("r-win");
        expect(after.calm.coordinationFree).toBe(false);

        // Start SSE watch for winning positions, then commit the follow-up fact.
        const ac = new AbortController();
        const events: { event: string; revision?: number }[] = [];
        const watchTask = (async () => {
          for await (const ev of client.watch(["query", ["win", "?x"]], {
            signal: ac.signal,
          })) {
            events.push({ event: ev.event, revision: ev.revision });
            if (ev.event === "delta") {
              ac.abort();
              break;
            }
          }
        })();

        for (let i = 0; i < 20 && events.length === 0; i += 1) {
          await new Promise((r) => setTimeout(r, 10));
        }
        const followup = await client.commit(
          parseLionJson(LIVE_SERVER_FOLLOWUP_FACT)
        );
        await watchTask.catch(() => undefined);
        expect(events.some((e) => e.event === "initial")).toBe(true);
        expect(
          events.some(
            (e) => e.event === "delta" && e.revision === followup.revision
          )
        ).toBe(true);

        // Server relations suppress undeclared-relation warnings for incremental commits.
        const withoutServer = analyzeSource(LIVE_SERVER_FOLLOWUP_FACT, 1);
        expect(
          withoutServer.nodes.some((n) =>
            (n.warning ?? n.diagnostic ?? "").includes("win")
          )
        ).toBe(true);
        const withServer = analyzeSource(
          LIVE_SERVER_FOLLOWUP_FACT,
          1,
          after.relations.map((r) => r.name)
        );
        expect(
          withServer.nodes.some(
            (n) => n.warning !== undefined || n.diagnostic !== undefined
          )
        ).toBe(false);

        // Fork a branch, commit a score update, inspect branch diff, and merge back into main.
        await client.branch({ action: "fork", name: "exp" });
        await client.commit(
          ["fact", "score", ["quote", "exp-player"], 10 + extraPoints],
          { branch: "exp" }
        );
        const branchDiff = await client.diff("main", "exp");
        expect(branchDiff.identical).toBe(false);
        expect(branchDiff.factsAdded.length).toBeGreaterThanOrEqual(1);

        const onBranch = await fetchServerSnapshot(client, "exp");
        expect(onBranch.branches).toContain("exp");
        await client.branch({ action: "merge", name: "exp" });

        const merged = await client.eval([
          "query",
          ["score", ["quote", "exp-player"], "?p"],
        ]);
        expect(merged.value).toEqual([{ "?p": 10 + extraPoints }]);

        // Fetch constrained-decoding JSON Schema from the live server.
        const schema = await client.schema({ mode: "query" });
        expect(schema.$schema).toContain("2020-12");

        // CALM theorem enforcement: coordination-free peer delta sync rejects non-monotone branches...
        const peer = await startLionServer({ port: 0 });
        try {
          const peerClient = createLiveServerClient({
            authToken: "",
            baseUrl: peer.url,
          });
          await peerClient.commit(demo);
          await expect(client.syncFromPeer(peer.url)).rejects.toThrow(
            /non-monotone/i
          );
        } finally {
          await peer.close();
        }

        // ...and succeeds cleanly between CALM-monotone peers!
        const monoA = await startLionServer({ port: 0 });
        const monoB = await startLionServer({ port: 0 });
        try {
          const clientA = createLiveServerClient({
            authToken: "",
            baseUrl: monoA.url,
          });
          const clientB = createLiveServerClient({
            authToken: "",
            baseUrl: monoB.url,
          });
          const monoSchema = [
            "begin",
            ["rel", "score", ["quote", ["str", "int"]]],
            ["fact", "score", ["quote", "base"], 10],
          ];
          await clientA.commit(monoSchema);
          await clientB.commit(monoSchema);
          await clientB.commit([
            "fact",
            "score",
            ["quote", "peer"],
            50 + extraPoints,
          ]);
          const calmA = await clientA.calm();
          expect(calmA.coordinationFree).toBe(true);

          await clientA.syncFromPeer(monoB.url);
          const syncedScore = await clientA.eval([
            "query",
            ["score", ["quote", "peer"], "?p"],
          ]);
          expect(syncedScore.value).toEqual([{ "?p": 50 + extraPoints }]);
        } finally {
          await monoA.close();
          await monoB.close();
        }
      } finally {
        await server.close();
      }
    }
  });
});
