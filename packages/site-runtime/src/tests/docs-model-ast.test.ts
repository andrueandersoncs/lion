import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  extractCliSubcommandsAst,
  extractHttpRoutesAst,
  extractMcpToolNamesAst,
} from "../docs-model.ts";

const REPO_ROOT = join(import.meta.dirname, "../../../..");

const slugArb = Arbitrary.map(Arbitrary.schema(Schema.String), (raw) => {
  const clean = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/g, "")
    .slice(0, 8);
  return clean.length > 0 && clean[0] !== undefined && clean[0] >= "a"
    ? clean
    : `x${clean || "cmd"}`;
});

describe("docs-model TypeScript AST CLI/MCP/HTTP symbol extractors", () => {
  it.prop(
    "extracts arbitrary CLI subcommands, MCP tools, and /v1/* HTTP routes via TS AST without regex scraping",
    {
      cmd: slugArb,
      route: slugArb,
      tool: slugArb,
    },
    ({ cmd, route, tool }) => {
      const subName = `sub-${cmd}`;
      const mcpName = `lion_${tool}`;
      const routePath = `/v1/${route}`;
      const idxSrc = `
        export const CLI_SUBCOMMAND_REGISTRY = [{ command: c, name: "${subName}" }] as const;
        const extra = Command.make("alt-${cmd}", {}, () => {});
      `;
      const mcpSrc = `
        export const TOOL_DEFINITIONS = [{ name: "${mcpName}", description: "ok" }];
      `;
      const srvSrc = `
        const h = (pathname: string) => {
          switch (pathname) {
            case "${routePath}": return true;
          }
          if (url.pathname === "${routePath}/extra") return true;
          return false;
        };
      `;
      const cmds = extractCliSubcommandsAst(idxSrc);
      expect(cmds).toContain(subName);
      expect(cmds).toContain(`alt-${cmd}`);
      expect(extractMcpToolNamesAst("", mcpSrc)).toContain(mcpName);
      const routes = extractHttpRoutesAst(srvSrc);
      expect(routes).toContain(routePath);
      expect(routes).toContain(`${routePath}/extra`);
    }
  );

  it("extracts live repo CLI subcommands, MCP tools, and /v1/* routes cleanly", () => {
    const cliIndex = readFileSync(
      join(REPO_ROOT, "packages/cli/src/index.ts"),
      "utf8"
    );
    const cliMcp = readFileSync(
      join(REPO_ROOT, "packages/cli/src/mcp.ts"),
      "utf8"
    );
    const cliMcpProtocol = readFileSync(
      join(REPO_ROOT, "packages/cli/src/mcp-protocol.ts"),
      "utf8"
    );
    const cliServer = `${readFileSync(
      join(REPO_ROOT, "packages/server/src/server.ts"),
      "utf8"
    )}\n${readFileSync(
      join(REPO_ROOT, "packages/server/src/server-routes.ts"),
      "utf8"
    )}`;
    const cmds = extractCliSubcommandsAst(cliIndex);
    const tools = extractMcpToolNamesAst(cliMcp, cliMcpProtocol);
    const routes = extractHttpRoutesAst(cliServer);
    expect(cmds).toContain("fmt");
    expect(cmds).toContain("check");
    expect(cmds).toContain("holes");
    expect(tools).toContain("lion_check");
    expect(tools).toContain("lion_eval");
    expect(routes).toContain("/v1/eval");
    expect(routes).toContain("/v1/check");
  });
});
