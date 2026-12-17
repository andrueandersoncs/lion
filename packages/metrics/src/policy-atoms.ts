/**
 * Canonical 5-in-1 Lion Datalog fact-atom serializer for `@lionlang/metrics` policy.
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

const pushLockAtoms = (atoms: unknown[], facts: RepoFacts): void => {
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

export const factsToLionAtoms = (facts: RepoFacts): unknown[] => {
  const atoms: unknown[] = [];
  for (const pkg of facts.workspacePkgs) {
    atoms.push([
      "workspace_pkg",
      q(pkg.name),
      q(pkg.dir),
      q(pkg.version),
      pkg.isPublic,
    ]);
  }
  for (const [from, to] of facts.workspaceDeps) {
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
  pushUnary(atoms, "cli_subcommand", facts.cliSubcommands);
  pushUnary(atoms, "mcp_tool", facts.mcpTools);
  pushUnary(atoms, "http_route", facts.httpRoutes);
  pushUnary(atoms, "doc_cli_mentions", facts.docCliMentions);
  for (const [pkg, ver] of facts.docReleaseGuides ?? []) {
    atoms.push(["doc_release_guide", q(pkg), q(ver)]);
  }
  pushGuaranteeAtoms(atoms, facts);
  pushLockAtoms(atoms, facts);
  if (facts.extraAtoms !== undefined && facts.extraAtoms.length > 0) {
    atoms.push(...facts.extraAtoms);
  }
  return atoms;
};
