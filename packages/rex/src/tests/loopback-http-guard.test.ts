import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  classifyLoopbackHttpAdmission,
  createRexClient,
  isAllowedCorsOrigin,
  isCrossSiteFetchMetadata,
  isExactLoopbackHostHeader,
  isSameLoopbackOrigin,
  LOOPBACK_HTTP_HEADERS_TIMEOUT_MS,
  LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS,
  LOOPBACK_HTTP_MAX_CONNECTIONS,
  LOOPBACK_HTTP_REQUEST_TIMEOUT_MS,
  loopbackAdmissionStatusCode,
  parseCookieValue,
  startRexBridge,
} from "../index.ts";

const REX_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const portArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 65_000, minimum: 1024 }))
);
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z0-9]{4,12}$/))
);
const rawHttpRequest = (options: {
  readonly headers?: Record<string, string>;
  readonly method?: string;
  readonly path: string;
  readonly port: number;
}): Promise<{
  readonly body: string;
  readonly headers: http.IncomingHttpHeaders;
  readonly status: number;
}> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        headers: options.headers,
        host: "127.0.0.1",
        method: options.method ?? "GET",
        path: options.path,
        port: options.port,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
            status: res.statusCode ?? 0,
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });

describe("verified loopback HTTP admission kernel & TLA+ model", () => {
  it.prop(
    "pins Host strictly to exact loopback host:port, rejects wildcards and cross-port origins, and parses cookies cleanly",
    {
      otherPort: portArb,
      port: portArb,
      secret: slugArb,
      slug: slugArb,
    },
    ({ otherPort, port, secret, slug }) => {
      const altPort = otherPort === port ? port + 1 : otherPort;

      // Exact loopback Host pinning
      expect(isExactLoopbackHostHeader(`127.0.0.1:${port}`, port)).toBe(true);
      expect(isExactLoopbackHostHeader(`localhost:${port}`, port)).toBe(true);
      expect(isExactLoopbackHostHeader(`[::1]:${port}`, port)).toBe(true);
      expect(isExactLoopbackHostHeader(`LOCALHOST:${port}`, port)).toBe(true);

      // DNS rebinding & port-confusion attacks fail closed
      expect(
        isExactLoopbackHostHeader(`${slug}.attacker.test:${port}`, port)
      ).toBe(false);
      expect(
        isExactLoopbackHostHeader(`127.0.0.1.evil.test:${port}`, port)
      ).toBe(false);
      expect(isExactLoopbackHostHeader(`127.0.0.1:${altPort}`, port)).toBe(
        false
      );
      expect(isExactLoopbackHostHeader("", port)).toBe(false);

      // Exact same-origin checks reject cross-port localhost origins
      expect(isSameLoopbackOrigin(`http://127.0.0.1:${port}`, port)).toBe(true);
      expect(isSameLoopbackOrigin(`http://localhost:${port}`, port)).toBe(true);
      expect(isSameLoopbackOrigin(`http://[::1]:${port}`, port)).toBe(true);
      expect(isSameLoopbackOrigin(`http://localhost:${altPort}`, port)).toBe(
        false
      );
      expect(isSameLoopbackOrigin(`https://${slug}.example`, port)).toBe(false);

      // Wildcard CORS "*" is NEVER accepted even if caller supplies "*"
      expect(isAllowedCorsOrigin(`https://${slug}.example`, ["*"])).toBe(false);
      expect(isAllowedCorsOrigin("*", ["*"])).toBe(false);
      expect(
        isAllowedCorsOrigin(`http://localhost:${altPort}`, [
          `http://localhost:${altPort}`,
        ])
      ).toBe(true);
      expect(
        isAllowedCorsOrigin(`http://localhost:${port}`, [
          `http://localhost:${altPort}`,
        ])
      ).toBe(false);

      // W3C Fetch Metadata cross-site detection
      expect(isCrossSiteFetchMetadata("cross-site")).toBe(true);
      expect(isCrossSiteFetchMetadata("CROSS-SITE")).toBe(true);
      expect(isCrossSiteFetchMetadata("same-origin")).toBe(false);
      expect(isCrossSiteFetchMetadata("none")).toBe(false);
      expect(isCrossSiteFetchMetadata("")).toBe(false);

      // 4-predicate admission lattice
      expect(
        loopbackAdmissionStatusCode(
          classifyLoopbackHttpAdmission(
            false,
            false,
            false,
            false,
            false,
            false,
            true
          )
        )
      ).toBe(421);
      expect(
        loopbackAdmissionStatusCode(
          classifyLoopbackHttpAdmission(
            true,
            true,
            true,
            false,
            false,
            true,
            true
          )
        )
      ).toBe(403);
      expect(
        loopbackAdmissionStatusCode(
          classifyLoopbackHttpAdmission(
            true,
            false,
            true,
            false,
            false,
            true,
            true
          )
        )
      ).toBe(403);
      expect(
        loopbackAdmissionStatusCode(
          classifyLoopbackHttpAdmission(
            true,
            false,
            false,
            false,
            false,
            true,
            false
          )
        )
      ).toBe(401);
      expect(
        loopbackAdmissionStatusCode(
          classifyLoopbackHttpAdmission(
            true,
            false,
            true,
            true,
            false,
            true,
            true
          )
        )
      ).toBe(200);

      // Cookie parser extracts exact named cookie without regex backtracking
      expect(
        parseCookieValue(
          `foo=bar; lion_ops_session=${secret}; other=${slug}`,
          "lion_ops_session"
        )
      ).toBe(secret);
      expect(parseCookieValue(`other=${slug}`, "lion_ops_session")).toBe("");
    },
    { arbitrary: { runs: 25 } }
  );

  it("evaluates packages/rex/loopback-http-tla.lion.json with all 6 Lion formal proofs & TLA+ checks passing", () => {
    const tlaPath = join(REX_ROOT, "loopback-http-tla.lion.json");
    const program = JSON.parse(readFileSync(tlaPath, "utf8")) as unknown;
    const checks = Effect.runSync(run(program, stdlib)) as readonly {
      readonly holds: boolean;
      readonly kind: string;
      readonly name: string;
      readonly valid: boolean;
    }[];
    expect(checks).toHaveLength(6);
    for (const check of checks) {
      expect(check.holds).toBe(true);
      expect(check.valid).toBe(true);
    }
  });

  it.effect.prop(
    "startRexBridge enforces Host pinning (421), Sec-Fetch-Site (403), exact CORS opt-in, Bearer-only auth (no ?token=), and bounded timeouts",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const offlineClient = createRexClient({ binary: null });
        const bridge = await startRexBridge({
          client: offlineClient,
          host: "127.0.0.1",
          port: 0,
          seedDemoIfNoServer: true,
          streamEvents: false,
        });
        try {
          // 1. DNS rebinding spoofed Host rejected with 421 even on /rex/health and with valid Bearer
          const rebind = await rawHttpRequest({
            headers: {
              authorization: `Bearer ${bridge.authToken}`,
              host: `${slug}.attacker.test:${bridge.port}`,
            },
            path: "/rex/health",
            port: bridge.port,
          });
          expect(rebind.status).toBe(421);
          expect(rebind.headers["access-control-allow-origin"]).toBeUndefined();

          // 2. W3C Sec-Fetch-Site: cross-site rejected with 403 even with valid Bearer
          const crossSite = await rawHttpRequest({
            headers: {
              authorization: `Bearer ${bridge.authToken}`,
              host: `127.0.0.1:${bridge.port}`,
              "sec-fetch-site": "cross-site",
            },
            path: "/rex/state",
            port: bridge.port,
          });
          expect(crossSite.status).toBe(403);

          // 3. Cross-port / foreign Origin rejected with 403 and zero wildcard CORS
          const foreignOrigin = await rawHttpRequest({
            headers: {
              authorization: `Bearer ${bridge.authToken}`,
              host: `127.0.0.1:${bridge.port}`,
              origin: `https://${slug}.evil.test`,
            },
            path: "/rex/state",
            port: bridge.port,
          });
          expect(foreignOrigin.status).toBe(403);
          expect(
            foreignOrigin.headers["access-control-allow-origin"]
          ).toBeUndefined();

          // 4. Query-string ?token= is rejected with 401 (strictly Authorization: Bearer)
          const queryTok = await rawHttpRequest({
            headers: { host: `127.0.0.1:${bridge.port}` },
            path: `/rex/state?token=${encodeURIComponent(bridge.authToken)}`,
            port: bridge.port,
          });
          expect(queryTok.status).toBe(401);

          // 5. Valid Bearer request succeeds with security headers and zero "*" CORS
          const validRes = await rawHttpRequest({
            headers: {
              authorization: `Bearer ${bridge.authToken}`,
              host: `127.0.0.1:${bridge.port}`,
            },
            path: "/rex/state",
            port: bridge.port,
          });
          expect(validRes.status).toBe(200);
          expect(
            validRes.headers["access-control-allow-origin"]
          ).toBeUndefined();
          expect(validRes.headers["x-content-type-options"]).toBe("nosniff");
          expect(validRes.headers["x-frame-options"]).toBe("DENY");
          expect(validRes.headers["referrer-policy"]).toBe("no-referrer");
          expect(validRes.headers["cross-origin-resource-policy"]).toBe(
            "same-origin"
          );
        } finally {
          await bridge.close();
        }

        // 6. Opt-in corsOrigins reflects ONLY exact allowlisted origin (never "*")
        const allowedOrigin = `http://localhost:${3100 + (slug.length % 100)}`;
        const corsBridge = await startRexBridge({
          client: createRexClient({ binary: null }),
          corsOrigins: [allowedOrigin, "*"],
          host: "127.0.0.1",
          port: 0,
          seedDemoIfNoServer: true,
          streamEvents: false,
        });
        try {
          const okPreflight = await rawHttpRequest({
            headers: {
              host: `127.0.0.1:${corsBridge.port}`,
              origin: allowedOrigin,
            },
            method: "OPTIONS",
            path: "/rex/state",
            port: corsBridge.port,
          });
          expect(okPreflight.status).toBe(204);
          expect(okPreflight.headers["access-control-allow-origin"]).toBe(
            allowedOrigin
          );
          expect(okPreflight.headers.vary).toBe("Origin");

          const badOrigin = await rawHttpRequest({
            headers: {
              host: `127.0.0.1:${corsBridge.port}`,
              origin: `https://${slug}.evil.test`,
            },
            method: "OPTIONS",
            path: "/rex/state",
            port: corsBridge.port,
          });
          expect(badOrigin.status).toBe(403);
          expect(
            badOrigin.headers["access-control-allow-origin"]
          ).toBeUndefined();
        } finally {
          await corsBridge.close();
        }

        // Timeout constants match hardened bounds
        expect(LOOPBACK_HTTP_HEADERS_TIMEOUT_MS).toBe(5000);
        expect(LOOPBACK_HTTP_REQUEST_TIMEOUT_MS).toBe(10_000);
        expect(LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS).toBe(5000);
        expect(LOOPBACK_HTTP_MAX_CONNECTIONS).toBe(64);
      }),
    { arbitrary: { runs: 3 } }
  );
});
