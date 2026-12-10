/**
 * Acyclic Node HTTP and SSE micro-kit shared across @lionlang/rex, @lionlang/cli, and @lionlang/metrics: loopback host check (including [::1]), promise-wrapped server listen, timeout hardening, bounded body reader, constant-time token comparison, and SSE broadcast hub.
 */

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import {
  isBodyLengthWithinLimit,
  isHostHttpLoopbackNormalized,
  isSseClientWritable,
  LOOPBACK_HTTP_HEADERS_TIMEOUT_MS,
  LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS,
  LOOPBACK_HTTP_MAX_BODY_BYTES,
  LOOPBACK_HTTP_MAX_CONNECTIONS,
  LOOPBACK_HTTP_REQUEST_TIMEOUT_MS,
} from "./loopback-http-kernel.ts";

export interface SseHub<TMeta = undefined> {
  readonly add: (res: ServerResponse, meta: TMeta) => void;
  readonly broadcast: (
    event: string,
    data: unknown,
    options?: {
      readonly filter?: (meta: TMeta) => boolean;
      readonly id?: number | string;
      readonly serialize?: (value: unknown) => string;
    }
  ) => number;
  readonly closeAll: () => void;
  readonly entries: () => IterableIterator<[ServerResponse, TMeta]>;
  readonly remove: (res: ServerResponse) => boolean;
  readonly size: () => number;
}

/** Returns true iff host refers to a local loopback interface (127.0.0.1, localhost, ::1, or [::1]). */
export const isLoopbackHost = (host: string): boolean =>
  isHostHttpLoopbackNormalized(host.trim().toLowerCase());

/** Starts listening on a Node HTTP server at (port, host) and resolves once bound or rejects on bind error. */
export const listenHttpServer = (
  server: Server,
  port: number,
  host: string
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    return server.listen(port, host, () => resolve());
  });

/** Applies standard bounded header, request, keep-alive, and connection-cap timeouts to a local Node HTTP server. */
export const applyLoopbackHttpTimeouts = (server: Server): void => {
  server.headersTimeout = LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
  server.requestTimeout = LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
  server.maxConnections = LOOPBACK_HTTP_MAX_CONNECTIONS;
};

/** Compares two UTF-8 bearer/operator tokens in constant time with byte-length guarding. */
export const timingSafeTokenEqual = (
  expected: string,
  actual: string
): boolean => {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
};

/** Reads a UTF-8 HTTP request body up to maxBytes (default LOOPBACK_HTTP_MAX_BODY_BYTES), rejecting early on oversized Content-Length or streamed chunks. */
export const readBodyBounded = (
  req: IncomingMessage,
  maxBytes: number = LOOPBACK_HTTP_MAX_BODY_BYTES,
  makeExceededError?: (receivedBytes: number, limitBytes: number) => Error
): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const buildErr = (received: number) =>
      makeExceededError === undefined
        ? new Error(
            `Request body (${received} bytes) exceeded ${maxBytes} byte ceiling`
          )
        : makeExceededError(received, maxBytes);
    const clHeader = req.headers["content-length"];
    if (typeof clHeader === "string") {
      const declared = Number(clHeader);
      if (
        Number.isFinite(declared) &&
        !isBodyLengthWithinLimit(declared, maxBytes)
      ) {
        req.resume();
        reject(buildErr(declared));
        return;
      }
    }
    const chunks = [] as Buffer[];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (!isBodyLengthWithinLimit(total, maxBytes)) {
        settled = true;
        req.resume();
        reject(buildErr(total));
        return;
      }
      return chunks.push(buf);
    });
    req.on("end", () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    return req.on("error", (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });

/** Creates a lightweight Server-Sent Events broadcast hub that tracks connected ServerResponse streams, prunes closed/broken clients safely, and broadcasts formatted SSE frames. */
export const createSseHub = <TMeta = undefined>(): SseHub<TMeta> => {
  const clients = new Map() as Map<ServerResponse, TMeta>;
  return {
    add: (res: ServerResponse, meta: TMeta) => {
      clients.set(res, meta);
      return res.on("close", () => clients.delete(res));
    },
    broadcast: (
      event: string,
      data: unknown,
      options?: {
        readonly filter?: (meta: TMeta) => boolean;
        readonly id?: number | string;
        readonly serialize?: (value: unknown) => string;
      }
    ) => {
      const payload =
        options !== undefined && options.serialize !== undefined
          ? options.serialize(data)
          : JSON.stringify(data);
      const idPrefix =
        options !== undefined && options.id !== undefined
          ? `id: ${options.id}\n`
          : "";
      const frame = `${idPrefix}event: ${event}\ndata: ${payload}\n\n`;
      let sent = 0;
      for (const entry of clients.entries()) {
        const res = entry[0];
        const meta = entry[1];
        if (!isSseClientWritable(res.writableEnded, res.destroyed)) {
          clients.delete(res);
          continue;
        }
        if (
          options !== undefined &&
          options.filter !== undefined &&
          !options.filter(meta)
        ) {
          continue;
        }
        try {
          res.write(frame);
          sent += 1;
        } catch (_err) {
          clients.delete(res);
        }
      }
      return sent;
    },
    closeAll: () => {
      for (const res of clients.keys()) {
        try {
          res.end();
        } catch (_err) {
          undefined;
        }
      }
      return clients.clear();
    },
    entries: () => clients.entries(),
    remove: (res: ServerResponse) => clients.delete(res),
    size: () => clients.size,
  };
};
