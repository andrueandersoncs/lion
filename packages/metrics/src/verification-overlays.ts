/**
 * Declarative JSON test-config overlay loader, transitive inherit_skip_tests resolver with cycle detection, PR/nightly CI profile gate, multi-mode differential execution engine (compiled vs interpreter, magic-sets on/off, wire round-trip, forced LsmSpine spill, warnings-as-errors, per-pass plan verification), and stale-skip auto-pruner.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { metaEval } from "@lionlang/core/evaluation/meta-eval";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { MemoryBlockStore } from "@lionlang/core/logic/prolly";
import {
  evictSpilledRelations,
  spillRelation,
} from "@lionlang/core/logic/spine";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Cause, Effect, Exit } from "effect";
import { canonical } from "./lion.ts";
import {
  verifyCompileRulesPass,
  verifyMagicSetsPass,
  verifyStrataSccPass,
  verifyWireStatementRoundTrip,
} from "./plan-verifier.ts";
import {
  type CiProfile,
  classifySkipStatus,
  hasValidSkipReason,
  isValidOverlayTier,
  type OverlayTier,
  type SkipDecision,
  shouldPruneSkipEntry,
  shouldRunOverlayInProfile,
} from "./verification-overlays-kernel.ts";

export interface SkipEntry {
  readonly addedAt?: string;
  readonly pattern: string;
  readonly reason: string;
}

export interface ResolvedSkipEntry {
  readonly inheritedFrom?: string;
  readonly isInherited: boolean;
  readonly pattern: string;
  readonly reason: string;
}

export interface OverlayConfig {
  readonly compare_against_goal_directed?: boolean;
  readonly description: string;
  readonly fileName: string;
  readonly force_lsm_spill?: boolean;
  readonly goal_directed?: boolean;
  readonly inherit_skip_tests?: readonly string[];
  readonly mode: string;
  readonly name: string;
  readonly skip_tests?: readonly SkipEntry[];
  readonly spine_compaction_threshold?: number;
  readonly spine_max_cached_blocks?: number;
  readonly spine_memtable_limit?: number;
  readonly tier: OverlayTier;
  readonly verify_plan?: boolean;
  readonly verify_wire_dag?: boolean;
  readonly verify_wire_roundtrip?: boolean;
  readonly warnings_as_errors?: boolean;
}

export interface OverlayCase {
  readonly kind: "pure" | "datalog";
  readonly name: string;
  readonly program: unknown;
  readonly query?: unknown;
  readonly tags?: readonly string[];
}

export interface OverlayCaseOutcome {
  readonly detail: string;
  readonly overlay: string;
  readonly passed: boolean;
  readonly skipDecision: SkipDecision;
  readonly skipPattern?: string | undefined;
  readonly testName: string;
}

export interface OverlayRunReport {
  readonly failed: number;
  readonly ok: boolean;
  readonly outcomes: readonly OverlayCaseOutcome[];
  readonly overlaysRun: readonly string[];
  readonly passed: number;
  readonly profile: CiProfile;
  readonly skipped: number;
}

export interface SkipCleanupSuggestion {
  readonly fileName: string;
  readonly overlay: string;
  readonly pattern: string;
  readonly reason: string;
}

export const DEFAULT_OVERLAY_CASES: readonly OverlayCase[] = [
  {
    kind: "pure",
    name: "pure-arith-closure",
    program: [
      "begin",
      [
        "define",
        "addK",
        ["lambda", ["k"], ["lambda", ["x"], ["number/add", "x", "k"]]],
      ],
      [["addK", 7], 35],
    ],
    tags: ["pure-core"],
  },
  {
    kind: "pure",
    name: "pure-cond-record",
    program: [
      "begin",
      ["define", "x", 12],
      {
        gt: ["number/greaterThan", "x", 5],
        val: [
          "cond",
          [["number/lessThan", "x", 10], 1],
          ["else", ["number/multiply", "x", 2]],
        ],
      },
    ],
    tags: ["pure-core"],
  },
  {
    kind: "datalog",
    name: "datalog-transitive-reach",
    program: [
      "begin",
      ["relation", "edge", ["from", "to"]],
      ["relation", "reach", ["from", "to"]],
      [
        "fact",
        ["edge", "a", "b"],
        ["edge", "b", "c"],
        ["edge", "c", "d"],
        ["edge", "x", "y"],
      ],
      ["rule", ["reach", "?u", "?v"], ["edge", "?u", "?v"]],
      [
        "rule",
        ["reach", "?u", "?w"],
        ["reach", "?u", "?v"],
        ["edge", "?v", "?w"],
      ],
    ],
    query: ["find", "?t", ["reach", "a", "?t"]],
    tags: ["datalog-stateful-relation"],
  },
  {
    kind: "datalog",
    name: "datalog-grouped-aggregate",
    program: [
      "begin",
      ["relation", "sale", ["dept", "amount"]],
      ["relation", "dept_total", ["dept", "total", "cnt"]],
      [
        "fact",
        ["sale", "eng", 10],
        ["sale", "eng", 25],
        ["sale", "ops", 7],
        ["sale", "ops", 13],
      ],
      [
        "rule",
        [
          "dept_total",
          "?d",
          ["aggregate/sum", "?amt"],
          ["aggregate/count", "?amt"],
        ],
        ["sale", "?d", "?amt"],
      ],
    ],
    query: [
      "find",
      ["array/make", "?d", "?t", "?c"],
      ["dept_total", "?d", "?t", "?c"],
    ],
    tags: ["datalog-stateful-relation"],
  },
];

/** Validates a declarative verification overlay config: recognized CI tier, non-empty name/mode, mandatory non-empty reason on every skip entry, and existing inherit_skip_tests targets when knownFiles is supplied. */
export const validateOverlayConfig = (
  config: OverlayConfig,
  knownFiles: ReadonlySet<string> | undefined = undefined
): readonly string[] => {
  const errors = [] as string[];
  if (config.name.trim().length === 0) {
    errors.push("overlay name must be non-empty");
  }
  if (config.mode.trim().length === 0) {
    errors.push("overlay mode must be non-empty");
  }
  if (!isValidOverlayTier(config.tier)) {
    errors.push(`invalid overlay tier: ${config.tier}`);
  }
  for (const entry of config.skip_tests ?? []) {
    if (entry.pattern.trim().length === 0) {
      errors.push("skip_tests entry requires non-empty pattern");
    }
    if (!hasValidSkipReason(entry.reason)) {
      errors.push(
        `skip_tests entry "${entry.pattern}" requires a non-empty reason`
      );
    }
  }
  if (knownFiles !== undefined) {
    for (const parentFile of config.inherit_skip_tests ?? []) {
      if (!knownFiles.has(parentFile)) {
        errors.push(
          `inherit_skip_tests references unknown file: ${parentFile}`
        );
      }
    }
  }
  return errors;
};

/** Loads, sorts, and strictly validates all declarative JSON overlay configs under configDir (such as test/configs). */
export const loadOverlayConfigs = (
  configDir: string
): readonly OverlayConfig[] => {
  if (!existsSync(configDir)) {
    return [];
  }
  const files = readdirSync(configDir)
    .filter((f: string) => f.endsWith(".json"))
    .sort();
  const knownFiles = new Set<string>(files);
  const configs = [] as OverlayConfig[];
  for (const fileName of files) {
    const raw = JSON.parse(
      readFileSync(join(configDir, fileName), "utf8")
    ) as Omit<OverlayConfig, "fileName">;
    const cfg = { ...raw, fileName } as OverlayConfig;
    const errs = validateOverlayConfig(cfg, knownFiles);
    if (errs.length > 0) {
      throw new Error(
        `Invalid verification overlay ${fileName}: ${errs.join("; ")}`
      );
    }
    configs.push(cfg);
  }
  return configs;
};

const collectInheritedSkips = (
  current: OverlayConfig,
  byFile: ReadonlyMap<string, OverlayConfig>,
  active: Set<string>,
  visited: Set<string>,
  out: ResolvedSkipEntry[]
): void => {
  active.add(current.fileName);
  for (const parentFile of current.inherit_skip_tests ?? []) {
    if (active.has(parentFile)) {
      throw new Error(
        `Cycle detected in inherit_skip_tests involving ${parentFile}`
      );
    }
    const parentCfg = byFile.get(parentFile);
    if (parentCfg === undefined) {
      throw new Error(`Missing inherited overlay config: ${parentFile}`);
    }
    if (!visited.has(parentFile)) {
      collectInheritedSkips(parentCfg, byFile, active, visited, out);
      visited.add(parentFile);
      for (const skip of parentCfg.skip_tests ?? []) {
        out.push({
          inheritedFrom: parentFile,
          isInherited: true,
          pattern: skip.pattern,
          reason: skip.reason,
        });
      }
    }
  }
  active.delete(current.fileName);
};

/** Resolves all effective skip entries for an overlay by traversing inherit_skip_tests with cycle detection and combining inherited and direct skips. */
export const resolveEffectiveSkips = (
  overlay: OverlayConfig,
  byFile: ReadonlyMap<string, OverlayConfig>
): readonly ResolvedSkipEntry[] => {
  const out = [] as ResolvedSkipEntry[];
  collectInheritedSkips(
    overlay,
    byFile,
    new Set<string>(),
    new Set<string>(),
    out
  );
  for (const skip of overlay.skip_tests ?? []) {
    out.push({
      isInherited: false,
      pattern: skip.pattern,
      reason: skip.reason,
    });
  }
  return out;
};

const matchesSkipEntry = (testCase: OverlayCase, pattern: string): boolean => {
  if (testCase.name.includes(pattern)) {
    return true;
  }
  for (const tag of testCase.tags ?? []) {
    if (tag.includes(pattern)) {
      return true;
    }
  }
  return false;
};

const checkWarningsOnProgram = (
  program: unknown,
  database: LogicDatabase
): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
    const warnings = [] as string[];
    const nodes = flattenAnalysis(
      analyze(program as LionExpressionType, stdlib)
    );
    for (const node of nodes) {
      if (node.diagnostic !== undefined) {
        warnings.push(`diagnostic: ${node.diagnostic}`);
      }
      if (node.warning !== undefined) {
        warnings.push(`warning: ${node.warning}`);
      }
    }
    const linted = yield* lint(program, [], database);
    for (const item of linted) {
      warnings.push(`lint: ${item.warning}`);
    }
    return warnings;
  });

const runCaseInDatabase = (
  testCase: OverlayCase,
  database: LogicDatabase
): Effect.Effect<{
  readonly error?: string;
  readonly ok: boolean;
  readonly value: unknown;
}> =>
  Effect.gen(function* () {
    const env = { ...stdlib };
    const firstExit = yield* Effect.exit(
      run(testCase.program, env, { database })
    );
    if (Exit.isFailure(firstExit)) {
      return {
        error: String.call(null, Cause.squash(firstExit.cause)),
        ok: false,
        value: undefined,
      };
    }
    if (testCase.query === undefined) {
      return { ok: true, value: firstExit.value };
    }
    const queryExit = yield* Effect.exit(
      run(testCase.query, env, { database })
    );
    if (Exit.isFailure(queryExit)) {
      return {
        error: String.call(null, Cause.squash(queryExit.cause)),
        ok: false,
        value: undefined,
      };
    }
    return { ok: true, value: queryExit.value };
  });

const verifyForcedSpillOnCase = (
  testCase: OverlayCase,
  overlay: OverlayConfig,
  expectedCanon: string
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (testCase.query === undefined) {
      return undefined;
    }
    const dbSpill = new LogicDatabase({
      goalDirected: overlay.goal_directed ?? true,
    });
    const env = { ...stdlib };
    const setupExit = yield* Effect.exit(
      run(testCase.program, env, { database: dbSpill })
    );
    if (Exit.isFailure(setupExit)) {
      return "forced-spill setup failed";
    }
    const spineOpts = {
      compactionThreshold: overlay.spine_compaction_threshold ?? 2,
      maxCachedBlocks: overlay.spine_max_cached_blocks ?? 2,
      memtableLimit: overlay.spine_memtable_limit ?? 2,
    };
    for (const relName of dbSpill.facts.keys()) {
      const spExit = yield* Effect.exit(
        spillRelation(dbSpill, relName, new MemoryBlockStore(), spineOpts)
      );
      if (Exit.isFailure(spExit)) {
        return `spillRelation failed on ${relName}`;
      }
    }
    evictSpilledRelations(dbSpill);
    const qExit = yield* Effect.exit(
      run(testCase.query, env, { database: dbSpill })
    );
    if (Exit.isFailure(qExit)) {
      return "query failed after forced LsmSpine spill and eviction";
    }
    if (canonical(qExit.value) !== expectedCanon) {
      return "forced LsmSpine spill query result diverged from in-memory result";
    }
    return undefined;
  });

/** Executes all enabled verification overlay checks on a single OverlayCase and returns undefined on pass or an error detail string on divergence/failure. */
export const executeOverlayOnCase = (
  overlay: OverlayConfig,
  testCase: OverlayCase
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const dbMain = new LogicDatabase({
      goalDirected: overlay.goal_directed ?? true,
    });
    const mainRes = yield* runCaseInDatabase(testCase, dbMain);
    if (!mainRes.ok) {
      return mainRes.error ?? "evaluation failed";
    }
    const mainCanon = canonical(mainRes.value);
    if (overlay.mode === "compiled-vs-interpreter") {
      const interpVal = metaEval(testCase.program, {});
      if (canonical(interpVal) !== mainCanon) {
        return "compiled run() diverged from metaEval() interpreter";
      }
    }
    if (overlay.compare_against_goal_directed === true) {
      const altDb = new LogicDatabase({
        goalDirected: !(overlay.goal_directed ?? true),
      });
      const altRes = yield* runCaseInDatabase(testCase, altDb);
      if (!altRes.ok) {
        return "goalDirected differential counterpart failed";
      }
      if (canonical(altRes.value) !== mainCanon) {
        return "goalDirected=true diverged from goalDirected=false";
      }
    }
    if (overlay.verify_plan === true) {
      const p1 = verifyCompileRulesPass(dbMain);
      const p2 = verifyStrataSccPass(dbMain);
      const p3 = verifyMagicSetsPass(dbMain);
      if (!(p1.ok && p2.ok && p3.ok)) {
        return "per-pass plan verification reported structural defects";
      }
    }
    if (overlay.verify_wire_roundtrip === true) {
      const wRep = yield* verifyWireStatementRoundTrip(testCase.program);
      if (!wRep.ok) {
        return "wire/wire-DAG statement round-trip verification failed";
      }
    }
    if (overlay.warnings_as_errors === true) {
      const warns = yield* checkWarningsOnProgram(testCase.program, dbMain);
      if (warns.length > 0) {
        return `warnings-as-errors: ${warns.join("; ")}`;
      }
    }
    if (overlay.force_lsm_spill === true) {
      const spillErr = yield* verifyForcedSpillOnCase(
        testCase,
        overlay,
        mainCanon
      );
      if (spillErr !== undefined) {
        return spillErr;
      }
    }
    return undefined;
  });

/** Runs all overlays permitted by profile (pr/nightly/all) over cases, honoring inherited and direct skips and returning a structured OverlayRunReport. */
export const runOverlayMatrix = (
  configs: readonly OverlayConfig[],
  profile: CiProfile,
  cases: readonly OverlayCase[] = DEFAULT_OVERLAY_CASES,
  filterOverlay: string | undefined = undefined
): Effect.Effect<OverlayRunReport> =>
  Effect.gen(function* () {
    const byFile = new Map<string, OverlayConfig>();
    for (const cfg of configs) {
      byFile.set(cfg.fileName, cfg);
    }
    const outcomes = [] as OverlayCaseOutcome[];
    const overlaysRun = [] as string[];
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    for (const overlay of configs) {
      if (!shouldRunOverlayInProfile(overlay.tier, profile)) {
        continue;
      }
      if (filterOverlay !== undefined && overlay.name !== filterOverlay) {
        continue;
      }
      overlaysRun.push(overlay.name);
      const skips = resolveEffectiveSkips(overlay, byFile);
      for (const testCase of cases) {
        const directMatch = skips.find(
          (s: ResolvedSkipEntry) =>
            !s.isInherited && matchesSkipEntry(testCase, s.pattern)
        );
        const inheritedMatch = skips.find(
          (s: ResolvedSkipEntry) =>
            s.isInherited && matchesSkipEntry(testCase, s.pattern)
        );
        const decision = classifySkipStatus(
          directMatch !== undefined,
          inheritedMatch !== undefined
        );
        if (decision !== "run") {
          const matchedSkip = directMatch ?? inheritedMatch;
          skipped += 1;
          outcomes.push({
            detail: matchedSkip === undefined ? "skipped" : matchedSkip.reason,
            overlay: overlay.name,
            passed: true,
            skipDecision: decision,
            skipPattern:
              matchedSkip === undefined ? undefined : matchedSkip.pattern,
            testName: testCase.name,
          });
          continue;
        }
        const err = yield* executeOverlayOnCase(overlay, testCase);
        const ok = err === undefined;
        if (ok) {
          passed += 1;
        } else {
          failed += 1;
        }
        outcomes.push({
          detail: err ?? "ok",
          overlay: overlay.name,
          passed: ok,
          skipDecision: "run",
          testName: testCase.name,
        });
      }
    }
    return {
      failed,
      ok: failed === 0,
      outcomes,
      overlaysRun,
      passed,
      profile,
      skipped,
    };
  });

/** Evaluates every direct (non-inherited) skip entry against matching cases and returns stale skip entries whose matching cases now pass, ready for automatic pruning. */
export const planSkipCleanup = (
  configs: readonly OverlayConfig[],
  cases: readonly OverlayCase[] = DEFAULT_OVERLAY_CASES
): Effect.Effect<readonly SkipCleanupSuggestion[]> =>
  Effect.gen(function* () {
    const suggestions = [] as SkipCleanupSuggestion[];
    for (const overlay of configs) {
      for (const skip of overlay.skip_tests ?? []) {
        const matched = cases.filter((c: OverlayCase) =>
          matchesSkipEntry(c, skip.pattern)
        );
        let allPassed = true;
        for (const c of matched) {
          const err = yield* executeOverlayOnCase(overlay, c);
          if (err !== undefined) {
            allPassed = false;
          }
        }
        if (shouldPruneSkipEntry(false, matched.length > 0, allPassed)) {
          suggestions.push({
            fileName: overlay.fileName,
            overlay: overlay.name,
            pattern: skip.pattern,
            reason: skip.reason,
          });
        }
      }
    }
    return suggestions;
  });

/** Identifies stale direct skips under configDir and, when write=true, prunes them from their JSON overlay files while leaving inherited skips untouched. */
export const cleanupOverlaySkips = (
  configDir: string,
  cases: readonly OverlayCase[] = DEFAULT_OVERLAY_CASES,
  write = false
): Effect.Effect<readonly SkipCleanupSuggestion[]> =>
  Effect.gen(function* () {
    const configs = loadOverlayConfigs(configDir);
    const suggestions = yield* planSkipCleanup(configs, cases);
    if (!write || suggestions.length === 0) {
      return suggestions;
    }
    const byFile = new Map<string, Set<string>>();
    for (const s of suggestions) {
      const set = byFile.get(s.fileName) ?? new Set<string>();
      set.add(s.pattern);
      byFile.set(s.fileName, set);
    }
    for (const entry of byFile.entries()) {
      const fileName = entry[0];
      const patterns = entry[1];
      const absPath = join(configDir, fileName);
      const raw = JSON.parse(readFileSync(absPath, "utf8")) as Record<
        string,
        unknown
      >;
      const existing = (raw["skip_tests"] ?? []) as readonly SkipEntry[];
      const kept = existing.filter((e: SkipEntry) => !patterns.has(e.pattern));
      const updated = { ...raw, skip_tests: kept };
      writeFileSync(absPath, `${JSON.stringify(updated, null, 2)}\n`);
    }
    return suggestions;
  });
