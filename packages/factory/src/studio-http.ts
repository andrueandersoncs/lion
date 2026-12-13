/**
 * Low-level HTTP body, JSON response, and HMAC/Bearer webhook auth helpers for the Factory server.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname } from "node:path";

export const readRawBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
};

export const parseJsonBody = (raw: string): Record<string, unknown> => {
  const text = raw.trim();
  return text.length === 0 ? {} : (JSON.parse(text) as Record<string, unknown>);
};

export const sendJson = (
  res: ServerResponse,
  status: number,
  body: unknown
): void => {
  res.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(body));
};

const safeEqualStr = (a: string, b: string): boolean => {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
};

export const verifyWebhookAuth = (
  req: IncomingMessage,
  rawBody: string,
  authMode: string,
  secret: string
): boolean => {
  if (authMode === "signature") {
    const header = String(req.headers["x-hub-signature-256"] ?? "").trim();
    const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
    return safeEqualStr(header, expected);
  }
  const authHeader = String(req.headers.authorization ?? "").trim();
  const tokenHeader = String(req.headers["x-webhook-token"] ?? "").trim();
  const bearer = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : authHeader;
  return safeEqualStr(bearer, secret) || safeEqualStr(tokenHeader, secret);
};

/** Rejects browser-originated mutating REST requests missing the X-Lion-Ops CSRF header. Returns true if rejected. */
export const rejectBrowserCsrfIfMissingHeader = (
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string
): boolean => {
  if (
    (req.method === "POST" || req.method === "DELETE") &&
    !pathname.startsWith("/api/webhooks/") &&
    req.headers.origin !== undefined &&
    req.headers["x-lion-ops"] !== "1"
  ) {
    sendJson(res, 403, { error: "Missing X-Lion-Ops CSRF header" });
    return true;
  }
  return false;
};

/** Bounded, disk-persisted webhook delivery deduplication store surviving daemon restarts. */
export const createPersistentDeliveryStore = (
  filePath: string,
  maxEntries = 2000
): {
  readonly add: (key: string) => void;
  readonly has: (key: string) => boolean;
} => {
  const ordered: string[] = [];
  const seen = new Set<string>();
  if (existsSync(filePath)) {
    try {
      const saved = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
      if (Array.isArray(saved)) {
        for (const item of saved) {
          if (typeof item === "string" && !seen.has(item)) {
            seen.add(item);
            ordered.push(item);
          }
        }
      }
    } catch {
      // Start fresh on unreadable state.
    }
  }
  const persist = (): void => {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, JSON.stringify(ordered), "utf8");
    } catch {
      // Best-effort persistence.
    }
  };
  return {
    add: (key: string) => {
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      ordered.push(key);
      while (ordered.length > maxEntries) {
        const oldest = ordered.shift();
        if (oldest !== undefined) {
          seen.delete(oldest);
        }
      }
      persist();
    },
    has: (key: string) => seen.has(key),
  };
};

import type {
  FactoryConfigSnapshot,
  FactoryRuntimeTelemetry,
} from "./studio-snapshot.ts";
export const buildFactoryTelemetry = (
  cachedConfig: FactoryConfigSnapshot,
  automationRuns: FactoryRuntimeTelemetry["automationRuns"],
  webhookDeliveries: FactoryRuntimeTelemetry["webhookDeliveries"],
  healthMetrics: NonNullable<FactoryRuntimeTelemetry["healthMetrics"]>,
  webhookSecrets?: Readonly<Record<string, string>>
): FactoryRuntimeTelemetry => {
  const secretPresence: Record<string, boolean> = {};
  const needed = new Set<string>();
  for (const w of cachedConfig.workers) {
    for (const s of w.secrets) {
      needed.add(s);
    }
  }
  for (const wh of cachedConfig.webhooks) {
    if (wh.secretName.length > 0) {
      needed.add(wh.secretName);
    }
  }
  for (const key of needed) {
    const val = webhookSecrets?.[key] ?? process.env[key];
    secretPresence[key] = typeof val === "string" && val.length > 0;
  }
  return {
    automationRuns: { ...automationRuns },
    healthMetrics,
    secretPresence,
    webhookDeliveries: { ...webhookDeliveries },
  };
};

/** Keep server-side drafts for refresh/reconnect, releasing disconnected clients after inactivity. */
export const createUiSessions = <T extends object>(
  initial: () => T,
  render: (state: T, tab: string | null, rev: number) => Promise<unknown>
) => {
  const sessions = new Map<string, T>();
  const streams = new Map<ServerResponse, { state: T; tab: string | null }>();
  const expirations = new Map<string, NodeJS.Timeout>();
  let rev = 1;
  const expireLater = (key: string, state: T) => {
    clearTimeout(expirations.get(key));
    expirations.set(
      key,
      setTimeout(
        () => {
          if (![...streams.values()].some((item) => item.state === state)) {
            sessions.delete(key);
          }
          expirations.delete(key);
        },
        30 * 60 * 1000
      ).unref()
    );
  };
  const getState = (url: URL) => {
    const key = url.searchParams.get("client");
    if (!key) {
      return initial();
    }
    const state = sessions.get(key) ?? initial();
    sessions.set(key, state);
    expireLater(key, state);
    return state;
  };
  const push = async (res: ServerResponse, state: T, tab: string | null) => {
    const payload = await render(state, tab, rev);
    if (!res.destroyed) {
      res.write(`event: ui\ndata: ${JSON.stringify(payload)}\n\n`);
    }
  };
  let scheduled: NodeJS.Timeout | undefined;
  return {
    broadcast: () => {
      if (scheduled || !streams.size) {
        return;
      }
      scheduled = setTimeout(() => {
        scheduled = undefined;
        rev += 1;
        for (const [res, { state, tab }] of streams) {
          push(res, state, tab).catch(() => res.end());
        }
      }, 80);
    },
    close: () => {
      clearTimeout(scheduled);
      for (const timer of expirations.values()) {
        clearTimeout(timer);
      }
      for (const res of streams.keys()) {
        res.end();
      }
      streams.clear();
      sessions.clear();
    },
    get: (url: URL) => render(getState(url), url.searchParams.get("tab"), rev),
    open: async (url: URL, res: ServerResponse) => {
      const tab = url.searchParams.get("tab");
      const key = url.searchParams.get("client");
      const state = getState(url);
      streams.set(res, { state, tab });
      res.on("close", () => {
        streams.delete(res);
        if (key && sessions.has(key)) {
          expireLater(key, state);
        }
      });
      await push(res, state, tab);
    },
    getState,
    update: (state: T) => {
      rev += 1;
      for (const [res, client] of streams) {
        if (client.state === state) {
          client.tab = null;
          push(res, state, client.tab).catch(() => res.end());
        }
      }
      return render(state, null, rev);
    },
  };
};
