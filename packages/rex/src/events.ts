import { spawn } from "node:child_process";
import { findRexBinary } from "./client.ts";
import {
  isValidRexServerTarget,
  normalizeRexHostId,
} from "./federation-kernel.ts";
import {
  isControlFrameWithinCeiling,
  isHighChurnRexEvent,
  REX_EVENT_RING_MAX_BYTES,
  REX_EVENT_RING_MAX_COUNT,
  shouldAcceptEventIntoRing,
} from "./protocol-kernel.ts";

export interface RexEventRecord {
  readonly block_id?: string;
  readonly bytes: number;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly receivedAt: number;
  readonly seq: number;
  readonly session_id?: string;
  readonly type: string;
}

export interface RexEventRingOptions {
  readonly debounceMs?: number;
  readonly maxBytes?: number;
  readonly maxCount?: number;
}

/**
 * Bounded Rex event ring buffer enforcing rweb's 1,024-event / 4 MiB ceiling
 * and debouncing high-churn terminal events (`terminal.title_changed`,
 * `session_view_changed`, `terminal.pwd_changed`) before JournaledDatabase writes.
 */
export class RexEventRing {
  readonly #debounceMs: number;
  readonly #events: RexEventRecord[] = [];
  readonly #lastHighChurnAt = new Map<string, number>();
  readonly #maxBytes: number;
  readonly #maxCount: number;
  #droppedDebounced = 0;
  #evictedCount = 0;
  #nextSeq = 1;
  #totalBytes = 0;

  constructor(options: RexEventRingOptions = {}) {
    this.#debounceMs = options.debounceMs ?? 250;
    this.#maxCount = Math.min(
      options.maxCount ?? REX_EVENT_RING_MAX_COUNT,
      REX_EVENT_RING_MAX_COUNT
    );
    this.#maxBytes = Math.min(
      options.maxBytes ?? REX_EVENT_RING_MAX_BYTES,
      REX_EVENT_RING_MAX_BYTES
    );
  }

  get count(): number {
    return this.#events.length;
  }

  get totalBytes(): number {
    return this.#totalBytes;
  }

  get droppedDebounced(): number {
    return this.#droppedDebounced;
  }

  get evictedCount(): number {
    return this.#evictedCount;
  }

  push(raw: {
    readonly block_id?: string;
    readonly payload?: Readonly<Record<string, unknown>>;
    readonly receivedAt?: number;
    readonly session_id?: string;
    readonly type: string;
  }): RexEventRecord | null {
    const now = raw.receivedAt ?? Date.now();
    const payload = raw.payload ?? {};
    const serialized = JSON.stringify({
      block_id: raw.block_id,
      payload,
      session_id: raw.session_id,
      type: raw.type,
    });
    const bytes = Buffer.byteLength(serialized, "utf8");
    if (!isControlFrameWithinCeiling(bytes) || bytes > this.#maxBytes) {
      return null;
    }

    if (isHighChurnRexEvent(raw.type) && this.#debounceMs > 0) {
      const key = `${raw.session_id ?? ""}:${raw.block_id ?? ""}:${raw.type}`;
      const prev = this.#lastHighChurnAt.get(key);
      if (prev !== undefined && now - prev < this.#debounceMs) {
        this.#droppedDebounced += 1;
        return null;
      }
      this.#lastHighChurnAt.set(key, now);
    }

    while (
      this.#events.length > 0 &&
      (!shouldAcceptEventIntoRing(
        this.#events.length,
        this.#totalBytes,
        bytes
      ) ||
        this.#events.length >= this.#maxCount ||
        this.#totalBytes + bytes > this.#maxBytes)
    ) {
      const oldest = this.#events.shift();
      if (oldest) {
        this.#totalBytes -= oldest.bytes;
        this.#evictedCount += 1;
      }
    }

    const record: RexEventRecord = {
      ...(raw.block_id === undefined ? {} : { block_id: raw.block_id }),
      bytes,
      payload,
      receivedAt: now,
      seq: this.#nextSeq++,
      ...(raw.session_id === undefined ? {} : { session_id: raw.session_id }),
      type: raw.type,
    };
    this.#events.push(record);
    this.#totalBytes += bytes;
    return record;
  }

  recent(limit = 100): readonly RexEventRecord[] {
    if (limit <= 0) {
      return [];
    }
    return this.#events.slice(-limit);
  }
}

export interface StreamRexEventsOptions {
  readonly allSessions?: boolean;
  readonly binary?: string | null;
  readonly debounceMs?: number;
  readonly onError?: (err: Error) => void;
  readonly server?: string;
  readonly sessionId?: string;
}

export interface RexEventSubscription {
  readonly ring: RexEventRing;
  readonly stop: () => void;
}

const parseRexEventLine = (
  line: string,
  ring: RexEventRing
): RexEventRecord | null => {
  const trimmed = line.trim();
  if (
    trimmed.length === 0 ||
    !isControlFrameWithinCeiling(Buffer.byteLength(trimmed, "utf8"))
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      readonly block_id?: string;
      readonly creator_name?: string;
      readonly name?: string;
      readonly payload?: Record<string, unknown>;
      readonly session_id?: string;
      readonly type?: string;
    };
    let type = parsed.type ?? "unknown";
    if (parsed.type === "block_event" && parsed.name) {
      const prefix =
        parsed.creator_name === "com.superlogical.terminal"
          ? "terminal"
          : (parsed.creator_name ?? "block");
      type = `${prefix}.${parsed.name}`;
    }
    return ring.push({
      ...(parsed.block_id === undefined ? {} : { block_id: parsed.block_id }),
      payload: parsed.payload ?? (parsed as Record<string, unknown>),
      ...(parsed.session_id === undefined
        ? {}
        : { session_id: parsed.session_id }),
      type,
    });
  } catch {
    return null;
  }
};

export const streamRexEvents = (
  options: StreamRexEventsOptions,
  onEvent: (event: RexEventRecord) => void
): RexEventSubscription => {
  const ring = new RexEventRing({
    ...(options.debounceMs === undefined
      ? {}
      : { debounceMs: options.debounceMs }),
  });
  const binary =
    options.binary === undefined ? findRexBinary() : options.binary;
  if (!binary) {
    return { ring, stop: () => undefined };
  }

  const args = ["--autostart=false"];
  if (
    typeof options.server === "string" &&
    options.server.length > 0 &&
    normalizeRexHostId(options.server) !== "local"
  ) {
    if (!isValidRexServerTarget(options.server)) {
      options.onError?.(
        new Error(`Invalid Rex --server target: ${options.server}`)
      );
      return { ring, stop: () => undefined };
    }
    args.push("-S", options.server);
  }
  args.push("events", "--json");
  if (options.sessionId) {
    args.push("-s", options.sessionId);
  } else if (options.allSessions) {
    args.push("--all");
  }

  const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
  let buffer = "";

  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const rec = parseRexEventLine(line, ring);
      if (rec) {
        onEvent(rec);
      }
    }
  });

  child.on("error", (err) => {
    options.onError?.(err);
  });

  return {
    ring,
    stop: () => {
      child.kill("SIGTERM");
    },
  };
};
