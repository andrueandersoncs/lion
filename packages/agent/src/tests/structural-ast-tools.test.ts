/**
 * Property-based tests for @lionlang/agent's workspace-confined structural Lion
 * AST tools (lion-view, lion-edit, lion-rename, lion-refs, lion-find,
 * lion-holes, lion-move, lion-doc), structural-ast-kernel, parallel read-wave
 * batching, harness.json mutating/path guards, and quarantined blocking.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  QUARANTINED_BLOCKED_TOOLS,
  QUARANTINED_FORBIDDEN_TOOL_RE,
} from "../headless.ts";
import { AGENT_TOOL_SCHEMAS, buildAgentToolSchemas } from "../models.ts";
import { createAgentHost, createMemoryWorkspace } from "../runtime.ts";
import {
  clampViewDisclosureLevel,
  decideCheckedEditCommit,
  decideLionEditTool,
  decidePendingEditAction,
  decideStructuralToolClass,
} from "../structural-ast-kernel.ts";
import {
  AGENT_STDLIB_COSTS,
  renameSymbolInAst,
  runLionDocTool,
  runLionEditTool,
  runLionFindTool,
  runLionHolesTool,
  runLionMoveTool,
  runLionRefsTool,
  runLionRenameTool,
  runLionViewTool,
  runStructuralAstTool,
} from "../structural-ast-tools.ts";
import { isReadOnlyParallelTool } from "../tool-batch-kernel.ts";
import { createFakeLlmDouble } from "./fake-llm-double.ts";

const IDENT_RE = /^[a-z][a-z0-9_]{1,9}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -5 }))
);
const nonNegIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 15, minimum: 0 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("agent structural Lion AST kernel & tools", () => {
  it.prop(
    "structural-ast-kernel upholds bounded disclosure, fail-closed edit commit, caveat-aware edit routing, and pending-hole lifecycle",
    {
      errs: nonNegIntArb,
      hasPending: boolArb,
      holes: nonNegIntArb,
      isAst: boolArb,
      lvl: smallIntArb,
      missing: boolArb,
    },
    ({ errs, hasPending, holes, isAst, lvl, missing }) => {
      const clamped = clampViewDisclosureLevel(lvl);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(2);

      const commitDecision = decideCheckedEditCommit(errs, missing);
      if (errs > 0 || missing) {
        expect(commitDecision).toBe("reject");
      } else {
        expect(commitDecision).toBe("commit");
      }

      expect(decideLionEditTool("specs/agent/models.lion.json", isAst)).toBe(
        "lion-edit"
      );
      expect(decideLionEditTool("packages/agent/src/index.ts", isAst)).toBe(
        "edit-file"
      );
      expect(decideLionEditTool("README.md", isAst)).toBe("edit-file");
      expect(decideLionEditTool("packages/agent/src/harness.json", true)).toBe(
        "lion-edit"
      );
      expect(decideLionEditTool("packages/agent/package.json", false)).toBe(
        "edit-file"
      );

      const doneDecision = decidePendingEditAction("done", hasPending, holes);
      if (!hasPending || holes > 0) {
        expect(doneDecision).toBe("reject");
      } else {
        expect(doneDecision).toBe("done");
      }
      expect(decidePendingEditAction("abort", hasPending, holes)).toBe(
        hasPending ? "abort" : "reject"
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "lion-view, lion-edit, lion-rename, lion-refs, lion-find, lion-holes, lion-move, and lion-doc operate atomically over WorkspaceAdapter",
    {
      aVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
      bVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
      fnA: identArb,
      fnB: identArb,
      renamed: identArb,
    },
    ({ aVal, bVal, fnA, fnB, renamed }) => {
      const nA = `fn_${fnA}`;
      const nB = `helper_${fnB}`;
      const nRenamed = `renamed_${renamed}`;
      const prog = [
        "begin",
        ["define", nA, ["lambda", ["x"], ["number/add", "x", aVal]]],
        ["define", nB, ["lambda", ["y"], ["number/add", [nA, "y"], bVal]]],
        ["define", "hole_demo", ["func/hole", "fill_me", "value/integer?"]],
      ];
      const dstProg = ["begin", ["define", "existing_val", 1]];
      const workspace = createMemoryWorkspace({
        "src/dst.json": `${JSON.stringify(dstProg, null, 2)}\n`,
        "src/prog.json": `${JSON.stringify(prog, null, 2)}\n`,
      });

      const view0 = Effect.runSync(
        runLionViewTool(workspace, { level: 0, path: "src/prog.json" })
      ) as {
        readonly level: number;
        readonly recommendedTool: string;
        readonly view: string;
      };
      expect(view0.level).toBe(0);
      expect(view0.recommendedTool).toBe("lion-edit");
      expect(view0.view).toContain(nA);
      expect(view0.view).toContain(nB);

      const viewSlice = Effect.runSync(
        runLionViewTool(workspace, {
          level: 1,
          path: "src/prog.json",
          select: `slice:${nA}`,
        })
      ) as { readonly view: string };
      expect(viewSlice.view).toContain(nA);
      expect(viewSlice.view).toContain(nB);

      const refs = Effect.runSync(
        runLionRefsTool(workspace, { name: nA, path: "src/prog.json" })
      );
      expect(refs.length).toBeGreaterThanOrEqual(2);
      expect(refs.some((r) => r.kind === "definition")).toBe(true);
      expect(refs.some((r) => r.kind === "reference")).toBe(true);

      const found = Effect.runSync(
        runLionFindTool(workspace, {
          kind: "define",
          path: "src/prog.json",
          query: "helper_*",
        })
      );
      expect(found.some((h) => h.name === nB)).toBe(true);

      const holesRes = Effect.runSync(
        runLionHolesTool(workspace, { live: false, path: "src/prog.json" })
      ) as { readonly holes: readonly unknown[] };
      expect(holesRes.holes.length).toBe(1);

      const beforeRaw = Effect.runSync(workspace.readFile("src/prog.json"));
      const rejectedEdit = Effect.runSync(
        runLionEditTool(workspace, {
          formJson: JSON.stringify(["define", nA, ["lambda"]]),
          name: nA,
          path: "src/prog.json",
        })
      );
      expect(rejectedEdit.ok).toBe(false);
      expect(rejectedEdit.errors.length).toBeGreaterThan(0);
      expect(Effect.runSync(workspace.readFile("src/prog.json"))).toBe(
        beforeRaw
      );

      const okEdit = Effect.runSync(
        runLionEditTool(workspace, {
          formJson: JSON.stringify([
            "define",
            nA,
            ["lambda", ["x"], ["number/add", "x", aVal + 1]],
          ]),
          name: nA,
          path: "src/prog.json",
        })
      );
      expect(okEdit.ok).toBe(true);

      const renameRes = Effect.runSync(
        runLionRenameTool(workspace, {
          newName: nRenamed,
          oldName: nA,
          path: "src/prog.json",
        })
      ) as { readonly ok: boolean };
      expect(renameRes.ok).toBe(true);
      const afterRename = Effect.runSync(workspace.readFile("src/prog.json"));
      expect(afterRename).toContain(nRenamed);

      const moveRes = Effect.runSync(
        runLionMoveTool(workspace, {
          dstPath: "src/dst.json",
          name: nRenamed,
          srcPath: "src/prog.json",
        })
      ) as { readonly ok: boolean };
      expect(moveRes.ok).toBe(true);
      expect(Effect.runSync(workspace.readFile("src/dst.json"))).toContain(
        nRenamed
      );

      const docText = Effect.runSync(
        runLionDocTool(workspace, { topic: "proof/prove" })
      );
      expect(docText).toContain(AGENT_STDLIB_COSTS["proof/prove"]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "renameSymbolInAst respects quotes and lexical lambda parameter shadowing",
    {
      newSym: identArb,
      oldSym: identArb,
    },
    ({ newSym, oldSym }) => {
      const from = `sym_${oldSym}`;
      const to = `target_${newSym}`;
      const ast = [
        "begin",
        ["define", "quoted_keep", ["quote", from]],
        ["define", "shadowed", ["lambda", [from], ["number/add", from, 1]]],
        ["define", "free_use", ["lambda", ["z"], ["number/add", from, "z"]]],
      ];
      const out = renameSymbolInAst(ast, from, to) as unknown[];
      expect(JSON.stringify(out[1])).toContain(`"${from}"`);
      expect(JSON.stringify(out[2])).toContain(`"${from}"`);
      expect(JSON.stringify(out[2])).not.toContain(`"${to}"`);
      expect(JSON.stringify(out[3])).toContain(`"${to}"`);
    },
    { arbitrary: { runs: 30 } }
  );

  it("wires all 8 structural tools into schemas, parallel read batching, quarantined blocking, and runtime dispatch", async () => {
    const structuralReadOnly = [
      "lion-view",
      "lion-refs",
      "lion-find",
      "lion-holes",
      "lion-doc",
    ];
    const structuralMutating = ["lion-edit", "lion-rename", "lion-move"];
    const allStructural = [...structuralReadOnly, ...structuralMutating];

    const frontierSchemas = buildAgentToolSchemas({ tier: "frontier-minimal" });
    for (const name of allStructural) {
      expect(name in AGENT_TOOL_SCHEMAS).toBe(true);
      expect(name in frontierSchemas).toBe(true);
      expect(QUARANTINED_BLOCKED_TOOLS).toContain(name);
    }
    for (const name of structuralReadOnly) {
      expect(decideStructuralToolClass(name)).toBe("readonly");
      expect(isReadOnlyParallelTool(name)).toBe(true);
    }
    for (const name of structuralMutating) {
      expect(decideStructuralToolClass(name)).toBe("mutating");
      expect(isReadOnlyParallelTool(name)).toBe(false);
      expect(QUARANTINED_FORBIDDEN_TOOL_RE.test(name)).toBe(true);
    }

    const workspace = createMemoryWorkspace({
      "demo.json": `${JSON.stringify(["begin", ["define", "inc", ["lambda", ["n"], ["number/add", "n", 1]]]], null, 2)}\n`,
    });
    const fakeModel = createFakeLlmDouble({
      steps: [
        {
          response: {
            text: "",
            toolCalls: [
              {
                args: { level: 0, path: "demo.json" },
                id: "v1",
                tool: "lion-view",
              },
              { args: { topic: "array/map" }, id: "d1", tool: "lion-doc" },
            ],
          },
        },
        {
          response: {
            text: "",
            toolCalls: [
              {
                args: {
                  formJson: JSON.stringify([
                    "define",
                    "inc",
                    ["lambda", ["n"], ["number/add", "n", 2]],
                  ]),
                  name: "inc",
                  path: "demo.json",
                },
                id: "e1",
                tool: "lion-edit",
              },
            ],
          },
        },
        { response: { text: "Structural edit complete." } },
      ],
    });

    const runtime = await Effect.runPromise(
      createAgentHost({
        model: fakeModel,
        workspace,
      })
    );
    const res = await runtime.submitUserMessage("Inspect and update demo.json");
    expect(res.status).toBe("idle");
    expect(Effect.runSync(workspace.readFile("demo.json"))).toContain("2");
    expect(res.executedActs.length).toBeGreaterThanOrEqual(3);

    const unknownRes = Effect.runSync(
      Effect.result(
        runStructuralAstTool("not-a-tool", workspace, {}, (_t, v) => v)
      )
    );
    expect(unknownRes._tag).toBe("Failure");
  });
});
