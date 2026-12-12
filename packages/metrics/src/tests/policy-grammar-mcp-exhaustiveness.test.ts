/**
 * Property-based tests for the `grammar-mcp-exhaustiveness` modular policy
 * invariant and verified kernel `grammar-mcp-exhaustiveness-kernel.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  isDanglingDefsRef,
  isSchemaSurfaceMissing,
  isUndeclaredHandlerArg,
} from "../grammar-mcp-exhaustiveness-kernel.ts";
import { load } from "../lion.ts";
import {
  auditCoreGrammarAtoms,
  auditMcpExhaustivenessAtoms,
  collectGrammarMcpExhaustivenessAtoms,
  extractInlineMcpToolSchemas,
  extractMcpHandlerArgRequirements,
  findDanglingSchemaRefs,
  grammarMcpExhaustivenessExtension,
  parseMcpToolsJsonSchemas,
} from "../policy/grammar-mcp-exhaustiveness.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  safeIdentArb,
} from "./policy-test-helpers.ts";

describe("grammar-mcp-exhaustiveness modular policy invariant", () => {
  it.prop(
    "kernel predicates, dangling JSON Schema $ref detection, and MCP handler arg extraction catch all undeclared refs and args",
    {
      defName: safeIdentArb,
      toolSlug: safeIdentArb,
      knownArg: safeIdentArb,
      extraArg: safeIdentArb,
      flagA: Arbitrary.schema(Schema.Boolean),
      flagB: Arbitrary.schema(Schema.Boolean),
    },
    ({ defName, toolSlug, knownArg, extraArg, flagA, flagB }) => {
      const okDef = `FormOk_${defName}`;
      const badDef = `FormBad_${defName}`;
      const toolName = `lion_${toolSlug}`;
      const declaredKey = `ok_${knownArg}`;
      const missingKey = `bad_${extraArg}`;

      expect(isDanglingDefsRef(`#/$defs/${badDef}`, false)).toBe(true);
      expect(isDanglingDefsRef(`#/$defs/${okDef}`, true)).toBe(false);
      expect(isDanglingDefsRef("https://example.com/schema", false)).toBe(
        false
      );
      expect(isUndeclaredHandlerArg(flagA, flagB)).toBe(flagA && !flagB);
      expect(isSchemaSurfaceMissing(flagA, flagB)).toBe(flagA && !flagB);

      const schema = {
        $defs: {
          [okDef]: { type: "string" },
        },
        anyOf: [{ $ref: `#/$defs/${okDef}` }, { $ref: `#/$defs/${badDef}` }],
      };
      expect(findDanglingSchemaRefs(schema)).toEqual([`#/$defs/${badDef}`]);

      const jsonTools = JSON.stringify([
        {
          inputSchema: {
            properties: { [declaredKey]: { type: "boolean" } },
            type: "object",
          },
          name: toolName,
        },
      ]);
      const jsonMap = parseMcpToolsJsonSchemas(jsonTools);
      expect(jsonMap.get(toolName)?.has(declaredKey)).toBe(true);
      expect(jsonMap.get(toolName)?.has(missingKey)).toBe(false);

      const inlineSrc = `export const TOOL_DEFINITIONS = [{ name: "${toolName}", inputSchema: { type: "object", properties: { ${declaredKey}: { type: "boolean" } } } }];\n`;
      const inlineMap = extractInlineMcpToolSchemas(
        "mcp-protocol.ts",
        inlineSrc
      );
      expect(inlineMap.get(toolName)?.has(declaredKey)).toBe(true);

      const mcpSrc = [
        `const dispatchCustomTool = (session: unknown, args: Record<string, unknown>) => [args.${declaredKey}, args.${missingKey}];`,
        "const dispatchTool = (session: unknown, name: string, args: Record<string, unknown>) => {",
        "  switch (name) {",
        `    case "${toolName}":`,
        "      return dispatchCustomTool(session, args);",
        "    default: return undefined;",
        "  }",
        "};",
      ].join("\n");
      const reqs = extractMcpHandlerArgRequirements("mcp.ts", mcpSrc);
      const readArgs = reqs.get(toolName);
      expect(readArgs?.has(declaredKey)).toBe(true);
      expect(readArgs?.has(missingKey)).toBe(true);
      expect(
        isUndeclaredHandlerArg(
          readArgs?.has(missingKey) === true,
          jsonMap.get(toolName)?.has(missingKey) === true
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Datalog rules catch all 7 grammar/MCP exhaustiveness violations with proofValid=true and pass cleanly on live repo",
    {
      slug: safeIdentArb,
      argName: safeIdentArb,
    },
    ({ slug, argName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const synthReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "grammar_dangling_ref",
                ["quote", "full"],
                ["quote", `#/$defs/Form_${slug}`],
              ],
              ["grammar_missing_special_form", ["quote", `form_${slug}`]],
              [
                "grammar_missing_form_option",
                ["quote", "query"],
                ["quote", `opt_${argName}`],
              ],
              [
                "grammar_purity_table_single_source",
                ["quote", "packages/core/src/analysis/lint.ts"],
                false,
              ],
              ["mcp_handler_tool_declared", ["quote", `lion_${slug}`], false],
              [
                "mcp_handler_undeclared_arg",
                ["quote", "lion_compact"],
                ["quote", `arg_${argName}`],
              ],
              [
                "mcp_dual_registry_drift",
                ["quote", "lion_compact"],
                ["quote", `drift_${argName}`],
              ],
            ],
          })
        );
        const expectedKinds = [
          "grammar-dangling-schema-ref",
          "grammar-missing-special-form",
          "grammar-missing-form-option",
          "grammar-duplicated-purity-table",
          "mcp-undeclared-handler-tool",
          "mcp-undeclared-handler-arg",
          "mcp-dual-registry-drift",
        ];
        for (const kind of expectedKinds) {
          const hit = synthReport.violations.find((v) => v.kind === kind);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
        }

        const coreAtoms = auditCoreGrammarAtoms(REPOSITORY);
        const mcpAtoms = auditMcpExhaustivenessAtoms(REPOSITORY);
        expect(coreAtoms.length).toBeGreaterThan(0);
        // Audits BOTH packages/cli (5+ tools) and packages/server (5 tools)
        expect(mcpAtoms.length).toBeGreaterThanOrEqual(10);
        const declaredServerTools = mcpAtoms.filter(
          (a) =>
            Array.isArray(a) &&
            a[0] === "mcp_handler_tool_declared" &&
            a[2] === true
        );
        expect(declaredServerTools.length).toBeGreaterThanOrEqual(10);

        const liveAtoms = collectGrammarMcpExhaustivenessAtoms(REPOSITORY);
        const liveReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: liveAtoms })
        );
        expect(
          liveReport.violations.filter((v) => expectedKinds.includes(v.kind))
        ).toEqual([]);
        expect(grammarMcpExhaustivenessExtension.name).toBe(
          "grammar-mcp-exhaustiveness"
        );

        // Partial package layouts (missing mcp-tools.json or missing server mcp-protocol.ts) must never crash
        const partialRoot = mkdtempSync(join(tmpdir(), "lion-mcp-audit-"));
        try {
          mkdirSync(join(partialRoot, "packages/cli/src"), { recursive: true });
          mkdirSync(join(partialRoot, "packages/server/src"), {
            recursive: true,
          });
          writeFileSync(
            join(partialRoot, "packages/cli/src/mcp.ts"),
            'const dispatch = (n: string, args: Record<string, unknown>) => { switch (n) { case "lion_eval": return args.program; } };\n'
          );
          writeFileSync(
            join(partialRoot, "packages/cli/src/mcp-protocol.ts"),
            'export const TOOL_DEFINITIONS = [{ name: "lion_eval", inputSchema: { type: "object", properties: { program: {} } } }];\n'
          );
          writeFileSync(
            join(partialRoot, "packages/server/src/session.ts"),
            'const dispatch = (n: string, args: Record<string, unknown>) => { switch (n) { case "lion_eval": return args.program; } };\n'
          );
          const partialAtoms = auditMcpExhaustivenessAtoms(partialRoot);
          expect(partialAtoms).toContainEqual([
            "mcp_handler_tool_declared",
            ["quote", "cli:lion_eval"],
            true,
          ]);

          // Adversarial non-masking check: CLI undeclared lion_eval MUST NOT be masked by Server declaring lion_eval (and vice versa!)
          writeFileSync(
            join(partialRoot, "packages/cli/src/mcp-protocol.ts"),
            "export const TOOL_DEFINITIONS = [];\n"
          );
          writeFileSync(
            join(partialRoot, "packages/server/src/mcp-protocol.ts"),
            'export const TOOL_DEFINITIONS = [{ name: "lion_eval", inputSchema: { type: "object", properties: { program: {} } } }];\n'
          );
          const cliMaskedReport = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: auditMcpExhaustivenessAtoms(partialRoot),
            })
          );
          const cliHit = cliMaskedReport.violations.find(
            (v) => v.kind === "mcp-undeclared-handler-tool"
          );
          expect(cliHit).toBeDefined();
          expect(cliHit?.subject).toBe("cli:lion_eval");
          expect(cliHit?.proofValid).toBe(true);

          writeFileSync(
            join(partialRoot, "packages/cli/src/mcp-protocol.ts"),
            'export const TOOL_DEFINITIONS = [{ name: "lion_eval", inputSchema: { type: "object", properties: { program: {} } } }];\n'
          );
          writeFileSync(
            join(partialRoot, "packages/server/src/mcp-protocol.ts"),
            "export const TOOL_DEFINITIONS = [];\n"
          );
          const srvMaskedReport = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: auditMcpExhaustivenessAtoms(partialRoot),
            })
          );
          const srvHit = srvMaskedReport.violations.find(
            (v) => v.kind === "mcp-undeclared-handler-tool"
          );
          expect(srvHit).toBeDefined();
          expect(srvHit?.subject).toBe("server:lion_eval");
          expect(srvHit?.proofValid).toBe(true);
        } finally {
          rmSync(partialRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
