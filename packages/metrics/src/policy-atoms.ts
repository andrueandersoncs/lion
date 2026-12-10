/**
 * Lion Datalog fact-atom serializer extracted from metrics/policy.
 */

import type { RepoFacts } from "./policy.ts";

export const q = (value: string): readonly ["quote", string] => [
  "quote",
  value,
];

const pushUnary = (
  atoms: unknown[],
  rel: string,
  values: readonly string[] | undefined
): void => {
  for (const v of values ?? []) {
    atoms.push([rel, q(v)]);
  }
};

const pushArtifactAndWorkspaceAtoms = (
  atoms: unknown[],
  facts: RepoFacts
): void => {
  for (const entry of facts.manifestArtifacts ?? []) {
    atoms.push(["manifest_artifact", q(entry.pattern), q(entry.driver)]);
  }
  for (const entry of facts.gitattributesDrivers ?? []) {
    atoms.push(["gitattributes_driver", q(entry.pattern), q(entry.driver)]);
  }
  for (const entry of facts.reachIsolationViolations ?? []) {
    atoms.push(["reach_isolation_violation", q(entry.test), q(entry.reached)]);
  }
  for (const tc of facts.workspaceTestConfigs ?? []) {
    atoms.push([
      "workspace_test_config",
      q(tc.pkg),
      q(tc.dir),
      tc.hasTests,
      tc.hasVitestConfig,
      q(tc.testScript),
    ]);
  }
  pushUnary(atoms, "turbo_duplicate_key", facts.turboDuplicateKeys);
  for (const dup of facts.manifestDuplicateKeys ?? []) {
    atoms.push(["manifest_duplicate_key", q(dup.file), q(dup.key)]);
  }
  for (const task of facts.turboBuildTasks ?? []) {
    atoms.push(["turbo_build_task", q(task.task), task.excludesTests]);
  }
};

const pushGovernanceAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  pushUnary(atoms, "semantic_merge_target", facts.semanticMergeTargets);
  for (const entry of facts.gitattributesMergeDrivers ?? []) {
    atoms.push([
      "gitattributes_merge_driver",
      q(entry.pattern),
      q(entry.driver),
    ]);
  }
  for (const overlap of facts.scopeOwnerOverlaps ?? []) {
    atoms.push([
      "scope_owner_overlap",
      q(overlap.check),
      q(overlap.scope),
      q(overlap.foreignPath),
    ]);
  }
  for (const raw of facts.rawWallClockAssertions ?? []) {
    atoms.push(["raw_wall_clock_assertion", q(raw.path), q(raw.detail)]);
  }
  for (const entry of facts.semanticUnionPatterns ?? []) {
    atoms.push(["semantic_union_pattern", q(entry.id), q(entry.pattern)]);
  }
  for (const attr of facts.gitattributeMerges ?? []) {
    atoms.push(["gitattribute_merge", q(attr.pattern), q(attr.driver)]);
  }
};

const pushLockAndFrictionAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  for (const dep of facts.workspaceDeclaredDeps ?? []) {
    atoms.push([
      "workspace_declared_dep",
      q(dep.dir),
      q(dep.section),
      q(dep.pkg),
      q(dep.range),
    ]);
  }
  for (const dep of facts.lockfileWorkspaceDeps ?? []) {
    atoms.push([
      "lockfile_workspace_dep",
      q(dep.dir),
      q(dep.section),
      q(dep.pkg),
      q(dep.range),
    ]);
  }
  for (const lesson of facts.frictionLessons ?? []) {
    atoms.push([
      "friction_lesson",
      q(lesson.id),
      q(lesson.source),
      q(lesson.category),
      q(lesson.status),
      q(lesson.surface),
      q(lesson.gateRef),
    ]);
  }
  pushUnary(atoms, "verified_gate", facts.verifiedGates);
  pushUnary(atoms, "duplicate_friction_lesson", facts.duplicateFrictionLessons);
  if (facts.legacyFrictionCount !== undefined) {
    atoms.push(["legacy_friction_count", facts.legacyFrictionCount]);
  }
  for (const entry of facts.frictionSurfaceCounts ?? []) {
    atoms.push(["friction_surface_count", q(entry.surface), entry.count]);
  }
  for (const hit of facts.rawTestTimeouts ?? []) {
    atoms.push(["raw_test_timeout", q(hit.file), hit.line, hit.ms]);
  }
  pushArtifactAndWorkspaceAtoms(atoms, facts);
  pushGovernanceAtoms(atoms, facts);
};

const pushGuaranteeAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  for (const lim of facts.codeGuaranteeLimits ?? []) {
    atoms.push(["code_guarantee_limit", q(lim.name), lim.value]);
  }
  for (const lim of facts.docGuaranteeLimits ?? []) {
    atoms.push(["guarantee_limit", q(lim.name), lim.value]);
  }
  for (const err of facts.codeGuaranteeErrors ?? []) {
    atoms.push([
      "code_guarantee_error",
      q(err.code),
      err.status,
      err.retryable,
    ]);
  }
  for (const err of facts.docGuaranteeErrors ?? []) {
    atoms.push(["guarantee_error", q(err.code), err.status, err.retryable]);
  }
};

const pushMutationAndExtraAtoms = (
  atoms: unknown[],
  facts: RepoFacts
): void => {
  if (facts.mutationCatalog !== undefined) {
    atoms.push([
      "mutation_catalog",
      facts.mutationCatalog.total,
      facts.mutationCatalog.stale,
    ]);
    if (facts.mutationCatalog.autoRecoverable !== undefined) {
      atoms.push([
        "auto_recoverable_mutations",
        facts.mutationCatalog.autoRecoverable,
      ]);
    }
  }
  if (facts.extraAtoms !== undefined && facts.extraAtoms.length > 0) {
    atoms.push(...facts.extraAtoms);
  }
};

export const factsToLionAtoms = (facts: RepoFacts): unknown[] => {
  const atoms = [] as unknown[];
  for (const pkg of facts.workspacePkgs) {
    atoms.push([
      "workspace_pkg",
      q(pkg.name),
      q(pkg.dir),
      q(pkg.version),
      pkg.isPublic,
    ]);
  }
  for (const __item6 of facts.workspaceDeps) {
    const from = __item6[0];
    const to = __item6[1];
    atoms.push(["workspace_dep", q(from), q(to)]);
  }
  for (const sf of facts.sourceFiles) {
    atoms.push(["source_file", q(sf.pkg), q(sf.path), q(sf.layer), sf.isTest]);
  }
  for (const imp of facts.fileImports) {
    atoms.push(["file_import", q(imp.path), q(imp.target), q(imp.targetLayer)]);
  }
  for (const edge of facts.runtimeImports ?? []) {
    atoms.push(["runtime_import", q(edge.from), q(edge.to)]);
  }
  for (const vs of facts.versionSources) {
    atoms.push(["pkg_version_source", q(vs.pkg), q(vs.source), q(vs.version)]);
  }
  pushUnary(atoms, "core_module", facts.coreModules);
  pushUnary(atoms, "core_export", facts.coreExports);
  pushUnary(atoms, "stdlib_fn", facts.stdlibFns);
  pushUnary(atoms, "arity_entry", facts.arityEntries);
  pushUnary(atoms, "cli_subcommand", facts.cliSubcommands);
  pushUnary(atoms, "mcp_tool", facts.mcpTools);
  pushUnary(atoms, "http_route", facts.httpRoutes);
  pushUnary(atoms, "doc_cli_mentions", facts.docCliMentions);
  pushUnary(atoms, "doc_stdlib_entry", facts.docStdlibEntries);
  for (const __item7 of facts.docReleaseGuides ?? []) {
    const pkg = __item7[0];
    const ver = __item7[1];
    atoms.push(["doc_release_guide", q(pkg), q(ver)]);
  }
  for (const hf of facts.coreHardestFunctions ?? []) {
    atoms.push(["core_hardest_function", q(hf.path), q(hf.fn), hf.cyclomatic]);
  }
  pushUnary(atoms, "core_message", facts.coreMessages);
  pushUnary(atoms, "read_message", facts.readMessages);
  for (const sm of facts.specModules ?? []) {
    atoms.push([
      "spec_module",
      q(sm.path),
      q(sm.tier),
      sm.fnCount,
      sm.verifiableCount,
      sm.runtimeOnlyCount,
      sm.theoremCount,
      sm.universalTheoremCount,
    ]);
  }
  for (const st of facts.specTheorems ?? []) {
    atoms.push([
      "spec_theorem",
      q(st.path),
      q(st.name),
      st.grounded,
      st.universal,
    ]);
  }
  if (facts.specTotals !== undefined) {
    atoms.push([
      "spec_totals",
      facts.specTotals.verifiedKernels,
      facts.specTotals.verifiableFns,
      facts.specTotals.groundedTheorems,
      facts.specTotals.universalTheorems,
    ]);
  }
  pushGuaranteeAtoms(atoms, facts);
  pushLockAndFrictionAtoms(atoms, facts);
  pushMutationAndExtraAtoms(atoms, facts);
  return atoms;
};
