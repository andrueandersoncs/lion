/**
 * Live Lion host audit probe for demand-pull target:
 *   High-friction area: build (7 lessons) — lion://demand-pull/pull-friction-area-build
 *
 * Audits live at HEAD:
 *   1. All 7 "build" lessons across policy/friction/*.json (targets, policy vs probe guards).
 *   2. turbo.json @lionlang/site-runtime#build outputs & inputs vs policy/generated-artifacts.json
 *      and actual build-docs.ts / build-artifacts.ts / capability-atlas-sync.ts reads/writes.
 *   3. Post-build dist/.lion-src-hash stamping in package.json & .husky/pre-commit vs dist-hash.ts.
 *   4. Self-hosted spec extractor (extract.ts / extract-batch.ts) incrementalism, bootstrap scan,
 *      COMPILER_FILES blast radius, and absence of content-addressed verification cache.
 *   5. Manifest duplicate-key scanner scope (package.json only vs build configs).
 *   6. Already-shipped build guardrails (example-speed.ts load scaling, extract-bootstrap-safety,
 *      turbo-test-deps, docs-model-merge-safety).
 *   7. Live demand-pull slug collision in deriveResearchSlug (research-quality-kernel.ts).
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPILER_FILES,
  listSpecFiles,
} from "../../../packages/metrics/src/extract-batch.ts";
import { deriveResearchSlug } from "../../../packages/metrics/src/research-quality-kernel.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../..");
const TURBO_BUILD_INVOCATION_RE = /\bbunx\s+turbo\s+build\b/g;
const STAMP_DIST_INVOCATION_RE = /stamp-dist\.ts/g;
const REL_PREFIX_RE = /^\.\.\/\.\.\//;
const GLOB_TAIL_RE = /\/\*\*$/;
const TRAILING_SLASH_RE = /\/$/;
const SPEC_EXT_RE = /\.lion\.json$/;

const normalizeRelOutput = (raw) =>
  raw
    .replace(REL_PREFIX_RE, "")
    .replace(GLOB_TAIL_RE, "/")
    .replace(TRAILING_SLASH_RE, "");

const gitHead = () => {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
};

const listJsonFiles = (dirAbs) =>
  existsSync(dirAbs)
    ? readdirSync(dirAbs)
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];

const readFrictionLessonsFromFile = (dirAbs, file) => {
  const doc = JSON.parse(readFileSync(join(dirAbs, file), "utf8"));
  const out = [];
  for (const form of doc) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const atom of form.slice(1)) {
      if (!Array.isArray(atom) || atom[0] !== "friction_lesson") {
        continue;
      }
      const guard = String(atom[6] ?? "");
      out.push({
        actor: String(atom[2] ?? ""),
        area: String(atom[3] ?? "general"),
        file,
        guard,
        guardKind: guard.startsWith("policy:") ? "policy" : "probe",
        id: String(atom[1]),
        status: String(atom[4] ?? "open"),
        target: String(atom[5] ?? ""),
      });
    }
  }
  return out;
};

const auditFrictionRegistry = () => {
  const dirAbs = join(REPO_ROOT, "policy/friction");
  const files = listJsonFiles(dirAbs);
  const allLessons = files.flatMap((f) =>
    readFrictionLessonsFromFile(dirAbs, f)
  );
  const areaCounts = new Map();
  for (const lesson of allLessons) {
    areaCounts.set(lesson.area, (areaCounts.get(lesson.area) ?? 0) + 1);
  }
  const buildLessons = allLessons.filter((l) => l.area === "build");
  const totalInvariantTargets = allLessons.filter((l) =>
    l.target.startsWith("policy/invariants/")
  ).length;
  const highFrictionAreasGe4 = [...areaCounts.values()].filter(
    (count) => count >= 4
  ).length;
  const buildPolicyGuards = buildLessons.filter(
    (l) => l.guardKind === "policy"
  ).length;
  const buildProbeGuards = buildLessons.filter(
    (l) => l.guardKind === "probe"
  ).length;
  const buildInvariantTargets = buildLessons.filter((l) =>
    l.target.startsWith("policy/invariants/")
  ).length;
  const totalPolicyInvariants = listJsonFiles(
    join(REPO_ROOT, "policy/invariants")
  ).length;

  return {
    build_invariant_targets: buildInvariantTargets,
    build_lessons: buildLessons,
    build_lessons_count: buildLessons.length,
    build_policy_guards: buildPolicyGuards,
    build_probe_guards: buildProbeGuards,
    high_friction_areas_ge4: highFrictionAreasGe4,
    total_friction_files: files.length,
    total_friction_lessons: allLessons.length,
    total_invariant_targets: totalInvariantTargets,
    total_policy_invariants: totalPolicyInvariants,
  };
};

const auditTurboAndGeneratedArtifacts = () => {
  const turbo = JSON.parse(readFileSync(join(REPO_ROOT, "turbo.json"), "utf8"));
  const manifest = JSON.parse(
    readFileSync(join(REPO_ROOT, "policy/generated-artifacts.json"), "utf8")
  );
  const siteTask = turbo.tasks?.["@lionlang/site-runtime#build"] ?? {};
  const docsTask = turbo.tasks?.docs ?? {};
  const declaredOutputs = (siteTask.outputs ?? []).map(normalizeRelOutput);
  const declaredOutputSet = new Set(declaredOutputs);
  const declaredInputs = siteTask.inputs ?? [];

  const canonicalSiteOutputs = [
    ...(manifest.docsFiles ?? []),
    ...(manifest.docsPrefixes ?? []),
    ...(manifest.artifactFiles ?? []),
    ...(manifest.artifactPrefixes ?? []),
    ...(manifest.siteBundleFiles ?? []),
  ].map(normalizeRelOutput);

  const missingSiteOutputs = canonicalSiteOutputs.filter(
    (item) => !declaredOutputSet.has(item)
  );
  const coveredSiteOutputs = canonicalSiteOutputs.filter((item) =>
    declaredOutputSet.has(item)
  );

  const turboDocsPolicyText = readFileSync(
    join(REPO_ROOT, "packages/metrics/src/policy/turbo-docs-cache.ts"),
    "utf8"
  );
  const genSyncText = readFileSync(
    join(REPO_ROOT, "policy/invariants/generated-artifacts-sync.json"),
    "utf8"
  );
  const capSyncText = readFileSync(
    join(REPO_ROOT, "packages/site-runtime/src/capability-atlas-sync.ts"),
    "utf8"
  );
  const sitePkgText = readFileSync(
    join(REPO_ROOT, "packages/site-runtime/package.json"),
    "utf8"
  );

  const missingCriticalInputs = [
    ...(declaredInputs.some((i) => i.includes("policy/spec-targets.json"))
      ? []
      : ["policy/spec-targets.json"]),
    ...(declaredInputs.some((i) => i.includes("packages/ui/src"))
      ? []
      : ["packages/ui/src/**"]),
    ...(declaredInputs.some((i) => i.includes("packages/core/src"))
      ? []
      : ["packages/core/src/**"]),
  ];

  return {
    canonical_site_outputs_total: canonicalSiteOutputs.length,
    covered_site_outputs_count: coveredSiteOutputs.length,
    docs_task_cache_enabled: docsTask.cache !== false,
    generated_artifacts_sync_covers_turbo_json:
      genSyncText.includes("turbo.json"),
    missing_critical_inputs: missingCriticalInputs,
    missing_critical_inputs_count: missingCriticalInputs.length,
    missing_site_outputs: missingSiteOutputs,
    missing_site_outputs_count: missingSiteOutputs.length,
    site_build_bundles_ui_browser_runtime: sitePkgText.includes(
      "../ui/src/browser-runtime.ts"
    ),
    site_build_reads_spec_targets_json: capSyncText.includes(
      "policy/spec-targets.json"
    ),
    turbo_docs_policy_checked_inputs_count: 2,
    turbo_docs_policy_checks_outputs: turboDocsPolicyText.includes(
      "generated-artifacts.json"
    ),
  };
};

const inspectPackageDistStamping = (pkgName) => {
  const pkgPath = join(REPO_ROOT, "packages", pkgName, "package.json");
  if (!existsSync(pkgPath)) {
    return { hasDistBuild: false, stampsInsideBuild: false };
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const buildCmd = String(pkg.scripts?.build ?? "");
  const raw = JSON.stringify({
    bin: pkg.bin,
    exports: pkg.exports,
    main: pkg.main,
    module: pkg.module,
  });
  const hasDistBuild = buildCmd.length > 0 && raw.includes("dist/");
  const stampsInsideBuild =
    hasDistBuild &&
    (buildCmd.includes("stamp-dist") || buildCmd.includes("lion-src-hash"));
  return { hasDistBuild, stampsInsideBuild };
};

const auditDistStampingAndPrecommit = () => {
  const rootPkg = JSON.parse(
    readFileSync(join(REPO_ROOT, "package.json"), "utf8")
  );
  const rootBuildScript = String(rootPkg.scripts?.build ?? "");
  const precommitText = readFileSync(
    join(REPO_ROOT, ".husky/pre-commit"),
    "utf8"
  );
  const distHashText = readFileSync(
    join(REPO_ROOT, "packages/metrics/src/dist-hash.ts"),
    "utf8"
  );

  const precommitTurboBuilds = (
    precommitText.match(TURBO_BUILD_INVOCATION_RE) ?? []
  ).length;
  const precommitStampInvocations = (
    precommitText.match(STAMP_DIST_INVOCATION_RE) ?? []
  ).length;

  const pkgDirs = readdirSync(join(REPO_ROOT, "packages"), {
    withFileTypes: true,
  })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const pkgStats = pkgDirs.map(inspectPackageDistStamping);
  const distPackagesWithBuild = pkgStats.filter((s) => s.hasDistBuild).length;
  const distPackagesStampingInsideBuild = pkgStats.filter(
    (s) => s.stampsInsideBuild
  ).length;

  return {
    dist_hash_includes_tsconfig: distHashText.includes("tsconfig.json"),
    dist_hash_includes_upstream_workspace_hashes:
      distHashText.includes("workspace:*"),
    dist_packages_stamping_inside_build: distPackagesStampingInsideBuild,
    dist_packages_with_build: distPackagesWithBuild,
    precommit_stamp_invocations: precommitStampInvocations,
    precommit_turbo_build_invocations: precommitTurboBuilds,
    root_build_stamps_outside_turbo:
      rootBuildScript.includes("turbo build") &&
      rootBuildScript.includes("stamp-dist.ts"),
  };
};

const isBootstrapSpec = (absPath) => {
  const rel = relative(REPO_ROOT, absPath).replaceAll("\\", "/");
  if (
    rel === "specs/lion-compiler.lion.json" ||
    rel.startsWith("specs/metrics/")
  ) {
    return true;
  }
  try {
    const parsed = JSON.parse(readFileSync(absPath, "utf8"));
    return (
      typeof parsed.target === "string" &&
      (parsed.target.startsWith("packages/core/") ||
        parsed.target.startsWith("packages/metrics/"))
    );
  } catch {
    return false;
  }
};

const auditSpecExtractorAndConfigs = () => {
  const allSpecs = listSpecFiles(REPO_ROOT);
  const bootstrapSpecsCount = allSpecs.filter(isBootstrapSpec).length;

  const extractBatchText = readFileSync(
    join(REPO_ROOT, "packages/metrics/src/extract-batch.ts"),
    "utf8"
  );
  const extractCliText = readFileSync(
    join(REPO_ROOT, "packages/metrics/extract.ts"),
    "utf8"
  );
  const policyText = readFileSync(
    join(REPO_ROOT, "packages/metrics/src/policy.ts"),
    "utf8"
  );
  const dupFnStart = policyText.indexOf(
    "export const collectManifestDuplicateKeys"
  );
  const dupFnSlice =
    dupFnStart >= 0 ? policyText.slice(dupFnStart, dupFnStart + 1600) : "";

  const exampleSpeedText = readFileSync(
    join(REPO_ROOT, "packages/site-runtime/src/example-speed.ts"),
    "utf8"
  );

  const pkgDirs = readdirSync(join(REPO_ROOT, "packages"), {
    withFileTypes: true,
  }).filter((d) => d.isDirectory());

  const pkgJsonCount =
    1 +
    pkgDirs.filter((d) =>
      existsSync(join(REPO_ROOT, "packages", d.name, "package.json"))
    ).length;

  const tsconfigCount =
    (existsSync(join(REPO_ROOT, "tsconfig.json")) ? 1 : 0) +
    pkgDirs.filter((d) =>
      existsSync(join(REPO_ROOT, "packages", d.name, "tsconfig.json"))
    ).length;

  const unscannedBuildConfigJsonCount =
    1 +
    tsconfigCount +
    1 +
    listJsonFiles(join(REPO_ROOT, "policy/invariants")).length;

  const slugAi = deriveResearchSlug(
    "High-friction area: ai (11 lessons)",
    "lion://demand-pull/pull-friction-area-ai",
    "pull-friction-area-ai"
  );
  const slugBuild = deriveResearchSlug(
    "High-friction area: build (7 lessons)",
    "lion://demand-pull/pull-friction-area-build",
    "pull-friction-area-build"
  );

  return {
    bootstrap_specs_scanned_every_extract: bootstrapSpecsCount,
    compiler_files_full_rebuild_triggers: COMPILER_FILES.size,
    demand_pull_ai_and_build_slugs_collide: slugAi === slugBuild,
    demand_pull_slug_ai: slugAi,
    demand_pull_slug_build: slugBuild,
    example_speed_load_scaled_present:
      exampleSpeedText.includes("loadScaledBudgetMs") &&
      exampleSpeedText.includes("MAX_SLOW_EXAMPLE_RETRIES = 3"),
    extract_has_content_addressed_cache:
      extractBatchText.includes("extract-cache.json") ||
      extractBatchText.includes("sha256"),
    extract_uses_stage0_presync: extractCliText.includes(
      "preSyncDriftedBootstrapSpecs"
    ),
    manifest_dup_scanner_package_json_count: pkgJsonCount,
    manifest_dup_scanner_scans_turbo_json: dupFnSlice.includes("turbo.json"),
    total_lion_specs: allSpecs.filter((p) => SPEC_EXT_RE.test(p)).length,
    unscanned_build_config_json_count: unscannedBuildConfigJsonCount,
  };
};

const run = () => {
  const head = gitHead();
  const friction = auditFrictionRegistry();
  const turbo = auditTurboAndGeneratedArtifacts();
  const dist = auditDistStampingAndPrecommit();
  const extractor = auditSpecExtractorAndConfigs();

  const lines = [
    `Lion build-area host audit built at commit ${head} on 2026-12-06`,
    "",
    "=== 1. FRICTION REGISTRY (AREA: build) ===",
    `total_friction_files: ${friction.total_friction_files}`,
    `total_friction_lessons: ${friction.total_friction_lessons}`,
    `high_friction_areas_ge4: ${friction.high_friction_areas_ge4}`,
    `total_policy_invariants: ${friction.total_policy_invariants}`,
    `total_invariant_targets: ${friction.total_invariant_targets}`,
    `build_lessons_count: ${friction.build_lessons_count}`,
    `build_invariant_targets: ${friction.build_invariant_targets}`,
    `build_policy_guards: ${friction.build_policy_guards}`,
    `build_probe_guards: ${friction.build_probe_guards}`,
    ...friction.build_lessons.map(
      (l, i) =>
        `build_lesson_${i + 1}: ${l.id} | actor=${l.actor} | target=${l.target} | guard=${l.guard}`
    ),
    "",
    "=== 2. TURBO CACHE SOUNDNESS VS GENERATED ARTIFACTS MANIFEST ===",
    `canonical_site_outputs_total: ${turbo.canonical_site_outputs_total}`,
    `covered_site_outputs_count: ${turbo.covered_site_outputs_count}`,
    `missing_site_outputs_count: ${turbo.missing_site_outputs_count}`,
    `missing_site_outputs: ${turbo.missing_site_outputs.join(", ")}`,
    `missing_critical_inputs_count: ${turbo.missing_critical_inputs_count}`,
    `missing_critical_inputs: ${turbo.missing_critical_inputs.join(", ")}`,
    `site_build_reads_spec_targets_json: ${turbo.site_build_reads_spec_targets_json}`,
    `site_build_bundles_ui_browser_runtime: ${turbo.site_build_bundles_ui_browser_runtime}`,
    `docs_task_cache_enabled: ${turbo.docs_task_cache_enabled}`,
    `turbo_docs_policy_checked_inputs_count: ${turbo.turbo_docs_policy_checked_inputs_count}`,
    `turbo_docs_policy_checks_outputs: ${turbo.turbo_docs_policy_checks_outputs}`,
    `generated_artifacts_sync_covers_turbo_json: ${turbo.generated_artifacts_sync_covers_turbo_json}`,
    "",
    "=== 3. DIST CONTENT-HASH STAMPING & PRE-COMMIT PARITY ===",
    `dist_packages_with_build: ${dist.dist_packages_with_build}`,
    `dist_packages_stamping_inside_build: ${dist.dist_packages_stamping_inside_build}`,
    `root_build_stamps_outside_turbo: ${dist.root_build_stamps_outside_turbo}`,
    `precommit_turbo_build_invocations: ${dist.precommit_turbo_build_invocations}`,
    `precommit_stamp_invocations: ${dist.precommit_stamp_invocations}`,
    `dist_hash_includes_tsconfig: ${dist.dist_hash_includes_tsconfig}`,
    `dist_hash_includes_upstream_workspace_hashes: ${dist.dist_hash_includes_upstream_workspace_hashes}`,
    "",
    "=== 4. SPEC EXTRACTOR INCREMENTALISM, CONFIG SCANNERS & SLUG UX ===",
    `total_lion_specs: ${extractor.total_lion_specs}`,
    `bootstrap_specs_scanned_every_extract: ${extractor.bootstrap_specs_scanned_every_extract}`,
    `compiler_files_full_rebuild_triggers: ${extractor.compiler_files_full_rebuild_triggers}`,
    `extract_has_content_addressed_cache: ${extractor.extract_has_content_addressed_cache}`,
    `extract_uses_stage0_presync: ${extractor.extract_uses_stage0_presync}`,
    `example_speed_load_scaled_present: ${extractor.example_speed_load_scaled_present}`,
    `manifest_dup_scanner_package_json_count: ${extractor.manifest_dup_scanner_package_json_count}`,
    `manifest_dup_scanner_scans_turbo_json: ${extractor.manifest_dup_scanner_scans_turbo_json}`,
    `unscanned_build_config_json_count: ${extractor.unscanned_build_config_json_count}`,
    `demand_pull_slug_ai: ${extractor.demand_pull_slug_ai}`,
    `demand_pull_slug_build: ${extractor.demand_pull_slug_build}`,
    `demand_pull_ai_and_build_slugs_collide: ${extractor.demand_pull_ai_and_build_slugs_collide}`,
  ];

  emitOrSnapshot(
    REPO_ROOT,
    "research/sources/lion-host-hfa-build-20261206.txt",
    `${lines.join("\n")}\n`,
    process.argv.slice(2)
  );
};

run();
