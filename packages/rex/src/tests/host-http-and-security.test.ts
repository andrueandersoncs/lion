import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { RexWorkspaceConductor } from "../conductor.ts";
import { buildRecordCallbackForm } from "../conductor-forms.ts";
import {
  applyLoopbackHttpTimeouts,
  createSseHub,
  isLoopbackHost,
  listenHttpServer,
  readBodyBounded,
  timingSafeTokenEqual,
} from "../host-http.ts";
import {
  CORE_SUBPROCESS_ENV_KEYS,
  cleanGitEnv,
  containsCredentialSecretPattern,
  containsSecretAssignmentArg,
  filterSafeSubprocessEnv,
  isSensitiveEnvName,
  REPO_GIT_ENV_KEYS,
  redactCredentialSecrets,
} from "../host-security.ts";
import {
  HOST_HTTP_SSE_TLA_MODEL,
  LOOPBACK_HTTP_HEADERS_TIMEOUT_MS,
  LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS,
  LOOPBACK_HTTP_MAX_CONNECTIONS,
  LOOPBACK_HTTP_REQUEST_TIMEOUT_MS,
} from "../loopback-http-kernel.ts";
import {
  buildRexCallbackFact,
  buildRexCallbackProgram,
  REX_MCP_TOOLS,
} from "../mcp-kernel.ts";
import { filterRexSafeEnv } from "../shell-adapter.ts";

const SECRET_VAL_RE = /^[A-Za-z0-9_-]{8,24}$/;
const CUSTOM_GIT_ENV_KEY_RE = /^LION_TEST_[A-Z]{2,8}$/;

describe("Unified host-http, host-security, TLA+ model, and canonical rex_callback_event", () => {
  it.effect.prop(
    "HOST_HTTP_SSE_TLA_MODEL satisfies proof/invariant, proof/bmc (+ injected-bug counterexample), proof/liveness with wf, and proof/refines with proof/valid? = true",
    {
      seed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 1 }))
      ),
    },
    ({ seed }) =>
      Effect.gen(function* () {
        expect(seed).toBeGreaterThanOrEqual(1);
        const result = (yield* run(HOST_HTTP_SSE_TLA_MODEL, safeStdlib)) as {
          readonly bmcBugFound: boolean;
          readonly bmcSafeHolds: boolean;
          readonly bmcSafeValid: boolean;
          readonly livenessHolds: boolean;
          readonly livenessValid: boolean;
          readonly refinesHolds: boolean;
          readonly refinesValid: boolean;
          readonly safetyHolds: boolean;
          readonly safetyValid: boolean;
        };
        expect(result.safetyHolds).toBe(true);
        expect(result.safetyValid).toBe(true);
        expect(result.bmcSafeHolds).toBe(true);
        expect(result.bmcSafeValid).toBe(true);
        expect(result.bmcBugFound).toBe(true);
        expect(result.livenessHolds).toBe(true);
        expect(result.livenessValid).toBe(true);
        expect(result.refinesHolds).toBe(true);
        expect(result.refinesValid).toBe(true);
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "isLoopbackHost accepts 127.0.0.1, localhost, ::1, and [::1] and rejects external hosts",
    {
      badHost: Arbitrary.schema(
        Schema.Literals([
          "0.0.0.0",
          "192.168.1.1",
          "evil.example",
          "127.0.0.2",
          "",
        ])
      ),
      goodHost: Arbitrary.schema(
        Schema.Literals([
          "127.0.0.1",
          "localhost",
          "::1",
          "[::1]",
          " LOCALHOST ",
          " [::1] ",
        ])
      ),
    },
    ({ goodHost, badHost }) => {
      expect(isLoopbackHost(goodHost)).toBe(true);
      expect(isLoopbackHost(badHost)).toBe(false);
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "timingSafeTokenEqual is reflexive and rejects mutated or length-mismatched tokens",
    {
      token: Arbitrary.schema(
        Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(48))
      ),
    },
    ({ token }) => {
      expect(timingSafeTokenEqual(token, token)).toBe(true);
      expect(timingSafeTokenEqual(token, `${token}x`)).toBe(false);
      const flipped = `${token[0] === "a" ? "b" : "a"}${token.slice(1)}`;
      expect(timingSafeTokenEqual(token, flipped)).toBe(false);
    },
    { arbitrary: { runs: 24 } }
  );

  it.effect.prop(
    "listenHttpServer, applyLoopbackHttpTimeouts, readBodyBounded, and createSseHub enforce ceilings cleanly",
    {
      payload: Arbitrary.schema(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60))
      ),
    },
    ({ payload }) =>
      Effect.promise(async () => {
        const hub = createSseHub<string>();
        const server = http.createServer(async (req, res) => {
          if (req.url === "/body") {
            try {
              const text = await readBodyBounded(req, 32);
              res.writeHead(200, { "content-type": "text/plain" });
              res.end(text);
            } catch {
              res.writeHead(413, { "content-type": "application/json" });
              res.end(JSON.stringify({ error: "too_large" }));
            }
            return;
          }
          res.writeHead(200);
          res.end("ok");
        });
        applyLoopbackHttpTimeouts(server);
        expect(server.headersTimeout).toBe(LOOPBACK_HTTP_HEADERS_TIMEOUT_MS);
        expect(server.requestTimeout).toBe(LOOPBACK_HTTP_REQUEST_TIMEOUT_MS);
        expect(server.keepAliveTimeout).toBe(
          LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS
        );
        expect(server.maxConnections).toBe(LOOPBACK_HTTP_MAX_CONNECTIONS);
        await listenHttpServer(server, 0, "127.0.0.1");
        try {
          const port = (server.address() as AddressInfo).port;
          const res = await fetch(`http://127.0.0.1:${port}/body`, {
            body: payload,
            method: "POST",
          });
          if (Buffer.byteLength(payload, "utf8") <= 32) {
            expect(res.status).toBe(200);
            expect(await res.text()).toBe(
              Buffer.from(payload, "utf8").toString("utf8")
            );
          } else {
            expect(res.status).toBe(413);
          }
          expect(hub.size()).toBe(0);
          hub.closeAll();
        } finally {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "unified host-security scrubber preserves PWD + LC_CTYPE, excludes AUTHOR/AUTHORS false positives, and strips secrets",
    {
      secretKey: Arbitrary.schema(
        Schema.Literals([
          "OPENAI_API_KEY",
          "GH_TOKEN",
          "DB_PASSWORD",
          "SESSION_COOKIE",
          "AUTH_HEADER",
          "AWS_SECRET",
        ])
      ),
      secretVal: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SECRET_VAL_RE))
      ),
    },
    ({ secretKey, secretVal }) => {
      expect(CORE_SUBPROCESS_ENV_KEYS.has("PWD")).toBe(true);
      expect(CORE_SUBPROCESS_ENV_KEYS.has("LC_CTYPE")).toBe(true);
      expect(isSensitiveEnvName(secretKey)).toBe(true);
      expect(isSensitiveEnvName("GIT_AUTHOR_NAME")).toBe(false);
      expect(isSensitiveEnvName("AUTHORS")).toBe(false);

      const env = {
        LC_CTYPE: "UTF-8",
        LION_TRACE: "1",
        PATH: "/usr/bin",
        PWD: "/tmp",
        [secretKey]: secretVal,
      };
      const rexFiltered = filterRexSafeEnv(env);
      expect(rexFiltered.PWD).toBe("/tmp");
      expect(rexFiltered.LC_CTYPE).toBe("UTF-8");
      expect(rexFiltered.LION_TRACE).toBe("1");
      expect(rexFiltered[secretKey]).toBeUndefined();

      const allFiltered = filterSafeSubprocessEnv(env, { inherit: "all" });
      expect(allFiltered[secretKey]).toBeUndefined();
      expect(allFiltered.PWD).toBe("/tmp");

      expect(containsSecretAssignmentArg(`api_key=${secretVal}`)).toBe(true);
      expect(containsSecretAssignmentArg("--verbose")).toBe(false);
      expect(
        containsCredentialSecretPattern(
          "https://user:supersecret@db.internal/app"
        )
      ).toBe(true);
      expect(
        redactCredentialSecrets("https://user:supersecret@db.internal/app")
      ).toBe("https://[REDACTED]@db.internal/app");
    },
    { arbitrary: { runs: 18 } }
  );

  it.effect.prop(
    "RexWorkspaceConductor.recordCallback and buildRexCallbackProgram share canonical 6-column rex_callback_event schema",
    {
      blockId: Arbitrary.schema(
        Schema.Literals(["block:1", "block:2", "block:99"])
      ),
      sessionId: Arbitrary.schema(Schema.Literals(["sess:a", "sess:b"])),
      source: Arbitrary.schema(
        Schema.Literals(["lion-ui", "rex-canvas", "review-ui"])
      ),
    },
    ({ blockId, sessionId, source }) =>
      Effect.promise(async () => {
        const conductor = await RexWorkspaceConductor.create();
        const ts = 1_760_000_000_000;
        const seq = await conductor.recordCallback({
          blockId,
          id: `cb-${blockId}`,
          payload: { ok: true },
          sessionId,
          source,
          timestampMs: ts,
        });
        expect(seq).toBe(1);
        const rows = (await conductor.queryReadOnly([
          "query",
          [
            "rex_callback_event",
            "?id",
            "?sid",
            "?bid",
            "?src",
            "?payload",
            "?ts",
          ],
        ])) as readonly {
          readonly bid: string;
          readonly id: string;
          readonly sid: string;
          readonly src: string;
          readonly ts: number;
        }[];
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          bid: blockId,
          id: `cb-${blockId}`,
          sid: sessionId,
          src: source,
          ts,
        });
        const factForm = buildRecordCallbackForm(
          `cb-${blockId}`,
          sessionId,
          blockId,
          source,
          "{}",
          ts
        );
        const directFact = buildRexCallbackFact(
          `cb-${blockId}`,
          sessionId,
          blockId,
          source,
          "{}",
          ts
        );
        expect(factForm).toEqual(directFact);
        const prog = buildRexCallbackProgram(
          `cb-${blockId}`,
          sessionId,
          blockId,
          source,
          "{}",
          ts
        );
        expect(prog[2]).toEqual(directFact);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "cleanGitEnv strips all 15 canonical REPO_GIT_ENV_KEYS while preserving non-git env vars and REX_MCP_TOOLS declare additionalProperties: false",
    {
      customKey: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(CUSTOM_GIT_ENV_KEY_RE))
      ),
      customVal: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(SECRET_VAL_RE))
      ),
      gitKey: Arbitrary.schema(
        Schema.Literals([
          "GIT_ALTERNATE_OBJECT_DIRECTORIES",
          "GIT_COMMON_DIR",
          "GIT_CONFIG",
          "GIT_CONFIG_COUNT",
          "GIT_CONFIG_PARAMETERS",
          "GIT_DIR",
          "GIT_GRAFT_FILE",
          "GIT_IMPLICIT_WORK_TREE",
          "GIT_INDEX_FILE",
          "GIT_NO_REPLACE_OBJECTS",
          "GIT_OBJECT_DIRECTORY",
          "GIT_PREFIX",
          "GIT_REPLACE_REF_BASE",
          "GIT_SHALLOW_FILE",
          "GIT_WORK_TREE",
        ])
      ),
    },
    ({ customKey, customVal, gitKey }) => {
      expect(REPO_GIT_ENV_KEYS.size).toBe(15);
      expect(REPO_GIT_ENV_KEYS.has(gitKey)).toBe(true);
      const cleaned = cleanGitEnv({
        [customKey]: customVal,
        [gitKey]: "/tmp/leaked-hook",
      });
      expect(Object.hasOwn(cleaned, gitKey)).toBe(false);
      expect(cleaned[customKey]).toBe(customVal);
      for (const tool of REX_MCP_TOOLS) {
        expect(tool.inputSchema.additionalProperties).toBe(false);
      }
    },
    { arbitrary: { runs: 25 } }
  );
});
