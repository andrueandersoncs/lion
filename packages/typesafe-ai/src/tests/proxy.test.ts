import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  handleTypesafeProxyRequest,
  resolveTypesafeProxyMethod,
  TYPESAFE_PROXY_PREFIX,
} from "../proxy.ts";

interface MockResponse {
  body: string;
  headers: Record<string, string>;
  res: ServerResponse;
  status: number;
}

const makeMockRes = (): MockResponse => {
  const record: MockResponse = {
    body: "",
    headers: {},
    res: null as unknown as ServerResponse,
    status: 0,
  };
  record.res = {
    end: (chunk?: Buffer | string) => {
      record.body =
        chunk === undefined
          ? ""
          : Buffer.isBuffer(chunk)
            ? chunk.toString("utf8")
            : chunk;
    },
    writeHead: (status: number, headers?: Record<string, string>) => {
      record.status = status;
      record.headers = headers ?? {};
    },
  } as unknown as ServerResponse;
  return record;
};

const makeMockReq = (opts: {
  body?: string;
  headers?: Record<string, string>;
  method?: string;
  url?: string;
}): IncomingMessage => {
  const stream = Readable.from(
    opts.body === undefined ? [] : [Buffer.from(opts.body, "utf8")]
  );
  return Object.assign(stream, {
    headers: opts.headers ?? {},
    method: opts.method ?? "GET",
    url: opts.url ?? "",
  }) as unknown as IncomingMessage;
};

describe("@lionlang/typesafe-ai Node HTTP reverse proxy", () => {
  it.prop(
    "resolveTypesafeProxyMethod strictly allowlists only v1/models (GET) and v1/systemone (POST)",
    { route: Schema.String },
    ({ route }) => {
      const method = resolveTypesafeProxyMethod(route);
      if (route === "v1/models") {
        expect(method).toBe("GET");
      } else if (route === "v1/systemone") {
        expect(method).toBe("POST");
      } else {
        expect(method).toBeUndefined();
      }
    },
    { arbitrary: { runs: 50 } }
  );

  it("enforces route/method allowlist, auth, bounded body limit, and upstream header forwarding", async () => {
    // Non-matching prefix returns false without writing response.
    const nonMatchRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({ method: "GET", url: "/health" }),
        nonMatchRes.res
      )
    ).toBe(false);
    expect(nonMatchRes.status).toBe(0);

    // Unknown route -> 404
    const notFoundRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({
          method: "GET",
          url: `${TYPESAFE_PROXY_PREFIX}v1/unknown`,
        }),
        notFoundRes.res
      )
    ).toBe(true);
    expect(notFoundRes.status).toBe(404);

    // Wrong method -> 405
    const wrongMethodRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({
          method: "POST",
          url: `${TYPESAFE_PROXY_PREFIX}v1/models`,
        }),
        wrongMethodRes.res
      )
    ).toBe(true);
    expect(wrongMethodRes.status).toBe(405);

    // Missing auth -> 401
    const unauthRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({
          method: "GET",
          url: `${TYPESAFE_PROXY_PREFIX}v1/models`,
        }),
        unauthRes.res
      )
    ).toBe(true);
    expect(unauthRes.status).toBe(401);

    // Oversized body -> 413
    const tooLargeRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({
          body: "x".repeat(64),
          headers: {
            authorization: "Bearer sk-test",
            "content-type": "application/json",
          },
          method: "POST",
          url: `${TYPESAFE_PROXY_PREFIX}v1/systemone`,
        }),
        tooLargeRes.res,
        { maxBodyBytes: 16 }
      )
    ).toBe(true);
    expect(tooLargeRes.status).toBe(413);

    // Valid POST forwards body, auth, and selected response headers.
    const forwarded: Array<{
      body: unknown;
      method: string | undefined;
      url: string;
    }> = [];
    const okRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({
          body: JSON.stringify({ state: "hi", questions: {} }),
          headers: {
            authorization: "Bearer sk-test",
            "content-type": "application/json",
          },
          method: "POST",
          url: `${TYPESAFE_PROXY_PREFIX}v1/systemone?foo=bar`,
        }),
        okRes.res,
        {
          fetchFn: (input, init) => {
            forwarded.push({
              body: init?.body,
              method: init?.method,
              url: String(input),
            });
            return Promise.resolve(
              new Response(JSON.stringify({ ok: true }), {
                headers: {
                  "content-type": "application/json",
                  "x-typesafe-request-id": "req-123",
                },
                status: 200,
              })
            );
          },
          upstreamOrigin: "https://upstream.example",
        }
      )
    ).toBe(true);
    expect(okRes.status).toBe(200);
    expect(okRes.headers["x-typesafe-request-id"]).toBe("req-123");
    expect(JSON.parse(okRes.body)).toEqual({ ok: true });
    expect(forwarded).toEqual([
      {
        body: JSON.stringify({ state: "hi", questions: {} }),
        method: "POST",
        url: "https://upstream.example/v1/systemone",
      },
    ]);

    // Upstream network failure -> 502
    const badGatewayRes = makeMockRes();
    expect(
      await handleTypesafeProxyRequest(
        makeMockReq({
          headers: { authorization: "Bearer sk-test" },
          method: "GET",
          url: `${TYPESAFE_PROXY_PREFIX}v1/models`,
        }),
        badGatewayRes.res,
        {
          fetchFn: () => Promise.reject(new Error("ECONNREFUSED")),
        }
      )
    ).toBe(true);
    expect(badGatewayRes.status).toBe(502);
  });
});
