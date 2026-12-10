/**
 * Standalone static server and loopback admission helper for `lion repl`.
 * Zero dependencies on `@lionlang/server` or `@lionlang/ui`.
 */

import { readFile } from "node:fs/promises";
import http from "node:http";
import { extname, resolve as resolveFsPath, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handleTypesafeProxyRequest } from "@lionlang/typesafe-ai/proxy";
import { Console, Effect } from "effect";
import { CliError } from "effect/cli";
import {
  isSafeStaticCandidate,
  replMimeType,
  typesafeProxyMethod,
} from "./repl-server-kernel.ts";

const LEADING_SLASHES_RE = /^\/+/;
const MAX_PROXY_BODY_BYTES = 262_144;

const isLoopback = (host: string): boolean => {
  const norm = host.trim().toLowerCase();
  return (
    norm === "127.0.0.1" ||
    norm === "localhost" ||
    norm === "::1" ||
    norm === "[::1]"
  );
};

const isExactLoopbackHostHeader = (hostHdr: string, port: number): boolean => {
  const norm = hostHdr.trim().toLowerCase();
  return (
    norm === `127.0.0.1:${port}` ||
    norm === `localhost:${port}` ||
    norm === `[::1]:${port}`
  );
};

const isSameLoopbackOrigin = (originHdr: string, port: number): boolean => {
  try {
    const u = new URL(originHdr);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      isLoopback(u.hostname) &&
      Number(u.port || (u.protocol === "https:" ? "443" : "80")) === port
    );
  } catch {
    return false;
  }
};

const proxyTypesafeRequest = async (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  rawUrl: string
): Promise<void> => {
  const routePath = rawUrl
    .slice("/api/typesafe/".length)
    .replace(LEADING_SLASHES_RE, "");
  if (typesafeProxyMethod(routePath) === "") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end('{"error":"Unknown TypeSafe API route."}');
    return;
  }
  await handleTypesafeProxyRequest(req, res, {
    maxBodyBytes: MAX_PROXY_BODY_BYTES,
  });
};

/** Serves the built `@lionlang/repl` bundle over loopback HTTP with CORS and path-traversal guards. */
export const serveBuiltRepl = async (
  replDirUrl: URL,
  hostName: string,
  portNum: number
): Promise<http.Server> => {
  const rootDir = resolveFsPath(fileURLToPath(replDirUrl));
  const loopback = isLoopback(hostName);
  let boundPort = portNum;
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (loopback) {
      const hostHdr =
        typeof req.headers.host === "string" ? req.headers.host : "";
      if (!isExactLoopbackHostHeader(hostHdr, boundPort)) {
        res.writeHead(421, {
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        });
        res.end('{"error":"misdirected_host"}');
        return;
      }
      const secFetchSite =
        typeof req.headers["sec-fetch-site"] === "string"
          ? req.headers["sec-fetch-site"].trim().toLowerCase()
          : "";
      if (secFetchSite === "cross-site") {
        res.writeHead(403, {
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        });
        res.end('{"error":"cross_site_forbidden"}');
        return;
      }
      const originHdr =
        typeof req.headers.origin === "string" ? req.headers.origin : "";
      if (
        originHdr.trim().length > 0 &&
        !isSameLoopbackOrigin(originHdr, boundPort)
      ) {
        res.writeHead(403, {
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        });
        res.end('{"error":"cross_origin_forbidden"}');
        return;
      }
    }
    const rawUrl = (req.url ?? "/").split("?")[0] ?? "/";
    if (rawUrl.startsWith("/api/typesafe/")) {
      await proxyTypesafeRequest(req, res, rawUrl);
      return;
    }
    const candidate = resolveFsPath(
      rootDir,
      rawUrl === "/" ? "index.html" : rawUrl.replace(LEADING_SLASHES_RE, "")
    );
    if (!isSafeStaticCandidate(candidate, rootDir, sep)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    try {
      const data = await readFile(candidate);
      res.writeHead(200, { "Content-Type": replMimeType(extname(candidate)) });
      res.end(data);
    } catch {
      try {
        const fallback = await readFile(resolveFsPath(rootDir, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(fallback);
      } catch {
        if (!res.headersSent) {
          res.writeHead(404);
        }
        res.end("Not found");
      }
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5000;
  server.keepAliveTimeout = 5000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(portNum, hostName, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  if (addr !== null && typeof addr === "object") {
    boundPort = addr.port;
  }
  return server;
};

/** Launches the built REPL server and blocks until shutdown. */
export const launchBuiltRepl = Effect.fn(function* (params: {
  readonly host: string;
  readonly port: number;
  readonly replDirUrl: URL;
}) {
  const { host, port, replDirUrl } = params;
  if (port < 1 || port > 65_535) {
    return yield* new CliError.UserError({
      cause: new Error("Port must be between 1 and 65535."),
    });
  }
  yield* Effect.tryPromise({
    catch: (cause) => new CliError.UserError({ cause }),
    try: () => serveBuiltRepl(replDirUrl, host, port),
  });
  yield* Console.log(`Lion graph editor: http://${host}:${port}`);
  return yield* Effect.never;
});
