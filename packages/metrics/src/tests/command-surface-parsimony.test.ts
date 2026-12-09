import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  auditCliCommandSourcePositionalArgs,
  auditCommandSurface,
  auditHookCommandString,
  auditSpawnedBunRunScripts,
} from "../command-surface.ts";
import {
  computeSurfaceParsimonyPct,
  computeUnjustifiedExcess,
  hasVariadicBeforeRequiredArg,
  isCompoundScriptSafeForForwardedFlags,
  isSurfaceAuditClean,
  shouldBlockSurfaceRegression,
} from "../command-surface-kernel.ts";
import { summarizeConsolidationState } from "../consolidator.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { collectCommandSurfaceParsimonyAtoms } from "../policy/command-surface-parsimony.ts";
import { REPOSITORY } from "../sources.ts";
import { makeSyntheticSnapshot } from "./ops-control-plane-fixtures.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

function createCleanTempSurfaceRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(dir, "policy"), { recursive: true });
  mkdirSync(join(dir, "packages/metrics"), { recursive: true });
  mkdirSync(join(dir, "packages/cli/src"), { recursive: true });
  mkdirSync(join(dir, "packages/agent/bin"), { recursive: true });
  mkdirSync(join(dir, "docs-model/pages/reference"), { recursive: true });
  mkdirSync(join(dir, "skills/lion-arch"), { recursive: true });
  mkdirSync(join(dir, "skills/lion-research/scripts"), { recursive: true });
  mkdirSync(join(dir, ".claude"), { recursive: true });
  mkdirSync(join(dir, ".cursor"), { recursive: true });
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  mkdirSync(join(dir, "bin"), { recursive: true });

  writeFileSync(
    join(dir, "policy/command-surface-manifest.json"),
    JSON.stringify({
      ceilings: {
        maxCliTopLevelCommands: 2,
        maxCommandSurfaceDefects: 0,
        maxMetricsPackageScripts: 1,
        maxRootPackageScripts: 2,
        maxWorkspacePackageScriptsTotal: 3,
      },
      cliTopLevelCommands: [
        {
          name: "ast",
          needClass: "explicit_user_cli",
          provenanceRef: "test",
          rationale: "grouped ast",
        },
        {
          name: "check",
          needClass: "explicit_user_cli",
          provenanceRef: "test",
          rationale: "check",
        },
      ],
      needClasses: [
        "explicit_user_cli",
        "workspace_toolchain_standard",
        "git_hook_or_ci",
        "external_skill_runtime",
      ],
      problemClasses: [{ definition: "d", id: "cls1", title: "bloat" }],
      problemInstances: [
        { id: "inst1", problemClass: "cls1", summary: "x", target: "t" },
      ],
      rootScripts: [
        {
          name: "fix",
          needClass: "workspace_toolchain_standard",
          provenanceRef: "test",
          rationale: "format",
        },
        {
          name: "test",
          needClass: "workspace_toolchain_standard",
          provenanceRef: "test",
          rationale: "test",
        },
      ],
      version: 1,
      workspaceScripts: {
        agent: ["test"],
        cli: ["test"],
        metrics: ["test"],
      },
    }),
    "utf8"
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-root",
      scripts: { fix: "ultracite fix", test: "vitest" },
    }),
    "utf8"
  );
  writeFileSync(
    join(dir, "packages/metrics/package.json"),
    JSON.stringify({ name: "@lionlang/metrics", scripts: { test: "vitest" } }),
    "utf8"
  );
  writeFileSync(
    join(dir, "packages/cli/package.json"),
    JSON.stringify({
      name: "@lionlang/cli",
      scripts: { test: "vitest" },
      version: "0.27.0",
    }),
    "utf8"
  );
  writeFileSync(
    join(dir, "packages/agent/package.json"),
    JSON.stringify({
      bin: { "lion-agent": "./bin/lion-agent.mjs" },
      name: "@lionlang/agent",
      scripts: { test: "vitest" },
    }),
    "utf8"
  );
  writeFileSync(
    join(dir, "packages/agent/bin/lion-agent.mjs"),
    "#!/usr/bin/env bun\n",
    "utf8"
  );
  writeFileSync(
    join(dir, "packages/cli/src/index.ts"),
    'export const CLI_SUBCOMMAND_REGISTRY = [{ name: "ast" }, { name: "check" }] as const;\n',
    "utf8"
  );
  writeFileSync(
    join(dir, "packages/cli/src/ast-commands.ts"),
    'const cmd = Command.make("find", { "query": Argument.String("query"), "files": (Argument.String("file")).pipe(Argument.atLeast(0)) }, ((args) => args.action));\n',
    "utf8"
  );
  writeFileSync(
    join(dir, ".claude/settings.json"),
    JSON.stringify({
      hooks: {
        PostToolUse: [
          {
            hooks: [
              {
                command: "bun run fix --skip=correctness/noUnusedImports",
                type: "command",
              },
            ],
          },
        ],
      },
    }),
    "utf8"
  );
  writeFileSync(
    join(dir, ".cursor/hooks.json"),
    JSON.stringify({
      hooks: {
        afterFileEdit: [
          { command: "bun run fix --skip=correctness/noUnusedImports" },
        ],
      },
    }),
    "utf8"
  );
  writeFileSync(
    join(dir, "skills/lion-arch/lion-version.txt"),
    "0.27.0\n",
    "utf8"
  );
  writeFileSync(
    join(dir, "bin/lion"),
    '#!/usr/bin/env sh\nLION_VERSION="0.27.0"\n',
    "utf8"
  );
  writeFileSync(
    join(dir, ".claude-plugin/plugin.json"),
    JSON.stringify({ version: "0.27.0" }),
    "utf8"
  );
  writeFileSync(
    join(dir, ".claude-plugin/marketplace.json"),
    JSON.stringify({ plugins: [{ name: "lion", version: "0.27.0" }] }),
    "utf8"
  );
  writeFileSync(
    join(dir, "docs-model/pages/reference/cli.json"),
    JSON.stringify(["begin"]),
    "utf8"
  );
  writeFileSync(
    join(dir, "skills/lion-research/scripts/quarantined-reader.mjs"),
    "export const ok = true;\n",
    "utf8"
  );
  writeFileSync(
    join(dir, "policy/capabilities-manifest.json"),
    JSON.stringify({ capabilities: [], minCapabilityFloor: 0 }),
    "utf8"
  );
  return dir;
}

const SCRIPT_NAME_RE = /^[a-z][a-z0-9-]{1,12}$/;

describe("Command Surface Parsimony Kernel, Live Auditor, Policy & Mission Control Governance", () => {
  it.prop(
    "verified parsimony kernel enforces monotonic excess, exact 0..100 parsimony bounds, fail-closed regression blocking, variadic positional-arg safety, and compound hook safety",
    {
      actual: intRange(-5, 120),
      ceiling: intRange(-2, 120),
      defects: intRange(-2, 10),
      forwardsFlags: Schema.Boolean,
      needed: intRange(-2, 120),
      totalPos: intRange(0, 6),
      unjustified: intRange(-2, 20),
      usesAndChain: Schema.Boolean,
      variadicIdx: intRange(-1, 5),
    },
    (x) => {
      const excess = computeUnjustifiedExcess(x.actual, x.needed);
      const expectedExcess = Math.max(
        0,
        Math.max(0, x.actual) - Math.max(0, x.needed)
      );
      expect(excess).toBe(expectedExcess);
      expect(excess).toBeGreaterThanOrEqual(0);
      if (x.actual > x.needed && x.actual > 0 && x.needed >= 0) {
        expect(excess).toBeGreaterThanOrEqual(1);
      }

      const pct = computeSurfaceParsimonyPct(x.needed, x.actual, x.defects);
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
      if (x.needed <= 0 || x.actual < 0 || x.defects < 0) {
        expect(pct).toBe(0);
      } else if (x.actual > x.needed || x.defects > 0) {
        expect(pct).toBeLessThan(100);
      } else {
        expect(pct).toBe(100);
      }

      const clean = isSurfaceAuditClean(x.unjustified, 0, 0, x.defects);
      expect(clean).toBe(x.unjustified === 0 && x.defects === 0);

      const blocked = shouldBlockSurfaceRegression(
        x.actual,
        x.ceiling,
        x.unjustified,
        x.defects
      );
      expect(blocked).toBe(
        x.ceiling < 0 ||
          x.actual < 0 ||
          x.actual > x.ceiling ||
          x.unjustified > 0 ||
          x.defects > 0
      );

      expect(hasVariadicBeforeRequiredArg(x.variadicIdx, x.totalPos)).toBe(
        x.variadicIdx >= 0 && x.variadicIdx + 1 < x.totalPos
      );

      expect(
        isCompoundScriptSafeForForwardedFlags(x.usesAndChain, x.forwardsFlags)
      ).toBe(!(x.usesAndChain && x.forwardsFlags));
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "auditCommandSurface and policy collector deterministically catch unjustified scripts, swapped positional args, broken && hook commands, version drift, dead flags, and ghost docs",
    {
      badScript: slugArb,
      badCliCmd: slugArb,
    },
    ({ badScript, badCliCmd }) => {
      const tmp = createCleanTempSurfaceRepo(`lion-csp-${badScript}-`);
      try {
        // Baseline synthetic repo must be 100% clean
        const cleanAudit = auditCommandSurface(tmp);
        expect(cleanAudit.clean).toBe(true);
        expect(cleanAudit.parsimonyPct).toBe(100);
        expect(cleanAudit.defectCount).toBe(0);
        expect(collectCommandSurfaceParsimonyAtoms(tmp)).toEqual([]);

        // Inject one regression from every major audited class
        const rootScriptName = `rogue-${badScript}`;
        writeFileSync(
          join(tmp, "package.json"),
          JSON.stringify({
            name: "tmp-root",
            scripts: {
              fix: "ultracite fix && bun run lion:autofix",
              [rootScriptName]: "bun run packages/metrics/consolidator.ts",
              test: "vitest",
            },
          }),
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages/metrics/package.json"),
          JSON.stringify({
            name: "@lionlang/metrics",
            scripts: { [rootScriptName]: "bun run foo.ts", test: "vitest" },
          }),
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages/cli/src/index.ts"),
          `export const CLI_SUBCOMMAND_REGISTRY = [{ name: "ast" }, { name: "check" }, { name: "${badCliCmd}" }] as const;\n`,
          "utf8"
        );
        writeFileSync(
          join(tmp, "packages/cli/src/ast-commands.ts"),
          'const bad = Command.make("find", { "files": (Argument.String("file")).pipe(Argument.atLeast(0)), "query": Argument.String("query") }, ((args) => args.action));\n',
          "utf8"
        );
        writeFileSync(
          join(tmp, "docs-model/pages/reference/cli.json"),
          JSON.stringify(["lion holes --fill <ptr> <json>"]),
          "utf8"
        );
        writeFileSync(
          join(tmp, "skills/lion-arch/lion-version.txt"),
          "0.25.0\n",
          "utf8"
        );
        writeFileSync(
          join(tmp, "policy/capabilities-manifest.json"),
          JSON.stringify({
            capabilities: [
              {
                id: "cap-cli-consolidator",
                path: "packages/metrics/consolidator.ts",
              },
            ],
            minCapabilityFloor: 1,
          }),
          "utf8"
        );

        const dirtyAudit = auditCommandSurface(tmp);
        expect(dirtyAudit.clean).toBe(false);
        expect(dirtyAudit.parsimonyPct).toBeLessThan(100);
        expect(dirtyAudit.unjustifiedRootScripts).toContain(rootScriptName);
        expect(dirtyAudit.unjustifiedCliCommands).toContain(badCliCmd);
        expect(
          dirtyAudit.defects.some((d) => d.kind === "cli-positional-arg-order")
        ).toBe(true);
        expect(
          dirtyAudit.defects.some(
            (d) => d.kind === "hook-compound-script-flags"
          )
        ).toBe(true);
        expect(
          dirtyAudit.defects.some((d) => d.kind === "cli-doc-ghost-flag")
        ).toBe(true);
        expect(
          dirtyAudit.defects.some((d) => d.kind === "stale-version-pin")
        ).toBe(true);
        expect(
          dirtyAudit.defects.some(
            (d) => d.kind === "capability-locked-unused-wrapper"
          )
        ).toBe(true);

        const atoms = collectCommandSurfaceParsimonyAtoms(tmp);
        const atomText = JSON.stringify(atoms);
        expect(atomText).toContain("unjustified-root-script");
        expect(atomText).toContain("unjustified-workspace-script");
        expect(atomText).toContain("unjustified-cli-command");
        expect(atomText).toContain("cli-positional-arg-order");
        expect(atomText).toContain("hook-compound-script-flags");

        // Direct unit helpers
        expect(
          auditCliCommandSourcePositionalArgs(
            "test.ts",
            'Command.make("find", { "a": (Argument.String("a")).pipe(Argument.atLeast(0)), "b": Argument.String("b") }, (() => {}))'
          ).length
        ).toBe(1);
        expect(
          auditHookCommandString(
            ".claude/settings.json",
            "bun run missing-script --skip=foo",
            { fix: "ultracite fix" }
          ).some((d) => d.kind === "hook-missing-script")
        ).toBe(true);
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it.effect(
    "live repository passes 100% Command Surface Parsimony with 0 defects, all 9 formal/TLA+ obligations pass, Mission Control renders Surface Parsimony single-home, and fixed CLI commands execute cleanly",
    () =>
      Effect.promise(async () => {
        const live = auditCommandSurface(REPOSITORY);
        expect(live.clean).toBe(true);
        expect(live.parsimonyPct).toBe(100);
        expect(live.rootScriptsActual).toBe(16);
        expect(live.workspaceScriptsActual).toBe(44);
        expect(live.cliCommandsActual).toBe(24);
        expect(live.unjustifiedTotalCount).toBe(0);
        expect(live.defectCount).toBe(0);
        expect(collectCommandSurfaceParsimonyAtoms(REPOSITORY)).toEqual([]);

        const checks = runOpsFormalVerification(REPOSITORY, false);
        for (const reqName of [
          "parsimony:define_then_enumerate_problems",
          "parsimony:regression_gate_fail_closed",
          "parsimony:positional_and_hook_safety",
          "parsimony:explicit_need_surface_smt",
          "tla:parsimony_safety",
          "tla:buggy_unjustified_script_caught",
          "tla:buggy_swapped_cli_arg_caught",
          "tla:parsimony_liveness",
          "tla:parsimony_refines",
        ]) {
          expect(
            checks.some((c) => c.name === reqName && c.holds && c.valid)
          ).toBe(true);
        }

        // Mission Control single-home rendering + verifyUiTree
        const summary = summarizeConsolidationState(REPOSITORY);
        expect(summary.surfaceParsimony?.parsimonyPct).toBe(100);
        expect(summary.surfaceParsimony?.unjustifiedTotalCount).toBe(0);
        const snap = makeSyntheticSnapshot("csp", 12, 0);
        const tree = buildOpsDashboardUi(
          {
            ...snap,
            autonomyData: {
              agentEvents: [],
              alignedAutonomyIndexPct: 100,
              consolidation: summary,
              dimensions: {
                activeAgents: 1,
                autonomyRatePct: 100,
                derivedClosureTasks: 4,
                firstPassQaPct: 100,
                intentAlignmentPct: 100,
                totalEvents: 0,
                totalTasks: 4,
                zeroPromptClosurePct: 100,
              },
              featureWiring: [],
              goalFeedback: [],
              goals: [],
              iterationSpeed: {
                bottlenecks: [],
                loops: [],
                measuredLoopCount: 0,
                overallTrend: "baseline" as const,
                overallTrendDeltaPct: 0,
                recentRuns: [],
                regressionTriggered: false,
                speedIndexPct: 80,
                totalSamples: 0,
              },
              liveLocks: [],
              liveSessions: [],
              metricSamples: [],
              provenanceByTask: {},
              provenanceRows: [],
              qaArtifacts: [],
              qaMediaByTask: {},
            },
          },
          { ...createDefaultOpsUiState(), activeTab: "proofs" },
          checks,
          REPOSITORY
        );
        const serialized = JSON.stringify(tree);
        expect(serialized).toContain("ops-cons-kpi-parsimony");
        const verified = await Effect.runPromise(verifyUiTree(tree));
        expect(verified.hardPassed).toBe(true);

        // Live CLI positional-arg order + invalid action validation + agent bin
        const cliBin = join(REPOSITORY, "packages/cli/dist/bin.mjs");
        const renameHelp = spawnSync(
          "bun",
          [cliBin, "ast", "rename", "--help"],
          { cwd: REPOSITORY, encoding: "utf8" }
        );
        expect(renameHelp.status).toBe(0);
        expect(renameHelp.stdout).toContain("<file> <old> <new>");

        const moveHelp = spawnSync("bun", [cliBin, "ast", "move", "--help"], {
          cwd: REPOSITORY,
          encoding: "utf8",
        });
        expect(moveHelp.status).toBe(0);
        expect(moveHelp.stdout).toContain("<src> <name> <dst>");

        const findHelp = spawnSync("bun", [cliBin, "ast", "find", "--help"], {
          cwd: REPOSITORY,
          encoding: "utf8",
        });
        expect(findHelp.status).toBe(0);
        expect(findHelp.stdout).toContain("<query> [<file...>]");

        const refsHelp = spawnSync("bun", [cliBin, "ast", "refs", "--help"], {
          cwd: REPOSITORY,
          encoding: "utf8",
        });
        expect(refsHelp.status).toBe(0);
        expect(refsHelp.stdout).toContain("<name> [<file...>]");

        const badAnchor = spawnSync("bun", [cliBin, "anchor", "bogus"], {
          cwd: REPOSITORY,
          encoding: "utf8",
        });
        expect(badAnchor.status).not.toBe(0);

        const badSkill = spawnSync("bun", [cliBin, "skill", "bogus"], {
          cwd: REPOSITORY,
          encoding: "utf8",
        });
        expect(badSkill.status).not.toBe(0);

        const hookCheck = spawnSync(
          "bun",
          [cliBin, "hook", "check", "--host", "antigravity"],
          { cwd: REPOSITORY, encoding: "utf8" }
        );
        expect(hookCheck.status).toBe(0);
        expect(hookCheck.stdout).toContain('"inSync": true');

        const agentBin = spawnSync(
          join(REPOSITORY, "packages/agent/bin/lion-agent.mjs"),
          ["--help"],
          { cwd: REPOSITORY, encoding: "utf8" }
        );
        expect(agentBin.status).toBe(0);
        expect(agentBin.stdout).toContain("uncapped");
      })
  );
  it.prop(
    'auditSpawnedBunRunScripts flags spawned ["run", <script>] argv only when the bare root script is missing',
    {
      name: Schema.String.check(Schema.isPattern(SCRIPT_NAME_RE)),
      present: Schema.Boolean,
    },
    ({ name, present }) => {
      const roots: Record<string, string> = present
        ? { [name]: "bun run x.ts" }
        : {};
      const src = `spawnSync("bun", ["run", "${name}", "--flag"]); spawnSync("bun", ["run", "packages/metrics/${name}.ts"]);`;
      const defects = auditSpawnedBunRunScripts(
        "packages/metrics/x.ts",
        src,
        roots
      );
      const expectFlag = !(
        present || ["install", "add", "remove", "update", "x"].includes(name)
      );
      expect(defects.length).toBe(expectFlag ? 1 : 0);
      if (expectFlag) {
        expect(defects[0]?.kind).toBe("spawn-missing-script");
        expect(defects[0]?.detail).toContain(`"${name}"`);
      }
    }
  );
});
