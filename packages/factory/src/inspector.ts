import { readFile } from "node:fs/promises";
import type http from "node:http";
import { extname, resolve as resolveFsPath, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handleTypesafeProxyRequest } from "@lionlang/typesafe-ai/proxy";
import type { LiveFactoryTask } from "./factory-types.ts";
import {
  isSafeStaticCandidate,
  replMimeType,
  typesafeProxyMethod,
} from "./inspector-kernel.ts";
import type { FactoryStageSummary } from "./studio-types.ts";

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

export const allowLocalView = (
  req: http.IncomingMessage,
  res: http.ServerResponse
): boolean => {
  const boundPort = req.socket.localPort ?? 0;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  {
    const hostHdr =
      typeof req.headers.host === "string" ? req.headers.host : "";
    if (!isExactLoopbackHostHeader(hostHdr, boundPort)) {
      res.writeHead(421, {
        "Cache-Control": "no-store",
        "Content-Type": "application/json",
      });
      res.end('{"error":"misdirected_host"}');
      return false;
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
      return false;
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
      return false;
    }
  }
  return true;
};

/** Factory-owned inspector, including the existing loopback-only TypeSafe adapter. */
export const serveInspector = async (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  rootDir = resolveFsPath(
    fileURLToPath(new URL("../dist/inspect", import.meta.url))
  ),
  getProgram?: () => unknown
): Promise<void> => {
  if (!allowLocalView(req, res)) {
    return;
  }
  const rawUrl = (req.url ?? "/").split("?")[0] ?? "/";
  if (rawUrl.startsWith("/api/typesafe/")) {
    await proxyTypesafeRequest(req, res, rawUrl);
    return;
  }
  const path = rawUrl.slice("/inspect".length) || "/";
  if (path === "/workflow.json" && getProgram) {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(getProgram()));
    return;
  }
  const candidate = resolveFsPath(
    rootDir,
    path === "/" ? "index.html" : path.replace(LEADING_SLASHES_RE, "")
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
    res.writeHead(404);
    res.end("Inspector asset missing. Build @lionlang/factory first.");
  }
};

/** Sanitized live workflow edges and task evidence, without source diffs, prompts or credentials. */
export const inspectorProgram = (
  stages: readonly FactoryStageSummary[],
  tasks: readonly LiveFactoryTask[]
) => {
  const edges = stages.flatMap((s) =>
    s.nextStages.map((t) => [
      "fact",
      "transition",
      ["quote", s.stage],
      ["quote", t],
    ])
  );
  const runs = tasks.flatMap((t) =>
    t.stageRuns.map((r, i) => [
      "fact",
      "attempt",
      ["quote", t.id],
      i,
      ["quote", r.stage],
      ["quote", r.headSha],
      ["quote", r.ok === null ? "running" : r.ok ? "passed" : "failed"],
    ])
  );
  return [
    "begin",
    ["rel", "transition", ["quote", ["str", "str"]]],
    ["rel", "attempt", ["quote", ["str", "int", "str", "str", "str"]]],
    ["rel", "reachable", ["quote", ["str", "str"]]],
    ...edges,
    ...runs,
    [
      "rule",
      "r_reach_base",
      ["reachable", "?a", "?b"],
      ["transition", "?a", "?b"],
    ],
    [
      "rule",
      "r_reach_step",
      ["reachable", "?a", "?c"],
      ["transition", "?a", "?b"],
      ["reachable", "?b", "?c"],
    ],
    [
      "let",
      [
        [
          "handoffRows",
          ["query", ["reachable", ["quote", "verify"], ["quote", "handoff"]]],
        ],
      ],
      {
        failedAttempts: [
          "query",
          [
            "attempt",
            "?task",
            "?ordinal",
            "?stage",
            "?commit",
            ["quote", "failed"],
          ],
        ],
        handoffReachableFromVerify: [">", ["len", "handoffRows"], 0],
        reachableWithoutDirectHandoff: [
          "db/assume",
          [
            "quote",
            [
              [
                "retract",
                "transition",
                ["quote", "verify"],
                ["quote", "handoff"],
              ],
            ],
          ],
          [
            "quote",
            [
              "arr/sort",
              [
                "map",
                ["fn", ["r"], ["get", "r", ["quote", "?s"]]],
                ["query", ["reachable", ["quote", "verify"], "?s"]],
              ],
            ],
          ],
        ],
        transitions: ["query", ["transition", "?from", "?to"]],
      },
    ],
  ];
};
