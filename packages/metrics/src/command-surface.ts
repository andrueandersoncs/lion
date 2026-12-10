/**
 * Live repository Command Surface Parsimony auditor comparing actual root/workspace package.json scripts and @lionlang/cli top-level commands against policy/command-surface-manifest.json and checking all 7 structural CLI/hook/flag/doc/manifest defect classes.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createSourceFile,
  type Expression,
  forEachChild,
  isArrayLiteralExpression,
  isAsExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAssignment,
  isStringLiteral,
  isVariableDeclaration,
  type Node,
  ScriptKind,
  ScriptTarget,
} from "typescript";
import {
  computeSurfaceParsimonyPct,
  computeUnjustifiedExcess,
  hasVariadicBeforeRequiredArg,
  isCompoundScriptSafeForForwardedFlags,
  isSurfaceAuditClean,
  shouldBlockSurfaceRegression,
} from "./command-surface-kernel.ts";

export interface CommandSurfaceDefect {
  readonly detail: string;
  readonly kind: string;
  readonly subject: string;
}

export interface CommandSurfaceAuditReport {
  readonly clean: boolean;
  readonly cliCommandsActual: number;
  readonly cliCommandsExplicitlyNeeded: number;
  readonly defectCount: number;
  readonly defects: readonly CommandSurfaceDefect[];
  readonly parsimonyPct: number;
  readonly problemClassesCount: number;
  readonly problemInstancesCount: number;
  readonly rootScriptsActual: number;
  readonly rootScriptsExplicitlyNeeded: number;
  readonly totalActualSurface: number;
  readonly totalExplicitlyNeededSurface: number;
  readonly unjustifiedCliCommands: readonly string[];
  readonly unjustifiedRootScripts: readonly string[];
  readonly unjustifiedTotalCount: number;
  readonly unjustifiedWorkspaceScripts: readonly string[];
  readonly workspaceScriptsActual: number;
  readonly workspaceScriptsExplicitlyNeeded: number;
}

interface CommandSurfaceManifestEntry {
  readonly name: string;
  readonly needClass: string;
  readonly provenanceRef: string;
  readonly rationale: string;
}

interface CommandSurfaceManifestFile {
  readonly ceilings: {
    readonly maxCliTopLevelCommands: number;
    readonly maxCommandSurfaceDefects: number;
    readonly maxMetricsPackageScripts: number;
    readonly maxRootPackageScripts: number;
    readonly maxWorkspacePackageScriptsTotal: number;
  };
  readonly cliTopLevelCommands: readonly CommandSurfaceManifestEntry[];
  readonly needClasses: readonly string[];
  readonly problemClasses: readonly { readonly id: string }[];
  readonly problemInstances: readonly {
    readonly id: string;
    readonly problemClass: string;
  }[];
  readonly rootScripts: readonly CommandSurfaceManifestEntry[];
  readonly version: number;
  readonly workspaceScripts: Readonly<Record<string, readonly string[]>>;
}

export const RETIRED_DEAD_METRICS_ENTRIES: readonly string[] = [
  "packages/metrics/consolidator.ts",
  "packages/metrics/scaling.ts",
  "packages/metrics/efficacy.ts",
  "packages/metrics/research-audit.ts",
];

export const FORBIDDEN_CLI_DOC_GHOSTS: readonly {
  readonly label: string;
  readonly needle: string;
}[] = [
  { label: "ghost-holes-fill", needle: "holes --fill" },
  { label: "wrong-ossie-export-out", needle: "ossie export --out " },
  { label: "wrong-ossie-import-dir", needle: "ossie import --dir" },
  { label: "wrong-schema-mode-eval", needle: "--mode <eval|commit>" },
];

const COMMAND_MAKE_POS_RE: RegExp =
  /Command\.make\("([^"]+)",\s*\{([\s\S]*?)\},\s*(?:\(|Effect\.)/g;

const ARG_CALL_RE: RegExp =
  /Argument\.(?:String|Int|Float|File|Directory|Choice)\("([^"]+)"\)\)?(?:\.pipe\(([^)]*)\))?/g;

const BUN_SCRIPT_CMD_RE: RegExp =
  /\bbun\s+(?:run\s+)?([a-z][a-z0-9:_-]*)([^\n"'`;&|]*)/g;

/** Extracts sorted subcommand names declared in CLI_SUBCOMMAND_REGISTRY from packages/cli/src/index.ts using the TypeScript compiler AST. */
export const extractRegisteredCliSubcommands = (
  sourceText: string
): readonly string[] => {
  const sf = createSourceFile(
    "packages/cli/src/index.ts",
    sourceText,
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const names = new Set<string>();
  const stack = [sf] as Node[];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) {
      continue;
    }
    if (
      isVariableDeclaration(node) &&
      isIdentifier(node.name) &&
      node.name.text === "CLI_SUBCOMMAND_REGISTRY" &&
      !(node.initializer === undefined)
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
                isStringLiteral(prop.initializer)
              ) {
                names.add(prop.initializer.text);
              }
            }
          }
        }
      }
    }
    forEachChild(node, (child: Node) => {
      stack.push(child);
      return;
    });
  }
  return Array.from(names).sort();
};

/** Checks Command.make blocks in a CLI source file so no variadic Argument.atLeast precedes a required positional arg and semantic positional arg ordering holds. */
export const auditCliCommandSourcePositionalArgs = (
  relPath: string,
  sourceText: string
): readonly CommandSurfaceDefect[] => {
  const defects = [] as CommandSurfaceDefect[];
  const cmdRe = new RegExp(COMMAND_MAKE_POS_RE.source, "g");
  let m = cmdRe.exec(sourceText) as RegExpExecArray | null;
  while (m !== null) {
    const cmdName = m[1] ?? "";
    const cfgBody = m[2] ?? "";
    const argRe = new RegExp(ARG_CALL_RE.source, "g");
    const posNames = [] as string[];
    let variadicIdx = -1 as number;
    let am = argRe.exec(cfgBody) as RegExpExecArray | null;
    while (am !== null) {
      const argName = am[1] ?? "";
      const pipeBody = am[2] ?? "";
      const curIdx = posNames.length;
      posNames.push(argName);
      if (variadicIdx === -1 && pipeBody.includes("Argument.atLeast")) {
        variadicIdx = curIdx;
      }
      am = argRe.exec(cfgBody);
    }
    if (hasVariadicBeforeRequiredArg(variadicIdx, posNames.length)) {
      defects.push({
        detail: `Command "${cmdName}" places variadic Argument.atLeast before required positional argument (order: [${posNames.join(", ")}])`,
        kind: "cli-positional-arg-order",
        subject: relPath,
      });
    }
    if (cmdName === "rename" && posNames.join(",") !== "file,old,new") {
      defects.push({
        detail: `rename positional args must be <file> <old> <new>, got [${posNames.join(", ")}]`,
        kind: "cli-positional-arg-order",
        subject: relPath,
      });
    }
    if (cmdName === "move" && posNames.join(",") !== "src,name,dst") {
      defects.push({
        detail: `move positional args must be <src> <name> <dst>, got [${posNames.join(", ")}]`,
        kind: "cli-positional-arg-order",
        subject: relPath,
      });
    }
    m = cmdRe.exec(sourceText);
  }
  return defects;
};

/** Verifies a hook shell command referencing bun <script> / bun run <script> resolves to an existing root script and never forwards extra flags into a &&-chained compound script. */
export const auditHookCommandString = (
  hookPath: string,
  cmdText: string,
  rootScripts: Readonly<Record<string, string>>
): readonly CommandSurfaceDefect[] => {
  const defects = [] as CommandSurfaceDefect[];
  const re = new RegExp(BUN_SCRIPT_CMD_RE.source, "g");
  const skipTokens = new Set<string>([
    "run",
    "install",
    "add",
    "remove",
    "update",
    "x",
    "bunx",
    "packages",
    "node",
    "sh",
  ]);
  let m = re.exec(cmdText) as RegExpExecArray | null;
  while (m !== null) {
    const scriptName = m[1] ?? "";
    const tail = (m[2] ?? "").trim();
    if (
      !(
        skipTokens.has(scriptName) ||
        scriptName.includes("/") ||
        scriptName.endsWith(".ts") ||
        scriptName.endsWith(".mjs") ||
        scriptName.endsWith(".js")
      )
    ) {
      const scriptBody = rootScripts[scriptName];
      if (scriptBody === undefined) {
        defects.push({
          detail: `Hook invokes missing root package.json script "${scriptName}" in command: ${cmdText}`,
          kind: "hook-missing-script",
          subject: hookPath,
        });
      } else {
        const hasChain = scriptBody.includes("&&");
        const forwardsFlags = tail.includes("--");
        if (!isCompoundScriptSafeForForwardedFlags(hasChain, forwardsFlags)) {
          defects.push({
            detail: `Hook forwards flags ("${tail}") into &&-chained script "${scriptName}" (${scriptBody})`,
            kind: "hook-compound-script-flags",
            subject: hookPath,
          });
        }
      }
    }
    m = re.exec(cmdText);
  }
  return defects;
};

/** Flags executable spawn argv literals of the form ["run", "<script>"] (bun run <script>) whose bare script name no longer exists in root package.json, so deleting or renaming a root script fails policy everywhere it is still invoked instead of breaking at runtime. */
export const auditSpawnedBunRunScripts = (
  relPath: string,
  sourceText: string,
  rootScripts: Readonly<Record<string, string>>
): readonly CommandSurfaceDefect[] => {
  const defects: CommandSurfaceDefect[] = [];
  const re = /\[\s*"run"\s*,\s*"([a-z][a-z0-9:_-]*)"/g;
  const skipTokens = new Set<string>([
    "install",
    "add",
    "remove",
    "update",
    "x",
  ]);
  let m = re.exec(sourceText) as RegExpExecArray | null;
  while (m !== null) {
    const scriptName = m[1] ?? "";
    if (!skipTokens.has(scriptName) && rootScripts[scriptName] === undefined) {
      defects.push({
        detail: `Spawned bun run argv invokes missing root package.json script "${scriptName}" (use bun run packages/<pkg>/<entry>.ts or restore a justified script)`,
        kind: "spawn-missing-script",
        subject: relPath,
      });
    }
    m = re.exec(sourceText);
  }
  return defects;
};

/** Runs the complete live repository Command Surface Parsimony audit against policy/command-surface-manifest.json and all 7 structural defect classes. */
export const auditCommandSurface = (
  repoRoot: string
): CommandSurfaceAuditReport => {
  const root = resolve(repoRoot);
  const defects = [] as CommandSurfaceDefect[];
  const manifestPath = join(root, "policy/command-surface-manifest.json");
  if (!existsSync(manifestPath)) {
    return {
      clean: false,
      cliCommandsActual: 0,
      cliCommandsExplicitlyNeeded: 0,
      defectCount: 1,
      defects: [
        {
          detail: "Missing policy/command-surface-manifest.json",
          kind: "missing-manifest",
          subject: "policy/command-surface-manifest.json",
        },
      ],
      parsimonyPct: 0,
      problemClassesCount: 0,
      problemInstancesCount: 0,
      rootScriptsActual: 0,
      rootScriptsExplicitlyNeeded: 0,
      totalActualSurface: 0,
      totalExplicitlyNeededSurface: 0,
      unjustifiedCliCommands: [],
      unjustifiedRootScripts: [],
      unjustifiedTotalCount: 0,
      unjustifiedWorkspaceScripts: [],
      workspaceScriptsActual: 0,
      workspaceScriptsExplicitlyNeeded: 0,
    };
  }
  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8")
  ) as CommandSurfaceManifestFile;
  const validNeedClasses = new Set<string>(manifest.needClasses);
  const allowedRootSet = new Set<string>();
  for (const entry of manifest.rootScripts) {
    allowedRootSet.add(entry.name);
    if (
      !validNeedClasses.has(entry.needClass) ||
      entry.provenanceRef.trim().length === 0
    ) {
      defects.push({
        detail: `Invalid needClass or empty provenanceRef for root script "${entry.name}"`,
        kind: "manifest-entry-invalid",
        subject: "policy/command-surface-manifest.json",
      });
    }
  }
  const allowedCliSet = new Set<string>();
  for (const entry of manifest.cliTopLevelCommands) {
    allowedCliSet.add(entry.name);
    if (
      !validNeedClasses.has(entry.needClass) ||
      entry.provenanceRef.trim().length === 0
    ) {
      defects.push({
        detail: `Invalid needClass or empty provenanceRef for CLI command "${entry.name}"`,
        kind: "manifest-entry-invalid",
        subject: "policy/command-surface-manifest.json",
      });
    }
  }
  const rootPkgPath = join(root, "package.json");
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, "utf8")) as {
    readonly scripts?: Readonly<Record<string, string>>;
  };
  const rootScriptsMap = rootPkg.scripts ?? {};
  const rootScriptNames = Object.keys(rootScriptsMap).sort();
  const unjustifiedRootScripts = [] as string[];
  for (const sName of rootScriptNames) {
    if (!allowedRootSet.has(sName)) {
      unjustifiedRootScripts.push(sName);
    }
    const sBody = rootScriptsMap[sName] ?? "";
    if (sBody.includes("--cwd packages/metrics")) {
      defects.push({
        detail: `Root script "${sName}" uses redundant --cwd packages/metrics mirror indirection instead of bun run packages/metrics/<x>.ts`,
        kind: "root-metrics-mirror-indirection",
        subject: "package.json",
      });
    }
  }
  if (
    shouldBlockSurfaceRegression(
      rootScriptNames.length,
      manifest.ceilings.maxRootPackageScripts,
      unjustifiedRootScripts.length,
      0
    ) &&
    rootScriptNames.length > manifest.ceilings.maxRootPackageScripts
  ) {
    defects.push({
      detail: `Root package.json scripts count ${rootScriptNames.length} exceeds shrink-only ceiling ${manifest.ceilings.maxRootPackageScripts}`,
      kind: "root-scripts-ceiling-exceeded",
      subject: "package.json",
    });
  }
  const packagesDir = join(root, "packages");
  let workspaceScriptsActual = 0 as number;
  let workspaceScriptsExplicitlyNeeded = 0 as number;
  const unjustifiedWorkspaceScripts = [] as string[];
  for (const wsKey of Object.keys(manifest.workspaceScripts)) {
    workspaceScriptsExplicitlyNeeded += (manifest.workspaceScripts[wsKey] ?? [])
      .length;
  }
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const pkgName = entry.name;
        const wsPkgPath = join(packagesDir, pkgName, "package.json");
        if (existsSync(wsPkgPath)) {
          const wsPkg = JSON.parse(readFileSync(wsPkgPath, "utf8")) as {
            readonly devDependencies?: Readonly<Record<string, string>>;
            readonly scripts?: Readonly<Record<string, string>>;
          };
          const wsScripts = wsPkg.scripts ?? {};
          const wsNames = Object.keys(wsScripts).sort();
          workspaceScriptsActual += wsNames.length;
          const allowedWs = new Set<string>(
            manifest.workspaceScripts[pkgName] ?? []
          );
          for (const sn of wsNames) {
            if (!allowedWs.has(sn)) {
              unjustifiedWorkspaceScripts.push(`${pkgName}:${sn}`);
            }
          }
          if (
            pkgName === "metrics" &&
            wsNames.length > manifest.ceilings.maxMetricsPackageScripts
          ) {
            defects.push({
              detail: `packages/metrics/package.json has ${wsNames.length} scripts (shrink-only ceiling: ${manifest.ceilings.maxMetricsPackageScripts}, zero 1:1 mirrors allowed)`,
              kind: "metrics-package-mirror-bloat",
              subject: "packages/metrics/package.json",
            });
          }
          if (
            pkgName === "repl" &&
            (wsPkg.devDependencies ?? {})["@biomejs/biome"] !== undefined
          ) {
            defects.push({
              detail:
                "packages/repl/package.json duplicates @biomejs/biome already managed by root ultracite",
              kind: "duplicate-repl-biome-dep",
              subject: "packages/repl/package.json",
            });
          }
        }
      }
    }
  }
  if (
    workspaceScriptsActual > manifest.ceilings.maxWorkspacePackageScriptsTotal
  ) {
    defects.push({
      detail: `Workspace package.json scripts count ${workspaceScriptsActual} exceeds ceiling ${manifest.ceilings.maxWorkspacePackageScriptsTotal}`,
      kind: "workspace-scripts-ceiling-exceeded",
      subject: "packages/*/package.json",
    });
  }
  const cliIndexPath = join(root, "packages/cli/src/index.ts");
  const cliSubcommands = existsSync(cliIndexPath)
    ? extractRegisteredCliSubcommands(readFileSync(cliIndexPath, "utf8"))
    : ([] as readonly string[]);
  const unjustifiedCliCommands = [] as string[];
  for (const cmd of cliSubcommands) {
    if (!allowedCliSet.has(cmd)) {
      unjustifiedCliCommands.push(cmd);
    }
  }
  if (cliSubcommands.length > manifest.ceilings.maxCliTopLevelCommands) {
    defects.push({
      detail: `@lionlang/cli top-level subcommands ${cliSubcommands.length} exceeds ceiling ${manifest.ceilings.maxCliTopLevelCommands}`,
      kind: "cli-subcommand-ceiling-exceeded",
      subject: "packages/cli/src/index.ts",
    });
  }
  const cliSrcDir = join(root, "packages/cli/src");
  if (existsSync(cliSrcDir)) {
    for (const fn of readdirSync(cliSrcDir).sort()) {
      if (fn.endsWith(".ts") && !fn.endsWith(".test.ts")) {
        const rel = `packages/cli/src/${fn}`;
        const src = readFileSync(join(cliSrcDir, fn), "utf8");
        for (const d of auditCliCommandSourcePositionalArgs(rel, src)) {
          defects.push(d);
        }
      }
    }
  }
  const archCmdPath = join(root, "packages/cli/src/arch-commands.ts");
  if (
    existsSync(archCmdPath) &&
    !readFileSync(archCmdPath, "utf8").includes("args.action")
  ) {
    defects.push({
      detail:
        "lion anchor declares positional <action> without reading or validating args.action",
      kind: "cli-ignored-action-arg",
      subject: "packages/cli/src/arch-commands.ts",
    });
  }
  const astCmdPath = join(root, "packages/cli/src/ast-commands.ts");
  if (
    existsSync(astCmdPath) &&
    !readFileSync(astCmdPath, "utf8").includes("args.action")
  ) {
    defects.push({
      detail:
        "lion skill declares positional <action> without reading or validating args.action",
      kind: "cli-ignored-action-arg",
      subject: "packages/cli/src/ast-commands.ts",
    });
  }
  for (const hookFile of [".claude/settings.json", ".cursor/hooks.json"]) {
    const hp = join(root, hookFile);
    if (existsSync(hp)) {
      const rawHook = readFileSync(hp, "utf8");
      const cmdMatches = rawHook.match(/"command":\s*"([^"]+)"/g);
      if (cmdMatches !== null) {
        for (const cm of cmdMatches) {
          const qIdx = cm.indexOf('":');
          const inner = cm.slice(qIdx + 2).trim();
          const unquoted = inner.slice(1, -1);
          if (!unquoted.startsWith("sh -c")) {
            for (const hd of auditHookCommandString(
              hookFile,
              unquoted,
              rootScriptsMap
            )) {
              defects.push(hd);
            }
          }
        }
      }
    }
  }
  {
    const spawnStack: string[] = [join(root, "packages")];
    while (spawnStack.length > 0) {
      const dirPath = spawnStack.pop();
      if (dirPath === undefined) {
        continue;
      }
      for (const ent of readdirSync(dirPath)) {
        if (
          ent === "node_modules" ||
          ent === "dist" ||
          ent === "tests" ||
          ent.startsWith(".")
        ) {
          continue;
        }
        const full = join(dirPath, ent);
        if (statSync(full).isDirectory()) {
          spawnStack.push(full);
          continue;
        }
        if (
          !ent.endsWith(".ts") ||
          ent.endsWith(".test.ts") ||
          ent === "command-surface.ts"
        ) {
          continue;
        }
        for (const sd of auditSpawnedBunRunScripts(
          full.slice(root.length + 1),
          readFileSync(full, "utf8"),
          rootScriptsMap
        )) {
          defects.push(sd);
        }
      }
    }
  }
  for (const retired of RETIRED_DEAD_METRICS_ENTRIES) {
    if (existsSync(join(root, retired))) {
      defects.push({
        detail: `Retired unused metrics CLI entrypoint must stay deleted: ${retired}`,
        kind: "retired-entrypoint-returned",
        subject: retired,
      });
    }
  }
  const scoutPath = join(root, "packages/metrics/src/research-scout.ts");
  if (
    existsSync(scoutPath) &&
    readFileSync(scoutPath, "utf8").includes('"semanticscholar"')
  ) {
    defects.push({
      detail:
        'research-scout DEFAULT_CHANNELS uses "semanticscholar" which mismatches "s2" handler',
      kind: "scout-channel-mismatch",
      subject: "packages/metrics/src/research-scout.ts",
    });
  }
  const opsEntryPath = join(root, "packages/metrics/ops.ts");
  if (
    existsSync(opsEntryPath) &&
    readFileSync(opsEntryPath, "utf8").includes('"autonomy"')
  ) {
    defects.push({
      detail:
        "packages/metrics/ops.ts still declares dead unused --autonomy flag",
      kind: "dead-metrics-flag",
      subject: "packages/metrics/ops.ts",
    });
  }
  const qualEntryPath = join(root, "packages/metrics/quality.ts");
  if (
    existsSync(qualEntryPath) &&
    readFileSync(qualEntryPath, "utf8").includes('"no-proof", "proof"')
  ) {
    defects.push({
      detail:
        "packages/metrics/quality.ts still declares dead no-op --proof flag",
      kind: "dead-metrics-flag",
      subject: "packages/metrics/quality.ts",
    });
  }
  const autofixPath = join(root, "packages/metrics/lion-autofix.ts");
  if (
    existsSync(autofixPath) &&
    readFileSync(autofixPath, "utf8").includes('"suggestFixes"')
  ) {
    defects.push({
      detail:
        "packages/metrics/lion-autofix.ts still declares dead no-op --suggestFixes flag",
      kind: "dead-metrics-flag",
      subject: "packages/metrics/lion-autofix.ts",
    });
  }
  const cliDocsPath = join(root, "docs-model/pages/reference/cli.json");
  if (existsSync(cliDocsPath)) {
    const docsTxt = readFileSync(cliDocsPath, "utf8");
    for (const gh of FORBIDDEN_CLI_DOC_GHOSTS) {
      if (docsTxt.includes(gh.needle)) {
        defects.push({
          detail: `Ghost or wrong flag documented in cli.json: ${gh.needle}`,
          kind: "cli-doc-ghost-flag",
          subject: "docs-model/pages/reference/cli.json",
        });
      }
    }
  }
  const cliPkgPath = join(root, "packages/cli/package.json");
  if (existsSync(cliPkgPath)) {
    const cliVer = JSON.parse(readFileSync(cliPkgPath, "utf8"))
      .version as string;
    const archVerPath = join(root, "skills/lion-arch/lion-version.txt");
    if (
      existsSync(archVerPath) &&
      readFileSync(archVerPath, "utf8").trim() !== cliVer
    ) {
      defects.push({
        detail: `skills/lion-arch/lion-version.txt out of sync with @lionlang/cli ${cliVer}`,
        kind: "stale-version-pin",
        subject: "skills/lion-arch/lion-version.txt",
      });
    }
    const pluginPath = join(root, ".claude-plugin/plugin.json");
    if (existsSync(pluginPath)) {
      const plugVer = JSON.parse(readFileSync(pluginPath, "utf8"))
        .version as string;
      if (plugVer !== cliVer) {
        defects.push({
          detail: `.claude-plugin/plugin.json version ${plugVer} lags @lionlang/cli ${cliVer}`,
          kind: "stale-version-pin",
          subject: ".claude-plugin/plugin.json",
        });
      }
    }
  }
  const capManifestPath = join(root, "policy/capabilities-manifest.json");
  if (
    existsSync(capManifestPath) &&
    readFileSync(capManifestPath, "utf8").includes(
      "packages/metrics/consolidator.ts"
    )
  ) {
    defects.push({
      detail:
        "policy/capabilities-manifest.json must track real system capabilities (src/consolidator.ts), never unused CLI wrappers",
      kind: "capability-locked-unused-wrapper",
      subject: "policy/capabilities-manifest.json",
    });
  }
  const agentPkgPath = join(root, "packages/agent/package.json");
  if (existsSync(agentPkgPath)) {
    const agentPkg = JSON.parse(readFileSync(agentPkgPath, "utf8")) as {
      readonly bin?: Readonly<Record<string, string>>;
    };
    const binRel = (agentPkg.bin ?? {})["lion-agent"];
    if (binRel !== undefined) {
      const binAbs = join(root, "packages/agent", binRel);
      if (
        !(
          existsSync(binAbs) &&
          readFileSync(binAbs, "utf8").startsWith("#!/usr/bin/env bun")
        )
      ) {
        defects.push({
          detail: `packages/agent bin target "${binRel}" must exist and start with #!/usr/bin/env bun`,
          kind: "missing-bin-shebang",
          subject: "packages/agent/package.json",
        });
      }
    }
  }
  const agentHeadlessPath = join(root, "packages/agent/src/headless.ts");
  if (
    existsSync(agentHeadlessPath) &&
    readFileSync(agentHeadlessPath, "utf8").includes("(default: 15)")
  ) {
    defects.push({
      detail:
        "packages/agent/src/headless.ts usage erroneously claims --max-budget-usd default: 15 (actually uncapped)",
      kind: "stale-agent-usage",
      subject: "packages/agent/src/headless.ts",
    });
  }
  const qReaderPath = join(
    root,
    "skills/lion-research/scripts/quarantined-reader.mjs"
  );
  if (
    existsSync(qReaderPath) &&
    readFileSync(qReaderPath, "utf8").startsWith("#!")
  ) {
    defects.push({
      detail:
        "Library-only quarantined-reader.mjs should not carry a bogus CLI shebang",
      kind: "bogus-library-shebang",
      subject: "skills/lion-research/scripts/quarantined-reader.mjs",
    });
  }
  const rootNeeded = manifest.rootScripts.length;
  const cliNeeded = manifest.cliTopLevelCommands.length;
  const totalNeeded = rootNeeded + workspaceScriptsExplicitlyNeeded + cliNeeded;
  const totalActual =
    rootScriptNames.length + workspaceScriptsActual + cliSubcommands.length;
  const unjustifiedTotalCount =
    unjustifiedRootScripts.length +
    unjustifiedWorkspaceScripts.length +
    unjustifiedCliCommands.length;
  const effectiveActual =
    totalNeeded +
    Math.max(
      computeUnjustifiedExcess(totalActual, totalNeeded),
      unjustifiedTotalCount
    );
  const parsimonyPct = computeSurfaceParsimonyPct(
    totalNeeded,
    effectiveActual,
    defects.length
  );
  const clean = isSurfaceAuditClean(
    unjustifiedRootScripts.length,
    unjustifiedWorkspaceScripts.length,
    unjustifiedCliCommands.length,
    defects.length
  );
  return {
    clean,
    cliCommandsActual: cliSubcommands.length,
    cliCommandsExplicitlyNeeded: cliNeeded,
    defectCount: defects.length,
    defects,
    parsimonyPct,
    problemClassesCount: manifest.problemClasses.length,
    problemInstancesCount: manifest.problemInstances.length,
    rootScriptsActual: rootScriptNames.length,
    rootScriptsExplicitlyNeeded: rootNeeded,
    totalActualSurface: totalActual,
    totalExplicitlyNeededSurface: totalNeeded,
    unjustifiedCliCommands,
    unjustifiedRootScripts,
    unjustifiedTotalCount,
    unjustifiedWorkspaceScripts,
    workspaceScriptsActual,
    workspaceScriptsExplicitlyNeeded,
  };
};
