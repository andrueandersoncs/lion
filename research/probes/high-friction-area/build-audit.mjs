#!/usr/bin/env bun
/**
 * Live host audit for demand-pull research target `lion://demand-pull/pull-friction-area-build`
 * (`High-friction area: build (7 lessons)` under run `high-friction-area`).
 *
 * Audits all 7 `"build"` friction lessons and Lion's real incremental build surfaces at HEAD:
 *   1. `policy/friction/*.json` build lesson registry & gate coverage
 *   2. `turbo.json` vs `policy/generated-artifacts.json` & `capability-atlas-sync.ts` (cache output/input drift)
 *   3. `packages/metrics/extract.ts` + `extract-batch.ts` (bootstrap acyclicity, Stage-0 presync, early-cutoff cache gap)
 *   4. `packages/metrics/src/policy.ts` duplicate-JSON-key scanner scope (`package.json`/`turbo.json` vs `tsconfig`/manifest/spec JSONs)
 *   5. `packages/metrics/src/merge-driver.ts` + `.gitattributes` semantic 3-way merge coverage
 *   6. `packages/site-runtime/src/example-speed-kernel.ts` CPU-budget kernel + `research-quality-kernel.ts` demand-pull slug collision
 *
 * Run from repo root:
 *   bun research/probes/high-friction-area/build-audit.mjs [--snapshot lion-host-hfa-build-20261206.txt]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMPILER_FILES } from "../../../packages/metrics/src/extract-batch.ts";
import {
  findSemanticMergeRule,
  SEMANTIC_MERGE_RULES,
} from "../../../packages/metrics/src/merge-driver.ts";
import { auditExtractCliBootstrapClosure } from "../../../packages/metrics/src/policy/extract-bootstrap-safety.ts";
import {
  collectManifestDuplicateKeys,
  findDuplicateJsonKeys,
} from "../../../packages/metrics/src/policy.ts";
import { deriveResearchSlug } from "../../../packages/metrics/src/research-quality-kernel.ts";
import { buildSpecTargetManifest } from "../../../packages/metrics/src/spec-manifest.ts";
import { effectiveExampleMs } from "../../../packages/site-runtime/src/example-speed-kernel.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const SPEC_CACHE_RE = /createHash|sha256|specCache|verificationCache/;
const TURBO_OUTPUT_AUDIT_RE = /generated-artifacts|missingOutput|outputs/;
const CAP_ATLAS_SPEC_TARGETS_RE = /policy\/spec-targets\.json/;
const EXTRACT_PRESYNC_RE = /preSyncDriftedBootstrapSpecs/;
const PREFIX_GLOB_SUFFIX_RE = /\/$/;

const repoRoot = process.cwd();
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const corePkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/core/package.json"), "utf8")
);
const cliPkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/cli/package.json"), "utf8")
);
const day = new Date().toISOString().slice(0, 10);

const walkFiles = (dir, ext, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, ext, out);
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
};

// 1. Friction registry audit for all 7 "build" lessons
const frictionDir = join(repoRoot, "policy/friction");
const frictionFiles = readdirSync(frictionDir)
  .filter((f) => f.endsWith(".json"))
  .sort();
let totalFrictionLessons = 0;
const buildLessons = [];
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
      if (area === "build") {
        buildLessons.push({ actor, file: ff, gateRef, id, status, target });
      }
    }
  }
}

const buildPolicyGates = buildLessons.filter((l) =>
  l.gateRef.startsWith("policy:")
).length;
const buildProbeGates = buildLessons.filter((l) =>
  l.gateRef.startsWith("probe:")
).length;
const buildPromotedCount = buildLessons.filter(
  (l) => l.status === "promoted"
).length;
const highFrictionAreasGe4 = Array.from(areaCounts.entries())
  .filter(([, count]) => count >= 4)
  .sort((a, b) => a[0].localeCompare(b[0]));

// 2. Turborepo cache contract completeness audit: turbo.json vs policy/generated-artifacts.json
const turboJson = JSON.parse(
  readFileSync(join(repoRoot, "turbo.json"), "utf8")
);
const generatedArtifacts = JSON.parse(
  readFileSync(join(repoRoot, "policy/generated-artifacts.json"), "utf8")
);
const siteBuildTask = turboJson.tasks["@lionlang/site-runtime#build"] ?? {};
const siteOutputs = (siteBuildTask.outputs ?? []).map((p) =>
  p.startsWith("../../") ? p.slice(6) : p
);
const siteInputs = (siteBuildTask.inputs ?? []).map((p) =>
  p.startsWith("../../") ? p.slice(6) : p
);

const expectedSiteOutputs = [
  ...(generatedArtifacts.docsFiles ?? []),
  ...(generatedArtifacts.docsPrefixes ?? []).map(
    (p) => `${p.replace(PREFIX_GLOB_SUFFIX_RE, "")}/**`
  ),
  ...(generatedArtifacts.artifactFiles ?? []),
  ...(generatedArtifacts.artifactPrefixes ?? []).map(
    (p) => `${p.replace(PREFIX_GLOB_SUFFIX_RE, "")}/**`
  ),
  ...(generatedArtifacts.siteBundleFiles ?? []),
].sort();

const siteOutputSet = new Set(siteOutputs);
const missingSiteOutputs = expectedSiteOutputs.filter(
  (out) => !siteOutputSet.has(out)
);

const capAtlasSrc = readFileSync(
  join(repoRoot, "packages/site-runtime/src/capability-atlas-sync.ts"),
  "utf8"
);
const capAtlasReadsSpecTargets = CAP_ATLAS_SPEC_TARGETS_RE.test(capAtlasSrc);
const turboSiteInputsIncludeSpecTargets = siteInputs.some((inp) =>
  inp.includes("policy/spec-targets.json")
);
const turboDocsPolicySrc = readFileSync(
  join(repoRoot, "packages/metrics/src/policy/turbo-docs-cache.ts"),
  "utf8"
);
const turboDocsPolicyChecksGeneratedManifestOutputs =
  TURBO_OUTPUT_AUDIT_RE.test(turboDocsPolicySrc) &&
  turboDocsPolicySrc.includes("generated-artifacts");
const turboHasExplicitCacheDir = typeof turboJson.cacheDir === "string";

// 3. Spec extractor bootstrap, Stage-0 presync, and early-cutoff cache audit
const allSpecs = walkFiles(join(repoRoot, "specs"), ".lion.json").sort();
let verifiedKernelSpecs = 0;
let compiledModuleSpecs = 0;
let totalSpecTheorems = 0;
for (const absSpec of allSpecs) {
  const parsed = JSON.parse(readFileSync(absSpec, "utf8"));
  if (parsed.tier === "verified-kernel") {
    verifiedKernelSpecs += 1;
  } else {
    compiledModuleSpecs += 1;
  }
  totalSpecTheorems += Array.isArray(parsed.theorems)
    ? parsed.theorems.length
    : 0;
}

const manifest = buildSpecTargetManifest(repoRoot);
const bootstrapHazards = auditExtractCliBootstrapClosure(
  repoRoot,
  new Set(manifest.targets)
);
const extractCliSrc = readFileSync(
  join(repoRoot, "packages/metrics/extract.ts"),
  "utf8"
);
const extractBatchSrc = readFileSync(
  join(repoRoot, "packages/metrics/src/extract-batch.ts"),
  "utf8"
);
const extractTsSrc = readFileSync(
  join(repoRoot, "packages/metrics/src/extract-ts.ts"),
  "utf8"
);
const extractHasStage0Presync = EXTRACT_PRESYNC_RE.test(extractCliSrc);
const extractHasContentAddressedCache =
  SPEC_CACHE_RE.test(extractBatchSrc) || SPEC_CACHE_RE.test(extractTsSrc);

// 4. Duplicate JSON key scanner scope audit
const packageDirs = readdirSync(join(repoRoot, "packages"), {
  withFileTypes: true,
})
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const packageManifestCount =
  1 +
  packageDirs.filter((d) =>
    existsSync(join(repoRoot, "packages", d, "package.json"))
  ).length;
const tsconfigFiles = [
  ...(existsSync(join(repoRoot, "tsconfig.json")) ? ["tsconfig.json"] : []),
  ...packageDirs
    .map((d) => `packages/${d}/tsconfig.json`)
    .filter((rel) => existsSync(join(repoRoot, rel))),
];
const extraBuildManifests = [
  ...tsconfigFiles,
  "policy/generated-artifacts.json",
  "policy/spec-targets.json",
  "research/charter.json",
].filter((rel) => existsSync(join(repoRoot, rel)));
const liveManifestDupKeys = collectManifestDuplicateKeys(repoRoot);
const syntheticDupDetected = findDuplicateJsonKeys(
  '{"compilerOptions":{"strict":true,"strict":false}}'
);

// 5. Semantic 3-way merge coverage audit
const docsModelGuidelinesCovered =
  findSemanticMergeRule("docs-model/repo/guidelines.json") !== undefined;
const sharedRegistryTargets = [
  "research/frontier/taxonomy.json",
  "turbo.json",
  "policy/generated-artifacts.json",
];
const uncoveredSharedRegistries = sharedRegistryTargets.filter(
  (p) => findSemanticMergeRule(p) === undefined
);

// 6. Contended docs example speed budget & demand-pull slug collision audit
const contendedEffectiveMs = effectiveExampleMs(800, 120);
const hungEffectiveMs = effectiveExampleMs(20_000, 50);
const slugForAiArea = deriveResearchSlug(
  "High-friction area: ai (11 lessons)",
  "lion://demand-pull/pull-friction-area-ai",
  "pull-friction-area-ai"
);
const slugForBuildArea = deriveResearchSlug(
  "High-friction area: build (7 lessons)",
  "lion://demand-pull/pull-friction-area-build",
  "pull-friction-area-build"
);
const collidingAreaSlugs = highFrictionAreasGe4.filter(
  ([area, count]) =>
    deriveResearchSlug(
      `High-friction area: ${area} (${count} lessons)`,
      `lion://demand-pull/pull-friction-area-${area}`,
      `pull-friction-area-${area}`
    ) === "high-friction-area"
).length;

const lines = [
  `Lion high-friction-area (build) host audit, run with @lionlang/cli ${cliPkg.version} built at commit ${commit} (core ${corePkg.version}), ${day}.`,
  "",
  "=== 1. Build Friction Registry Audit (policy/friction/*.json) ===",
  `friction_files_count: ${frictionFiles.length}`,
  `total_friction_lessons: ${totalFrictionLessons}`,
  `high_friction_areas_ge4: ${highFrictionAreasGe4.length}`,
  `build_friction_lessons: ${buildLessons.length}`,
  `build_promoted_lessons: ${buildPromotedCount}`,
  `build_policy_gate_refs: ${buildPolicyGates}`,
  `build_probe_gate_refs: ${buildProbeGates}`,
  `build_lesson_ids: ${buildLessons.map((l) => l.id).join(", ")}`,
  "",
  "=== 2. Turborepo Cache Contract Completeness Audit (turbo.json vs policy/generated-artifacts.json) ===",
  `expected_site_runtime_outputs_from_manifest: ${expectedSiteOutputs.length}`,
  `declared_site_runtime_outputs_in_turbo: ${siteOutputs.length}`,
  `omitted_site_runtime_outputs_in_turbo: ${missingSiteOutputs.length}`,
  `omitted_site_runtime_output_paths: ${missingSiteOutputs.join(", ")}`,
  `capability_atlas_reads_policy_spec_targets: ${capAtlasReadsSpecTargets}`,
  `turbo_site_inputs_include_spec_targets: ${turboSiteInputsIncludeSpecTargets}`,
  `turbo_docs_policy_checks_manifest_outputs: ${turboDocsPolicyChecksGeneratedManifestOutputs}`,
  `turbo_has_explicit_worktree_cache_dir: ${turboHasExplicitCacheDir}`,
  "",
  "=== 3. Spec Extractor Incrementality & Bootstrap Audit ===",
  `total_lion_specs: ${allSpecs.length}`,
  `verified_kernel_specs: ${verifiedKernelSpecs}`,
  `compiled_module_specs: ${compiledModuleSpecs}`,
  `total_spec_theorems: ${totalSpecTheorems}`,
  `compiler_invalidation_files_count: ${COMPILER_FILES.size}`,
  `extract_cli_bootstrap_hazards: ${bootstrapHazards.length}`,
  `extract_has_stage0_presync: ${extractHasStage0Presync}`,
  `extract_has_content_addressed_spec_cache: ${extractHasContentAddressedCache}`,
  "",
  "=== 4. JSON Manifest Duplicate-Key Guard Scope Audit ===",
  `scanned_package_json_manifests: ${packageManifestCount}`,
  `live_manifest_duplicate_keys_found: ${liveManifestDupKeys.length}`,
  `unscanned_build_config_manifests_count: ${extraBuildManifests.length}`,
  `unscanned_build_config_manifests: ${extraBuildManifests.join(", ")}`,
  `synthetic_tsconfig_duplicate_key_detected: ${syntheticDupDetected.join(",")}`,
  "",
  "=== 5. Semantic 3-Way Merge Driver Coverage Audit ===",
  `registered_semantic_merge_rules: ${SEMANTIC_MERGE_RULES.length}`,
  `docs_model_guidelines_semantically_merged: ${docsModelGuidelinesCovered}`,
  `uncovered_shared_build_registries_count: ${uncoveredSharedRegistries.length}`,
  `uncovered_shared_build_registries: ${uncoveredSharedRegistries.join(", ")}`,
  "",
  "=== 6. Contended Docs CPU Budget & Demand-Pull Slug Collision Audit ===",
  `contended_example_800ms_wall_120ms_cpu_effective_ms: ${contendedEffectiveMs}`,
  `hung_example_20000ms_wall_50ms_cpu_effective_ms: ${hungEffectiveMs}`,
  `derived_slug_for_ai_area: ${slugForAiArea}`,
  `derived_slug_for_build_area: ${slugForBuildArea}`,
  `high_friction_areas_colliding_on_single_slug: ${collidingAreaSlugs}`,
];

emitOrSnapshot(
  repoRoot,
  "research/sources/lion-host-hfa-build-20261206.txt",
  `${lines.join("\n")}\n`
);
