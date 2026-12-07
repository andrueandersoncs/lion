import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  canRegisterFederatedHost,
  computeHostClusterBoxes,
  createRexCanvasController,
  createRexClient,
  filterTilesByHost,
  formatServerCliFlag,
  hostClusterOriginX,
  hostClusterOriginY,
  isValidRexServerTarget,
  makeFederatedId,
  normalizeRexHostId,
  parseServerFlagList,
  REX_HOST_CLUSTER_GAP_X,
  REX_HOST_CLUSTER_PADDING,
  REX_HOST_TILE_HEIGHT,
  REX_HOST_TILE_WIDTH,
  REX_MAX_FEDERATED_HOSTS,
  type RexClient,
  type RexFederatedHostView,
  RexWorkspaceConductor,
  rectsIntersect,
  splitFederatedId,
  startRexBridge,
} from "../index.ts";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REX_ROOT = join(TEST_DIR, "..", "..");

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const makeMockRexClient = (opts: {
  readonly blocks: readonly {
    readonly block_id: string;
    readonly kind?: string;
    readonly label: string;
    readonly msg?: string;
    readonly owner?: "lion" | "user";
    readonly process?: string;
    readonly status?: string;
  }[];
  readonly captures?: Readonly<Record<string, string>>;
  readonly sessionId: string;
  readonly sessionLabel: string;
  readonly writes?: {
    readonly blockId: string;
    readonly data: string;
    readonly sessionId: string;
  }[];
}): RexClient => {
  const writes = opts.writes;
  return createRexClient({
    autostart: false,
    binary: "/mock/rex",
    runner: (_bin, args) => {
      if (args.includes("version")) {
        return Promise.resolve({
          exitCode: 0,
          stderr: "",
          stdout: "rex 0.1.0 (api: revision 31)\n",
        });
      }
      const apiIdx = args.indexOf("call");
      const method = apiIdx >= 0 ? args[apiIdx + 1] : "";
      const rawParam = apiIdx >= 0 ? args[apiIdx + 2] : undefined;
      const params = rawParam
        ? (JSON.parse(rawParam) as Record<string, unknown>)
        : {};
      if (method === "session.list") {
        return Promise.resolve({
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            sessions: [{ id: opts.sessionId, label: opts.sessionLabel }],
          }),
        });
      }
      if (method === "session.view") {
        return Promise.resolve({
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({
            active_window_id: "win-1",
            windows: [
              {
                blocks: opts.blocks,
                label: "main",
                window_id: "win-1",
              },
            ],
          }),
        });
      }
      if (method === "block.method") {
        const subMethod = String(params.method ?? "");
        const sid = String(params.session_id ?? "");
        const bid = String(params.block_id ?? "");
        if (subMethod === "format") {
          const text =
            opts.captures?.[bid] ?? `screen(${opts.sessionLabel}:${bid})`;
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({ content: text }),
          });
        }
        if (subMethod === "write") {
          const writeArgs = (params.args ?? {}) as { readonly data?: string };
          writes?.push({
            blockId: bid,
            data: String(writeArgs.data ?? ""),
            sessionId: sid,
          });
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({ ok: true }),
          });
        }
      }
      return Promise.resolve({
        exitCode: 0,
        stderr: "",
        stdout: JSON.stringify({ ok: true }),
      });
    },
  });
};

describe("Wave 5: multi-host Rex canvas federation properties, bridge, controller, and TLA+ proofs", () => {
  it.prop(
    "federation kernel validates --server targets fail-closed, preserves collision-free ID round-trips, and enforces <=16 host cap",
    {
      badTarget: pick([
        "",
        "   ",
        "-S",
        "--autostart=true",
        "prod;rm -rf /",
        "prod|cat",
        "prod$(whoami)",
        "prod host",
        "prod\nhost",
        "prod`id`",
      ]),
      hostCount: int(-2, 24),
      rawId: pick(["s1", "block:lion-1", "win-0", "pane_42"]),
      remoteA: pick([
        "prod-eu-1",
        "ssh://gpu-box",
        "unix:///tmp/rex.sock",
        "build-west",
      ]),
      remoteB: pick(["staging-us-2", "ssh://ci-arm64", "tcp://10.0.0.8:7500"]),
    },
    ({ badTarget, hostCount, rawId, remoteA, remoteB }) => {
      expect(isValidRexServerTarget(badTarget)).toBe(false);
      expect(isValidRexServerTarget(remoteA)).toBe(true);
      expect(isValidRexServerTarget(remoteB)).toBe(true);

      const idA = normalizeRexHostId(remoteA);
      const idB = normalizeRexHostId(remoteB);
      expect(idA.length).toBeGreaterThan(0);
      expect(idA).not.toBe("local");
      expect(idB).not.toBe("local");
      expect(idA).not.toBe(idB);

      // Local IDs stay unprefixed; remote IDs round-trip losslessly and never collide
      const localScoped = makeFederatedId("local", rawId);
      const scopedA = makeFederatedId(idA, rawId);
      const scopedB = makeFederatedId(idB, rawId);
      expect(localScoped).toBe(rawId);
      expect(scopedA).not.toBe(localScoped);
      expect(scopedA).not.toBe(scopedB);
      expect(makeFederatedId(idA, scopedA)).toBe(scopedA);

      expect(splitFederatedId(localScoped)).toEqual({ hostId: "local", rawId });
      expect(splitFederatedId(scopedA)).toEqual({ hostId: idA, rawId });
      expect(splitFederatedId(scopedB)).toEqual({ hostId: idB, rawId });

      // Bounded <=16 host registration
      expect(canRegisterFederatedHost(hostCount, false)).toBe(
        hostCount >= 0 && hostCount < REX_MAX_FEDERATED_HOSTS
      );
      expect(canRegisterFederatedHost(hostCount, true)).toBe(true);

      // CLI --server flag formatting and list parsing
      expect(formatServerCliFlag("local")).toEqual([]);
      expect(formatServerCliFlag(remoteA)).toEqual(["--server", remoteA]);
      const parsed = parseServerFlagList(
        `${remoteA}, ${badTarget}, ${remoteB}, ${remoteA}`
      );
      expect(parsed).toEqual([remoteA, remoteB]);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "per-host cluster geometry guarantees strict non-overlap (>=72px gap), exact tile containment, and accurate filtering",
    {
      hostCount: int(2, 6),
      tilesPerHost: int(1, 5),
    },
    ({ hostCount, tilesPerHost }) => {
      const hosts: RexFederatedHostView[] = [];
      const tiles: {
        readonly h: number;
        readonly host_id: string;
        readonly id: string;
        readonly session_id: string;
        readonly w: number;
        readonly x: number;
        readonly y: number;
      }[] = [];
      const attention: {
        readonly host_id: string;
        readonly session_id: string;
      }[] = [];

      for (let h = 0; h < hostCount; h += 1) {
        const hostId = h === 0 ? "local" : `remote-${h}`;
        hosts.push({
          active: h === 0,
          apiRevision: 31,
          attentionCount: h % 2 === 0 ? 1 : 0,
          connected: true,
          id: hostId,
          label: hostId,
          serverArg: h === 0 ? "local" : `ssh://${hostId}`,
          sessionsCount: 1,
          tier: "tier1-documented",
          tileCount: tilesPerHost,
        });
        for (let t = 0; t < tilesPerHost; t += 1) {
          const sid = makeFederatedId(hostId, "s1");
          tiles.push({
            h: REX_HOST_TILE_HEIGHT,
            host_id: hostId,
            id: `tile:${hostId}:${t}`,
            session_id: sid,
            w: REX_HOST_TILE_WIDTH,
            x: hostClusterOriginX(h, t, REX_HOST_TILE_WIDTH),
            y: hostClusterOriginY(t, REX_HOST_TILE_HEIGHT),
          });
        }
        if (h % 2 === 0) {
          attention.push({
            host_id: hostId,
            session_id: makeFederatedId(hostId, "s1"),
          });
        }
      }

      const boxes = computeHostClusterBoxes(hosts, tiles, attention);
      expect(boxes).toHaveLength(hostCount);

      // Pairwise non-overlap & >=72px horizontal gap between consecutive host clusters
      for (let i = 0; i < boxes.length; i += 1) {
        const b = boxes[i];
        expect(b).toBeDefined();
        if (!b) {
          continue;
        }
        expect(b.tileCount).toBe(tilesPerHost);
        expect(b.attentionCount).toBe(i % 2 === 0 ? 1 : 0);

        const hostTiles = filterTilesByHost(tiles, b.hostId);
        expect(hostTiles).toHaveLength(tilesPerHost);
        for (const t of hostTiles) {
          expect(b.x).toBeLessThanOrEqual(t.x - REX_HOST_CLUSTER_PADDING);
          expect(b.x + b.w).toBeGreaterThanOrEqual(
            t.x + t.w + REX_HOST_CLUSTER_PADDING
          );
          expect(b.y).toBeLessThanOrEqual(t.y - REX_HOST_CLUSTER_PADDING);
          expect(b.y + b.h).toBeGreaterThanOrEqual(
            t.y + t.h + REX_HOST_CLUSTER_PADDING
          );
        }

        if (i + 1 < boxes.length) {
          const next = boxes[i + 1];
          expect(next).toBeDefined();
          if (next) {
            expect(
              rectsIntersect(b.x, b.y, b.w, b.h, next.x, next.y, next.w, next.h)
            ).toBe(false);
            expect(next.x - (b.x + b.w)).toBeGreaterThanOrEqual(
              REX_HOST_CLUSTER_GAP_X
            );
          }
        }
      }

      expect(filterTilesByHost(tiles, "all")).toHaveLength(
        hostCount * tilesPerHost
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "shared Datalog attention_needed unifies local and remote hosts with host-scoped ingest, counterfactual assuming, and per-host unsafe_rex_write",
    {
      remoteHost: pick(["prod-eu-1", "gpu-box", "ci-west-2"]),
      remoteKind: pick(["permission", "auth", "question"]),
    },
    ({ remoteHost, remoteKind }) =>
      Effect.promise(async () => {
        const conductor = await RexWorkspaceConductor.create();
        await conductor.upsertHost({
          active: true,
          api_revision: 31,
          connected: true,
          id: "local",
          label: "local",
          server_arg: "local",
          tier: "tier2-live",
        });
        await conductor.upsertHost({
          active: false,
          api_revision: 31,
          connected: true,
          id: remoteHost,
          label: remoteHost,
          server_arg: `ssh://${remoteHost}`,
          tier: "tier1-documented",
        });

        // Identical raw session/block IDs ("s1", "b1") on BOTH hosts — zero collision
        const localSid = makeFederatedId("local", "s1");
        const localBid = makeFederatedId("local", "b1");
        const remoteSid = makeFederatedId(remoteHost, "s1");
        const remoteBid = makeFederatedId(remoteHost, "b1");

        await conductor.upsertSession({
          host: "local",
          id: localSid,
          label: "local-dev",
        });
        await conductor.upsertSession({
          host: remoteHost,
          id: remoteSid,
          label: "remote-ops",
        });
        await conductor.upsertBlock({
          id: localBid,
          kind: "permission",
          label: "lion-local",
          msg: "Approve local deploy?",
          owner: "lion",
          process: "bun",
          pwd: "/workspace",
          session_id: localSid,
          status: "blocked",
          window_id: "w1",
        });
        await conductor.upsertBlock({
          id: remoteBid,
          kind: "none",
          label: "remote-ssh",
          msg: "",
          owner: "user",
          process: "ssh",
          pwd: "/srv",
          session_id: remoteSid,
          status: "idle",
          window_id: makeFederatedId(remoteHost, "w1"),
        });

        // Host-scoped OSC 7501 event ingestion updates ONLY the remote host's b1
        await conductor.ingestRexEvent(
          {
            block_id: "b1",
            bytes: 64,
            payload: {
              kind: remoteKind,
              msg: "Remote approval needed",
              state: "blocked",
            },
            receivedAt: Date.now(),
            seq: 1,
            session_id: "s1",
            type: "terminal.program_status_changed",
          },
          remoteHost
        );

        const allAttention = await conductor.getAttentionNeeded();
        expect(allAttention).toHaveLength(2);
        expect(
          allAttention.some(
            (a) => a.host_id === "local" && a.block_id === localBid
          )
        ).toBe(true);
        expect(
          allAttention.some(
            (a) => a.host_id === remoteHost && a.block_id === remoteBid
          )
        ).toBe(true);

        const remoteOnly = await conductor.getAttentionNeeded(remoteHost);
        expect(remoteOnly).toHaveLength(1);
        expect(remoteOnly[0]?.block_id).toBe(remoteBid);

        // Counterfactual assuming approval of remote block leaves local alert & base revision unchanged
        const revBefore = conductor.journal.revision;
        const afterSim = await conductor.simulateApprovalFederated(remoteBid);
        expect(afterSim).toHaveLength(1);
        expect(afterSim[0]?.host_id).toBe("local");
        expect(conductor.journal.revision).toBe(revBefore);

        // unsafe_rex_write isolates per-host ownership: local lion/bun allowed, remote user/ssh denied
        const localWrite = await conductor.proposeWrite(
          "p-local",
          localBid,
          "echo ok\r",
          false
        );
        const remoteWrite = await conductor.proposeWrite(
          "p-remote",
          remoteBid,
          "rm -rf /\r",
          false
        );
        expect(localWrite.allowed).toBe(true);
        expect(localWrite.proofValid).toBe(true);
        expect(remoteWrite.allowed).toBe(false);
        expect(remoteWrite.proofValid).toBe(true);
      }),
    { arbitrary: { runs: 18 } }
  );

  it.effect.prop(
    "startRexBridge + createRexCanvasController support live --server <host> switching, per-host block routing, and shared attention_needed",
    {
      remoteTag: pick(["prod-eu-1", "gpu-cluster", "build-arm64"]),
    },
    ({ remoteTag }) =>
      Effect.promise(async () => {
        const localWrites: {
          readonly blockId: string;
          readonly data: string;
          readonly sessionId: string;
        }[] = [];
        const remoteWrites: {
          readonly blockId: string;
          readonly data: string;
          readonly sessionId: string;
        }[] = [];

        const localClient = makeMockRexClient({
          blocks: [
            {
              block_id: "b1",
              kind: "permission",
              label: "lion-local-worker",
              msg: "Local test gate",
              owner: "lion",
              process: "bun",
              status: "blocked",
            },
          ],
          captures: { b1: "LOCAL-VT-FRAME" },
          sessionId: "s1",
          sessionLabel: "local-dev",
          writes: localWrites,
        });

        const remoteClient = makeMockRexClient({
          blocks: [
            {
              block_id: "b1",
              kind: "auth",
              label: "lion-remote-deploy",
              msg: `Remote ${remoteTag} auth gate`,
              owner: "lion",
              process: "lion",
              status: "blocked",
            },
          ],
          captures: { b1: `REMOTE-VT-FRAME-${remoteTag}` },
          sessionId: "s1",
          sessionLabel: "remote-deploy",
          writes: remoteWrites,
        });

        const bridge = await startRexBridge({
          client: localClient,
          clientFactory: (srv) => (srv ? remoteClient : localClient),
          host: "127.0.0.1",
          port: 0,
          seedDemoIfNoServer: false,
          streamEvents: false,
        });

        try {
          const headers = {
            authorization: `Bearer ${bridge.authToken}`,
            "content-type": "application/json",
          };

          // Reject CLI flag injection over POST /rex/host with 400
          const badSwitch = await fetch(`${bridge.url}/rex/host`, {
            body: JSON.stringify({ server: "--autostart=true" }),
            headers,
            method: "POST",
          });
          expect(badSwitch.status).toBe(400);

          // Live switch to remote --server <host> via canvas controller
          const controller = createRexCanvasController({
            bridgeUrl: bridge.url,
            token: bridge.authToken,
          });
          try {
            const switched = await controller.switchHost(`ssh://${remoteTag}`);
            expect(switched.ok).toBe(true);
            expect(switched.activeHostId).toBe(remoteTag);

            // Both local and remote hosts share one Datalog attention_needed state
            const hostsRes = await fetch(`${bridge.url}/rex/hosts`, {
              headers,
            });
            expect(hostsRes.status).toBe(200);
            const hostsBody = (await hostsRes.json()) as {
              readonly activeHostId: string;
              readonly attentionNeeded: readonly { readonly host_id: string }[];
              readonly hosts: readonly RexFederatedHostView[];
            };
            expect(hostsBody.activeHostId).toBe(remoteTag);
            expect(hostsBody.hosts.map((h) => h.id)).toContain("local");
            expect(hostsBody.hosts.map((h) => h.id)).toContain(remoteTag);
            expect(
              hostsBody.attentionNeeded.some((a) => a.host_id === "local")
            ).toBe(true);
            expect(
              hostsBody.attentionNeeded.some((a) => a.host_id === remoteTag)
            ).toBe(true);

            // Per-host routing: writing & capturing remote federated block hits remoteClient with raw IDs ("s1", "b1")
            const remoteSid = makeFederatedId(remoteTag, "s1");
            const remoteBid = makeFederatedId(remoteTag, "b1");
            const fmtRes = await fetch(
              `${bridge.url}/rex/block/${encodeURIComponent(remoteSid)}/${encodeURIComponent(remoteBid)}/format?format=vt`,
              { headers }
            );
            expect(fmtRes.status).toBe(200);
            const fmtBody = (await fmtRes.json()) as {
              readonly host_id: string;
              readonly screen: string;
            };
            expect(fmtBody.host_id).toBe(remoteTag);
            expect(fmtBody.screen).toContain(`REMOTE-VT-FRAME-${remoteTag}`);

            const writeRes = await controller.sendWrite(
              remoteSid,
              remoteBid,
              "echo remote-ok\r",
              false
            );
            expect(writeRes.allowed).toBe(true);
            expect(remoteWrites).toHaveLength(1);
            expect(remoteWrites[0]).toEqual({
              blockId: "b1",
              data: "echo remote-ok\r",
              sessionId: "s1",
            });
            expect(localWrites).toHaveLength(0);

            // Host filter toggles cleanly between remote cluster and unified "all" canvas
            controller.setHostFilter(remoteTag);
            expect(controller.getState().hostFilter).toBe(remoteTag);
            controller.setHostFilter("all");
            expect(controller.getState().hostFilter).toBe("all");

            // Removing remote host falls back activeHostId to local; local cannot be removed
            await controller.removeHost(remoteTag);
            expect(controller.getState().activeHostId).toBe("local");
            const rmLocal = await fetch(`${bridge.url}/rex/hosts/remove`, {
              body: JSON.stringify({ host_id: "local" }),
              headers,
              method: "POST",
            });
            expect(rmLocal.status).toBe(400);
          } finally {
            controller.dispose();
          }
        } finally {
          await bridge.close();
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "offline canvas controller supports multi-host switching, invalid --server error reporting, and <=16 host ceiling",
    {
      remoteName: pick(["staging-eu", "ssh://gpu-a100", "unix:///tmp/r2.sock"]),
    },
    ({ remoteName }) =>
      Effect.promise(async () => {
        const controller = createRexCanvasController({
          bridgeUrl: null,
          token: null,
        });
        try {
          const init = controller.getState();
          expect(init.activeHostId).toBe("local");
          expect(init.hosts.length).toBeGreaterThanOrEqual(2);
          expect(init.attentionNeeded.length).toBeGreaterThanOrEqual(2);

          const bad = await controller.switchHost("--inject");
          expect(bad.ok).toBe(false);
          expect(controller.getState().hostSwitchError).toContain(
            "Invalid --server"
          );

          const ok = await controller.switchHost(remoteName);
          expect(ok.ok).toBe(true);
          expect(controller.getState().activeHostId).toBe(
            normalizeRexHostId(remoteName)
          );
          expect(controller.getState().hostSwitchError).toBeNull();

          // Fill up to 16 hosts and confirm the 17th is refused fail-closed
          let n = 1;
          while (controller.getState().hosts.length < REX_MAX_FEDERATED_HOSTS) {
            const added = await controller.switchHost(`node-${n}`);
            expect(added.ok).toBe(true);
            n += 1;
          }
          const overflow = await controller.switchHost("overflow-host-17");
          expect(overflow.ok).toBe(false);
          expect(controller.getState().hosts.length).toBe(
            REX_MAX_FEDERATED_HOSTS
          );
        } finally {
          controller.dispose();
        }
      }),
    { arbitrary: { runs: 9 } }
  );

  it("evaluates packages/rex/federation-tla.lion.json with all 6 Lion formal proofs and TLA+ checks passing", () => {
    const tlaPath = join(REX_ROOT, "federation-tla.lion.json");
    const program = JSON.parse(readFileSync(tlaPath, "utf8")) as unknown;
    const checks = Effect.runSync(run(program, stdlib)) as readonly {
      readonly holds: boolean;
      readonly kind: string;
      readonly name: string;
      readonly valid: boolean;
    }[];
    expect(checks).toHaveLength(6);
    for (const check of checks) {
      expect(check.holds).toBe(true);
      expect(check.valid).toBe(true);
    }
  });
});
