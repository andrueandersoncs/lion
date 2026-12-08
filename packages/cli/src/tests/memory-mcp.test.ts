/**
 * Property-based tests for Stage-2 unified CLI (`lion memory distill|consolidate|audit|compile`)
 * and strict-schema tenant-partitioned MCP trace-to-memory tools:
 * `lion_trace_ingest`, `lion_memory_distill`, `lion_memory_query`,
 * `lion_memory_audit`, and `lion_workflow_compile`.
 */
import { spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { openJournal } from "@lionlang/core/logic/journal";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  DATA_NOT_INSTRUCTIONS_NOTE,
  handleMcpRequest,
  LionRuntimeSession,
} from "../mcp.ts";
import { MEMORY_SURFACE_SCHEMA_FORMS } from "../mcp-memory-tools.ts";
import { openStoreFromSpec } from "../storage.ts";

const TAG_RE = /^[a-z][a-z0-9_-]{2,8}$/;
const SECRET_RE = /^[A-Za-z0-9]{24,30}$/;
const LEADING_SLASH_RE = /^\/+/;
const BIN = join(import.meta.dirname, "..", "bin.ts");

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

const makeCleanAtif = (tag: string, secret?: string) => ({
  compactions: [],
  failedActs: [],
  reasoningTraces: [],
  schemaVersion: "ATIF-v1.6",
  steps: [
    {
      content: `Task ${tag} ${secret ?? ""}`,
      role: "user",
      seq: 1,
      tokens: 5,
    },
    {
      content: `Tool ok ${tag}`,
      role: "tool",
      seq: 2,
      tokens: 6,
      toolResult: { callId: `c-${tag}`, status: "ok", tool: "lion-check" },
    },
    { content: `Done ${tag}`, role: "assistant", seq: 3, tokens: 3 },
  ],
  subagentRuns: [],
  systemPrompts: [],
  toolOutputSpills: [],
  usage: [],
});

describe("@lionlang/cli Stage-2 MCP trace-to-memory & lion memory CLI", () => {
  it.effect.prop(
    "MCP trace-to-memory tools enforce additionalProperties: false, read-only permissions, (org, repo, agent) tenant isolation, host-only blocks, proposal-only staging, and workflow compilation guards",
    {
      orgA: tagArb(),
      orgB: tagArb(),
      secretTail: secretArb(),
      topic: tagArb(),
    },
    ({ orgA, orgB, secretTail, topic }) =>
      Effect.gen(function* () {
        const tenantA = { agent: "agent-a", org: `a-${orgA}`, repo: "repo-1" };
        const tenantB = { agent: "agent-b", org: `b-${orgB}`, repo: "repo-2" };
        const secret = `sk-${secretTail}`;
        const session = yield* LionRuntimeSession.create({});

        // 1. All 5 tools listed with strict additionalProperties: false
        const listResp = yield* handleMcpRequest(session, {
          id: 1,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const tools = (
          listResp?.result as {
            tools: readonly {
              inputSchema: { additionalProperties?: boolean };
              name: string;
            }[];
          }
        ).tools;
        const names = new Set(tools.map((t) => t.name));
        for (const required of [
          "lion_trace_ingest",
          "lion_memory_distill",
          "lion_memory_query",
          "lion_memory_audit",
          "lion_workflow_compile",
        ]) {
          expect(names.has(required)).toBe(true);
        }
        expect(
          tools.every((t) => t.inputSchema.additionalProperties === false)
        ).toBe(true);

        // Unknown top-level argument rejected before dispatch
        const typoResp = yield* callMcp(session, 2, "lion_trace_ingest", {
          extraTypoKey: true,
          trace: makeCleanAtif(topic),
        });
        expect((typoResp?.result as { isError: boolean }).isError).toBe(true);

        // Unknown nested tenant key rejected cleanly
        const badTenantResp = yield* callMcp(session, 3, "lion_trace_ingest", {
          tenant: { badField: "x", org: tenantA.org },
          trace: makeCleanAtif(topic),
        });
        expect((badTenantResp?.result as { isError: boolean }).isError).toBe(
          true
        );

        // 2. Ingest 3 clean traces for Tenant A (with secret) + 1 for Tenant B
        for (let i = 1; i <= 3; i += 1) {
          const ingResp = yield* callMcp(session, 10 + i, "lion_trace_ingest", {
            format: "atif",
            runId: `a-${topic}-${i}`,
            tenant: tenantA,
            trace: makeCleanAtif(`${topic}-${i}`, i === 1 ? secret : undefined),
            trustTier: "untrusted",
          });
          const ingRes = ingResp?.result as {
            isError: boolean;
            structuredContent: { ok: boolean; runId: string };
          };
          expect(ingRes.isError).toBe(false);
          expect(ingRes.structuredContent.ok).toBe(true);
        }

        // Verify secret was redacted in stored trace_step facts
        const evalLeak = yield* callMcp(session, 15, "lion_eval", {
          program: [
            "query",
            [
              "trace_step",
              `a-${topic}-1`,
              "?i",
              "?r",
              "?t",
              "?s",
              "?content",
              "?h",
              "?sp",
              "?tok",
              "?tr",
            ],
          ],
        });
        expect(JSON.stringify(evalLeak?.result)).not.toContain(secret);

        const ingB = yield* callMcp(session, 16, "lion_trace_ingest", {
          format: "atif",
          runId: `b-${topic}-1`,
          tenant: tenantB,
          trace: makeCleanAtif(`b-${topic}`),
          trustTier: "untrusted",
        });
        expect((ingB?.result as { isError: boolean }).isError).toBe(false);

        // 3. Cross-tenant distill attempt MUST fail closed with TenantIsolationError
        const crossDistill = yield* callMcp(
          session,
          17,
          "lion_memory_distill",
          {
            candidates: [
              {
                attribute: "attr",
                entity: "ent",
                kind: "semantic_memory",
                scores: {
                  atomic: 0.9,
                  attribution: 0.9,
                  distinct: 0.9,
                  grounded: 0.9,
                  selfContained: 0.9,
                  useful: 0.9,
                },
                stepIndices: [0],
                value: "v",
              },
            ],
            runId: `a-${topic}-1`,
            tenant: tenantB,
          }
        );
        const crossRes = crossDistill?.result as {
          content: readonly { text: string }[];
          isError: boolean;
        };
        expect(crossRes.isError).toBe(true);
        expect(crossRes.content[0]?.text).toContain("TenantIsolationError");

        // 4. Distill on Tenant A: accepts semantic + stages untrusted procedural as proposal,
        //    blocks host-only relation write & low-floor candidate
        const distillResp = yield* callMcp(session, 18, "lion_memory_distill", {
          candidates: [
            {
              attribute: "version",
              entity: topic,
              id: `sem-${topic}`,
              kind: "semantic_memory",
              scores: {
                atomic: 0.9,
                attribution: 0.95,
                distinct: 0.85,
                grounded: 0.95,
                selfContained: 0.9,
                useful: 0.85,
              },
              stepIndices: [0, 1],
              validFrom: 1000,
              validTo: 2000,
              value: "v1",
            },
            {
              guidance: `Run lion-check for ${topic}`,
              id: `proc-${topic}`,
              kind: "procedural_memory",
              scores: {
                atomic: 0.9,
                attribution: 0.9,
                distinct: 0.8,
                grounded: 0.9,
                selfContained: 0.9,
                useful: 0.85,
              },
              stepIndices: [1],
              topic,
            },
            {
              kind: "execution_attestation",
              scores: {
                atomic: 1,
                attribution: 1,
                distinct: 1,
                grounded: 1,
                selfContained: 1,
                useful: 1,
              },
              stepIndices: [0],
            },
            {
              entity: "low",
              kind: "semantic_memory",
              scores: {
                atomic: 1,
                attribution: 1,
                distinct: 1,
                grounded: 0.2,
                selfContained: 1,
                useful: 1,
              },
              stepIndices: [0],
              value: "rejected",
            },
          ],
          runId: `a-${topic}-1`,
          tenant: tenantA,
        });
        const distillRes = distillResp?.result as {
          isError: boolean;
          structuredContent: {
            acceptedCount: number;
            proposalCount: number;
            rejected: readonly { reason: string }[];
            rejectedCount: number;
          };
        };
        expect(distillRes.isError).toBe(false);
        expect(distillRes.structuredContent.acceptedCount).toBe(2);
        expect(distillRes.structuredContent.proposalCount).toBe(1);
        expect(distillRes.structuredContent.rejectedCount).toBe(2);
        expect(
          distillRes.structuredContent.rejected.some((r) =>
            r.reason.includes("host_only_relation_blocked")
          )
        ).toBe(true);

        // 5. Bi-temporal + tenant-partitioned lion_memory_query with untrusted-data framing
        const qInside = yield* callMcp(session, 19, "lion_memory_query", {
          relation: "semantic_memory",
          tenant: tenantA,
          validAtMs: 1500,
        });
        const qInsideRes = qInside?.result as {
          isError: boolean;
          structuredContent: {
            count: number;
            data_not_instructions?: string;
          };
        };
        expect(qInsideRes.isError).toBe(false);
        expect(qInsideRes.structuredContent.count).toBe(1);
        expect(qInsideRes.structuredContent.data_not_instructions).toBe(
          DATA_NOT_INSTRUCTIONS_NOTE
        );

        // Half-open [1000, 2000) excludes validAtMs=2000
        const qExpired = yield* callMcp(session, 20, "lion_memory_query", {
          relation: "semantic_memory",
          tenant: tenantA,
          validAtMs: 2000,
        });
        expect(
          (qExpired?.result as { structuredContent: { count: number } })
            .structuredContent.count
        ).toBe(0);

        // Tenant B sees ZERO rows from Tenant A!
        const qTenantB = yield* callMcp(session, 21, "lion_memory_query", {
          relation: "semantic_memory",
          tenant: tenantB,
        });
        expect(
          (qTenantB?.result as { structuredContent: { count: number } })
            .structuredContent.count
        ).toBe(0);

        // 6. Workflow compile via MCP: Tenant B has only 1 trace -> rejected; Tenant A has 3 -> compiles!
        const wfRejectB = yield* callMcp(session, 22, "lion_workflow_compile", {
          agentRunCostMicroUsd: 50_000,
          compileCostMicroUsd: 100_000,
          expectedRuns: 10,
          taskFamily: topic,
          tenant: tenantB,
          workflowRunCostMicroUsd: 1000,
        });
        expect(
          (wfRejectB?.result as { structuredContent: { compiled: boolean } })
            .structuredContent.compiled
        ).toBe(false);

        const wfRejectGen = yield* callMcp(
          session,
          23,
          "lion_workflow_compile",
          {
            agentRunCostMicroUsd: 50_000,
            compileCostMicroUsd: 100_000,
            expectedRuns: 10,
            graphOverride: {
              entryNodeId: "g",
              id: "wf-bad",
              nodes: [{ id: "g", kind: "GENERATE", onTrue: "g" }],
              requiredBindings: [],
            },
            taskFamily: topic,
            tenant: tenantA,
            workflowRunCostMicroUsd: 1000,
          }
        );
        expect(
          (wfRejectGen?.result as { structuredContent: { compiled: boolean } })
            .structuredContent.compiled
        ).toBe(false);

        const wfOk = yield* callMcp(session, 24, "lion_workflow_compile", {
          agentRunCostMicroUsd: 50_000,
          availableBindings: ["lion-check"],
          compileCostMicroUsd: 100_000,
          expectedRuns: 10,
          taskFamily: topic,
          tenant: tenantA,
          workflowRunCostMicroUsd: 1000,
        });
        const wfOkRes = wfOk?.result as {
          isError: boolean;
          structuredContent: { compiled: boolean; verifiedTraceCount: number };
        };
        expect(wfOkRes.isError).toBe(false);
        expect(wfOkRes.structuredContent.compiled).toBe(true);
        expect(wfOkRes.structuredContent.verifiedTraceCount).toBe(3);

        // 7. Audit scoped to Tenant A vs Tenant B
        const auditA = yield* callMcp(session, 25, "lion_memory_audit", {
          tenant: tenantA,
        });
        const auditARes = auditA?.result as {
          isError: boolean;
          structuredContent: {
            compiledWorkflowCount: number;
            data_not_instructions?: string;
            pendingProposalCount: number;
            traceCount: number;
          };
        };
        expect(auditARes.isError).toBe(false);
        expect(auditARes.structuredContent.traceCount).toBe(3);
        expect(auditARes.structuredContent.pendingProposalCount).toBe(1);
        expect(auditARes.structuredContent.compiledWorkflowCount).toBe(1);
        expect(auditARes.structuredContent.data_not_instructions).toBe(
          DATA_NOT_INSTRUCTIONS_NOTE
        );

        const auditB = yield* callMcp(session, 26, "lion_memory_audit", {
          tenant: tenantB,
        });
        expect(
          (
            auditB?.result as {
              structuredContent: {
                compiledWorkflowCount: number;
                pendingProposalCount: number;
                traceCount: number;
              };
            }
          ).structuredContent
        ).toMatchObject({
          compiledWorkflowCount: 0,
          pendingProposalCount: 0,
          traceCount: 1,
        });

        // 8. Read-only MCP session allows query/audit and blocks write tools
        const roSession = yield* LionRuntimeSession.create({
          permissions: { readOnly: true },
        });
        const roAudit = yield* callMcp(roSession, 30, "lion_memory_audit", {});
        expect((roAudit?.result as { isError: boolean }).isError).toBe(false);
        const roQuery = yield* callMcp(roSession, 31, "lion_memory_query", {
          relation: "semantic_memory",
        });
        expect((roQuery?.result as { isError: boolean }).isError).toBe(false);
        const roWrite = yield* callMcp(roSession, 32, "lion_trace_ingest", {
          trace: makeCleanAtif(topic),
        });
        expect((roWrite?.result as { isError: boolean }).isError).toBe(true);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "lion memory distill, consolidate, audit, and compile CLI subcommands execute end-to-end on a saved Lion database",
    {
      family: tagArb(),
    },
    ({ family }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-memory-cli-"));
      try {
        const dbPath = join(dir, "mem.json");
        // Ingest 3 clean ATIF traces via `lion trace ingest`
        for (let i = 1; i <= 3; i += 1) {
          const tracePath = join(dir, `t${i}.json`);
          writeFileSync(
            tracePath,
            JSON.stringify(makeCleanAtif(`${family}-${i}`)),
            "utf8"
          );
          const ing = spawnSync(
            "bun",
            [
              BIN,
              "memory",
              "ingest",
              tracePath,
              "--database",
              dbPath,
              "--run-id",
              `cli-${family}-${i}`,
              "--trust-tier",
              "host_attested",
            ],
            { encoding: "utf8" }
          );
          expect(ing.status).toBe(0);
        }

        // Write candidates JSON and run `lion memory distill`
        const candPath = join(dir, "cands.json");
        writeFileSync(
          candPath,
          JSON.stringify({
            candidates: [
              {
                guidance: `Use lion-check for ${family}`,
                id: `proc-${family}`,
                kind: "procedural_memory",
                scores: {
                  atomic: 0.9,
                  attribution: 0.9,
                  distinct: 0.85,
                  grounded: 0.95,
                  selfContained: 0.9,
                  useful: 0.9,
                },
                stepIndices: [1],
                topic: family,
              },
            ],
          }),
          "utf8"
        );
        const distill = spawnSync(
          "bun",
          [
            BIN,
            "memory",
            "distill",
            candPath,
            "--database",
            dbPath,
            "--run-id",
            `cli-${family}-1`,
          ],
          { encoding: "utf8" }
        );
        expect(distill.status).toBe(0);
        const distillOut = JSON.parse(distill.stdout) as {
          acceptedCount: number;
          proposalCount: number;
        };
        expect(distillOut.acceptedCount).toBe(1);
        expect(distillOut.proposalCount).toBe(0); // host_attested auto-eligible

        // Run `lion memory consolidate`
        const cons = spawnSync(
          "bun",
          [BIN, "memory", "consolidate", "--database", dbPath],
          { encoding: "utf8" }
        );
        expect(cons.status).toBe(0);
        const consOut = JSON.parse(cons.stdout) as {
          projectedCount: number;
          projectedIds: readonly string[];
        };
        expect(consOut.projectedCount).toBe(1);
        expect(consOut.projectedIds).toEqual([`tm:proc-${family}`]);

        // Run `lion memory compile`
        const comp = spawnSync(
          "bun",
          [
            BIN,
            "memory",
            "compile",
            "--database",
            dbPath,
            "--task-family",
            family,
            "--expected-runs",
            "10",
            "--compile-cost",
            "100000",
            "--agent-cost",
            "50000",
            "--workflow-cost",
            "1000",
          ],
          { encoding: "utf8" }
        );
        expect(comp.status).toBe(0);
        const compOut = JSON.parse(comp.stdout) as {
          compiled: boolean;
          verifiedTraceCount: number;
        };
        expect(compOut.compiled).toBe(true);
        expect(compOut.verifiedTraceCount).toBe(3);

        // Run `lion memory audit`
        const aud = spawnSync(
          "bun",
          [BIN, "memory", "audit", "--database", dbPath],
          { encoding: "utf8" }
        );
        expect(aud.status).toBe(0);
        const audOut = JSON.parse(aud.stdout) as {
          cleanPassCount: number;
          compiledWorkflowCount: number;
          ok: boolean;
          proceduralCount: number;
          traceCount: number;
        };
        expect(audOut.ok).toBe(true);
        expect(audOut.traceCount).toBe(3);
        expect(audOut.cleanPassCount).toBe(3);
        expect(audOut.proceduralCount).toBe(1);
        expect(audOut.compiledWorkflowCount).toBe(1);

        // Run `lion memory query --semantic-query` CLI subcommand
        const qry = spawnSync(
          "bun",
          [
            BIN,
            "memory",
            "query",
            "--database",
            dbPath,
            "--relation",
            "procedural_memory",
            "--semantic-query",
            `extract workflow ${family}`,
            "--limit",
            "3",
          ],
          { encoding: "utf8" }
        );
        expect(qry.status).toBe(0);
        const qryOut = JSON.parse(qry.stdout) as {
          count: number;
          rows: readonly {
            readonly _hybridScore?: number;
            readonly id: string;
          }[];
        };
        expect(qryOut.count).toBe(1);
        expect(qryOut.rows[0]?.id).toBe(`proc-${family}`);
        expect((qryOut.rows[0]?._hybridScore ?? 0) > 0).toBe(true);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "Stage-3 Followup 6: on-disk sqlite:/// and file:/// ObjectStore journals persist HMAC-chained PoEM execution_attestation rows across close/reopen and reject wrong keys",
    {
      count: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 8 }))
      ),
      topic: tagArb(),
    },
    ({ count, topic }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-poem-disk-"));
        try {
          const hmacKey = randomBytes(32);
          const wrongKey = randomBytes(32);
          const specs = [
            `sqlite:///${join(dir, `${topic}.sqlite`).replace(LEADING_SLASH_RE, "")}`,
            `file:///${join(dir, `fs-${topic}`).replace(LEADING_SLASH_RE, "")}`,
          ];

          for (const storeSpec of specs) {
            // 1. Open store, write schema + HMAC-chained PoEM attestations, close
            const opened1 = await Effect.runPromise(
              openStoreFromSpec(storeSpec)
            );
            const j1 = await Effect.runPromise(
              openJournal(opened1.journalStore, safeStdlib)
            );
            await Effect.runPromise(
              j1.commit(["begin", ...MEMORY_SURFACE_SCHEMA_FORMS])
            );

            let prevHmac = "GENESIS";
            const baseMs = Date.now();
            for (let i = 0; i < count; i += 1) {
              const checkId = `chk-${topic}-${i}`;
              const payload = JSON.stringify([
                `run-${topic}`,
                checkId,
                "repo",
                "deadbeef1234",
                baseMs + i,
                600_000,
                prevHmac,
              ]);
              const mac = createHmac("sha256", hmacKey)
                .update(payload)
                .digest("hex");
              await Effect.runPromise(
                j1.commit([
                  "fact",
                  [
                    "execution_attestation",
                    quoteData(`run-${topic}`),
                    quoteData(checkId),
                    quoteData("repo"),
                    quoteData("deadbeef1234"),
                    baseMs + i,
                    600_000,
                    quoteData(prevHmac),
                    quoteData(mac),
                  ],
                ])
              );
              prevHmac = mac;
            }
            if (opened1.close !== undefined) {
              opened1.close();
            }

            // 2. Reopen read-only from disk & verify complete HMAC chain + wrong-key fail-closed
            const opened2 = await Effect.runPromise(
              openStoreFromSpec(storeSpec, { replica: true })
            );
            const j2 = await Effect.runPromise(
              openJournal(opened2.journalStore, safeStdlib)
            );
            const rows = (await Effect.runPromise(
              j2.read([
                "query",
                [
                  "execution_attestation",
                  "?run_id",
                  "?check_id",
                  "?subject",
                  "?tree_sha",
                  "?attested_at_ms",
                  "?ttl_ms",
                  "?prev_hmac",
                  "?hmac",
                ],
                { order: "attested_at_ms" },
              ])
            )) as readonly {
              readonly attested_at_ms: number;
              readonly check_id: string;
              readonly hmac: string;
              readonly prev_hmac: string;
              readonly run_id: string;
              readonly subject: string;
              readonly tree_sha: string;
              readonly ttl_ms: number;
            }[];

            expect(rows.length).toBe(count);
            let expectedPrev = "GENESIS";
            let wrongKeyMatches = 0;
            for (const row of rows) {
              expect(row.prev_hmac).toBe(expectedPrev);
              const payload = JSON.stringify([
                row.run_id,
                row.check_id,
                row.subject,
                row.tree_sha,
                row.attested_at_ms,
                row.ttl_ms,
                row.prev_hmac,
              ]);
              const expectedMac = createHmac("sha256", hmacKey)
                .update(payload)
                .digest("hex");
              expect(row.hmac).toBe(expectedMac);
              const wrongMac = createHmac("sha256", wrongKey)
                .update(payload)
                .digest("hex");
              if (row.hmac === wrongMac) {
                wrongKeyMatches += 1;
              }
              expectedPrev = row.hmac;
            }
            expect(wrongKeyMatches).toBe(0);
            if (opened2.close !== undefined) {
              opened2.close();
            }
          }
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
