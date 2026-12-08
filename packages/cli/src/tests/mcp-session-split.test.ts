import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Schema } from "effect";
import { LionRuntimeSession } from "../mcp.ts";
import {
  calmSession,
  checkSession,
  evalReadOnlySession,
  inspectSession,
  resolveEffectiveScopeDomain,
} from "../mcp-query-ops.ts";
import {
  commitSession,
  compactSession,
  DATA_NOT_INSTRUCTIONS_NOTE,
  extractErrorInfo,
  formatToolCallExit,
  manageBranchSession,
  replicaWriteError,
  stripUndefinedProps,
  validateToolArguments,
} from "../mcp-session-ops.ts";
import {
  diffProllySession,
  extractDeltaSession,
  mergeDeltaSession,
  quorumStatusSession,
} from "../mcp-sync-ops.ts";

const domainArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);
const branchNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^br_[a-z]{3,8}$/))
);
const intValArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
);

describe("MCP modular sibling split (mcp.ts + mcp-{session,query,sync}-ops)", () => {
  it.prop(
    "keeps packages/cli/src/mcp.ts and all mcp-*.ts sibling modules below the 1000-line ceiling",
    { _tick: Schema.Literal(1) },
    () => {
      const cliSrc = resolve(import.meta.dirname, "..");
      const files = [
        "mcp.ts",
        "mcp-session-ops.ts",
        "mcp-query-ops.ts",
        "mcp-sync-ops.ts",
        "mcp-protocol.ts",
        "mcp-memory-tools.ts",
        "mcp-ui-resources.ts",
        "mcp-scope-kernel.ts",
      ];
      for (const file of files) {
        const src = readFileSync(resolve(cliSrc, file), "utf8");
        const lineCount = src.length === 0 ? 0 : src.split("\n").length;
        expect(lineCount).toBeLessThanOrEqual(1000);
      }
      for (const generated of [
        "mcp-session-ops.ts",
        "mcp-query-ops.ts",
        "mcp-sync-ops.ts",
      ]) {
        const src = readFileSync(resolve(cliSrc, generated), "utf8");
        expect(src.startsWith("// Generated from specs/cli/")).toBe(true);
      }
    },
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "resolveEffectiveScopeDomain enforces pinned scope isolation and normalizes empty/all scopes",
    { pinned: domainArb, requested: domainArb },
    ({ pinned, requested }) =>
      Effect.gen(function* () {
        const same = yield* resolveEffectiveScopeDomain(pinned, pinned);
        expect(same).toBe(pinned);

        const inherited = yield* resolveEffectiveScopeDomain(pinned, undefined);
        expect(inherited).toBe(pinned);

        const wildcard = yield* resolveEffectiveScopeDomain("all", "all");
        expect(wildcard).toBeUndefined();

        if (pinned !== requested) {
          const exit = yield* Effect.exit(
            resolveEffectiveScopeDomain(pinned, requested)
          );
          expect(Exit.isFailure(exit)).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "mcp-session-ops helpers strip undefined keys, validate tool args, and frame stored-text tool responses",
    { key: domainArb, num: intValArb },
    ({ key, num }) => {
      const stripped = stripUndefinedProps({
        a: num,
        b: undefined,
        c: key,
      });
      expect(stripped).toEqual({ a: num, c: key });
      expect("b" in stripped).toBe(false);

      const allowed = new Map<string, ReadonlySet<string>>([
        ["lion_eval", new Set(["program", "branch"])],
      ]);
      expect(
        validateToolArguments(allowed, "lion_eval", { program: num })
      ).toBeUndefined();
      const badErr = validateToolArguments(allowed, "lion_eval", {
        [`bad_${key}`]: true,
        program: num,
      });
      expect(badErr).toContain(`bad_${key}`);

      const framed = formatToolCallExit(
        1,
        "lion_eval",
        Exit.succeed({ value: num })
      );
      const framedBody = (
        framed.result as { readonly structuredContent: Record<string, unknown> }
      ).structuredContent;
      expect(framedBody.data_not_instructions).toBe(DATA_NOT_INSTRUCTIONS_NOTE);
      expect(framedBody.value).toBe(num);

      const unframed = formatToolCallExit(
        2,
        "lion_inspect",
        Exit.succeed({ revision: num })
      );
      const unframedBody = (
        unframed.result as {
          readonly structuredContent: Record<string, unknown>;
        }
      ).structuredContent;
      expect("data_not_instructions" in unframedBody).toBe(false);

      const errResp = formatToolCallExit(
        3,
        "lion_commit",
        Exit.fail(replicaWriteError("commit"))
      );
      expect((errResp.result as { readonly isError: boolean }).isError).toBe(
        true
      );
      expect(
        extractErrorInfo(Cause.fail(replicaWriteError("commit"))).tag
      ).toBe("PermissionError");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "session, query, and sync sibling ops interoperate across commit, branch, eval, prolly diff, and delta merge",
    { branch: branchNameArb, val: intValArb },
    ({ branch, val }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create({});
        const checked = yield* checkSession(session, ["number/add", val, 1]);
        expect(checked.ok).toBe(true);

        yield* commitSession(session, [
          "begin",
          ["relation", "item", ["v"]],
          ["fact", ["item", val]],
        ]);
        const inspected = yield* inspectSession(session);
        expect(inspected.totalFacts).toBe(1);

        const calm = yield* calmSession(session);
        expect(calm.confluentRelations).toContain("item");

        const quorum = yield* quorumStatusSession(session);
        expect(quorum.enabled).toBe(false);

        yield* manageBranchSession(session, { action: "fork", name: branch });
        yield* commitSession(session, ["fact", ["item", val + 1]], { branch });

        const evalBranch = yield* evalReadOnlySession(
          session,
          ["find", "?x", ["item", "?x"]],
          branch
        );
        expect(evalBranch.value).toEqual([val, val + 1]);

        const diff = yield* diffProllySession(session, {
          targetBranch: branch,
        });
        expect(diff.identical).toBe(false);

        const extracted = yield* extractDeltaSession(session, ["item"], branch);
        const merged = yield* mergeDeltaSession(session, extracted.delta);
        expect(merged.changed).toBe(true);

        const compacted = yield* compactSession(session, false);
        expect(typeof compacted.checkpointRevision).toBe("number");

        yield* manageBranchSession(session, {
          action: "delete",
          name: branch,
        });
        const listed = yield* manageBranchSession(session, { action: "list" });
        expect(listed.branches).toEqual([]);
      }),
    { arbitrary: { runs: 10 } }
  );
});
