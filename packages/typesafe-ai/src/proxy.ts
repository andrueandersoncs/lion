// Generated from specs/typesafe-ai/proxy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Unified Node HTTP /api/typesafe/* reverse proxy with strict route/method allowlisting, bounded request body enforcement, and response header forwarding shared by @lionlang/cli and @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { IncomingMessage, ServerResponse } from "node:http";

export interface TypesafeProxyOptions {
  readonly fetchFn?: typeof fetch;
  readonly maxBodyBytes?: number;
  readonly readBody?: (req: IncomingMessage, maxBodyBytes: number) => Promise<string>;
  readonly upstreamOrigin?: string;
}

export const TYPESAFE_PROXY_PREFIX: string = "/api/typesafe/";

export const TYPESAFE_UPSTREAM_ORIGIN: string = "https://api.typesafe.ai";

export const TYPESAFE_PROXY_MAX_BODY_BYTES: number = 262_144;

export const TYPESAFE_PROXY_FORWARDED_RESPONSE_HEADERS: readonly string[] = ["content-type", "retry-after", "x-typesafe-request-id"];

const LEADING_SLASHES_RE: RegExp = /^\/+/;

/** Returns the allowed HTTP method for a normalized /api/typesafe/* route path, or undefined if unknown. */
export const resolveTypesafeProxyMethod = (routePath: string): "GET" | "POST" | undefined => {
  if (routePath === "v1/models") {
    return "GET";
  }
  if (routePath === "v1/systemone") {
    return "POST";
  }
  return undefined;
};

const writeProxyJsonError = (res: ServerResponse, status: number, message: string): void => {
  res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify({ "error": message }));
  return;
};

const readBoundedProxyBody = async (req: IncomingMessage, maxBodyBytes: number): Promise<{ readonly exceeded: boolean; readonly text: string }> => {
  const chunks = [] as Buffer[];
  let totalBytes = 0;
  for await (const chunk of req) {
    {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBodyBytes) {
        return { "exceeded": true, "text": "" };
      }
      chunks.push(buf);
    }
  }
  return { "exceeded": false, "text": (Buffer.concat(chunks)).toString("utf8") };
};

const forwardUpstreamProxy = async (req: IncomingMessage, res: ServerResponse, routePath: string, expectedMethod: "GET" | "POST", authorization: string, options: TypesafeProxyOptions): Promise<void> => {
  const maxBodyBytes = options.maxBodyBytes ?? TYPESAFE_PROXY_MAX_BODY_BYTES;
  const upstreamOrigin = options.upstreamOrigin ?? TYPESAFE_UPSTREAM_ORIGIN;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  let bodyText = undefined as string | undefined;
  if (expectedMethod === "POST") {
    {
      if (options.readBody !== undefined) {
        try {
          {
            bodyText = await options.readBody(req, maxBodyBytes);
          }
        } catch (bodyErr) {
          {
            writeProxyJsonError(res, 413, (bodyErr instanceof Error ? bodyErr.message : `Request body exceeds ${maxBodyBytes} byte limit.`));
            return;
          }
        }
      } else {
        {
          const readRes = await readBoundedProxyBody(req, maxBodyBytes);
          if (readRes.exceeded) {
            {
              writeProxyJsonError(res, 413, `Request body exceeds ${maxBodyBytes} byte limit.`);
              return;
            }
          }
          bodyText = readRes.text;
        }
      }
    }
  }
  const headers = new Headers({ "Accept": "application/json", "Authorization": authorization });
  const contentType = req.headers["content-type"];
  if ((typeof contentType) === "string") {
    headers.set("Content-Type", contentType);
  }
  const upstream = await fetchFn(`${upstreamOrigin}/${routePath}`, { ...((bodyText === undefined ? {  } : { "body": bodyText })), headers, "method": expectedMethod });
  const outHeaders = { "Cache-Control": "no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" } as Record<string, string>;
  for (const hdrName of TYPESAFE_PROXY_FORWARDED_RESPONSE_HEADERS) {
    {
      const hdrVal = upstream.headers.get(hdrName);
      if ((hdrVal !== null) && (hdrVal !== "")) {
        outHeaders[hdrName] = hdrVal;
      }
    }
  }
  res.writeHead(upstream.status, outHeaders);
  res.end(Buffer.from((await upstream.arrayBuffer())));
  return;
};

/** Handles /api/typesafe/* proxy requests with route/method validation, bounded request body limit (413), and forwarded upstream response headers. Returns true if the request matched /api/typesafe/*. */
export const handleTypesafeProxyRequest = async (req: IncomingMessage, res: ServerResponse, options: TypesafeProxyOptions = {  }): Promise<boolean> => {
  const rawUrl = req.url ?? "";
  if (!(rawUrl.startsWith(TYPESAFE_PROXY_PREFIX))) {
    return false;
  }
  const pathPart = ((rawUrl.slice(TYPESAFE_PROXY_PREFIX.length)).split("?"))[0] ?? "";
  const routePath = pathPart.replace(LEADING_SLASHES_RE, "");
  const expectedMethod = resolveTypesafeProxyMethod(routePath);
  if (expectedMethod === undefined) {
    {
      writeProxyJsonError(res, 404, "Unknown TypeSafe API route.");
      return true;
    }
  }
  if (req.method !== expectedMethod) {
    {
      writeProxyJsonError(res, 405, `Expected ${expectedMethod}.`);
      return true;
    }
  }
  const authorization = req.headers.authorization;
  if (((typeof authorization) !== "string") || (authorization.trim() === "")) {
    {
      writeProxyJsonError(res, 401, "A TypeSafe API key is required.");
      return true;
    }
  }
  try {
    await forwardUpstreamProxy(req, res, routePath, expectedMethod, authorization, options);
  } catch (_err) {
    writeProxyJsonError(res, 502, "The TypeSafe API could not be reached.");
  }
  return true;
};
