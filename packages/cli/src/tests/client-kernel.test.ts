import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  appendOptionalQuery,
  buildClientHeaders,
  buildClientRouteUrl,
  extractClientErrorPayload,
  parseRawSseBlock,
  stripTrailingSlashes,
} from "../client-helpers.ts";
import {
  clampMaxOccRetries,
  isOccConflictError,
  shouldRetryOccConflict,
  totalOccAttemptsBudget,
} from "../client-kernel.ts";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 50 }))
);
const statusArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 200, maximum: 599 }))
);
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,12}$/))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("cli client-kernel and client-helpers", () => {
  it.prop(
    "clampMaxOccRetries, shouldRetryOccConflict, and totalOccAttemptsBudget enforce verified OCC bounds",
    {
      attempt: intArb,
      isConflictTag: boolArb,
      maxRetries: intArb,
      status: statusArb,
    },
    ({ attempt, isConflictTag, maxRetries, status }) => {
      const clamped = clampMaxOccRetries(maxRetries);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clampMaxOccRetries(clamped)).toBe(clamped);
      expect(totalOccAttemptsBudget(maxRetries)).toBe(clamped + 1);
      expect(isOccConflictError(status, isConflictTag)).toBe(
        status === 409 || isConflictTag
      );
      expect(
        shouldRetryOccConflict(status, isConflictTag, attempt, maxRetries)
      ).toBe(
        (status === 409 || isConflictTag) && attempt >= 1 && attempt <= clamped
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "URL routing, header construction, query encoding, error extraction, and SSE parsing stay deterministic",
    {
      branch: slugArb,
      evName: slugArb,
      pathSeg: slugArb,
      status: statusArb,
      tenant: slugArb,
      token: slugArb,
    },
    ({ branch, evName, pathSeg, status, tenant, token }) => {
      const base = stripTrailingSlashes("http://127.0.0.1:8080///");
      expect(base).toBe("http://127.0.0.1:8080");
      expect(buildClientRouteUrl(base, `/v1/${pathSeg}`, tenant, false)).toBe(
        `${base}/v1/tenants/${tenant}/v1/${pathSeg}`
      );
      expect(buildClientRouteUrl(base, `/v1/${pathSeg}`, tenant, true)).toBe(
        `${base}/v1/${pathSeg}`
      );

      const headers = buildClientHeaders(token, true);
      expect(headers.authorization).toBe(`Bearer ${token}`);
      expect(headers["content-type"]).toContain("application/json");
      expect(buildClientHeaders(undefined, false)).toEqual({});

      expect(
        appendOptionalQuery(`/v1/${pathSeg}`, [
          ["branch", branch],
          ["unused", undefined],
        ])
      ).toBe(`/v1/${pathSeg}?branch=${branch}`);
      expect(
        appendOptionalQuery(`/v1/${pathSeg}`, [["unused", undefined]])
      ).toBe(`/v1/${pathSeg}`);

      const fallbackErr = extractClientErrorPayload({}, status, "Fail");
      expect(fallbackErr).toEqual({
        message: `HTTP ${status} Fail`,
        tag: "HttpError",
      });
      const explicitErr = extractClientErrorPayload(
        { error: "conflict", tag: "ConflictError" },
        status,
        "Fail"
      );
      expect(explicitErr).toEqual({
        message: "conflict",
        tag: "ConflictError",
      });

      const sse = parseRawSseBlock(`event: ${evName}\ndata: {"ok":true}`);
      expect(sse).toEqual({ dataJson: '{"ok":true}', eventName: evName });
      expect(parseRawSseBlock(`event: ${evName}`)).toBeUndefined();
    },
    { arbitrary: { runs: 50 } }
  );
});
