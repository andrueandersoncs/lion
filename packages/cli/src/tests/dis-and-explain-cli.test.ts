import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  DatalogEngine,
  type JsonExpr,
  loadDatabase,
  saveDatabase,
} from "@lionlang/core";
import { MemoryObjectStore, openDistributedStore } from "@lionlang/store";
import { Arbitrary, Effect, Schema } from "effect";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const runCli = (args: readonly string[]) =>
  spawnSync("bun", [BIN, ...args], { encoding: "utf8" });

describe("lion CLI dis & explain commands and MCP explain/dis flags", () => {
  it.prop(
    "lion dis supports commit, branches, branch, diff, merge, audit --deep, gc (with GcRootsStore pin/unpin), and delete-branch over sqlite:// and file:// stores",
    {
      a: between(1, 50),
      b: between(51, 100),
      useSqlite: Arbitrary.schema(Schema.Boolean),
    },
    ({ a, b, useSqlite }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-cli-dis-"));
      try {
        const storeTarget = useSqlite
          ? join(folder, "state.sqlite")
          : join(folder, "store");
        const initProg = JSON.stringify([
          "begin",
          ["rel", "item", ["quote", ["int", "int"]]],
          ["fact", "item", 1, a],
        ]);
        const c1 = runCli([
          "dis",
          "commit",
          "--store",
          storeTarget,
          "-e",
          initProg,
        ]);
        expect(c1.status).toBe(0);
        const c1Json = JSON.parse(c1.stdout) as {
          readonly baseFactCount: number;
          readonly branch: string;
          readonly commitId: string;
          readonly merkleRoot: string;
        };
        expect(c1Json.branch).toBe("main");
        expect(c1Json.baseFactCount).toBe(1);
        expect(c1Json.merkleRoot.length).toBe(64);

        const mkBranch = runCli([
          "dis",
          "branch",
          "--store",
          storeTarget,
          "main",
          "feature",
        ]);
        expect(mkBranch.status).toBe(0);

        const c2 = runCli([
          "dis",
          "commit",
          "--store",
          storeTarget,
          "--branch",
          "feature",
          "-e",
          JSON.stringify(["fact", "item", 2, b]),
        ]);
        expect(c2.status).toBe(0);

        const listRes = runCli(["dis", "branches", "--store", storeTarget]);
        expect(listRes.status).toBe(0);
        const listJson = JSON.parse(listRes.stdout) as {
          readonly branches: Record<string, { readonly commitId: string }>;
          readonly count: number;
        };
        expect(listJson.count).toBe(2);
        expect(listJson.branches.main?.commitId).toBe(c1Json.commitId);

        const diffRes = runCli([
          "dis",
          "diff",
          "--store",
          storeTarget,
          "main",
          "feature",
        ]);
        expect(diffRes.status).toBe(0);
        const diffJson = JSON.parse(diffRes.stdout) as {
          readonly factsAdded: readonly {
            readonly args: readonly unknown[];
            readonly rel: string;
          }[];
        };
        expect(diffJson.factsAdded).toEqual([
          expect.objectContaining({ args: [2, b], rel: "item" }),
        ]);

        const mergeRes = runCli([
          "dis",
          "merge",
          "--store",
          storeTarget,
          "feature",
          "main",
        ]);
        expect(mergeRes.status).toBe(0);
        const mergeJson = JSON.parse(mergeRes.stdout) as {
          readonly calmConfluent: boolean;
          readonly status: string;
        };
        expect(mergeJson.calmConfluent).toBe(true);
        expect(mergeJson.status).toBe("fast-forward");

        const auditRes = runCli([
          "dis",
          "audit",
          "--store",
          storeTarget,
          "main",
          "--deep",
        ]);
        expect(auditRes.status).toBe(0);
        const auditJson = JSON.parse(auditRes.stdout) as {
          readonly deep: boolean;
          readonly ok: boolean;
        };
        expect(auditJson.ok).toBe(true);
        expect(auditJson.deep).toBe(true);

        const gcRes = runCli([
          "dis",
          "gc",
          "--store",
          storeTarget,
          "--dry-run",
          "--pin",
          `release=${c1Json.commitId}`,
        ]);
        expect(gcRes.status).toBe(0);
        const gcJson = JSON.parse(gcRes.stdout) as {
          readonly dryRun: boolean;
          readonly pinnedRoots: readonly {
            readonly commitId: string;
            readonly name: string;
          }[];
        };
        expect(gcJson.dryRun).toBe(true);
        expect(gcJson.pinnedRoots).toHaveLength(1);
        expect(gcJson.pinnedRoots[0]?.name).toBe("release");

        const unpinRes = runCli([
          "dis",
          "gc",
          "--store",
          storeTarget,
          "--dry-run",
          "--unpin",
          "release",
        ]);
        expect(unpinRes.status).toBe(0);
        expect(
          (
            JSON.parse(unpinRes.stdout) as {
              readonly pinnedRoots: readonly unknown[];
            }
          ).pinnedRoots
        ).toEqual([]);

        const delRes = runCli([
          "dis",
          "delete-branch",
          "--store",
          storeTarget,
          "feature",
        ]);
        expect(delRes.status).toBe(0);
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "lion explain prints structured JSON and text cost plans against a saved --database",
    { n: between(2, 10) },
    ({ n }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-cli-explain-"));
      try {
        const dbPath = join(folder, "db.json");
        const stmts: JsonExpr[] = [
          "begin",
          ["rel", "edge", ["quote", ["int", "int"]]],
        ];
        for (let i = 0; i < n; i += 1) {
          stmts.push(["fact", "edge", i, i + 1]);
        }
        const loaded = loadDatabase(stmts);
        expect(loaded.tag).toBe("ok");
        const db = loaded.tag === "ok" ? loaded.value : new DatalogEngine();
        writeFileSync(dbPath, JSON.stringify(saveDatabase(db)));

        const qExpr = JSON.stringify([
          "query",
          ["edge", "?a", "?b"],
          ["edge", "?b", "?c"],
        ]);
        const jsonRes = runCli([
          "explain",
          "--database",
          dbPath,
          "--format",
          "json",
          "-e",
          qExpr,
        ]);
        expect(jsonRes.status).toBe(0);
        const plan = JSON.parse(jsonRes.stdout) as {
          readonly branches: readonly {
            readonly steps: readonly {
              readonly indexUsed?: string;
              readonly operator: string;
            }[];
          }[];
          readonly outputs: readonly string[];
          readonly totalEstimatedCost: number;
        };
        expect(plan.outputs).toEqual(["?a", "?b", "?c"]);
        expect(plan.branches[0]?.steps.length).toBe(2);
        expect(plan.branches[0]?.steps[1]?.operator).toBe("index-lookup");
        expect(plan.totalEstimatedCost).toBeGreaterThan(0);

        const textRes = runCli([
          "explain",
          "--database",
          dbPath,
          "--format",
          "text",
          "-e",
          qExpr,
        ]);
        expect(textRes.status).toBe(0);
        expect(textRes.stdout).toContain("EXPLAIN outputs=[?a, ?b, ?c]");
        expect(textRes.stdout).toContain("Branch #0");

        const boolExplain = runCli([
          "explain",
          "-e",
          "true",
          "--format",
          "json",
        ]);
        expect(boolExplain.status).toBe(0);
        expect(
          (JSON.parse(boolExplain.stdout) as { readonly branches: unknown[] })
            .branches.length
        ).toBe(1);

        const badFmt = runCli([
          "explain",
          "--format",
          "bogus",
          "-e",
          qExpr,
          "--database",
          dbPath,
        ]);
        expect(badFmt.status).not.toBe(0);

        const badStore = runCli(["dis", "branches", "--store", "s3://nope/b"]);
        expect(badStore.status).not.toBe(0);
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "CLI MCP lion_query(explain:true) and lion_inspect(dis:true) work within the lean 5-tool surface",
    { val: between(1, 200) },
    ({ val }) =>
      Effect.promise(async () => {
        const disStore = openDistributedStore(new MemoryObjectStore());
        const session = await LionRuntimeSession.create({
          distributedStore: disStore,
        });
        const committed = await session.commit([
          "begin",
          ["rel", "metric", ["quote", ["int"]]],
          ["fact", "metric", val],
        ]);

        const explainRes = await handleMcpRequest(session, {
          id: 10,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              explain: true,
              query: ["query", ["metric", "?v"]],
            },
            name: "lion_query",
          },
        });
        const explainBody = explainRes?.result as {
          readonly isError?: boolean;
          readonly structuredContent: {
            readonly value: {
              readonly branches: readonly unknown[];
              readonly outputs: readonly string[];
            };
          };
        };
        expect(explainBody.isError).toBe(false);
        expect(explainBody.structuredContent.value.outputs).toEqual(["?v"]);
        expect(explainBody.structuredContent.value.branches.length).toBe(1);

        const inspectRes = await handleMcpRequest(session, {
          id: 11,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { dis: true },
            name: "lion_inspect",
          },
        });
        const inspectBody = inspectRes?.result as {
          readonly isError?: boolean;
          readonly structuredContent: {
            readonly distributed: {
              readonly branchCount: number;
              readonly branches: Record<
                string,
                { readonly commitId: string; readonly baseFactCount: number }
              >;
            };
          };
        };
        expect(inspectBody.isError).toBe(false);
        expect(inspectBody.structuredContent.distributed.branchCount).toBe(1);
        expect(
          inspectBody.structuredContent.distributed.branches.main?.commitId
        ).toBe(committed.commitId);
        expect(
          inspectBody.structuredContent.distributed.branches.main?.baseFactCount
        ).toBe(1);

        const badExplainType = await handleMcpRequest(session, {
          id: 12,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { explain: "yes", query: ["metric", "?v"] },
            name: "lion_query",
          },
        });
        expect(
          (badExplainType?.result as { readonly isError?: boolean }).isError
        ).toBe(true);

        const badDisType = await handleMcpRequest(session, {
          id: 13,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { dis: "yes" },
            name: "lion_inspect",
          },
        });
        expect(
          (badDisType?.result as { readonly isError?: boolean }).isError
        ).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
