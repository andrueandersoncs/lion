// Generated from specs/metrics/policy-outer-host-boundary.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing: 1. Per-package thin host-boundary ratchets across all 10 workspace packages (classifying every non-test `.ts`/`.tsx` file into generated-from-lion-spec, pure-extractable, host-io, ts-ast-tooling, ui-jsx, stage0-seed, or generated-external, and ratcheting pure-extractable and host-boundary counts). 2. Acyclic staged bootstrap stratification: Stage-0 compiler seed files (`extract-ts-core.ts`, `extract-ts-barrel.ts`, `extract-ts-stmts.ts`) must never be spec-generated and must never import `lion-compiler.ts`, `extract-ts.ts`, or outer spec targets; runtime imports across bootstrap layers must form a DAG (0 cycles). 3. Single spec-target manifest synchronization (`policy/spec-targets.json`, `.gitattributes`, and `biome.jsonc` stay in sync with `specs/**\/*.lion.json`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { classifyHostRoleFromSignals, isHostBoundaryRole } from "../outer-boundary-kernel.ts";
import { SPEC_TARGETS_MANIFEST_FILE, syncSpecTargetManifest } from "../spec-manifest.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";
import { createSourceFile, isExportDeclaration, isImportDeclaration, isStringLiteral, ScriptKind, ScriptTarget } from "typescript";

export interface PackageBoundaryCounts {
  readonly externalGen: number;
  readonly generated: number;
  readonly hostIo: number;
  readonly hostLoc: number;
  readonly pkg: string;
  readonly pureExtractable: number;
  readonly stage0Seed: number;
  readonly total: number;
  readonly tsAst: number;
  readonly uiJsx: number;
}

export interface BootstrapEdge {
  readonly from: string;
  readonly to: string;
}

export interface Stage0SeedAudit {
  readonly importsSpecTarget: boolean;
  readonly isGenerated: boolean;
  readonly path: string;
}

export type HostBoundaryRole = | "generated-external"
  | "generated-from-lion-spec"
  | "host-io"
  | "pure-extractable"
  | "stage0-seed"
  | "ts-ast-tooling"
  | "ui-jsx";

export const STAGE0_SEED_FILES: ReadonlySet<string> = new Set(["packages/metrics/src/extract-ts-core.ts", "packages/metrics/src/extract-ts-barrel.ts", "packages/metrics/src/extract-ts-stmts.ts"]);

const HOST_IMPORT_PREFIXES = ["node:", "bun:", "bun", "effect", "@effect/", "react", "@tanstack/", "vite", "vitest", "@playwright/", "playwright", "ai", "@ai-sdk/", "hono", "zod", "typescript", "@xyflow/", "lucide-react", "elkjs", "tailwindcss", "cloudflare:"] as const;

const BROWSER_HOST_API_RE = /\b(?:customElements\.define|document\.(?:createElement|getElementById)|window\.(?:addEventListener|localStorage|matchMedia)|extends\s+HTMLElement|new\s+AbortController)\b/;

const CONFIG_ENTRY_FILES = new Set(["vitest.config.ts", "tsdown.config.ts", "vite.config.ts", "playwright.config.ts"]);

const ROLE_FIELD_MAP: Readonly<
  Record<HostBoundaryRole, keyof Omit<PackageBoundaryCounts, "pkg" | "total">>
> = { "generated-external": "externalGen", "generated-from-lion-spec": "generated", "host-io": "hostIo", "pure-extractable": "pureExtractable", "stage0-seed": "stage0Seed", "ts-ast-tooling": "tsAst", "ui-jsx": "uiJsx" };

const isTestSourceRel = (rel: string): boolean =>
  ((rel.endsWith(".test.ts") || rel.endsWith(".test.tsx")) || rel.includes("/tests/")) || rel.includes("/e2e/");

const walkPackageSources = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    {
      return;
    }
  }
  for (const entry of (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
    {
      if ((((entry.name === "node_modules") || (entry.name === "dist")) || (entry.name === ".output")) || entry.name.startsWith(".")) {
        {
          continue;
        }
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          walkPackageSources(full, out);
        }
      } else if ((entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) && !(entry.name.endsWith(".d.ts"))) {
        {
          out.push(full);
        }
      }
    }
  }
};

const extractRuntimeImportSpecifiers = (rel: string, source: string): readonly string[] => {
  const sf = createSourceFile(rel, source, ScriptTarget.Latest, false, (rel.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS));
  const out = [] as string[];
  for (const stmt of sf.statements) {
    {
      if ((isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier)) && (stmt.importClause?.isTypeOnly !== true)) {
        {
          out.push(stmt.moduleSpecifier.text);
        }
      } else if (((isExportDeclaration(stmt) && (stmt.moduleSpecifier !== undefined)) && isStringLiteral(stmt.moduleSpecifier)) && !(stmt.isTypeOnly)) {
        {
          out.push(stmt.moduleSpecifier.text);
        }
      }
    }
  }
  return out;
};

export const classifySourceHostRole = (rel: string, source: string): HostBoundaryRole => {
  const isStage0Seed = STAGE0_SEED_FILES.has(rel);
  const isGeneratedSpec = source.startsWith("// Generated from specs/");
  const isExternalGen = rel.endsWith("routeTree.gen.ts");
  const isTsx = rel.endsWith(".tsx");
  if (((isStage0Seed || isGeneratedSpec) || isExternalGen) || isTsx) {
    {
      return classifyHostRoleFromSignals(isStage0Seed, isGeneratedSpec, isExternalGen, isTsx, false, false);
    }
  }
  const imports = extractRuntimeImportSpecifiers(rel, source);
  const importsTypescript = imports.includes("typescript");
  const hasHostImport = imports.some(((spec) => HOST_IMPORT_PREFIXES.some(((prefix) => (spec === prefix) || spec.startsWith(prefix)))));
  return classifyHostRoleFromSignals(false, false, false, false, importsTypescript, (hasHostImport || BROWSER_HOST_API_RE.test(source)));
};

const listPackageNonTestFiles = (repoRoot: string, pkgDir: string): readonly string[] => {
  const files = [] as string[];
  walkPackageSources(join(pkgDir, "src"), files);
  if (existsSync(pkgDir)) {
    {
      for (const entry of (readdirSync(pkgDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
        {
          if (((entry.isFile() && entry.name.endsWith(".ts")) && !(entry.name.endsWith(".d.ts"))) && !(CONFIG_ENTRY_FILES.has(entry.name))) {
            {
              files.push(join(pkgDir, entry.name));
            }
          }
        }
      }
    }
  }
  return files.filter(((abs) => !(isTestSourceRel((relative(repoRoot, abs)).replaceAll("\\", "/")))));
};

const countPackageRoles = (repoRoot: string, pkgDir: string, pkg: string): PackageBoundaryCounts => {
  const counts = { "externalGen": 0, "generated": 0, "hostIo": 0, "hostLoc": 0, "pureExtractable": 0, "stage0Seed": 0, "total": 0, "tsAst": 0, "uiJsx": 0 };
  for (const abs of listPackageNonTestFiles(repoRoot, pkgDir)) {
    {
      const rel = (relative(repoRoot, abs)).replaceAll("\\", "/");
      const source = readFileSync(abs, "utf8");
      const role = classifySourceHostRole(rel, source);
      counts.total = counts.total + 1;
      counts[ROLE_FIELD_MAP[role]] = counts[ROLE_FIELD_MAP[role]] + 1;
      if (isHostBoundaryRole(role)) {
        {
          counts.hostLoc = counts.hostLoc + (source.split("\n")).length;
        }
      }
    }
  }
  return { pkg, ...(counts) };
};

export const collectPackageBoundaryCounts = (repoRoot: string): readonly PackageBoundaryCounts[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    {
      return [];
    }
  }
  const pkgNames = (((readdirSync(packagesDir, { "withFileTypes": true })).filter(((e) => e.isDirectory() && existsSync(join(packagesDir, e.name, "package.json"))))).map(((e) => e.name))).sort();
  return pkgNames.map(((pkg) => countPackageRoles(repoRoot, join(packagesDir, pkg), pkg)));
};

const resolveRelativeImport = (repoRoot: string, fromRel: string, specifier: string): string | undefined => {
  if (!(specifier.startsWith("."))) {
    {
      return undefined;
    }
  }
  const stripped = specifier.endsWith(".js") ? specifier.slice(0, -3) : specifier;
  const base = resolve(dirname(join(repoRoot, fromRel)), stripped);
  const candidates = [base, `${base}.ts`, join(base, "index.ts")];
  const hit = candidates.find(((c) => existsSync(c)));
  return hit === undefined ? undefined : (relative(repoRoot, hit)).replaceAll("\\", "/");
};

const bootstrapLayerOf = (rel: string, specTargets: ReadonlySet<string>): string | undefined => {
  if (STAGE0_SEED_FILES.has(rel)) {
    {
      return "stage0-seed";
    }
  }
  if (rel === "packages/metrics/src/lion-compiler.ts") {
    {
      return "lion-compiler";
    }
  }
  if (rel === "packages/metrics/src/extract-ts.ts") {
    {
      return "extract-ts";
    }
  }
  if (rel === "packages/metrics/src/extract-batch.ts") {
    {
      return "extract-batch";
    }
  }
  if (rel === "packages/metrics/extract.ts") {
    {
      return "extract-cli";
    }
  }
  if (rel === "packages/metrics/src/spec-manifest.ts") {
    {
      return "spec-manifest";
    }
  }
  if ((rel === "packages/metrics/src/policy.ts") || rel.startsWith("packages/metrics/src/policy/")) {
    {
      return "policy";
    }
  }
  if (rel.startsWith("packages/core/src/")) {
    {
      return "core";
    }
  }
  if (specTargets.has(rel)) {
    {
      return "outer-spec-target";
    }
  }
  return undefined;
};

const reachesPolicyTransitively = (repoRoot: string, startRel: string): boolean => {
  const visited = new Set<string>([startRel]);
  const queue = [startRel];
  while (queue.length > 0) {
    {
      const cur = queue.shift();
      if (cur === undefined) {
        {
          continue;
        }
      }
      const abs = join(repoRoot, cur);
      if (!(existsSync(abs))) {
        {
          continue;
        }
      }
      const source = readFileSync(abs, "utf8");
      for (const spec of extractRuntimeImportSpecifiers(cur, source)) {
        {
          const targetRel = resolveRelativeImport(repoRoot, cur, spec);
          if ((targetRel === undefined) || visited.has(targetRel)) {
            {
              continue;
            }
          }
          if ((targetRel === "packages/metrics/src/policy.ts") || targetRel.startsWith("packages/metrics/src/policy/")) {
            {
              return true;
            }
          }
          visited.add(targetRel);
          queue.push(targetRel);
        }
      }
    }
  }
  return false;
};

const inspectBootstrapFile = (repoRoot: string, rel: string, specTargets: ReadonlySet<string>, edgeSet: Set<string>, edges: BootstrapEdge[]): Stage0SeedAudit | undefined => {
  const abs = join(repoRoot, rel);
  if (!(existsSync(abs))) {
    {
      return undefined;
    }
  }
  const source = readFileSync(abs, "utf8");
  const fromLayer = bootstrapLayerOf(rel, specTargets);
  let importsSpecTarget = false;
  for (const spec of extractRuntimeImportSpecifiers(rel, source)) {
    {
      const targetRel = resolveRelativeImport(repoRoot, rel, spec);
      if (targetRel === undefined) {
        {
          continue;
        }
      }
      if (specTargets.has(targetRel)) {
        {
          importsSpecTarget = true;
        }
      }
      const toLayer = bootstrapLayerOf(targetRel, specTargets);
      if (((fromLayer !== undefined) && (toLayer !== undefined)) && (fromLayer !== toLayer)) {
        {
          const key = `${fromLayer}->${toLayer}`;
          if (!(edgeSet.has(key))) {
            {
              edgeSet.add(key);
              edges.push({ "from": fromLayer, "to": toLayer });
            }
          }
        }
      }
    }
  }
  if (((fromLayer !== undefined) && (fromLayer !== "policy")) && reachesPolicyTransitively(repoRoot, rel)) {
    {
      const key = `${fromLayer}->policy`;
      if (!(edgeSet.has(key))) {
        {
          edgeSet.add(key);
          edges.push({ "from": fromLayer, "to": "policy" });
        }
      }
    }
  }
  return STAGE0_SEED_FILES.has(rel) ? { importsSpecTarget, "isGenerated": source.startsWith("// Generated from specs/"), "path": rel } : undefined;
};

export const auditBootstrapStratification = (repoRoot: string, specTargets: ReadonlySet<string>): {
  readonly edges: readonly BootstrapEdge[];
  readonly stage0Audits: readonly Stage0SeedAudit[];
} => {
  const inspectedFiles = [...(STAGE0_SEED_FILES), "packages/metrics/src/lion-compiler.ts", "packages/metrics/src/extract-ts.ts", "packages/metrics/src/extract-batch.ts", "packages/metrics/extract.ts", "packages/metrics/src/spec-manifest.ts"];
  const edgeSet = new Set<string>();
  const edges = [] as BootstrapEdge[];
  const stage0Audits = [] as Stage0SeedAudit[];
  for (const rel of inspectedFiles) {
    {
      const audit = inspectBootstrapFile(repoRoot, rel, specTargets, edgeSet, edges);
      if (audit !== undefined) {
        {
          stage0Audits.push(audit);
        }
      }
    }
  }
  return { edges, stage0Audits };
};

const q = (value: string): readonly ["quote", string] =>
  ["quote", value];

export const collectOuterHostBoundaryAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const manifestSync = syncSpecTargetManifest(repoRoot, true);
  const specTargets = new Set<string>(manifestSync.manifest.targets);
  for (const c of collectPackageBoundaryCounts(repoRoot)) {
    {
      const hostBoundaryCount = ((c.hostIo + c.tsAst) + c.uiJsx) + c.externalGen;
      atoms.push(["package_host_boundary", q(c.pkg), c.generated, c.pureExtractable, hostBoundaryCount, c.stage0Seed, c.total]);
      atoms.push(["package_host_loc", q(c.pkg), c.hostLoc]);
    }
  }
  const __d0 = auditBootstrapStratification(repoRoot, specTargets);
  const edges = __d0.edges;
  const stage0Audits = __d0.stage0Audits;
  for (const edge of edges) {
    {
      atoms.push(["bootstrap_edge", q(edge.from), q(edge.to)]);
    }
  }
  for (const audit of stage0Audits) {
    {
      atoms.push(["stage0_seed_status", q(audit.path), audit.isGenerated, audit.importsSpecTarget]);
    }
  }
  const driftSet = new Set(manifestSync.drift);
  const trackedManifestFiles = [SPEC_TARGETS_MANIFEST_FILE, ".gitattributes", "biome.jsonc"];
  for (const artifact of trackedManifestFiles) {
    {
      if (existsSync(join(repoRoot, artifact))) {
        {
          atoms.push(["spec_manifest_sync", q(artifact), !(driftSet.has(artifact))]);
        }
      }
    }
  }
  return atoms;
};

export const outerHostBoundaryExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => collectOuterHostBoundaryAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => {
  if (violation.kind === "outer-pure-ceiling-exceeded") {
    {
      return `extract pure zero-I/O modules in packages/${violation.subject} into specs/${violation.subject}/*.lion.json (${violation.detail})`;
    }
  }
  if (violation.kind === "outer-host-ceiling-exceeded") {
    {
      return `keep the host boundary thin in packages/${violation.subject} instead of adding handwritten host/UI modules (${violation.detail})`;
    }
  }
  if (violation.kind === "outer-generated-floor-violation") {
    {
      return `keep spec-extracted modules in packages/${violation.subject} at or above its ratcheted floor (${violation.detail})`;
    }
  }
  if (violation.kind === "outer-host-loc-ceiling-exceeded") {
    {
      return `split pure functional-core logic out of handwritten host files in packages/${violation.subject} into specs/${violation.subject}/*.lion.json (${violation.detail})`;
    }
  }
  if (violation.kind === "bootstrap-cycle-violation") {
    {
      return `break the circular runtime dependency across bootstrap layer "${violation.subject}" so Stage-0 -> lion-compiler -> extract-ts -> outer specs stays acyclic`;
    }
  }
  if (violation.kind === "extractor-policy-coupling") {
    {
      return `decouple extractor bootstrap layer "${violation.subject}" from policy.ts/policy/extensions.ts (${violation.detail}) so \`bun run extract\` can always regenerate missing spec targets`;
    }
  }
  if (violation.kind === "stage0-seed-self-dependency") {
    {
      return `keep Stage-0 seed ${violation.subject} handwritten and free of spec-generated runtime imports (${violation.detail})`;
    }
  }
  if (violation.kind === "spec-manifest-drift") {
    {
      return `run \`bun run extract\` to resynchronize ${violation.subject} from specs/**/*.lion.json (${violation.detail})`;
    }
  }
  if (violation.kind === "missing-package-boundary-config") {
    {
      return `declare package_pure_ceiling, package_host_ceiling, package_generated_floor, and package_host_loc_ceiling facts for packages/${violation.subject} in policy/invariants/outer-host-boundary.json (${violation.detail})`;
    }
  }
  return undefined;
}), "name": "outer-host-boundary" };
