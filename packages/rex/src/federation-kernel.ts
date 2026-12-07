// Generated from specs/rex/federation-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified multi-host Rex federation kernel: fail-closed --server <host> validation, bounded <=16 host registration, collision-free host-scoped session/block IDs, non-overlapping per-host cluster geometry, host filtering, and cluster bounding-box synthesis for <lion-rex-canvas>.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidRexServerTarget rejects CLI flag injection, shell metacharacters, whitespace, and empty strings while accepting valid host specs (proved: true, proof/valid?: true)
 * - [prove] normalizeRexHostId maps local aliases to local and normalizes remote scheme URIs deterministically (proved: true, proof/valid?: true)
 * - [prove] makeFederatedId and splitFederatedId preserve local IDs and round-trip remote IDs without cross-host collisions (proved: true, proof/valid?: true)
 * - [prove] canRegisterFederatedHost enforces the <=16 host ceiling while allowing idempotent updates (proved: true, proof/valid?: true)
 * - [prove] hostClusterOriginX guarantees strict horizontal non-overlap with >=72px gap between adjacent host clusters (proved: true, proof/valid?: true)
 * - [prove] formatServerCliFlag omits --server for local targets and emits verified --server pair for remote hosts (proved: true, proof/valid?: true)
 */

export interface RexFederatedHostView {
  readonly active: boolean;
  readonly apiRevision: number | null;
  readonly attentionCount: number;
  readonly connected: boolean;
  readonly error?: string;
  readonly id: string;
  readonly label: string;
  readonly serverArg: string;
  readonly sessionsCount: number;
  readonly tier: "tier1-documented" | "tier2-live";
  readonly tileCount: number;
}

export interface RexHostClusterBox {
  readonly accentColor: string;
  readonly active: boolean;
  readonly attentionCount: number;
  readonly connected: boolean;
  readonly h: number;
  readonly hostId: string;
  readonly label: string;
  readonly serverArg: string;
  readonly tileCount: number;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface RexFederatedIdParts {
  readonly hostId: string;
  readonly rawId: string;
}

export interface RexClusterTileInput {
  readonly h: number;
  readonly host_id?: string;
  readonly id: string;
  readonly session_id: string;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface RexClusterAttentionInput {
  readonly host_id?: string;
  readonly session_id: string;
}

/** Maximum number of concurrent federated Rex servers registered on one canvas. */
export const REX_MAX_FEDERATED_HOSTS: number = 16;

/** Maximum allowed character length for a --server <host> target specification. */
export const REX_MAX_SERVER_TARGET_LEN: number = 256;

/** Canonical host identifier for the local Rex server. */
export const REX_LOCAL_HOST_ID: string = "local";

/** Delimiter separating hostId from raw Rex session/block IDs for remote federated hosts. */
export const REX_HOST_ID_DELIMITER: string = "::";

/** Visual padding in world pixels around each per-host cluster container. */
export const REX_HOST_CLUSTER_PADDING: number = 28;

/** Header height in world pixels reserved above each host cluster's tiles. */
export const REX_HOST_CLUSTER_HEADER_HEIGHT: number = 38;

/** Guaranteed horizontal gap in world pixels between adjacent host cluster boxes. */
export const REX_HOST_CLUSTER_GAP_X: number = 72;

/** Horizontal world-space stride between host cluster columns (2x340 + 36 + 2x28 + 72 = 844). */
export const REX_HOST_CLUSTER_STRIDE_X: number = 844;

/** Default tile width in world pixels for synced Rex terminal panes. */
export const REX_HOST_TILE_WIDTH: number = 340;

/** Default tile height in world pixels for synced Rex terminal panes. */
export const REX_HOST_TILE_HEIGHT: number = 220;

/** Gap in world pixels between tiles inside a per-host cluster grid. */
export const REX_HOST_TILE_GAP: number = 36;

/** Fail-closed validation for --server <host> targets: rejects empty/oversized strings, leading '-' CLI flag injection, whitespace, control characters, and shell metacharacters. */
export const isValidRexServerTarget = (target: string): boolean => {
  const trimmed = (target).trim();
  const len = (trimmed).length;
  return (trimmed === target) && (len >= 1) && (len <= 256) && !((trimmed).startsWith("-")) && !((trimmed).includes(" ")) && !((trimmed).includes("\t")) && !((trimmed).includes("\n")) && !((trimmed).includes("\r")) && !((trimmed).includes(";")) && !((trimmed).includes("|")) && !((trimmed).includes("&")) && !((trimmed).includes("`")) && !((trimmed).includes("$")) && !((trimmed).includes("(")) && !((trimmed).includes(")")) && !((trimmed).includes("<")) && !((trimmed).includes(">")) && !((trimmed).includes("\"")) && !((trimmed).includes("'")) && !((trimmed).includes("\\")) && !((trimmed).includes("\u0000"));
};

/** Normalizes a --server <host> argument into a canonical host identifier ('local' for local targets, or scheme-stripped lowercase identifier capped at 48 chars). */
export const normalizeRexHostId = (serverArg: string): string => {
  const raw = ((serverArg).trim()).toLowerCase();
  if ((raw === "") || (raw === "local") || (raw === "localhost") || (raw === "127.0.0.1") || (raw === "::1")) {
    return "local";
  }
  const noScheme = (raw).startsWith("ssh://") ? (raw).slice(6, (raw).length) : ((raw).startsWith("unix://") ? (raw).slice(7, (raw).length) : ((raw).startsWith("tcp://") ? (raw).slice(6, (raw).length) : ((raw).startsWith("https://") ? (raw).slice(8, (raw).length) : ((raw).startsWith("http://") ? (raw).slice(7, (raw).length) : raw))));
  const s1 = (noScheme).replaceAll("/", "-");
  const s2 = (s1).replaceAll(":", "-");
  const s3 = (s2).replaceAll("@", "-");
  const s4 = (s3).replaceAll(" ", "-");
  const trimmedLead = (s4).startsWith("-") ? (s4).slice(1, (s4).length) : s4;
  const capped = (trimmedLead).length > 48 ? (trimmedLead).slice(0, 48) : trimmedLead;
  if (capped === "") {
    return "remote";
  }
  return capped;
};

/** Scopes a Rex session or block ID with its host identifier ('<hostId>::<rawId>' for remote hosts; unchanged for 'local' or already-scoped IDs). */
export const makeFederatedId = (hostId: string, rawId: string): string => {
  const prefix = `${hostId}${"::"}`;
  if ((rawId === "") || (hostId === "") || (hostId === "local")) {
    return rawId;
  }
  if ((rawId).startsWith(prefix)) {
    return rawId;
  }
  return `${prefix}${rawId}`;
};

/** Splits a federated session or block ID into { hostId, rawId } ('local' when unprefixed). */
export const splitFederatedId = (scopedId: string): RexFederatedIdParts => {
  const idx = (scopedId).indexOf("::");
  if (idx > 0) {
    return { "hostId": (scopedId).slice(0, idx), "rawId": (scopedId).slice((idx + 2), (scopedId).length) };
  }
  return { "hostId": "local", "rawId": scopedId };
};

/** Returns true iff a host may be registered (either already registered for idempotent refresh or strictly below the 16-host federation ceiling). */
export const canRegisterFederatedHost = (currentCount: number, alreadyRegistered: boolean): boolean =>
  alreadyRegistered || ((currentCount >= 0) && (currentCount < 16));

/** Computes deterministic, horizontally disjoint world X coordinates for tile placement inside hostIndex's 2-column cluster. */
export const hostClusterOriginX = (hostIndex: number, tileIndex: number, tileWidth: number): number => {
  const col = tileIndex % 2;
  return 48 + ((hostIndex * 844) + (col * (tileWidth + 36)));
};

/** Computes deterministic world Y coordinates for tile placement inside a host cluster's 2-column grid. */
export const hostClusterOriginY = (tileIndex: number, tileHeight: number): number => {
  const row = Math.floor((tileIndex / 2));
  return 96 + (row * (tileHeight + 36));
};

/** Formats the verified Rex CLI global --server flag pair for a host target (empty array for local host). */
export const formatServerCliFlag = (serverArg: string): readonly string[] => {
  const norm = normalizeRexHostId(serverArg);
  if (norm === "local") {
    return [];
  }
  return ["--server", (serverArg).trim()];
};

/** Maps a host identifier to a deterministic high-contrast accent color for per-host cluster frames and badges. */
export const pickHostAccentColor = (hostId: string): string => {
  if (hostId === "local") {
    return "#38bdf8";
  }
  const bucket = (hostId).length % 5;
  if (bucket === 0) {
    return "#34d399";
  }
  if (bucket === 1) {
    return "#a78bfa";
  }
  if (bucket === 2) {
    return "#fbbf24";
  }
  if (bucket === 3) {
    return "#f472b6";
  }
  return "#2dd4bf";
};

/** Resolves the canonical hostId for a canvas tile using its explicit host_id or federated session_id prefix. */
export const resolveTileHostId = (tile: { readonly host_id?: string; readonly session_id: string }): string =>
  ((typeof tile.host_id) === "string") && (((tile.host_id as string)).length > 0) ? (tile.host_id as string) : (splitFederatedId(tile.session_id)).hostId;

/** Parses a comma-separated --server target list into deduplicated, validated server targets. */
export const parseServerFlagList = (rawServer: string | undefined): readonly string[] => {
  if (((typeof rawServer) !== "string") || ((rawServer.trim()).length === 0)) {
    return [];
  }
  const out = [] as string[];
  const seen = new Set<string>();
  for (const part of rawServer.split(",")) {
    {
      const trimmed = part.trim();
      if (isValidRexServerTarget(trimmed) && !(seen.has(trimmed))) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
};

/** Filters canvas tiles by hostFilter ('all' or empty string returns every federated host's tiles). */
export const filterTilesByHost = (tiles: readonly RexClusterTileInput[], hostFilter: string): readonly RexClusterTileInput[] =>
  (hostFilter === "") || (hostFilter === "all") ? tiles : tiles.filter(((t) => resolveTileHostId(t) === hostFilter));

/** Builds a padded cluster bounding box for one host from its tiles (or a deterministic placeholder when empty). */
const buildSingleHostClusterBox = (host: RexFederatedHostView, hostIdx: number, hostTiles: readonly RexClusterTileInput[], attnCount: number): RexHostClusterBox => {
  const hid = host.id;
  if (hostTiles.length === 0) {
    return { "accentColor": pickHostAccentColor(hid), "active": host.active, "attentionCount": attnCount, "connected": host.connected, "h": 220, "hostId": hid, "label": host.label, "serverArg": host.serverArg, "tileCount": 0, "w": 396, "x": (hostClusterOriginX(hostIdx, 0, 340) - 28), "y": (96 - 66) };
  }
  const first = hostTiles[0] as RexClusterTileInput;
  let minX = first.x;
  let minY = first.y;
  let maxX = first.x + first.w;
  let maxY = first.y + first.h;
  for (const t of hostTiles) {
    {
      if (t.x < minX) {
        minX = t.x;
      }
      if (t.y < minY) {
        minY = t.y;
      }
      const rx = t.x + t.w;
      const ry = t.y + t.h;
      if (rx > maxX) {
        maxX = rx;
      }
      if (ry > maxY) {
        maxY = ry;
      }
    }
  }
  return { "accentColor": pickHostAccentColor(hid), "active": host.active, "attentionCount": attnCount, "connected": host.connected, "h": ((maxY - minY) + 94), "hostId": hid, "label": host.label, "serverArg": host.serverArg, "tileCount": hostTiles.length, "w": ((maxX - minX) + 56), "x": (minX - 28), "y": (minY - 66) };
};

/** Computes per-host visual cluster bounding boxes from registered hosts, canvas tiles, and shared Datalog attention_needed entries. */
export const computeHostClusterBoxes = (hosts: readonly RexFederatedHostView[], tiles: readonly RexClusterTileInput[], attentionItems: readonly RexClusterAttentionInput[]): readonly RexHostClusterBox[] => {
  const attentionByHost = new Map<string, number>();
  for (const item of attentionItems) {
    {
      const hid = resolveTileHostId(item);
      attentionByHost.set(hid, ((attentionByHost.get(hid) ?? 0) + 1));
    }
  }
  const tilesByHost = new Map<string, RexClusterTileInput[]>();
  for (const tile of tiles) {
    {
      const hid = resolveTileHostId(tile);
      const bucket = tilesByHost.get(hid);
      if (bucket) {
        bucket.push(tile);
      } else {
        tilesByHost.set(hid, [tile]);
      }
    }
  }
  const orderedHosts = [] as RexFederatedHostView[];
  const seenIds = new Set<string>();
  for (const h of hosts) {
    {
      seenIds.add(h.id);
      orderedHosts.push(h);
    }
  }
  for (const hid of tilesByHost.keys()) {
    if (!(seenIds.has(hid))) {
      seenIds.add(hid);
      orderedHosts.push({ "active": (hid === "local"), "apiRevision": null, "attentionCount": (attentionByHost.get(hid) ?? 0), "connected": false, "id": hid, "label": hid, "serverArg": (hid === "local" ? "local" : hid), "sessionsCount": 0, "tier": "tier1-documented", "tileCount": 0 });
    }
  }
  const boxes = [] as RexHostClusterBox[];
  let hostIdx = 0;
  for (const host of orderedHosts) {
    {
      const hid = host.id;
      const hostTiles = tilesByHost.get(hid) ?? [];
      const attnCount = attentionByHost.get(hid) ?? host.attentionCount;
      boxes.push(buildSingleHostClusterBox(host, hostIdx, hostTiles, attnCount));
      hostIdx += 1;
    }
  }
  return boxes;
};
