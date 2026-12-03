import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

const TYPESAFE_API = "https://api.typesafe.ai";
const LEADING_SLASHES_RE = /^\/+/;
const ALLOWED_ROUTES = new Map<string, string>([
  ["v1/models", "GET"],
  ["v1/systemone", "POST"],
]);

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

const sendJson = (res: ServerResponse, status: number, message: string) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ error: message }));
};

const forwardTypesafeRequest = async (
  req: IncomingMessage,
  res: ServerResponse,
  routePath: string,
  expectedMethod: string,
  authorization: string
) => {
  const headers = new Headers({
    Accept: "application/json",
    Authorization: authorization,
  });
  const contentType = req.headers["content-type"];
  if (typeof contentType === "string") {
    headers.set("Content-Type", contentType);
  }
  try {
    const body = expectedMethod === "POST" ? await readBody(req) : undefined;
    const upstream = await fetch(`${TYPESAFE_API}/${routePath}`, {
      body,
      headers,
      method: expectedMethod,
    });
    res.statusCode = upstream.status;
    res.setHeader("Cache-Control", "no-store");
    for (const name of [
      "content-type",
      "retry-after",
      "x-typesafe-request-id",
    ]) {
      const value = upstream.headers.get(name);
      if (value) {
        res.setHeader(name, value);
      }
    }
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    sendJson(res, 502, "The TypeSafe API could not be reached.");
  }
};

const typesafeProxyPlugin = (): Plugin => {
  const middleware = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ) => {
    const url = req.url ?? "";
    if (!url.startsWith("/api/typesafe/")) {
      next();
      return;
    }
    const routePath = url
      .slice("/api/typesafe/".length)
      .split("?")[0]
      ?.replace(LEADING_SLASHES_RE, "");
    const expectedMethod = routePath
      ? ALLOWED_ROUTES.get(routePath)
      : undefined;
    if (!(routePath && expectedMethod)) {
      sendJson(res, 404, "Unknown TypeSafe API route.");
      return;
    }
    if (req.method !== expectedMethod) {
      sendJson(
        res,
        405,
        `Expected ${expectedMethod} for this TypeSafe API route.`
      );
      return;
    }
    const authorization = req.headers.authorization;
    if (!authorization) {
      sendJson(res, 401, "A TypeSafe API key is required.");
      return;
    }
    await forwardTypesafeRequest(
      req,
      res,
      routePath,
      expectedMethod,
      authorization
    );
  };

  return {
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        middleware(req, res, next).catch(() =>
          sendJson(res, 502, "The TypeSafe API could not be reached.")
        );
      });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        middleware(req, res, next).catch(() =>
          sendJson(res, 502, "The TypeSafe API could not be reached.")
        );
      });
    },
    name: "lion-typesafe-api-proxy",
  };
};

export default defineConfig({
  plugins: [typesafeProxyPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
});
