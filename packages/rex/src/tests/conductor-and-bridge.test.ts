import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildSafeRexRunArgs,
  canAllocateSubagentPane,
  chooseRexAttachmentTier,
  createRexClient,
  createRexShellAdapter,
  filterRexSafeEnv,
  REX_EVENT_RING_MAX_BYTES,
  REX_EVENT_RING_MAX_COUNT,
  REX_MAX_SUBAGENT_PANES,
  REX_SUPPORTED_MAX_API_REV,
  REX_SUPPORTED_MIN_API_REV,
  RexEventRing,
  RexWorkspaceConductor,
  rectsIntersect,
  screenToWorldCoord,
  startRexBridge,
  worldToScreenCoord,
} from "../index.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

describe("@lionlang/rex protocol, conductor, shell adapter, and bridge properties", () => {
  it.prop(
    "chooseRexAttachmentTier upgrades only within [18, 31] with verified socket and canvas coordinates round-trip",
    {
      apiRev: int(0, 60),
      coord: int(-2000, 2000),
      pan: int(-500, 500),
      socketReady: pick([true, false]),
      zoomPct: int(25, 300),
    },
    ({ apiRev, coord, pan, socketReady, zoomPct }) => {
      const tier = chooseRexAttachmentTier(
        apiRev,
        socketReady,
        REX_SUPPORTED_MIN_API_REV,
        REX_SUPPORTED_MAX_API_REV
      );
      const shouldBeTier2 =
        socketReady &&
        apiRev >= REX_SUPPORTED_MIN_API_REV &&
        apiRev <= REX_SUPPORTED_MAX_API_REV;
      expect(tier).toBe(shouldBeTier2 ? "tier2-live" : "tier1-documented");

      const zoom = zoomPct / 100;
      const screen = worldToScreenCoord(coord, pan, zoom);
      const back = screenToWorldCoord(screen, pan, zoom);
      expect(Math.abs(back - coord)).toBeLessThan(1e-6);

      // rectsIntersect symmetry & reflexivity
      expect(rectsIntersect(coord, pan, 100, 80, coord, pan, 100, 80)).toBe(
        true
      );
      expect(
        rectsIntersect(coord, pan, 100, 80, coord + 50, pan + 20, 60, 60)
      ).toBe(rectsIntersect(coord + 50, pan + 20, 60, 60, coord, pan, 100, 80));
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "RexEventRing strictly enforces <=1024 event count, <=4 MiB byte ceiling, and high-churn debounce",
    {
      burstCount: int(5, 40),
      maxCount: int(8, 32),
      payloadLen: int(64, 512),
    },
    ({ burstCount, maxCount, payloadLen }) => {
      const ring = new RexEventRing({
        debounceMs: 250,
        maxBytes: 4096,
        maxCount,
      });
      expect(REX_EVENT_RING_MAX_COUNT).toBe(1024);
      expect(REX_EVENT_RING_MAX_BYTES).toBe(4_194_304);

      const baseTs = 1_750_000_000_000;
      let acceptedChurn = 0;
      for (let i = 0; i < burstCount; i += 1) {
        if (
          ring.push({
            block_id: "b1",
            payload: { title: "x".repeat(payloadLen) },
            receivedAt: baseTs + i * 10,
            session_id: "s1",
            type: "terminal.title_changed",
          }) !== null
        ) {
          acceptedChurn += 1;
        }
      }
      // Debounce collapses rapid terminal.title_changed churn within 250ms
      expect(acceptedChurn).toBeLessThan(burstCount);
      expect(ring.droppedDebounced).toBeGreaterThan(0);
      expect(ring.count).toBeLessThanOrEqual(maxCount);
      expect(ring.totalBytes).toBeLessThanOrEqual(4096);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "RexWorkspaceConductor enforces unsafe_rex_write with proof/valid?=true and assuming leaves base DB unchanged",
    {
      approved: pick([true, false]),
      owner: pick<"lion" | "user">(["lion", "user"]),
      proc: pick(["bun", "lion", "zsh", "ssh", "mosh", "sudo"]),
    },
    ({ approved, owner, proc }) =>
      Effect.promise(async () => {
        const conductor = await RexWorkspaceConductor.create();
        await conductor.upsertSession({
          host: "local",
          id: "s1",
          label: "work",
        });
        await conductor.upsertBlock({
          id: "b1",
          kind: "permission",
          label: "pane-1",
          msg: "Approve?",
          owner,
          process: proc,
          pwd: "/tmp",
          session_id: "s1",
          status: "blocked",
          window_id: "w1",
        });

        const decision = await conductor.proposeWrite(
          "prop-1",
          "b1",
          "echo ok\r",
          approved
        );
        const isSensitive = ["ssh", "mosh", "sudo"].includes(proc);
        const expectedAllowed = approved || (owner === "lion" && !isSensitive);
        expect(decision.allowed).toBe(expectedAllowed);
        expect(decision.proofValid).toBe(true);
        if (!expectedAllowed) {
          expect(decision.reasons.length).toBeGreaterThan(0);
        }

        // Counterfactual approval via assuming must not mutate base journal revision
        const beforeRev = conductor.journal.revision;
        const beforeQueue = await conductor.getAttentionQueue();
        const afterQueue = await conductor.simulateApproval("b1");
        expect(beforeQueue.length).toBe(1);
        expect(afterQueue.length).toBe(0);
        expect(conductor.journal.revision).toBe(beforeRev);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "RexShellAdapter strips secrets from env, enforces --shell=none, and caps subagent panes at 10",
    {
      activeCount: int(0, 15),
      cmdText: pick(["echo hello", "bun --version", "ls -la"]),
    },
    ({ activeCount, cmdText }) =>
      Effect.promise(async () => {
        const safeEnv = filterRexSafeEnv({
          ANTHROPIC_API_KEY: "sk-ant-secret",
          AWS_SECRET_ACCESS_KEY: "aws-secret",
          HOME: "/Users/dev",
          OPENAI_API_KEY: "sk-openai-secret",
          OSC7577_TOKEN: "hmac-secret",
          PATH: "/usr/bin:/bin",
          TERM: "xterm-256color",
        });
        expect(safeEnv.PATH).toBe("/usr/bin:/bin");
        expect(safeEnv.HOME).toBe("/Users/dev");
        expect(safeEnv.ANTHROPIC_API_KEY).toBeUndefined();
        expect(safeEnv.OPENAI_API_KEY).toBeUndefined();
        expect(safeEnv.OSC7577_TOKEN).toBeUndefined();
        expect(safeEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined();

        const args = buildSafeRexRunArgs({
          argv: ["sh", "-lc", cmdText],
          label: "worker",
          sessionLabel: "lion-agent",
          wait: true,
        });
        expect(args).toContain("--shell=none");
        expect(args).toContain("--wait");

        expect(
          canAllocateSubagentPane(activeCount, REX_MAX_SUBAGENT_PANES)
        ).toBe(activeCount < REX_MAX_SUBAGENT_PANES);

        let observedArgs: readonly string[] = [];
        const mockClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          runner: (_bin, runArgs) => {
            observedArgs = runArgs;
            return Promise.resolve({ exitCode: 0, stderr: "", stdout: "ok\n" });
          },
        });
        const adapter = createRexShellAdapter({
          client: mockClient,
          sessionLabel: "lion-test-session",
        });
        const res = await Effect.runPromise(adapter.exec(cmdText, 15));
        expect(res.exitCode).toBe(0);
        expect(observedArgs).toContain("--shell=none");
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "startRexBridge enforces loopback bind, bearer auth, JournaledDatabase layout persistence, and unsafe_rex_write 403",
    {
      dx: int(10, 200),
      dy: int(10, 200),
    },
    ({ dx, dy }) =>
      Effect.promise(async () => {
        // Non-loopback host refused
        await expect(startRexBridge({ host: "0.0.0.0" })).rejects.toThrow();

        const offlineClient = createRexClient({ binary: null });
        const bridge = await startRexBridge({
          client: offlineClient,
          host: "127.0.0.1",
          port: 0,
          seedDemoIfNoServer: true,
          streamEvents: false,
        });
        try {
          // Unauthorized rejected
          const unauth = await fetch(`${bridge.url}/rex/state`);
          expect(unauth.status).toBe(401);

          const headers = {
            authorization: `Bearer ${bridge.authToken}`,
            "content-type": "application/json",
          };

          // Initial state returns demo tiles & mirrors
          const initialRes = await fetch(`${bridge.url}/rex/state`, {
            headers,
          });
          expect(initialRes.status).toBe(200);
          const initial = (await initialRes.json()) as {
            readonly revision: number;
            readonly tiles: readonly {
              readonly block_id: string;
              readonly group_id: string;
              readonly h: number;
              readonly id: string;
              readonly session_id: string;
              readonly tile_kind: "lion-node" | "rex-terminal";
              readonly title: string;
              readonly w: number;
              readonly x: number;
              readonly y: number;
            }[];
          };
          expect(initial.tiles.length).toBeGreaterThanOrEqual(4);

          // Layout update persists in JournaledDatabase
          const firstTile = initial.tiles[0];
          expect(firstTile).toBeDefined();
          const movedTile = {
            ...(firstTile as NonNullable<typeof firstTile>),
            x: (firstTile as NonNullable<typeof firstTile>).x + dx,
            y: (firstTile as NonNullable<typeof firstTile>).y + dy,
          };
          const layoutRes = await fetch(`${bridge.url}/rex/layout`, {
            body: JSON.stringify({ tiles: [movedTile] }),
            headers,
            method: "POST",
          });
          expect(layoutRes.status).toBe(200);

          const reloaded = (await (
            await fetch(`${bridge.url}/rex/state`, { headers })
          ).json()) as {
            readonly tiles: readonly {
              readonly id: string;
              readonly x: number;
              readonly y: number;
            }[];
          };
          const persisted = reloaded.tiles.find((t) => t.id === movedTile.id);
          expect(persisted?.x).toBe(movedTile.x);
          expect(persisted?.y).toBe(movedTile.y);

          // Protected user SSH pane blocked with 403 unsafe_rex_write
          const deniedRes = await fetch(
            `${bridge.url}/rex/block/session%3Alion-demo/block%3Auser-ops-ssh/write`,
            {
              body: JSON.stringify({ approved: false, data: "rm -rf /\r" }),
              headers,
              method: "POST",
            }
          );
          expect(deniedRes.status).toBe(403);
          const deniedBody = (await deniedRes.json()) as {
            readonly decision: {
              readonly allowed: boolean;
              readonly proofValid: boolean;
            };
            readonly error: string;
          };
          expect(deniedBody.error).toBe("unsafe_rex_write");
          expect(deniedBody.decision.allowed).toBe(false);
          expect(deniedBody.decision.proofValid).toBe(true);

          // Lion-owned pane write allowed
          const allowedRes = await fetch(
            `${bridge.url}/rex/block/session%3Alion-demo/block%3Alion-agent-1/write`,
            {
              body: JSON.stringify({
                approved: false,
                data: "echo verified\r",
              }),
              headers,
              method: "POST",
            }
          );
          expect(allowedRes.status).toBe(200);

          // Simulate approval counterfactual does not mutate base DB revision
          const beforeSimRev = bridge.conductor.journal.revision;
          const simRes = await fetch(`${bridge.url}/rex/simulate-approval`, {
            body: JSON.stringify({ block_id: "block:lion-subagent-2" }),
            headers,
            method: "POST",
          });
          expect(simRes.status).toBe(200);
          const simBody = (await simRes.json()) as {
            readonly afterCount: number;
            readonly beforeCount: number;
          };
          expect(simBody.afterCount).toBeLessThan(simBody.beforeCount);
          expect(bridge.conductor.journal.revision).toBe(beforeSimRev);
        } finally {
          await bridge.close();
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
