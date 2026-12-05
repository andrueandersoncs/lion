/**
 * Property-based tests for Stage-3 `@lionlang/cli` trace-to-memory followups:
 * 1. Hybrid BM25 + SPANN/IVF+RaBitQ ANN semantic retrieval (`lion_memory_query`
 *    with `semanticQuery` and direct `hybridSearchMemoryRows`) honoring tenant
 *    partitioning and live `LogicDatabase` `excise()` tombstones.
 * 2. Operator-gated `lion_memory_approve` enforced with constant-time
 *    `timingSafeEqual` over `LionMcpOptions.operatorToken`, tenant isolation,
 *    and atomic `memory_approval` / `proposal_rejection` commits.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";
import { hybridSearchMemoryRows } from "../memory-vector-index.ts";

const TAG_RE = /^[a-z][a-z0-9_-]{2,8}$/;
const SECRET_RE = /^[A-Za-z0-9]{24,30}$/;

const tagArb = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(TAG_RE)));
const secretArb = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(SECRET_RE)));

const callMcp = (
  session: LionRuntimeSession,
  id: number,
  name: string,
  args: Record<string, unknown>
) =>
  handleMcpRequest(session, {
    id,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { arguments: args, name },
  });

const makeCleanAtif = (tag: string) => ({
  schemaVersion: "ATIF-v1.6",
  sessionId: `sess-${tag}`,
  steps: [
    { content: `Run checks for ${tag}`, role: "user", status: "ok" },
    {
      content: `Verified ${tag} cleanly`,
      role: "tool",
      status: "ok",
      toolName: "lion-check",
    },
  ],
});

describe("@lionlang/cli Stage-3 hybrid BM25+ANN retrieval and operator lion_memory_approve", () => {
  it.effect.prop(
    "hybrid BM25+RaBitQ ANN semantic query honors tenant isolation & excise() tombstones, and lion_memory_approve enforces constant-time operatorToken gating",
    {
      opSecret: secretArb(),
      reviewer: tagArb(),
      topic: tagArb(),
    },
    ({ opSecret, reviewer, topic }) =>
      Effect.gen(function* () {
        const tenantA = { agent: "a1", org: `org-${topic}`, repo: "repo-a" };
        const tenantB = { agent: "b1", org: `org-${topic}`, repo: "repo-b" };

        // 1. Session WITHOUT operatorToken fails closed on lion_memory_approve
        const noTokSession = yield* LionRuntimeSession.create({});
        const noTokResp = yield* callMcp(
          noTokSession,
          101,
          "lion_memory_approve",
          {
            decision: "approved",
            operatorToken: opSecret,
            proposalId: "prop:missing",
            reviewer,
          }
        );
        expect((noTokResp?.result as { isError: boolean }).isError).toBe(true);
        expect(
          (noTokResp?.result as { content: readonly { text: string }[] })
            .content[0]?.text
        ).toContain("PermissionError");

        // 2. Session WITH operatorToken
        const session = yield* LionRuntimeSession.create({
          operatorToken: opSecret,
        });

        // Ingest clean traces for Tenant A and Tenant B
        yield* callMcp(session, 102, "lion_trace_ingest", {
          runId: `r-a-${topic}`,
          tenant: tenantA,
          trace: makeCleanAtif(topic),
          trustTier: "untrusted",
        });
        yield* callMcp(session, 103, "lion_trace_ingest", {
          runId: `r-b-${topic}`,
          tenant: tenantB,
          trace: makeCleanAtif(topic),
          trustTier: "untrusted",
        });

        // Distill two distinct procedures for Tenant A + one matching topic for Tenant B
        const fullScores = {
          atomic: 0.9,
          attribution: 0.95,
          distinct: 0.85,
          grounded: 0.95,
          selfContained: 0.9,
          useful: 0.9,
        };
        yield* callMcp(session, 104, "lion_memory_distill", {
          candidates: [
            {
              guidance: `Always run sqlite checkpoint vacuum and wal compaction for ${topic}`,
              id: `proc-sqlite-${topic}`,
              kind: "procedural_memory",
              scores: fullScores,
              stepIndices: [0, 1],
              topic: `sqlite-${topic}`,
            },
            {
              guidance:
                "Format CSS grid breakpoints for mobile viewport layout",
              id: `proc-css-${topic}`,
              kind: "procedural_memory",
              scores: fullScores,
              stepIndices: [0],
              topic: `css-${topic}`,
            },
          ],
          runId: `r-a-${topic}`,
          tenant: tenantA,
        });
        yield* callMcp(session, 105, "lion_memory_distill", {
          candidates: [
            {
              guidance: `Always run sqlite checkpoint vacuum in tenant B ${topic}`,
              id: `proc-tenantb-${topic}`,
              kind: "procedural_memory",
              scores: fullScores,
              stepIndices: [0],
              topic: `sqlite-${topic}`,
            },
          ],
          runId: `r-b-${topic}`,
          tenant: tenantB,
        });

        // 3. Hybrid BM25 + RaBitQ ANN semantic query ranks sqlite procedure #1 for Tenant A without leaking Tenant B
        const semQ = yield* callMcp(session, 106, "lion_memory_query", {
          limit: 2,
          relation: "procedural_memory",
          semanticQuery: `sqlite checkpoint compaction ${topic}`,
          tenant: tenantA,
        });
        const semRes = semQ?.result as {
          isError: boolean;
          structuredContent: {
            count: number;
            hybridStats?: { withinWaveBudget: boolean };
            rows: readonly {
              readonly _hybridScore?: number;
              readonly id: string;
            }[];
          };
        };
        expect(semRes.isError).toBe(false);
        expect(semRes.structuredContent.rows[0]?.id).toBe(
          `proc-sqlite-${topic}`
        );
        expect((semRes.structuredContent.rows[0]?._hybridScore ?? 0) > 0).toBe(
          true
        );
        expect(semRes.structuredContent.hybridStats?.withinWaveBudget).toBe(
          true
        );
        expect(
          semRes.structuredContent.rows.some(
            (r) => r.id === `proc-tenantb-${topic}`
          )
        ).toBe(false);

        // 4. Excise the top row -> both MCP query AND direct hybridSearchMemoryRows over stale cached rows exclude the excised row cleanly
        const stalePreExciseRows = [...semRes.structuredContent.rows];
        if (session.journal === undefined) {
          throw new Error("Expected active session.journal for excise test");
        }
        yield* session.journal.excise(
          (d) =>
            d.relation === "procedural_memory" &&
            d.tuple[0] === `proc-sqlite-${topic}`
        );
        const directHybridAfterExcise = yield* hybridSearchMemoryRows(
          session.database,
          stalePreExciseRows,
          {
            limit: 2,
            queryText: `sqlite checkpoint compaction ${topic}`,
            relation: "procedural_memory",
          }
        );
        expect(
          directHybridAfterExcise.hits.some(
            (h) => h.id === `proc-sqlite-${topic}`
          )
        ).toBe(false);
        const afterExcise = yield* callMcp(session, 107, "lion_memory_query", {
          limit: 2,
          relation: "procedural_memory",
          semanticQuery: `sqlite checkpoint compaction ${topic}`,
          tenant: tenantA,
        });
        const afterExciseRows = (
          afterExcise?.result as {
            structuredContent: { rows: readonly { readonly id: string }[] };
          }
        ).structuredContent.rows;
        expect(
          afterExciseRows.some((r) => r.id === `proc-sqlite-${topic}`)
        ).toBe(false);

        // 5. Operator-gated lion_memory_approve: wrong token (same length & diff length) fails closed
        const propIdA = `prop:proc-css-${topic}`;
        const propIdB = `prop:proc-tenantb-${topic}`;
        const flippedToken = `${opSecret.slice(0, -1)}${opSecret.endsWith("A") ? "B" : "A"}`;
        const badSameLen = yield* callMcp(session, 108, "lion_memory_approve", {
          decision: "approved",
          operatorToken: flippedToken,
          proposalId: propIdA,
          reviewer,
          tenant: tenantA,
        });
        expect((badSameLen?.result as { isError: boolean }).isError).toBe(true);

        const badDiffLen = yield* callMcp(session, 109, "lion_memory_approve", {
          decision: "approved",
          operatorToken: `${opSecret}-extra`,
          proposalId: propIdA,
          reviewer,
          tenant: tenantA,
        });
        expect((badDiffLen?.result as { isError: boolean }).isError).toBe(true);

        // Cross-tenant approve fails closed with TenantIsolationError
        const crossTenant = yield* callMcp(
          session,
          110,
          "lion_memory_approve",
          {
            decision: "approved",
            operatorToken: opSecret,
            proposalId: propIdB,
            reviewer,
            tenant: tenantA,
          }
        );
        expect((crossTenant?.result as { isError: boolean }).isError).toBe(
          true
        );
        expect(
          (crossTenant?.result as { content: readonly { text: string }[] })
            .content[0]?.text
        ).toContain("TenantIsolationError");

        // Valid operatorToken approves proposal A -> commits host-only memory_approval
        const approved = yield* callMcp(session, 111, "lion_memory_approve", {
          decision: "approved",
          note: "verified by operator",
          operatorToken: opSecret,
          proposalId: propIdA,
          reviewer,
          tenant: tenantA,
        });
        const appRes = approved?.result as {
          isError: boolean;
          structuredContent: {
            decision: string;
            memoryId: string;
            ok: boolean;
            proposalId: string;
          };
        };
        expect(appRes.isError).toBe(false);
        expect(appRes.structuredContent).toMatchObject({
          decision: "approved",
          memoryId: `proc-css-${topic}`,
          ok: true,
          proposalId: propIdA,
        });

        // Reject proposal B -> transitions status to rejected & commits proposal_rejection
        const rejected = yield* callMcp(session, 112, "lion_memory_approve", {
          decision: "rejected",
          note: "not generalizable",
          operatorToken: opSecret,
          proposalId: propIdB,
          reviewer,
          tenant: tenantB,
        });
        expect((rejected?.result as { isError: boolean }).isError).toBe(false);

        const auditB = yield* callMcp(session, 113, "lion_memory_audit", {
          tenant: tenantB,
        });
        expect(
          (
            auditB?.result as {
              structuredContent: { pendingProposalCount: number };
            }
          ).structuredContent.pendingProposalCount
        ).toBe(0);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "lion mcp --operator-token / LION_MCP_OPERATOR_TOKEN wires operatorToken into MCP session fail-closed gating",
    {
      secret: secretArb(),
      wrongSecret: secretArb(),
    },
    ({ secret, wrongSecret }) =>
      Effect.gen(function* () {
        const badSecret =
          wrongSecret === secret ? `${wrongSecret}z` : wrongSecret;
        const session = yield* LionRuntimeSession.create({
          operatorToken: secret,
        });
        expect(session.operatorToken).toBe(secret);

        const denied = yield* callMcp(session, 201, "lion_memory_approve", {
          decision: "approved",
          operatorToken: badSecret,
          proposalId: "prop:missing",
          reviewer: "op",
        });
        expect((denied?.result as { isError: boolean }).isError).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );
});
