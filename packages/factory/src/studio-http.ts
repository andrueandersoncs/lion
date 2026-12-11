/**
 * Low-level HTTP body, JSON response, and HMAC/Bearer webhook auth helpers for the Factory server.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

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
