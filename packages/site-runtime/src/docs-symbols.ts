/**
 * Repository symbol extractors (TS AST for CLI/MCP/HTTP, live `@lionlang/core`
 * special forms & primitives), release inventory, live core repo stats, and
 * `factory/project.json` agent-instruction cone evaluation.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createKernel,
  type JsonExpr,
  PRIM_NAMES,
  SPECIAL_FORM_NAMES,
  valToJson,
} from "@lionlang/core";
import {
  createSourceFile,
  type Expression,
  forEachChild,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isCallExpression,
  isCaseClause,
  isIdentifier,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isStringLiteral,
  isVariableDeclaration,
  type Node,
  ScriptKind,
  ScriptTarget,
  SyntaxKind,
} from "typescript";

export interface CodeSymbolFact {
  readonly kind: string;
  readonly name: string;
}

export interface ProjectInstructionRow {
  readonly id: string;
  readonly position: number;
  readonly statement: string;
}

export interface ReleaseDocPageLike {
  readonly blocks: readonly {
    readonly kind: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }[];
}

/** Collects all TypeScript AST nodes from a source string iteratively. */
const collectAstNodes = (
  fileName: string,
  sourceText: string
): readonly Node[] => {
  const sf = createSourceFile(
    fileName,
    sourceText,
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const stack: Node[] = [sf];
  const nodes: Node[] = [];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) {
      continue;
    }
    nodes.push(node);
    forEachChild(node, (child: Node) => {
      stack.push(child);
      return;
    });
  }
  return nodes;
};

/** Extracts CLI subcommand names from packages/cli/src/index.ts via TypeScript AST without regex scraping. */
export const extractCliSubcommandsAst = (
  sourceText: string
): readonly string[] => {
  const names = new Set<string>();
  const excluded = new Set(["", "lion", "export", "import"]);
  for (const node of collectAstNodes("packages/cli/src/index.ts", sourceText)) {
    if (
      isCallExpression(node) &&
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Command" &&
      node.expression.name.text === "make" &&
      node.arguments.length > 0
    ) {
      const firstArg = node.arguments[0];
      if (
        firstArg !== undefined &&
        isStringLiteral(firstArg) &&
        !excluded.has(firstArg.text)
      ) {
        names.add(firstArg.text);
      }
    }
    if (
      isVariableDeclaration(node) &&
      isIdentifier(node.name) &&
      node.name.text === "CLI_SUBCOMMAND_REGISTRY" &&
      node.initializer !== undefined
    ) {
      let init = node.initializer as Expression;
      while (isAsExpression(init) || isParenthesizedExpression(init)) {
        init = init.expression;
      }
      if (isArrayLiteralExpression(init)) {
        for (const el of init.elements) {
          if (isObjectLiteralExpression(el)) {
            for (const prop of el.properties) {
              if (
                isPropertyAssignment(prop) &&
                (isIdentifier(prop.name) || isStringLiteral(prop.name)) &&
                prop.name.text === "name" &&
                isStringLiteral(prop.initializer) &&
                !excluded.has(prop.initializer.text)
              ) {
                names.add(prop.initializer.text);
              }
            }
          }
        }
      }
    }
  }
  return Array.from(names).sort();
};

/** Extracts MCP tool names (lion_*) from packages/cli/src/mcp.ts and mcp-protocol.ts via TypeScript AST. */
export const extractMcpToolNamesAst = (
  mcpText: string,
  protocolText = ""
): readonly string[] => {
  const names = new Set<string>();
  const allNodes = [
    ...collectAstNodes("packages/cli/src/mcp.ts", mcpText),
    ...collectAstNodes("packages/cli/src/mcp-protocol.ts", protocolText),
  ];
  for (const node of allNodes) {
    if (
      isPropertyAssignment(node) &&
      (isIdentifier(node.name) || isStringLiteral(node.name)) &&
      node.name.text === "name" &&
      isStringLiteral(node.initializer) &&
      node.initializer.text.startsWith("lion_")
    ) {
      names.add(node.initializer.text);
    }
  }
  return Array.from(names).sort();
};

/** Extracts /v1/* HTTP route literals from server source text via TypeScript AST. */
export const extractHttpRoutesAst = (serverText: string): readonly string[] => {
  const routes = new Set<string>();
  for (const node of collectAstNodes(
    "packages/server/src/server-routes.ts",
    serverText
  )) {
    if (
      isCaseClause(node) &&
      isStringLiteral(node.expression) &&
      node.expression.text.startsWith("/v1/")
    ) {
      routes.add(node.expression.text);
    }
    if (
      isBinaryExpression(node) &&
      node.operatorToken.kind === SyntaxKind.EqualsEqualsEqualsToken &&
      isStringLiteral(node.right) &&
      node.right.text.startsWith("/v1/") &&
      ((isIdentifier(node.left) && node.left.text === "pathname") ||
        (isPropertyAccessExpression(node.left) &&
          node.left.name.text === "pathname"))
    ) {
      routes.add(node.right.text);
    }
  }
  return Array.from(routes).sort();
};

export const extractCodeSymbols = (
  repoRoot: string
): readonly CodeSymbolFact[] => {
  const facts: CodeSymbolFact[] = [];
  for (const name of SPECIAL_FORM_NAMES) {
    facts.push({ kind: "special-form", name });
  }
  for (const name of PRIM_NAMES) {
    facts.push({ kind: "stdlib-fn", name });
  }
  const cliIndex = readFileSync(
    join(repoRoot, "packages/cli/src/index.ts"),
    "utf8"
  );
  const cliMcp = readFileSync(
    join(repoRoot, "packages/cli/src/mcp.ts"),
    "utf8"
  );
  const cliMcpProtocol = readFileSync(
    join(repoRoot, "packages/cli/src/mcp-protocol.ts"),
    "utf8"
  );
  const serverMain = readFileSync(
    join(repoRoot, "packages/server/src/server.ts"),
    "utf8"
  );
  const serverRoutesPath = join(
    repoRoot,
    "packages/server/src/server-routes.ts"
  );
  const serverRoutes = existsSync(serverRoutesPath)
    ? readFileSync(serverRoutesPath, "utf8")
    : "";
  for (const name of extractCliSubcommandsAst(cliIndex)) {
    facts.push({ kind: "cli-subcommand", name });
  }
  for (const name of extractMcpToolNamesAst(cliMcp, cliMcpProtocol)) {
    facts.push({ kind: "mcp-tool", name });
  }
  for (const name of extractHttpRoutesAst(`${serverMain}\n${serverRoutes}`)) {
    facts.push({ kind: "http-route", name });
  }
  return facts;
};

const readPkgVersion = (repoRoot: string, pkg: string): string =>
  (
    JSON.parse(
      readFileSync(join(repoRoot, "packages", pkg, "package.json"), "utf8")
    ) as { readonly version: string }
  ).version;

export const extractShippedReleases = (
  repoRoot: string
): readonly (readonly [pkg: string, version: string])[] => {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  const add = (pkg: string, ver: string): void => {
    const key = `${pkg}@${ver}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push([pkg, ver]);
    }
  };
  add("@lionlang/core", readPkgVersion(repoRoot, "core"));
  add("@lionlang/cli", readPkgVersion(repoRoot, "cli"));
  const relDir = join(repoRoot, "history/releases");
  if (existsSync(relDir)) {
    for (const file of readdirSync(relDir).filter((f) => f.endsWith(".json"))) {
      const parsed = JSON.parse(readFileSync(join(relDir, file), "utf8")) as {
        readonly ships?: readonly {
          readonly name?: string;
          readonly version?: string;
        }[];
      };
      for (const item of parsed.ships ?? []) {
        if (
          (item.name === "@lionlang/core" || item.name === "@lionlang/cli") &&
          item.version
        ) {
          add(item.name, item.version);
        }
      }
    }
  }
  return out;
};

const addCsvVersions = (
  raw: string,
  pkg: string,
  target: Set<string>,
  out: [string, string][]
): void => {
  for (const v of raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const key = `${pkg}@${v}`;
    if (!target.has(key)) {
      target.add(key);
      out.push([pkg, v]);
    }
  }
};

const collectUiReleaseTags = (
  node: unknown,
  cores: string[],
  clis: string[]
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiReleaseTags(item, cores, clis);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (typeof rec.release === "string") {
    cores.push(rec.release);
  }
  if (typeof rec.cliRelease === "string") {
    clis.push(rec.cliRelease);
  }
  for (const val of Object.values(rec)) {
    collectUiReleaseTags(val, cores, clis);
  }
};

export const extractCoveredReleases = (
  releasesPage: ReleaseDocPageLike | undefined
): readonly (readonly [pkg: string, version: string])[] => {
  if (!releasesPage) {
    return [];
  }
  const seen = new Set<string>();
  const out: [string, string][] = [];
  let pendingCore: string[] = [];
  let pendingCli: string[] = [];
  for (const block of releasesPage.blocks) {
    if (block.kind === "ui") {
      const cores: string[] = [];
      const clis: string[] = [];
      collectUiReleaseTags(block.payload.program, cores, clis);
      if (cores.length > 0 || clis.length > 0) {
        pendingCore = cores;
        pendingCli = clis;
      }
    } else if (block.kind === "example") {
      for (const raw of pendingCore) {
        addCsvVersions(raw, "@lionlang/core", seen, out);
      }
      for (const raw of pendingCli) {
        addCsvVersions(raw, "@lionlang/cli", seen, out);
      }
    }
  }
  return out;
};

const measureNonTestTsDir = (
  dir: string
): { readonly files: number; readonly loc: number } => {
  if (!existsSync(dir)) {
    return { files: 0, loc: 0 };
  }
  let files = 0;
  let loc = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === "tests" ||
        entry.name === "node_modules" ||
        entry.name === "dist"
      ) {
        continue;
      }
      const sub = measureNonTestTsDir(full);
      files += sub.files;
      loc += sub.loc;
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      files += 1;
      const text = readFileSync(full, "utf8");
      const lines = text.split("\n");
      loc +=
        text.endsWith("\n") && lines.length > 0
          ? lines.length - 1
          : lines.length;
    }
  }
  return { files, loc };
};

export const computeRepoStats = (
  repoRoot: string
): readonly (readonly [key: string, value: string])[] => {
  const coreSrcDir = join(repoRoot, "packages/core/src");
  const { files: coreTotal, loc: coreLoc } = measureNonTestTsDir(coreSrcDir);
  const corePkgPath = join(repoRoot, "packages/core/package.json");
  const coreDeps = existsSync(corePkgPath)
    ? Object.keys(
        (
          JSON.parse(readFileSync(corePkgPath, "utf8")) as {
            readonly dependencies?: Record<string, unknown>;
          }
        ).dependencies ?? {}
      ).length
    : 0;
  const summary =
    coreTotal > 0
      ? `Unified 5-in-1 TypeScript kernel (${coreTotal} non-test files, ${coreLoc} LOC, ${coreDeps} runtime dependencies, zero self-hosting) mapped 1:1 to the Lean 4.21.0 verified foundation in \`.lion/proofs/kernel-v2/\``
      : "Unified 5-in-1 TypeScript kernel (zero runtime dependencies, zero self-hosting) mapped 1:1 to the Lean 4.21.0 verified foundation in `.lion/proofs/kernel-v2/`";
  return [
    ["core_total_files", String(coreTotal)],
    ["core_total_loc", String(coreLoc)],
    ["core_runtime_deps", String(coreDeps)],
    ["core_special_forms", String(SPECIAL_FORM_NAMES.length)],
    ["core_primitives", String(PRIM_NAMES.length)],
    ["core_summary", summary],
  ];
};

const collectBodyRelNames = (goal: unknown, out: Set<string>): void => {
  if (!Array.isArray(goal) || typeof goal[0] !== "string") {
    return;
  }
  const op = goal[0];
  if (op === "not" && goal.length === 2) {
    collectBodyRelNames(goal[1], out);
    return;
  }
  if (op === "=" || op === "when" || op === "bind") {
    return;
  }
  out.add(op);
};

/** Evaluates the transitive Datalog cone for `agent_instruction` in `factory/project.json` via `@lionlang/core`. */
export const loadProjectAgentInstructions = (
  repoRoot: string
): readonly ProjectInstructionRow[] => {
  const program = JSON.parse(
    readFileSync(join(repoRoot, "factory/project.json"), "utf8")
  ) as JsonExpr;
  if (!Array.isArray(program) || program[0] !== "begin") {
    throw new Error("factory/project.json must be a canonical begin program");
  }
  const stmts = program.slice(1);
  const cone = new Set<string>(["agent_instruction"]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of stmts) {
      if (!Array.isArray(s) || s[0] !== "rule" || !Array.isArray(s[2])) {
        continue;
      }
      const head = s[2] as readonly unknown[];
      const headRel =
        head[0] === "exists" && Array.isArray(head[2])
          ? (head[2][0] as string)
          : (head[0] as string);
      if (typeof headRel !== "string" || !cone.has(headRel)) {
        continue;
      }
      const bodyRels = new Set<string>();
      for (const b of s.slice(3)) {
        collectBodyRelNames(b, bodyRels);
      }
      for (const r of bodyRels) {
        if (!cone.has(r)) {
          cone.add(r);
          changed = true;
        }
      }
    }
  }

  const sliced: JsonExpr[] = ["begin"];
  for (const s of stmts) {
    if (!Array.isArray(s) || typeof s[0] !== "string") {
      continue;
    }
    const op = s[0];
    if (
      (op === "rel" || op === "fact" || op === "retract") &&
      typeof s[1] === "string" &&
      cone.has(s[1])
    ) {
      sliced.push(s as JsonExpr);
    } else if (op === "rule" && Array.isArray(s[2])) {
      const head = s[2] as readonly unknown[];
      const headRel =
        head[0] === "exists" && Array.isArray(head[2])
          ? (head[2][0] as string)
          : (head[0] as string);
      if (typeof headRel === "string" && cone.has(headRel)) {
        sliced.push(s as JsonExpr);
      }
    }
  }

  const kernel = createKernel({ fuelBudget: 2_000_000 });
  const loaded = kernel.eval(sliced);
  if (loaded.tag !== "ok") {
    throw new Error(
      `Failed to evaluate factory/project.json agent_instruction cone: ${loaded.tag === "err" ? loaded.error : loaded.tag}`
    );
  }
  const snap = kernel.state.db.evaluateWFS();
  const matches = kernel.state.db.query(
    {
      rel: "agent_instruction",
      args: [
        { tag: "var", name: "?id" },
        { tag: "var", name: "?position" },
        { tag: "var", name: "?statement" },
      ],
    },
    snap
  );
  const rows: ProjectInstructionRow[] = matches.map((m) => ({
    id: String(valToJson(m.get("?id") ?? { tag: "str", value: "" })),
    position: Number(
      valToJson(
        m.get("?position") ?? { tag: "rat", value: { num: 0n, den: 1n } }
      )
    ),
    statement: String(
      valToJson(m.get("?statement") ?? { tag: "str", value: "" })
    ),
  }));
  rows.sort((a, b) =>
    a.position === b.position
      ? a.id.localeCompare(b.id)
      : a.position - b.position
  );
  if (rows.length === 0) {
    throw new Error("Missing approved project instructions");
  }
  return rows;
};
