import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { type OpsServerHandle, startOpsServer } from "../ops-server.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const rawOpsRequest = (opts: {
  readonly headers?: Record<string, string>;
  readonly method?: string;
  readonly path: string;
  readonly port: number;
}): Promise<{
  readonly headers: http.IncomingHttpHeaders;
  readonly status: number;
}> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        headers: opts.headers,
        host: "127.0.0.1",
        method: opts.method ?? "GET",
        path: opts.path,
        port: opts.port,
      },
      (res) => {
        res.resume();
        resolve({ headers: res.headers, status: res.statusCode ?? 0 });
      }
    );
    req.on("error", reject);
    req.end();
  });

describe("Lion Mission Control 4-predicate loopback HTTP security guard", () => {
  it.effect.prop(
    "enforces mode-0600 bearer token, Host pinning (421), Sec-Fetch-Site/Origin (403), SameSite=Strict cookie bootstrap, bounded timeouts, and explicit non-wildcard CORS",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-sec-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        let srv: OpsServerHandle | undefined;
        let corsSrv: OpsServerHandle | undefined;
        try {
          srv = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });
          const authHeaders = {
            Authorization: `Bearer ${srv.authToken}`,
          };

          // 1. Mode-0600 token file & Slowloris timeout bounds
          expect(srv.authToken.length).toBeGreaterThanOrEqual(24);
          expect(srv.launchUrl).toBe(`${srv.url}/?token=${srv.authToken}`);
          expect(existsSync(srv.tokenPath)).toBe(true);
          expect(statSync(srv.tokenPath).mode % 512).toBe(0o600);
          expect(readFileSync(srv.tokenPath, "utf8").trim()).toBe(
            srv.authToken
          );
          expect(srv.server.headersTimeout).toBe(5000);
          expect(srv.server.requestTimeout).toBe(10_000);
          expect(srv.server.keepAliveTimeout).toBe(5000);
          expect(srv.server.maxConnections).toBe(64);

          // 2. Unauthenticated & ?token= on API/SSE fail closed with 401
          expect((await fetch(`${srv.url}/`)).status).toBe(401);
          expect((await fetch(`${srv.url}/api/ops/ui`)).status).toBe(401);
          expect(
            (await fetch(`${srv.url}/api/ops/snapshot?token=${srv.authToken}`))
              .status
          ).toBe(401);
          expect(
            (await fetch(`${srv.url}/api/ops/events?token=${srv.authToken}`))
              .status
          ).toBe(401);

          // 3. DNS rebinding spoofed Host rejected with 421 even with valid Bearer token
          const rebind = await rawOpsRequest({
            headers: {
              authorization: `Bearer ${srv.authToken}`,
              host: `rebind-${slug}.evil.test:${srv.port}`,
            },
            path: "/api/ops/snapshot",
            port: srv.port,
          });
          expect(rebind.status).toBe(421);

          // 4. Cross-site Sec-Fetch-Site & cross-port Origin rejected with 403 (zero CORS reflection)
          const crossSite = await fetch(`${srv.url}/api/ops/snapshot`, {
            headers: {
              ...authHeaders,
              "Sec-Fetch-Site": "cross-site",
            },
          });
          expect(crossSite.status).toBe(403);

          const preflightDenied = await fetch(`${srv.url}/api/ops/action`, {
            headers: { Origin: "http://localhost:5173" },
            method: "OPTIONS",
          });
          expect(preflightDenied.status).toBe(403);
          expect(
            preflightDenied.headers.get("access-control-allow-origin")
          ).toBeNull();

          // 5. Launch URL sets HttpOnly SameSite=Strict cookie + embeds data-auth-token
          const indexRes = await fetch(srv.launchUrl);
          expect(indexRes.status).toBe(200);
          const setCookie = indexRes.headers.get("set-cookie") ?? "";
          expect(setCookie).toContain(`lion_ops_session=${srv.authToken}`);
          expect(setCookie).toContain("HttpOnly");
          expect(setCookie).toContain("SameSite=Strict");
          expect(indexRes.headers.get("x-content-type-options")).toBe(
            "nosniff"
          );
          expect(indexRes.headers.get("x-frame-options")).toBe("DENY");
          expect(await indexRes.text()).toContain(
            `data-auth-token="${srv.authToken}"`
          );

          // 6. Oversized POST body (> 256 KB) fails closed with 413
          const oversizedRes = await fetch(`${srv.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { type: "refresh" },
              pad: "x".repeat(262_200),
            }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(oversizedRes.status).toBe(413);

          const tokenPath = srv.tokenPath;
          await srv.close();
          srv = undefined;
          expect(existsSync(tokenPath)).toBe(false);

          // 7. Explicit opt-in corsOrigins reflects ONLY exact origin + Vary: Origin (never "*")
          const allowedOrigin = `http://localhost:${5100 + slug.length}`;
          corsSrv = await startOpsServer({
            corsOrigins: [allowedOrigin, "*"],
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });
          const okPreflight = await fetch(`${corsSrv.url}/api/ops/action`, {
            headers: { Origin: allowedOrigin },
            method: "OPTIONS",
          });
          expect(okPreflight.status).toBe(204);
          expect(okPreflight.headers.get("access-control-allow-origin")).toBe(
            allowedOrigin
          );
          expect(okPreflight.headers.get("vary")).toBe("Origin");

          const badPreflight = await fetch(`${corsSrv.url}/api/ops/action`, {
            headers: { Origin: `https://${slug}.evil.test` },
            method: "OPTIONS",
          });
          expect(badPreflight.status).toBe(403);
          expect(
            badPreflight.headers.get("access-control-allow-origin")
          ).toBeNull();
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          if (corsSrv !== undefined) {
            await corsSrv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
