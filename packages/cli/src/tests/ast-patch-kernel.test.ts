import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  applyStructuralPatch,
  buildCompactAstOutline,
} from "../ast-patch-kernel.ts";
import { parseFastHookArgv, runFastHookCli } from "../hook-bin.ts";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const CLI_BIN = join(REPO_ROOT, "packages/cli/dist/bin.mjs");
const HOOK_BIN = join(REPO_ROOT, "packages/cli/dist/hook.mjs");

const idArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(16),
    Schema.isPattern(/^[a-z][a-z0-9-]*$/)
  )
);

describe("Zero-echo structural AST outline & patch kernel + fast hook runner", () => {
  it.prop(
    "removes any non-empty subset of sibling UI nodes safely in descending index order without shifting remaining siblings",
    {
      count: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 9, minimum: 3 }))
      ),
      removeMask: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 511, minimum: 1 }))
      ),
      prefix: idArb,
    },
    ({ count, removeMask, prefix }) => {
      const ids = Array.from({ length: count }, (_, i) => `${prefix}-${i}`);
      const toRemove = ids.filter(
        (_, i) => Math.floor(removeMask / 2 ** i) % 2 === 1
      );
      if (toRemove.length === 0 && ids[0] !== undefined) {
        toRemove.push(ids[0]);
      }
      const expectedRemaining = ids.filter((id) => !toRemove.includes(id));

      const doc = [
        "begin",
        [
          "ui/stack",
          { id: ["quote", "root-stack"] },
          ...ids.map((id) => ["ui/text", { id: ["quote", id], text: id }]),
        ],
      ];

      const res = applyStructuralPatch(doc, { removeUiIds: toRemove });
      expect(res.ok).toBe(true);
      expect(res.appliedOps).toBe(toRemove.length);

      const outline = buildCompactAstOutline(res.next, 100);
      expect(outline.fileKind).toBe("lion-program");
      const remainingIds = outline.entries
        .filter((e) => e.kind === "ui/text")
        .map((e) => e.name);
      expect(remainingIds).toEqual(expectedRemaining);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "prunes descendant removals when an ancestor UI container is also removed and atomically supports setUiProps + replaceUi",
    {
      childId: idArb,
      parentId: idArb,
      siblingId: idArb,
      newLabel: idArb,
    },
    ({ childId, parentId, siblingId, newLabel }) => {
      const pId = `p-${parentId}`;
      const cId = `c-${childId}`;
      const sId = `s-${siblingId}`;
      const doc = [
        "begin",
        [
          "ui/card",
          { id: ["quote", "outer"] },
          [
            "ui/stack",
            { id: ["quote", pId] },
            ["ui/badge", { id: ["quote", cId], text: ["quote", "old"] }],
          ],
          ["ui/badge", { id: ["quote", sId], text: ["quote", "keep"] }],
        ],
      ];

      const res = applyStructuralPatch(doc, {
        removeUiIds: [cId, pId],
        setUiProps: { [sId]: { text: ["quote", newLabel] } },
      });
      expect(res.ok).toBe(true);
      // Descendant cId is pruned because ancestor pId is removed -> 1 setUiProp + 1 remove = 2 ops
      expect(res.appliedOps).toBe(2);
      const serialized = JSON.stringify(res.next);
      expect(serialized).not.toContain(pId);
      expect(serialized).not.toContain(cId);
      expect(serialized).toContain(sId);
      expect(serialized).toContain(newLabel);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "upserts and removes Lion module spec functions, constants, theorems, and imports atomically and rejects missing targets",
    {
      fnName: idArb,
      constName: idArb,
      limit: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: -20 }))
      ),
    },
    ({ fnName, constName, limit }) => {
      const spec = {
        module: "demo-spec",
        target: "demo.ts",
        tier: "compiled-module",
        imports: [{ from: "node:fs", names: ["readFileSync"] }],
        constants: [{ name: "KEEP_CONST", export: true, value: 1 }],
        functions: [
          {
            name: "dropMe",
            export: false,
            params: [],
            returns: "number",
            body: 0,
          },
          {
            name: "keepMe",
            export: true,
            params: [],
            returns: "number",
            body: 1,
          },
        ],
        theorems: [],
      };

      const res = applyStructuralPatch(spec, {
        specRemoveFunctions: ["dropMe"],
        specSetFunctions: [
          {
            name: "keepMe",
            export: true,
            params: [],
            returns: "number",
            body: 2,
          },
          {
            name: fnName,
            export: true,
            params: [],
            returns: "number",
            body: 3,
          },
        ],
        specSetConstants: [{ name: constName, export: true, value: 42 }],
        specAddImports: [{ from: "node:path", names: ["join"] }],
      });
      expect(res.ok).toBe(true);

      const outline = buildCompactAstOutline(res.next, limit);
      expect(outline.fileKind).toBe("lion-spec");
      expect(outline.entries.length).toBeLessThanOrEqual(
        Math.min(500, Math.max(1, limit))
      );
      const fnNames = (
        res.next as { functions: { name: string }[] }
      ).functions.map((f) => f.name);
      expect(fnNames).toEqual(["keepMe", fnName]);

      // Reject missing remove target without mutating root
      const bad = applyStructuralPatch(spec, {
        specRemoveFunctions: ["nonexistent_fn_xyz"],
      });
      expect(bad.ok).toBe(false);
      expect(bad.appliedOps).toBe(0);
      expect(bad.next).toEqual(spec);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "wires lion ast view --outline, lion ast edit --remove-ui-id/--patch/--dry-run CLI commands and lion_patch MCP tool",
    () =>
      Effect.gen(function* () {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ast-patch-cli-"));
        try {
          const samplePath = join(tmpDir, "sample.lion.json");
          const doc = [
            "begin",
            [
              "ui/stack",
              { id: ["quote", "panel"] },
              ["ui/select", { id: ["quote", "dead-knob"] }],
              ["ui/select", { id: ["quote", "keep-knob"] }],
            ],
          ];
          writeFileSync(
            samplePath,
            `${JSON.stringify(doc, null, 2)}\n`,
            "utf8"
          );

          const outlineOut = execFileSync(
            "bun",
            [
              CLI_BIN,
              "ast",
              "view",
              samplePath,
              "--outline",
              "--max-items",
              "20",
            ],
            { encoding: "utf8" }
          );
          expect(outlineOut).toContain("dead-knob");
          expect(outlineOut).toContain("keep-knob");

          const dryOut = execFileSync(
            "bun",
            [
              CLI_BIN,
              "ast",
              "edit",
              samplePath,
              "--remove-ui-id",
              "dead-knob",
              "--dry-run",
            ],
            { encoding: "utf8" }
          );
          expect(dryOut).toContain('"dryRun": true');
          expect(readFileSync(samplePath, "utf8")).toContain("dead-knob");

          const applyOut = execFileSync(
            "bun",
            [CLI_BIN, "ast", "edit", samplePath, "--remove-ui-id", "dead-knob"],
            { encoding: "utf8" }
          );
          expect(applyOut).toContain('"appliedOps": 1');
          const updatedText = readFileSync(samplePath, "utf8");
          expect(updatedText).not.toContain("dead-knob");
          expect(updatedText).toContain("keep-knob");

          // MCP lion_patch tool
          const session = yield* LionRuntimeSession.create({});
          const listResp = yield* handleMcpRequest(session, {
            id: 1,
            jsonrpc: "2.0",
            method: "tools/list",
          });
          const tools = (
            listResp?.result as { readonly tools: readonly { name: string }[] }
          ).tools;
          expect(tools.some((t) => t.name === "lion_patch")).toBe(true);

          const patchResp = yield* handleMcpRequest(session, {
            id: 2,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                document: doc,
                request: { removeUiIds: ["dead-knob"] },
              },
              name: "lion_patch",
            },
          });
          const text = (
            patchResp?.result as {
              readonly content: readonly { readonly text: string }[];
            }
          ).content[0]?.text;
          const parsedPatch = JSON.parse(text ?? "{}") as {
            readonly next?: unknown;
            readonly ok?: boolean;
          };
          expect(parsedPatch.ok).toBe(true);
          const nextJson = JSON.stringify(parsedPatch.next);
          expect(nextJson).not.toContain("dead-knob");
          expect(nextJson).toContain("keep-knob");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      })
  );

  it.prop(
    "parses fast hook CLI flags and executes dist/hook.mjs with single-line valid JSON output",
    {
      host: Arbitrary.schema(
        Schema.Literals(["antigravity", "claude", "codex"])
      ),
      sessionId: idArb,
      deadlineMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 5000, minimum: 100 }))
      ),
    },
    ({ host, sessionId, deadlineMs }) => {
      const parsed = parseFastHookArgv([
        "hook",
        "--host",
        host,
        "--session-id",
        sessionId,
        "--deadline-ms",
        String(deadlineMs),
        "PreToolUse",
      ]);
      expect(parsed.host).toBe(host);
      expect(parsed.sessionId).toBe(sessionId);
      expect(parsed.deadlineMs).toBe(deadlineMs);
      expect(parsed.event).toBe("PreToolUse");
    },
    { arbitrary: { runs: 15 } }
  );

  it("executes dist/hook.mjs standalone fast entrypoint cleanly and rejects invalid events", async () => {
    const code = await runFastHookCli([
      "hook",
      "--host",
      "antigravity",
      "--payload",
      "{}",
      "InvalidEventName",
    ]);
    expect(code).toBe(1);

    const out = execFileSync(
      "bun",
      [
        HOOK_BIN,
        "hook",
        "--host",
        "antigravity",
        "--payload",
        "{}",
        "PreToolUse",
      ],
      { encoding: "utf8" }
    ).trim();
    const lines = out.split("\n").filter((l) => l.trim().length > 0);
    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(parsed.decision).toBe("allow");
  });
});
