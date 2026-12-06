#!/usr/bin/env bun
/**
 * Live host audit for demand-pull research target `lion://demand-pull/pull-friction-area-merge`
 * (`High-friction area: merge (21 lessons)` under run `high-friction-area`).
 *
 * Audits all 21 `"merge"` friction lessons and Lion's distributed/local-first merge surfaces at HEAD:
 *   1. `policy/friction/*.json` merge lesson registry & gate coverage
 *   2. Algebraic commutativity & conflict-preservation audit across all 11 `SEMANTIC_MERGE_RULES`
 *   3. High-contention JSON/registry semantic-merge coverage + `.gitattributes` raw `merge=union` check
 *   4. Zero-worktree `git merge-tree --write-tree` (`merge-ort`) preflight adoption audit
 *   5. Two-stack divergence audit (`merge-main` vs `merge-queue-cli` vs `merge-queue-recovery`):
 *      lifted-clobber guard, regen parity, `advanceTargetRefCas` worktree op guard, duplicate locks,
 *      and `COMPILER_FILES` drift
 *   6. Positive baseline verification of modular policy invariants, AIMD batching, lock kernel, and lattice join
 *
 * Run from repo root:
 *   bun research/probes/high-friction-area/merge-audit.mjs [--snapshot lion-host-hfa-merge-20261206.txt]
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeDocsModelRepoJson } from "../../../packages/metrics/src/docs-model-merge.ts";
import { COMPILER_FILES } from "../../../packages/metrics/src/extract-batch.ts";
import {
  mergeBiomeSpecBlock,
  mergeGitattributesSpecBlock,
} from "../../../packages/metrics/src/marker-block-merge.ts";
import {
  findSemanticMergeRule,
  mergeDocsModelPageJson,
  mergeFrictionJson,
  mergeLatticeRatchet,
  mergeLionProgramJson,
  mergeMessageRulesJson,
  mergePackageJsonExports,
  mergePolicyInvariantsJson,
  mergeResearchReadmeMarkdown,
  SEMANTIC_MERGE_RULES,
} from "../../../packages/metrics/src/merge-driver.ts";
import {
  bisectMidpoint,
  nextAimdWindow,
} from "../../../packages/metrics/src/merge-queue.ts";
import { DEFAULT_MERGE_REGEN_CMD } from "../../../packages/metrics/src/merge-queue-cli.ts";
import { decideMergeLockAction } from "../../../packages/metrics/src/merge-queue-lock-kernel.ts";
import { discoverPolicyExtensionFiles } from "../../../packages/metrics/src/policy-extensions.ts";
import { deriveResearchSlug } from "../../../packages/metrics/src/research-quality-kernel.ts";
import {
  BIOME_SPEC_BEGIN,
  BIOME_SPEC_END,
  GITATTRIBUTES_SPEC_BEGIN,
  GITATTRIBUTES_SPEC_END,
} from "../../../packages/metrics/src/spec-manifest.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const RAW_UNION_RE = /\bmerge=union\b/;
const MERGE_TREE_RE = /\bmerge-tree\b/;
const LIFTED_CLOBBER_RE = /\bdetectLiftedMergeClobbers\b/;
const ACQUIRE_LOCK_DEF_RE = /\b(?:export\s+)?const\s+acquireMergeQueueLock\s*=/;
const CAS_OP_GUARD_RE =
  /MERGE_HEAD|REBASE_HEAD|CHERRY_PICK_HEAD|index\.lock|inspectWorktreeGitState|detectInProgressOp/;
const MM_COMPILER_FILES_RE =
  /SPEC_EXTRACT_COMPILER_FILES\s*=\s*new Set\(\[([^\]]+)\]\)/;
const GIT_VERSION_RE = /(\d+\.\d+\.\d+)/;

const repoRoot = process.cwd();
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const gitVersionRaw = execFileSync("git", ["--version"], {
  encoding: "utf8",
}).trim();
const gitVersionMatch = GIT_VERSION_RE.exec(gitVersionRaw);
const hostGitVersion = gitVersionMatch ? gitVersionMatch[1] : gitVersionRaw;

const corePkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/core/package.json"), "utf8")
);
const cliPkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/cli/package.json"), "utf8")
);
const day = new Date().toISOString().slice(0, 10);

const walkCodeFiles = (dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkCodeFiles(full, out);
    } else if (
      entry.name.endsWith(".ts") ||
      entry.name.endsWith(".mjs") ||
      entry.name.endsWith(".lion.json")
    ) {
      out.push(full);
    }
  }
  return out;
};

// 1. Friction registry audit for all 21 "merge" lessons (+ companion "merge-queue" lessons)
const frictionDir = join(repoRoot, "policy/friction");
const frictionFiles = readdirSync(frictionDir)
  .filter((f) => f.endsWith(".json"))
  .sort();
let totalFrictionLessons = 0;
const mergeLessons = [];
const mergeQueueLessons = [];
const areaCounts = new Map();

for (const ff of frictionFiles) {
  const doc = JSON.parse(readFileSync(join(frictionDir, ff), "utf8"));
  for (const form of doc) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const atom of form.slice(1)) {
      if (!Array.isArray(atom) || atom[0] !== "friction_lesson") {
        continue;
      }
      const id = String(atom[1]);
      const actor = String(atom[2] ?? "");
      const area = String(atom[3] ?? "general");
      const status = String(atom[4] ?? "open");
      const target = String(atom[5] ?? "");
      const gateRef = String(atom[6] ?? "");
      totalFrictionLessons += 1;
      areaCounts.set(area, (areaCounts.get(area) ?? 0) + 1);
      if (area === "merge") {
        mergeLessons.push({ actor, file: ff, gateRef, id, status, target });
      } else if (area === "merge-queue") {
        mergeQueueLessons.push({
          actor,
          file: ff,
          gateRef,
          id,
          status,
          target,
        });
      }
    }
  }
}

const mergePromotedCount = mergeLessons.filter(
  (l) => l.status === "promoted"
).length;
const mergePolicyGates = mergeLessons.filter((l) =>
  l.gateRef.startsWith("policy:")
).length;
const mergeProbeGates = mergeLessons.filter((l) =>
  l.gateRef.startsWith("probe:")
).length;
const highFrictionAreasGe4 = Array.from(areaCounts.entries())
  .filter(([, count]) => count >= 4)
  .sort((a, b) => a[0].localeCompare(b[0]));

// 2. Algebraic commutativity audit across ALL 11 SEMANTIC_MERGE_RULES
const testCommutativity = (mergeFn, base, ours, theirs) => {
  const ab = mergeFn(base, ours, theirs);
  const ba = mergeFn(base, theirs, ours);
  return {
    commutative: Boolean(ab.ok && ba.ok && ab.merged === ba.merged),
    okBoth: Boolean(ab.ok && ba.ok),
  };
};

const commutativityCases = [
  [
    "friction-ledger",
    testCommutativity(
      mergeFrictionJson,
      JSON.stringify([
        "begin",
        [
          "fact",
          [
            "friction_lesson",
            "b0",
            "agent",
            "merge",
            "promoted",
            "a.ts",
            "probe:a",
          ],
        ],
      ]),
      JSON.stringify([
        "begin",
        [
          "fact",
          [
            "friction_lesson",
            "b0",
            "agent",
            "merge",
            "promoted",
            "a.ts",
            "probe:a",
          ],
          [
            "friction_lesson",
            "k-alpha",
            "agent",
            "merge",
            "promoted",
            "b.ts",
            "probe:b",
          ],
        ],
      ]),
      JSON.stringify([
        "begin",
        [
          "fact",
          [
            "friction_lesson",
            "b0",
            "agent",
            "merge",
            "promoted",
            "a.ts",
            "probe:a",
          ],
          [
            "friction_lesson",
            "k-beta",
            "agent",
            "merge",
            "promoted",
            "c.ts",
            "probe:c",
          ],
        ],
      ])
    ),
  ],
  [
    "message-rules",
    testCommutativity(
      mergeMessageRulesJson,
      JSON.stringify(["begin", ["fact", ["stated", "r0", "m0"]]]),
      JSON.stringify([
        "begin",
        ["fact", ["stated", "r0", "m0"], ["stated", "r-alpha", "ma"]],
      ]),
      JSON.stringify([
        "begin",
        ["fact", ["stated", "r0", "m0"], ["stated", "r-beta", "mb"]],
      ])
    ),
  ],
  [
    "research-readme",
    testCommutativity(
      mergeResearchReadmeMarkdown,
      "# R\n\n## Runs\n\n| Run | Steps | Summary |\n| --- | --- | --- |\n| `r0` | `0` | base |\n",
      "# R\n\n## Runs\n\n| Run | Steps | Summary |\n| --- | --- | --- |\n| `r0` | `0` | base |\n| `r-alpha` | `1` | alpha |\n",
      "# R\n\n## Runs\n\n| Run | Steps | Summary |\n| --- | --- | --- |\n| `r0` | `0` | base |\n| `r-beta` | `2` | beta |\n"
    ),
  ],
  [
    "policy-invariants",
    testCommutativity(
      mergePolicyInvariantsJson,
      JSON.stringify(["begin", ["fact", ["complexity_ceiling", 100]]]),
      JSON.stringify([
        "begin",
        ["fact", ["complexity_ceiling", 95], ["policy_hint", "h-alpha", "a"]],
      ]),
      JSON.stringify([
        "begin",
        ["fact", ["complexity_ceiling", 90], ["policy_hint", "h-beta", "b"]],
      ])
    ),
  ],
  [
    "affected-rules",
    testCommutativity(
      mergeLionProgramJson,
      JSON.stringify(["begin", ["fact", ["a", "0"]]]),
      JSON.stringify(["begin", ["fact", ["a", "0"], ["a", "1"]]]),
      JSON.stringify(["begin", ["fact", ["a", "0"], ["a", "2"]]])
    ),
  ],
  [
    "history-core",
    testCommutativity(
      mergeLionProgramJson,
      JSON.stringify(["begin", ["fact", ["a", "0"]]]),
      JSON.stringify(["begin", ["fact", ["a", "0"], ["a", "1"]]]),
      JSON.stringify(["begin", ["fact", ["a", "0"], ["a", "2"]]])
    ),
  ],
  [
    "gitattributes-spec-targets",
    testCommutativity(
      mergeGitattributesSpecBlock,
      `${GITATTRIBUTES_SPEC_BEGIN}\na.ts merge=lion-generated\n${GITATTRIBUTES_SPEC_END}\n`,
      `${GITATTRIBUTES_SPEC_BEGIN}\na.ts merge=lion-generated\nb.ts merge=lion-generated\n${GITATTRIBUTES_SPEC_END}\n`,
      `${GITATTRIBUTES_SPEC_BEGIN}\na.ts merge=lion-generated\nc.ts merge=lion-generated\n${GITATTRIBUTES_SPEC_END}\n`
    ),
  ],
  [
    "biome-spec-targets",
    testCommutativity(
      mergeBiomeSpecBlock,
      `{\n  "files": {\n    "includes": [\n      ${BIOME_SPEC_BEGIN}\n      "!a.ts"\n      ${BIOME_SPEC_END}\n    ]\n  }\n}\n`,
      `{\n  "files": {\n    "includes": [\n      ${BIOME_SPEC_BEGIN}\n      "!a.ts",\n      "!b.ts"\n      ${BIOME_SPEC_END}\n    ]\n  }\n}\n`,
      `{\n  "files": {\n    "includes": [\n      ${BIOME_SPEC_BEGIN}\n      "!a.ts",\n      "!c.ts"\n      ${BIOME_SPEC_END}\n    ]\n  }\n}\n`
    ),
  ],
  [
    "docs-model-repo",
    testCommutativity(
      mergeDocsModelRepoJson,
      JSON.stringify([
        "begin",
        [
          "fact",
          ["guideline", "g0", "t0", "s0", "k0", 1, "c0", ["quote", ["l0"]]],
        ],
      ]),
      JSON.stringify([
        "begin",
        [
          "fact",
          [
            "guideline",
            "g0",
            "t0",
            "s0",
            "k0",
            1,
            "c0",
            ["quote", ["l0", "l-alpha"]],
          ],
        ],
      ]),
      JSON.stringify([
        "begin",
        [
          "fact",
          [
            "guideline",
            "g0",
            "t0",
            "s0",
            "k0",
            1,
            "c0",
            ["quote", ["l0", "l-beta"]],
          ],
        ],
      ])
    ),
  ],
  [
    "docs-model-pages",
    testCommutativity(
      mergeDocsModelPageJson,
      JSON.stringify(["begin", ["fact", ["page", "p0", "t0"]]]),
      JSON.stringify([
        "begin",
        ["fact", ["page", "p0", "t0"], ["section", "s1", "alpha"]],
      ]),
      JSON.stringify([
        "begin",
        ["fact", ["page", "p0", "t0"], ["section", "s2", "beta"]],
      ])
    ),
  ],
  [
    "package-json-exports",
    testCommutativity(
      mergePackageJsonExports,
      `${JSON.stringify({ exports: { ".": "./a.js" }, name: "x" }, null, 2)}\n`,
      `${JSON.stringify({ exports: { ".": "./a.js", "./b": "./b.js" }, name: "x" }, null, 2)}\n`,
      `${JSON.stringify({ exports: { ".": "./a.js", "./c": "./c.js" }, name: "x" }, null, 2)}\n`
    ),
  ],
];

const commutativeRules = commutativityCases
  .filter(([, res]) => res.commutative)
  .map(([name]) => name);
const nonCommutativeRules = commutativityCases
  .filter(([, res]) => !res.commutative)
  .map(([name]) => name);
const preferOursFallbackRules = SEMANTIC_MERGE_RULES.filter(
  (r) => r.preferOursInGeneratedFallback === true
).map((r) => r.name);

// 3. High-contention shared registries coverage & .gitattributes hygiene
const gitattributesText = readFileSync(
  join(repoRoot, ".gitattributes"),
  "utf8"
);
const rawGitUnionLines = gitattributesText
  .split("\n")
  .filter((l) => !l.trim().startsWith("#") && RAW_UNION_RE.test(l)).length;
const highContentionRegistries = [
  "package.json",
  "turbo.json",
  "policy/generated-artifacts.json",
  "policy/ratchet-baseline.json",
  "research/frontier/taxonomy.json",
  "research/inbox.json",
  "research/charter.json",
  "research/checks.json",
  "history/outputs.json",
].filter((p) => existsSync(join(repoRoot, p)));
const uncoveredRegistries = highContentionRegistries.filter(
  (p) => findSemanticMergeRule(p) === undefined
);

// 4. Zero-worktree git merge-tree --write-tree preflight audit
const mergeTreeProbe = spawnSync(
  "git",
  ["merge-tree", "--write-tree", "HEAD", "HEAD"],
  { cwd: repoRoot, encoding: "utf8" }
);
const gitMergeTreeSupported = mergeTreeProbe.status === 0;
const repoCodeFiles = [
  ...walkCodeFiles(join(repoRoot, "packages")),
  ...walkCodeFiles(join(repoRoot, "specs")),
];
const mergeTreeRefsCount = repoCodeFiles.filter((f) =>
  MERGE_TREE_RE.test(readFileSync(f, "utf8"))
).length;

// 5. Two-stack merge orchestration divergence audit
const mergeMainCliText = readFileSync(
  join(repoRoot, "packages/metrics/merge-main.ts"),
  "utf8"
);
const mergeMainSrcText = readFileSync(
  join(repoRoot, "packages/metrics/src/merge-main.ts"),
  "utf8"
);
const mergeQueueCliText = readFileSync(
  join(repoRoot, "packages/metrics/src/merge-queue-cli.ts"),
  "utf8"
);
const mergeQueueRecoveryText = readFileSync(
  join(repoRoot, "packages/metrics/src/merge-queue-recovery.ts"),
  "utf8"
);

const mergeMainUsesLiftedClobberGuard =
  LIFTED_CLOBBER_RE.test(mergeMainCliText);
const mergeQueueUsesLiftedClobberGuard =
  LIFTED_CLOBBER_RE.test(mergeQueueCliText);
const mergeQueueRegenIncludesBuild =
  DEFAULT_MERGE_REGEN_CMD.includes("bun run build");
const mergeQueueRegenIncludesMutateReanchor =
  DEFAULT_MERGE_REGEN_CMD.includes("mutate");
const mergeQueueRegenIncludesSyncSpecTargets =
  DEFAULT_MERGE_REGEN_CMD.includes("syncSpecTargetManifest") ||
  mergeQueueCliText.includes("syncSpecTargetManifest");

const casIdx = mergeQueueRecoveryText.indexOf(
  "export const advanceTargetRefCas"
);
const casSlice = casIdx >= 0 ? mergeQueueRecoveryText.slice(casIdx) : "";
const advanceCasChecksInProgressOp = CAS_OP_GUARD_RE.test(casSlice);

const duplicateLockDefinitions = [
  mergeQueueCliText,
  mergeQueueRecoveryText,
].filter((txt) => ACQUIRE_LOCK_DEF_RE.test(txt)).length;

const mmMatch = MM_COMPILER_FILES_RE.exec(mergeMainSrcText);
const mmCompilerFiles = mmMatch ? JSON.parse(`[${mmMatch[1]}]`) : [];
const extractCompilerFiles = [...COMPILER_FILES];
const compilerFilesMissingInMergeMain = extractCompilerFiles.filter(
  (f) => !mmCompilerFiles.includes(f)
);

// 6. Positive baseline checks
const modularPolicyInvariantsCount = readdirSync(
  join(repoRoot, "policy/invariants")
).filter((f) => f.endsWith(".json")).length;
const discoveredPolicyExtensionsCount = discoverPolicyExtensionFiles(
  join(repoRoot, "packages/metrics/src/policy")
).length;
const aimdBackoff8 = nextAimdWindow(8, false, 8, 4);
const bisectMid5 = bisectMidpoint(5);
const deadPidLockDecision = decideMergeLockAction(true, false, 100, 1_800_000);
const latticeAB = JSON.stringify(
  mergeLatticeRatchet(
    ["complexity_ceiling", 100],
    ["complexity_ceiling", 95],
    ["complexity_ceiling", 90]
  )
);
const latticeBA = JSON.stringify(
  mergeLatticeRatchet(
    ["complexity_ceiling", 100],
    ["complexity_ceiling", 90],
    ["complexity_ceiling", 95]
  )
);
const latticeRatchetCommutative =
  latticeAB === '["complexity_ceiling",90]' && latticeAB === latticeBA;
const derivedSlugForMergeArea = deriveResearchSlug(
  "High-friction area: merge (21 lessons)",
  "lion://demand-pull/pull-friction-area-merge",
  "pull-friction-area-merge"
);

const lines = [
  `Lion high-friction-area (merge) host audit, run with @lionlang/cli ${cliPkg.version} built at commit ${commit} (core ${corePkg.version}), ${day}.`,
  "",
  "=== 1. Merge Friction Registry Audit (policy/friction/*.json) ===",
  `friction_files_count: ${frictionFiles.length}`,
  `total_friction_lessons: ${totalFrictionLessons}`,
  `high_friction_areas_ge4: ${highFrictionAreasGe4.length}`,
  `merge_friction_lessons: ${mergeLessons.length}`,
  `merge_promoted_lessons: ${mergePromotedCount}`,
  `merge_policy_gate_refs: ${mergePolicyGates}`,
  `merge_probe_gate_refs: ${mergeProbeGates}`,
  `merge_queue_companion_lessons: ${mergeQueueLessons.length}`,
  `merge_lesson_ids: ${mergeLessons.map((l) => l.id).join(", ")}`,
  "",
  "=== 2. Semantic 3-Way Merge Engine Algebraic Audit (SEMANTIC_MERGE_RULES) ===",
  `registered_semantic_merge_rules: ${SEMANTIC_MERGE_RULES.length}`,
  `commutative_semantic_merge_rules_count: ${commutativeRules.length}`,
  `commutative_semantic_merge_rules: ${commutativeRules.join(", ")}`,
  `non_commutative_semantic_merge_rules_count: ${nonCommutativeRules.length}`,
  `non_commutative_semantic_merge_rules: ${nonCommutativeRules.join(", ")}`,
  `prefer_ours_fallback_rules_count: ${preferOursFallbackRules.length}`,
  `prefer_ours_fallback_rules: ${preferOursFallbackRules.join(", ")}`,
  `raw_git_union_rules_in_gitattributes: ${rawGitUnionLines}`,
  "",
  "=== 3. High-Contention Shared Registry Coverage Audit ===",
  `audited_high_contention_registries: ${highContentionRegistries.length}`,
  `uncovered_high_contention_registries_count: ${uncoveredRegistries.length}`,
  `uncovered_high_contention_registries: ${uncoveredRegistries.join(", ")}`,
  "",
  "=== 4. Zero-Worktree git merge-tree --write-tree Preflight Audit ===",
  `host_git_version: ${hostGitVersion}`,
  `git_merge_tree_write_tree_supported: ${gitMergeTreeSupported}`,
  `git_merge_tree_references_in_repo: ${mergeTreeRefsCount}`,
  "",
  "=== 5. Two-Stack Merge Orchestration Divergence Audit (merge-main vs merge-queue) ===",
  `merge_main_uses_lifted_clobber_guard: ${mergeMainUsesLiftedClobberGuard}`,
  `merge_queue_uses_lifted_clobber_guard: ${mergeQueueUsesLiftedClobberGuard}`,
  `merge_queue_default_regen_includes_build: ${mergeQueueRegenIncludesBuild}`,
  `merge_queue_default_regen_includes_mutate_reanchor: ${mergeQueueRegenIncludesMutateReanchor}`,
  `merge_queue_default_regen_includes_sync_spec_targets: ${mergeQueueRegenIncludesSyncSpecTargets}`,
  `advance_target_ref_cas_checks_in_progress_git_op: ${advanceCasChecksInProgressOp}`,
  `duplicate_acquire_merge_queue_lock_definitions: ${duplicateLockDefinitions}`,
  `extract_batch_compiler_files_count: ${extractCompilerFiles.length}`,
  `merge_main_hardcoded_compiler_files_count: ${mmCompilerFiles.length}`,
  `compiler_files_missing_in_merge_main_count: ${compilerFilesMissingInMergeMain.length}`,
  `compiler_files_missing_in_merge_main: ${compilerFilesMissingInMergeMain.join(", ")}`,
  "",
  "=== 6. Verified Existing Merge Foundations Baseline ===",
  `modular_policy_invariant_files: ${modularPolicyInvariantsCount}`,
  `discovered_policy_extensions: ${discoveredPolicyExtensionsCount}`,
  `merge_queue_aimd_backoff_8_to_4: ${aimdBackoff8}`,
  `merge_queue_bisect_midpoint_5: ${bisectMid5}`,
  `merge_lock_kernel_dead_pid_reclaim: ${deadPidLockDecision}`,
  `lattice_ratchet_ceiling_commutative: ${latticeRatchetCommutative}`,
  `derived_slug_for_merge_area: ${derivedSlugForMergeArea}`,
];

emitOrSnapshot(
  repoRoot,
  "research/sources/lion-host-hfa-merge-20261206.txt",
  `${lines.join("\n")}\n`
);
