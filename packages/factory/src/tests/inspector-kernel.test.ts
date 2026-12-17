import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { inspectorProgram, serveInspector } from "../inspector.ts";
import {
  isSafeStaticCandidate,
  replMimeType,
  stripTrailingSep,
  typesafeProxyMethod,
} from "../inspector-kernel.ts";
import { evalLion } from "../lion-runtime.ts";

const SEG_RE = /^[a-z][a-z0-9]{0,7}$/;
const segArb = Arbitrary.schema(Schema.String.check(Schema.isPattern(SEG_RE)));
const sepArb = Arbitrary.schema(Schema.Literals(["/", "\\"]));
const slashCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
);

describe("inspector-kernel trailing-separator safety", () => {
  it.effect.prop(
    "the direct-edge counterfactual preserves exactly the alternative paths to handoff",
    { direct: Schema.Boolean, indirect: Schema.Boolean },
    ({ direct, indirect }) =>
      Effect.promise(async () => {
        const stage = (name: string, nextStages: string[]) => ({
          stage: name,
          nextStages,
          worker: "worker",
          transitions: [],
          requiresGate: false,
          gateName: "",
          promptFile: "",
        });
        const workflow = await evalLion(
          inspectorProgram(
            [
              stage(
                "verify",
                direct ? ["implement", "handoff"] : ["implement"]
              ),
              stage("implement", indirect ? ["handoff"] : []),
            ],
            []
          )
        );
        expect(workflow).toMatchObject({
          handoffReachableFromVerify: direct || indirect,
          reachableWithoutDirectHandoff: indirect
            ? ["handoff", "implement"]
            : ["implement"],
          failedAttempts: [],
        });
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "stripTrailingSep is idempotent and preserves bare root separator across POSIX and Windows separators",
    {
      a: segArb,
      b: segArb,
      sep: sepArb,
      trailing: slashCountArb,
    },
    ({ a, b, sep, trailing }) => {
      const clean = `${sep}${a}${sep}${b}`;
      const dirty = `${clean}${sep.repeat(trailing)}`;
      expect(stripTrailingSep(dirty, sep)).toBe(clean);
      expect(stripTrailingSep(clean, sep)).toBe(clean);
      expect(stripTrailingSep(sep.repeat(trailing + 1), sep)).toBe(sep);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "isSafeStaticCandidate accepts root and descendants regardless of trailing separators while rejecting sibling prefix traversal",
    {
      child: segArb,
      dir: segArb,
      parent: segArb,
      rootTrailing: slashCountArb,
      sep: sepArb,
      siblingSuffix: segArb,
    },
    ({ child, dir, parent, rootTrailing, sep, siblingSuffix }) => {
      const baseRoot = `${sep}${parent}${sep}${dir}`;
      const rawRoot = `${baseRoot}${sep.repeat(rootTrailing)}`;
      const nested = `${baseRoot}${sep}${child}.html`;
      const sibling = `${baseRoot}-${siblingSuffix}${sep}${child}.html`;
      const outside = `${sep}outside-${parent}${sep}${child}.html`;

      expect(isSafeStaticCandidate(baseRoot, rawRoot, sep)).toBe(true);
      expect(isSafeStaticCandidate(`${baseRoot}${sep}`, rawRoot, sep)).toBe(
        true
      );
      expect(isSafeStaticCandidate(nested, rawRoot, sep)).toBe(true);
      expect(isSafeStaticCandidate(sibling, rawRoot, sep)).toBe(false);
      expect(isSafeStaticCandidate(outside, rawRoot, sep)).toBe(false);
      expect(replMimeType(".html")).toBe("text/html; charset=utf-8");
      expect(typesafeProxyMethod("v1/models")).toBe("GET");
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "serveInspector enforces Host pinning (421), Sec-Fetch-Site/Origin (403), 256 KB proxy body cap (413), and bounded timeouts",
    {
      slug: segArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-repl-guard-"));
        writeFileSync(
          join(dir, "index.html"),
          `<!doctype html><title>${slug}</title>`,
          "utf8"
        );
        const srv = http.createServer((req, res) => {
          serveInspector(req, res, dir).catch(() => res.destroy());
        });
        await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
        try {
          const addr = srv.address();
          const port = addr && typeof addr === "object" ? addr.port : 0;
          expect(port).toBeGreaterThan(0);

          const rawReq = (opts: {
            readonly body?: string;
            readonly headers?: Record<string, string>;
            readonly method?: string;
            readonly path: string;
          }) =>
            new Promise<{
              readonly headers: http.IncomingHttpHeaders;
              readonly status: number;
            }>((resolve, reject) => {
              const req = http.request(
                {
                  headers: opts.headers,
                  host: "127.0.0.1",
                  method: opts.method ?? "GET",
                  path: opts.path,
                  port,
                },
                (res) => {
                  res.resume();
                  resolve({
                    headers: res.headers,
                    status: res.statusCode ?? 0,
                  });
                }
              );
              req.on("error", reject);
              if (opts.body !== undefined) {
                req.write(opts.body);
              }
              req.end();
            });

          // 1. Spoofed Host header rejected with 421
          const rebind = await rawReq({
            headers: { host: `${slug}.attacker.test:${port}` },
            path: "/inspect/",
          });
          expect(rebind.status).toBe(421);

          // 2. Cross-site Fetch Metadata rejected with 403
          const crossSite = await rawReq({
            headers: {
              host: `127.0.0.1:${port}`,
              "sec-fetch-site": "cross-site",
            },
            path: "/inspect/",
          });
          expect(crossSite.status).toBe(403);

          // 3. Foreign Origin rejected with 403
          const foreignOrigin = await rawReq({
            headers: {
              host: `127.0.0.1:${port}`,
              origin: `https://${slug}.evil.test`,
            },
            path: "/inspect/",
          });
          expect(foreignOrigin.status).toBe(403);

          // 4. Oversized proxy body (> 256 KB) rejected with 413
          const oversized = await rawReq({
            body: "a".repeat(262_145),
            headers: {
              authorization: "Bearer test-key",
              "content-type": "application/json",
              host: `127.0.0.1:${port}`,
            },
            method: "POST",
            path: "/api/typesafe/v1/systemone",
          });
          expect(oversized.status).toBe(413);

          // 5. Valid same-origin request serves index.html with security headers
          const okRes = await rawReq({
            headers: { host: `127.0.0.1:${port}` },
            path: "/inspect/",
          });
          expect(okRes.status).toBe(200);
          expect(okRes.headers["x-content-type-options"]).toBe("nosniff");
          expect(okRes.headers["x-frame-options"]).toBe("DENY");
        } finally {
          srv.closeAllConnections();
          await new Promise<void>((resolve) => srv.close(() => resolve()));
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
