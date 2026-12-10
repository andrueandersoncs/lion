/**
 * Multi-host Rex federation registry coordinating local and remote --server <host> RexClients, per-host event streams, collision-free federated session/block routing, per-host cluster tile placement, and shared Datalog attention_needed synchronization.
 */

import {
  createRexClient,
  defaultRexSocketPath,
  type RexClient,
  verifyRexSocketOwnership,
} from "./client.ts";
import type {
  RexCanvasTileFact,
  RexWorkspaceConductor,
  RexWorkspaceSnapshot,
} from "./conductor.ts";
import { type RexEventSubscription, streamRexEvents } from "./events.ts";
import {
  canRegisterFederatedHost,
  hostClusterOriginX,
  hostClusterOriginY,
  isValidRexServerTarget,
  makeFederatedId,
  normalizeRexHostId,
  parseServerFlagList,
  REX_HOST_TILE_HEIGHT,
  REX_HOST_TILE_WIDTH,
  REX_LOCAL_HOST_ID,
  type RexFederatedHostView,
  splitFederatedId,
} from "./federation-kernel.ts";
import {
  chooseRexAttachmentTier,
  REX_SUPPORTED_MAX_API_REV,
  REX_SUPPORTED_MIN_API_REV,
} from "./protocol-kernel.ts";
import type { RexDataEndpoint } from "./pty-stream-transport.ts";

export interface RexHostRecord {
  apiRevision: number | null;
  readonly client: RexClient;
  connected: boolean;
  error: string | undefined;
  eventSub: RexEventSubscription | null;
  readonly id: string;
  label: string;
  readonly serverArg: string;
  sessionsCount: number;
  tier: "tier1-documented" | "tier2-live";
}

export interface RexResolvedBlockTarget {
  readonly client: RexClient;
  readonly connected: boolean;
  readonly hostId: string;
  readonly rawBlockId: string;
  readonly rawSessionId: string;
  readonly tier: "tier1-documented" | "tier2-live";
}

export interface RexFederationRegistryOptions {
  readonly activeServer?: string;
  readonly cacheMirror: (key: string, text: string) => string;
  readonly client?: RexClient;
  readonly clientFactory?: (server?: string) => RexClient;
  readonly conductor: RexWorkspaceConductor;
  readonly dataEndpoint?: RexDataEndpoint;
  readonly onEvent?: () => void;
  readonly seedDemoIfNoServer?: boolean;
  readonly servers?: readonly string[];
  readonly streamEvents?: boolean;
}

export interface RexFederationSyncSummary {
  readonly activeHostId: string;
  readonly apiRevision: number | null;
  readonly connected: boolean;
  readonly hosts: readonly RexFederatedHostView[];
  readonly tier: "tier1-documented" | "tier2-live";
}

export interface RexHostSwitchResult {
  readonly activeHostId: string;
  readonly error?: string;
  readonly host?: RexFederatedHostView;
  readonly hosts: readonly RexFederatedHostView[];
  readonly ok: boolean;
}

export interface RexFederationRegistry {
  readonly dispose: () => void;
  readonly getActiveHostId: () => string;
  readonly getHostViews: (
    state: RexWorkspaceSnapshot
  ) => readonly RexFederatedHostView[];
  readonly registerAndSwitchHost: (
    serverArg: string,
    label?: string
  ) => Promise<RexHostSwitchResult>;
  readonly removeHost: (hostId: string) => Promise<RexHostSwitchResult>;
  readonly resolveBlockTarget: (
    sessionId: string,
    blockId: string
  ) => RexResolvedBlockTarget;
  readonly syncAllHosts: () => Promise<RexFederationSyncSummary>;
}

const resolveHostEndpointReady = (
  hostId: string,
  endpoint: RexDataEndpoint | undefined
): boolean => {
  if (hostId !== REX_LOCAL_HOST_ID) {
    return false;
  }
  if (
    endpoint !== undefined &&
    endpoint.port !== undefined &&
    endpoint.port > 0
  ) {
    return true;
  }
  if (
    endpoint !== undefined &&
    endpoint.socketPath !== undefined &&
    endpoint.socketPath.length > 0
  ) {
    return verifyRexSocketOwnership(endpoint.socketPath);
  }
  return verifyRexSocketOwnership(defaultRexSocketPath());
};

/** Seeds an offline multi-host federated demo workspace with local and remote (prod-eu-1) clusters sharing one Datalog attention_needed canvas. */
export const seedFederatedDemoWorkspace = async (
  conductor: RexWorkspaceConductor,
  cacheMirror: (key: string, text: string) => string
): Promise<void> => {
  await conductor.upsertHost({
    active: true,
    api_revision: 0,
    connected: false,
    id: REX_LOCAL_HOST_ID,
    label: "local",
    server_arg: "local",
    tier: "tier1-documented",
  });
  await conductor.upsertHost({
    active: false,
    api_revision: 0,
    connected: false,
    id: "prod-eu-1",
    label: "prod-eu-1",
    server_arg: "ssh://prod-eu-1",
    tier: "tier1-documented",
  });
  await conductor.upsertSession({
    host: REX_LOCAL_HOST_ID,
    id: "session:lion-demo",
    label: "lion-workspace",
  });
  await conductor.upsertWindow({
    active: true,
    id: "window:main",
    label: "workspace",
    session_id: "session:lion-demo",
  });
  await conductor.upsertBlock({
    id: "block:lion-agent-1",
    kind: "none",
    label: "lion-agent-worker",
    msg: "Running property-based verification suite",
    owner: "lion",
    process: "bun",
    pwd: "~/lion",
    session_id: "session:lion-demo",
    status: "working",
    window_id: "window:main",
  });
  await conductor.upsertBlock({
    id: "block:lion-subagent-2",
    kind: "permission",
    label: "lion-subagent-verify",
    msg: "Approve deploying verified migration spec?",
    owner: "lion",
    process: "lion",
    pwd: "~/lion/specs",
    session_id: "session:lion-demo",
    status: "blocked",
    window_id: "window:main",
  });
  await conductor.upsertBlock({
    id: "block:user-ops-ssh",
    kind: "none",
    label: "prod-ssh",
    msg: "",
    owner: "user",
    process: "ssh",
    pwd: "~",
    session_id: "session:lion-demo",
    status: "idle",
    window_id: "window:main",
  });
  await conductor.upsertCanvasTile({
    block_id: "block:lion-agent-1",
    group_id: REX_LOCAL_HOST_ID,
    h: 220,
    id: "tile:block:lion-agent-1",
    session_id: "session:lion-demo",
    tile_kind: "rex-terminal",
    title: "lion-agent-worker (bun)",
    w: 340,
    x: 48,
    y: 96,
  });
  await conductor.upsertCanvasTile({
    block_id: "block:lion-subagent-2",
    group_id: REX_LOCAL_HOST_ID,
    h: 220,
    id: "tile:block:lion-subagent-2",
    session_id: "session:lion-demo",
    tile_kind: "rex-terminal",
    title: "lion-subagent-verify (blocked)",
    w: 340,
    x: 424,
    y: 96,
  });
  await conductor.upsertCanvasTile({
    block_id: "block:user-ops-ssh",
    group_id: REX_LOCAL_HOST_ID,
    h: 210,
    id: "tile:block:user-ops-ssh",
    session_id: "session:lion-demo",
    tile_kind: "rex-terminal",
    title: "prod-ssh (protected user pane)",
    w: 340,
    x: 48,
    y: 352,
  });
  await conductor.upsertCanvasTile({
    block_id: "",
    group_id: REX_LOCAL_HOST_ID,
    h: 180,
    id: "tile:lion-proof:conductor",
    session_id: "session:lion-demo",
    tile_kind: "lion-node",
    title: "Lion Conductor Invariants (proof/valid? = true)",
    w: 340,
    x: 424,
    y: 352,
  });
  await conductor.upsertSession({
    host: "prod-eu-1",
    id: "prod-eu-1::session:gpu-deploy",
    label: "gpu-deploy",
  });
  await conductor.upsertWindow({
    active: true,
    id: "prod-eu-1::window:deploy",
    label: "deploy",
    session_id: "prod-eu-1::session:gpu-deploy",
  });
  await conductor.upsertBlock({
    id: "prod-eu-1::block:canary-runner",
    kind: "none",
    label: "canary-runner",
    msg: "Streaming remote metrics",
    owner: "lion",
    process: "bun",
    pwd: "/srv/app",
    session_id: "prod-eu-1::session:gpu-deploy",
    status: "working",
    window_id: "prod-eu-1::window:deploy",
  });
  await conductor.upsertBlock({
    id: "prod-eu-1::block:deploy-gate",
    kind: "auth",
    label: "deploy-gate",
    msg: "prod-eu-1: confirm canary promotion?",
    owner: "lion",
    process: "lion",
    pwd: "/srv/app",
    session_id: "prod-eu-1::session:gpu-deploy",
    status: "blocked",
    window_id: "prod-eu-1::window:deploy",
  });
  await conductor.upsertCanvasTile({
    block_id: "prod-eu-1::block:canary-runner",
    group_id: "prod-eu-1",
    h: 220,
    id: "tile:prod-eu-1::block:canary-runner",
    session_id: "prod-eu-1::session:gpu-deploy",
    tile_kind: "rex-terminal",
    title: "canary-runner (remote bun)",
    w: 340,
    x: 892,
    y: 96,
  });
  await conductor.upsertCanvasTile({
    block_id: "prod-eu-1::block:deploy-gate",
    group_id: "prod-eu-1",
    h: 220,
    id: "tile:prod-eu-1::block:deploy-gate",
    session_id: "prod-eu-1::session:gpu-deploy",
    tile_kind: "rex-terminal",
    title: "deploy-gate (blocked:auth)",
    w: 340,
    x: 1268,
    y: 96,
  });
  await conductor.upsertCanvasEdge({
    from_tile: "tile:block:lion-subagent-2",
    id: "edge:subagent-proof",
    label: "OSC 7501 blocked/permission",
    to_tile: "tile:lion-proof:conductor",
  });
  await conductor.upsertCanvasEdge({
    from_tile: "tile:block:user-ops-ssh",
    id: "edge:ssh-guard",
    label: "unsafe_rex_write guarded",
    to_tile: "tile:lion-proof:conductor",
  });
  await conductor.upsertCanvasEdge({
    from_tile: "tile:prod-eu-1::block:deploy-gate",
    id: "edge:remote-attention",
    label: "federated attention_needed (prod-eu-1)",
    to_tile: "tile:lion-proof:conductor",
  });
  cacheMirror(
    "session:lion-demo/block:lion-agent-1",
    "\u001b[38;2;56;189;248m$\u001b[0m bun run test --filter=@lionlang/rex\r\n\u001b[38;2;52;211;153m✓\u001b[0m federation-kernel.test.ts \u001b[2m(6 theorems)\u001b[0m\r\n\u001b[38;2;147;197;253m●\u001b[0m Local Rex host active"
  );
  cacheMirror(
    "session:lion-demo/block:lion-subagent-2",
    "\u001b[38;2;251;191;36m[OSC 7501]\u001b[0m \u001b[1mstate=blocked:kind=permission\u001b[0m\r\nWaiting for human approval: \u001b[38;2;196;181;253mApprove deploying verified migration spec?\u001b[0m"
  );
  cacheMirror(
    "session:lion-demo/block:user-ops-ssh",
    "\u001b[38;2;248;113;113mops@prod-eu-1\u001b[0m:\u001b[38;2;96;165;250m~\u001b[0m$ uptime\r\n 11:55:01 up 42 days, load avg: \u001b[38;2;52;211;153m0.14\u001b[0m, 0.18, 0.12"
  );
  cacheMirror(
    "prod-eu-1::session:gpu-deploy/prod-eu-1::block:canary-runner",
    "\u001b[38;2;52;211;153m[ssh://prod-eu-1]\u001b[0m canary rollout 99.98% ok\r\n\u001b[2mfederated via --server ssh://prod-eu-1\u001b[0m"
  );
  cacheMirror(
    "prod-eu-1::session:gpu-deploy/prod-eu-1::block:deploy-gate",
    "\u001b[38;2;251;191;36m[OSC 7501 · prod-eu-1]\u001b[0m \u001b[1mstate=blocked:kind=auth\u001b[0m\r\nprod-eu-1: confirm canary promotion?"
  );
  return;
};

const syncWindowBlocksForHost = async (
  conductor: RexWorkspaceConductor,
  hostId: string,
  hostIndex: number,
  scopedSid: string,
  sessionLabel: string,
  w: {
    readonly blocks?: readonly {
      readonly block_id?: string;
      readonly id?: string;
      readonly kind?: string;
      readonly label?: string;
      readonly msg?: string;
      readonly owner?: "lion" | "user";
      readonly process?: string;
      readonly pwd?: string;
      readonly status?: string;
    }[];
    readonly label?: string;
    readonly layers?: readonly {
      readonly blocks?: readonly {
        readonly block_id?: string;
        readonly id?: string;
        readonly kind?: string;
        readonly label?: string;
        readonly msg?: string;
        readonly owner?: "lion" | "user";
        readonly process?: string;
        readonly pwd?: string;
        readonly status?: string;
      }[];
    }[];
    readonly window_id?: string;
  },
  activeWindowId: string | undefined,
  startIndex: number
): Promise<number> => {
  const rawWid = w.window_id ?? `${scopedSid}:w0`;
  const scopedWid = makeFederatedId(hostId, rawWid);
  await conductor.upsertWindow({
    active: rawWid === activeWindowId,
    id: scopedWid,
    label: w.label ?? "tab",
    session_id: scopedSid,
  });
  const layerBlocks = (w.layers ?? []).flatMap((l) => l.blocks ?? []);
  const allBlocks = layerBlocks.length > 0 ? layerBlocks : (w.blocks ?? []);
  let tileIndex = startIndex;
  for (const b of allBlocks) {
    const rawBid = b.block_id ?? b.id;
    if (!rawBid) {
      continue;
    }
    const scopedBid = makeFederatedId(hostId, rawBid);
    const label = b.label ?? rawBid.slice(-8);
    const owner = b.owner ?? (label.startsWith("lion-") ? "lion" : "user");
    await conductor.upsertBlock({
      id: scopedBid,
      kind: b.kind ?? "none",
      label,
      msg: b.msg ?? "",
      owner,
      process: b.process ?? "shell",
      pwd: b.pwd ?? "",
      session_id: scopedSid,
      status: b.status ?? "idle",
      window_id: scopedWid,
    });
    const existingState = await conductor.getCanvasState();
    const tileId = `tile:${scopedBid}`;
    if (!existingState.tiles.some((t: RexCanvasTileFact) => t.id === tileId)) {
      await conductor.upsertCanvasTile({
        block_id: scopedBid,
        group_id: hostId,
        h: REX_HOST_TILE_HEIGHT,
        id: tileId,
        session_id: scopedSid,
        tile_kind: "rex-terminal",
        title: `${sessionLabel} / ${label}`,
        w: REX_HOST_TILE_WIDTH,
        x: hostClusterOriginX(hostIndex, tileIndex, REX_HOST_TILE_WIDTH),
        y: hostClusterOriginY(tileIndex, REX_HOST_TILE_HEIGHT),
      });
    }
    tileIndex += 1;
  }
  return tileIndex;
};

/** Creates a multi-host Rex federation registry managing local and remote --server <host> RexClients, per-host cluster sync, and shared Datalog attention_needed state. */
export const createRexFederationRegistry = (
  options: RexFederationRegistryOptions
): RexFederationRegistry => {
  const conductor = options.conductor;
  const hostsMap = new Map<string, RexHostRecord>();
  let activeHostId = REX_LOCAL_HOST_ID;
  const makeClientForServer = (serverArg: string) => {
    const normId = normalizeRexHostId(serverArg);
    if (normId === REX_LOCAL_HOST_ID && options.client) {
      return options.client as RexClient;
    }
    if (options.clientFactory) {
      return options.clientFactory(
        normId === REX_LOCAL_HOST_ID ? undefined : serverArg
      );
    }
    return createRexClient({
      autostart: false,
      ...(normId === REX_LOCAL_HOST_ID ? {} : { server: serverArg }),
    });
  };
  const ensureHostEntry = (
    rawServer: string,
    customLabel: string | undefined
  ) => {
    const normId = normalizeRexHostId(rawServer);
    const existing = hostsMap.get(normId);
    if (existing) {
      if (customLabel && customLabel.length > 0) {
        existing.label = customLabel;
      }
      return existing;
    }
    const serverArg =
      normId === REX_LOCAL_HOST_ID ? REX_LOCAL_HOST_ID : rawServer.trim();
    const client = makeClientForServer(serverArg);
    const record = {
      apiRevision: null,
      client,
      connected: false,
      error: undefined,
      eventSub: null,
      id: normId,
      label: customLabel ?? normId,
      serverArg,
      sessionsCount: 0,
      tier: "tier1-documented",
    } as RexHostRecord;
    if (options.streamEvents) {
      record.eventSub = streamRexEvents(
        {
          allSessions: true,
          binary: client.binary,
          ...(normId === REX_LOCAL_HOST_ID ? {} : { server: serverArg }),
        },
        (ev) =>
          conductor
            .ingestRexEvent(ev, normId)
            .then(() => {
              if (options.onEvent) {
                options.onEvent();
              }
            })
            .catch(() => undefined)
      );
    }
    hostsMap.set(normId, record);
    return record;
  };
  const buildHostViews = (state: RexWorkspaceSnapshot) => {
    const views = [] as RexFederatedHostView[];
    for (const rec of hostsMap.values()) {
      const attnCount = state.attentionNeeded.filter(
        (a) => a.host_id === rec.id
      ).length;
      const tileCount = state.tiles.filter(
        (t) => splitFederatedId(t.session_id).hostId === rec.id
      ).length;
      views.push({
        active: rec.id === activeHostId,
        apiRevision: rec.apiRevision,
        attentionCount: attnCount,
        connected: rec.connected,
        id: rec.id,
        label: rec.label,
        serverArg: rec.serverArg,
        sessionsCount: rec.sessionsCount,
        tier: rec.tier,
        tileCount,
        ...(rec.error ? { error: rec.error } : {}),
      });
    }
    return views;
  };
  const syncSingleHostRecord = async (
    rec: RexHostRecord,
    hostIndex: number
  ) => {
    const ver = await rec.client.version();
    rec.apiRevision = ver.apiRevision;
    const sockOk = resolveHostEndpointReady(rec.id, options.dataEndpoint);
    try {
      const listed = (await rec.client.listSessions()) as {
        readonly sessions?: readonly {
          readonly id?: string;
          readonly label?: string;
          readonly session_id?: string;
        }[];
      };
      const sessions = listed?.sessions ?? [];
      rec.connected = true;
      rec.error = undefined;
      rec.sessionsCount = sessions.length;
      const tier = chooseRexAttachmentTier(
        ver.apiRevision ?? 0,
        sockOk,
        REX_SUPPORTED_MIN_API_REV,
        REX_SUPPORTED_MAX_API_REV
      );
      rec.tier = tier === "tier2-live" ? "tier2-live" : "tier1-documented";
      let tileIndex = 0;
      for (const s of sessions) {
        const rawSid = s.session_id ?? s.id;
        if (!rawSid) {
          continue;
        }
        const scopedSid = makeFederatedId(rec.id, rawSid);
        await conductor.upsertSession({
          host: rec.id,
          id: scopedSid,
          label: s.label ?? rawSid,
        });
        try {
          const inspected = (await rec.client.inspectSession(rawSid)) as {
            readonly active_window_id?: string;
            readonly windows?: readonly {
              readonly blocks?: readonly {
                readonly block_id?: string;
                readonly id?: string;
                readonly kind?: string;
                readonly label?: string;
                readonly msg?: string;
                readonly owner?: "lion" | "user";
                readonly process?: string;
                readonly pwd?: string;
                readonly status?: string;
              }[];
              readonly label?: string;
              readonly layers?: readonly {
                readonly blocks?: readonly {
                  readonly block_id?: string;
                  readonly id?: string;
                  readonly kind?: string;
                  readonly label?: string;
                  readonly msg?: string;
                  readonly owner?: "lion" | "user";
                  readonly process?: string;
                  readonly pwd?: string;
                  readonly status?: string;
                }[];
              }[];
              readonly window_id?: string;
            }[];
          };
          for (const w of inspected.windows ?? []) {
            tileIndex = await syncWindowBlocksForHost(
              conductor,
              rec.id,
              hostIndex,
              scopedSid,
              s.label ?? rawSid,
              w,
              inspected.active_window_id,
              tileIndex
            );
          }
        } catch (_err) {}
      }
    } catch (err) {
      rec.connected = false;
      rec.tier = "tier1-documented";
      rec.sessionsCount = 0;
      rec.error = err instanceof Error ? err.message : String(err);
    }
    await conductor.upsertHost({
      active: rec.id === activeHostId,
      api_revision: rec.apiRevision ?? 0,
      connected: rec.connected,
      id: rec.id,
      label: rec.label,
      server_arg: rec.serverArg,
      tier: rec.tier,
    });
  };
  ensureHostEntry(REX_LOCAL_HOST_ID, REX_LOCAL_HOST_ID);
  for (const srv of options.servers ?? []) {
    for (const parsed of parseServerFlagList(srv)) {
      if (
        canRegisterFederatedHost(
          hostsMap.size,
          hostsMap.has(normalizeRexHostId(parsed))
        )
      ) {
        ensureHostEntry(parsed, undefined);
      }
    }
  }
  if (options.activeServer && isValidRexServerTarget(options.activeServer)) {
    const activeTarget = options.activeServer as string;
    const normActive = normalizeRexHostId(activeTarget);
    if (canRegisterFederatedHost(hostsMap.size, hostsMap.has(normActive))) {
      ensureHostEntry(activeTarget, undefined);
      activeHostId = normActive;
    }
  }
  const syncAllHosts = async () => {
    let hostIndex = 0;
    let totalSessions = 0;
    for (const rec of hostsMap.values()) {
      await syncSingleHostRecord(rec, hostIndex);
      totalSessions += rec.sessionsCount;
      hostIndex += 1;
    }
    if (totalSessions === 0 && options.seedDemoIfNoServer) {
      ensureHostEntry("ssh://prod-eu-1", "prod-eu-1");
      await seedFederatedDemoWorkspace(conductor, options.cacheMirror);
    }
    const activeRec =
      hostsMap.get(activeHostId) ??
      (hostsMap.get(REX_LOCAL_HOST_ID) as RexHostRecord);
    const state = await conductor.getCanvasState();
    return {
      activeHostId,
      apiRevision: activeRec.apiRevision,
      connected: activeRec.connected,
      hosts: buildHostViews(state),
      tier: activeRec.tier,
    };
  };
  return {
    dispose: () => {
      for (const rec of hostsMap.values()) {
        if (rec.eventSub) {
          rec.eventSub.stop();
        }
        rec.eventSub = null;
      }
    },
    getActiveHostId: () => activeHostId,
    getHostViews: buildHostViews,
    registerAndSwitchHost: async (
      serverArg: string,
      label: string | undefined
    ) => {
      const trimmed = serverArg.trim();
      if (!isValidRexServerTarget(trimmed)) {
        const st = await conductor.getCanvasState();
        return {
          activeHostId,
          error: `Invalid --server target: ${serverArg}`,
          hosts: buildHostViews(st),
          ok: false,
        };
      }
      const normId = normalizeRexHostId(trimmed);
      const already = hostsMap.has(normId);
      if (!canRegisterFederatedHost(hostsMap.size, already)) {
        const st = await conductor.getCanvasState();
        return {
          activeHostId,
          error: "Maximum federated host limit (16) reached",
          hosts: buildHostViews(st),
          ok: false,
        };
      }
      const rec = ensureHostEntry(trimmed, label);
      activeHostId = rec.id;
      await conductor.setActiveHost(activeHostId);
      const hostIdx = Array.from(hostsMap.keys()).indexOf(activeHostId);
      await syncSingleHostRecord(rec, hostIdx >= 0 ? hostIdx : 0);
      const state = await conductor.getCanvasState();
      const views = buildHostViews(state);
      const hostView = views.find((v) => v.id === activeHostId);
      return {
        activeHostId,
        hosts: views,
        ok: true,
        ...(hostView ? { host: hostView } : {}),
      };
    },
    removeHost: async (hostId: string) => {
      if (hostId === REX_LOCAL_HOST_ID) {
        const st = await conductor.getCanvasState();
        return {
          activeHostId,
          error: "Cannot remove local Rex host",
          hosts: buildHostViews(st),
          ok: false,
        };
      }
      const existing = hostsMap.get(hostId);
      if (existing) {
        if (existing.eventSub) {
          existing.eventSub.stop();
        }
        hostsMap.delete(hostId);
      }
      if (activeHostId === hostId) {
        activeHostId = REX_LOCAL_HOST_ID;
        await conductor.setActiveHost(REX_LOCAL_HOST_ID);
      }
      const state = await conductor.getCanvasState();
      return { activeHostId, hosts: buildHostViews(state), ok: true };
    },
    resolveBlockTarget: (sessionId: string, blockId: string) => {
      const sParts = splitFederatedId(sessionId);
      const bParts = splitFederatedId(blockId);
      const hostId =
        bParts.hostId === REX_LOCAL_HOST_ID ? sParts.hostId : bParts.hostId;
      const rec =
        hostsMap.get(hostId) ??
        hostsMap.get(activeHostId) ??
        (hostsMap.get(REX_LOCAL_HOST_ID) as RexHostRecord);
      return {
        client: rec.client,
        connected: rec.connected,
        hostId: rec.id,
        rawBlockId: bParts.rawId,
        rawSessionId: sParts.rawId,
        tier: rec.tier,
      };
    },
    syncAllHosts,
  };
};
