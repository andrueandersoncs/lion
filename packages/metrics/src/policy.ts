// Generated from specs/metrics/policy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declarative repository architecture and release policy gate evaluated in Lion. Extracts structural facts from the monorepo (workspace packages, package dependencies, `@lionlang/core` source files and imports, package.json exports, CLI version constants, and stdlib arity specs), loads `policy/repo-invariants.json` into a Lion `LogicDatabase`, derives `policy_violation(kind, subject, detail)`, and runs `why` + `proof/valid?` on every violation for verifiable provenance.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { createProofEnvelope, type SigningKeyPair } from "@lionlang/core/logic/envelope";
import { buildAttestationCertEntry, createAndVerifyAttestationBundle, type SignedAttestationBundle, writeAndCheckAttestationBundle, type WrittenAttestationFiles } from "./proof-envelope-attestation.ts";
import { Effect } from "effect";
import { parseJsonWithTrailingCommas as parseJsonWithTrailingCommasImpl } from "./affected-root-scope.ts";
import { GENERATED_ARTIFACTS_MANIFEST_FILE, readGeneratedArtifactsManifest } from "./generated-paths.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";
import { SEMANTIC_MERGE_RULES } from "./merge-driver.ts";
import { POLICY_EXTENSIONS } from "./policy-extensions.ts";
import { getDefaultRepoScanContext, parseGitattributesEntries } from "./repo-scan-context.ts";
import { findReachIsolationViolations, type ReachIsolationViolation, type ReachMapLike } from "./reach-health.ts";
import { isFrictionGateVerified as isGateVerified } from "./repo-helpers.ts";
import { REPOSITORY } from "./sources.ts";
import { factsToLionAtoms, q } from "./policy-atoms.ts";
import { collectCliVersionSources, collectCoreSourceData, collectDocsCoverageData, collectGitattributeMergeData, collectGuaranteeData, collectLockfileSyncData, collectMutationCatalog, collectRawTestTimeouts, collectRawWallClockAssertions, collectReadMessages, collectScopeOwnerOverlaps, collectSpecVerificationData, collectWorkspacePackageData, collectWorkspaceRuntimeImports, extractTakesKeys, readJsonFile } from "./policy-collectors.ts";

export { factsToLionAtoms } from "./policy-atoms.ts";
export { collectWorkspaceRuntimeImports, extractModuleImports, extractReleaseGuidesFromModel, extractStdlibEntriesFromModel, findAffectedScopeOverlaps, findRawTestTimeouts, findRawWallClockAssertions, parseDocGuarantees, parseGitattributesMerges } from "./policy-collectors.ts";

export interface WorkspacePackageFact {
  readonly dir: string;
  readonly isPublic: boolean;
  readonly name: string;
  readonly version: string;
}

export interface SourceFileFact {
  readonly isTest: boolean;
  readonly layer: string;
  readonly path: string;
  readonly pkg: string;
}

export interface FileImportFact {
  readonly path: string;
  readonly target: string;
  readonly targetLayer: string;
}

export interface VersionSourceFact {
  readonly pkg: string;
  readonly source: string;
  readonly version: string;
}

export interface HardestFunctionFact {
  readonly cyclomatic: number;
  readonly fn: string;
  readonly path: string;
}

export interface SpecModuleFact {
  readonly fnCount: number;
  readonly path: string;
  readonly runtimeOnlyCount: number;
  readonly theoremCount: number;
  readonly tier: string;
  readonly universalTheoremCount: number;
  readonly verifiableCount: number;
}

export interface SpecTheoremFact {
  readonly grounded: boolean;
  readonly name: string;
  readonly path: string;
  readonly universal: boolean;
}

export interface SpecTotalsFact {
  readonly groundedTheorems: number;
  readonly universalTheorems: number;
  readonly verifiableFns: number;
  readonly verifiedKernels: number;
}

export interface GuaranteeLimitFact {
  readonly name: string;
  readonly value: number;
}

export interface GuaranteeErrorFact {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;
}

export interface MutationCatalogFact {
  readonly autoRecoverable?: number;
  readonly stale: number;
  readonly total: number;
}

export interface WorkspaceDepRangeFact {
  readonly dir: string;
  readonly pkg: string;
  readonly range: string;
  readonly section: string;
}

export interface FrictionLessonFact {
  readonly category: string;
  readonly gateRef: string;
  readonly id: string;
  readonly source: string;
  readonly status: string;
  readonly surface: string;
}

export interface FrictionSurfaceCountFact {
  readonly count: number;
  readonly surface: string;
}

export interface ArtifactDriverFact {
  readonly driver: string;
  readonly pattern: string;
}

export interface RuntimeImportFact {
  readonly from: string;
  readonly to: string;
}

export interface WorkspaceTestConfigFact {
  readonly dir: string;
  readonly hasTests: boolean;
  readonly hasVitestConfig: boolean;
  readonly pkg: string;
  readonly testScript: string;
}

export interface TurboBuildTaskFact {
  readonly excludesTests: boolean;
  readonly task: string;
}

export interface SemanticUnionPatternFact {
  readonly id: string;
  readonly pattern: string;
}

export interface GitattributeMergeFact {
  readonly driver: string;
  readonly pattern: string;
}

export interface ManifestDuplicateKeyFact {
  readonly file: string;
  readonly key: string;
}

export interface RawTestTimeoutFact {
  readonly file: string;
  readonly line: number;
  readonly ms: number;
}

export interface GitattributesMergeDriverFact {
  readonly driver: string;
  readonly pattern: string;
}

export interface ScopeOwnerOverlapFact {
  readonly check: string;
  readonly foreignPath: string;
  readonly scope: string;
}

export interface RawWallClockAssertionFact {
  readonly detail: string;
  readonly path: string;
}

export interface RepoFacts {
  readonly arityEntries: readonly string[];
  readonly cliSubcommands?: readonly string[];
  readonly codeGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly codeGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly coreExports: readonly string[];
  readonly coreHardestFunctions?: readonly HardestFunctionFact[];
  readonly coreMessages?: readonly string[];
  readonly coreModules: readonly string[];
  readonly docCliMentions?: readonly string[];
  readonly docGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly docGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly docReleaseGuides?: readonly (readonly [string, string])[];
  readonly docStdlibEntries?: readonly string[];
  readonly duplicateFrictionLessons?: readonly string[];
  readonly extraAtoms?: readonly unknown[];
  readonly fileImports: readonly FileImportFact[];
  readonly frictionLessons?: readonly FrictionLessonFact[];
  readonly frictionSurfaceCounts?: readonly FrictionSurfaceCountFact[];
  readonly gitattributeMerges?: readonly GitattributeMergeFact[];
  readonly gitattributesDrivers?: readonly ArtifactDriverFact[];
  readonly gitattributesMergeDrivers?: readonly GitattributesMergeDriverFact[];
  readonly httpRoutes?: readonly string[];
  readonly legacyFrictionCount?: number;
  readonly lockfileWorkspaceDeps?: readonly WorkspaceDepRangeFact[];
  readonly manifestArtifacts?: readonly ArtifactDriverFact[];
  readonly manifestDuplicateKeys?: readonly ManifestDuplicateKeyFact[];
  readonly mcpTools?: readonly string[];
  readonly mutationCatalog?: MutationCatalogFact;
  readonly rawTestTimeouts?: readonly RawTestTimeoutFact[];
  readonly rawWallClockAssertions?: readonly RawWallClockAssertionFact[];
  readonly reachIsolationViolations?: readonly ReachIsolationViolation[];
  readonly readMessages?: readonly string[];
  readonly runtimeImports?: readonly RuntimeImportFact[];
  readonly scopeOwnerOverlaps?: readonly ScopeOwnerOverlapFact[];
  readonly semanticMergeTargets?: readonly string[];
  readonly semanticUnionPatterns?: readonly SemanticUnionPatternFact[];
  readonly sourceFiles: readonly SourceFileFact[];
  readonly specModules?: readonly SpecModuleFact[];
  readonly specTheorems?: readonly SpecTheoremFact[];
  readonly specTotals?: SpecTotalsFact;
  readonly stdlibFns: readonly string[];
  readonly turboBuildTasks?: readonly TurboBuildTaskFact[];
  readonly turboDuplicateKeys?: readonly string[];
  readonly verifiedGates?: readonly string[];
  readonly versionSources: readonly VersionSourceFact[];
  readonly workspaceDeclaredDeps?: readonly WorkspaceDepRangeFact[];
  readonly workspaceDeps: readonly (readonly [string, string])[];
  readonly workspacePkgs: readonly WorkspacePackageFact[];
  readonly workspaceTestConfigs?: readonly WorkspaceTestConfigFact[];
}

export interface PolicyViolation {
  readonly detail: string;
  readonly kind: string;
  readonly proofValid: boolean;
  readonly subject: string;
  readonly why: unknown;
}

export interface PolicyExtension {
  readonly collectAtoms: (
    repoRoot: string,
    workspacePkgs: readonly WorkspacePackageFact[]
  ) => readonly unknown[];
  readonly formatHint?: (
    violation: Pick<PolicyViolation, "detail" | "kind" | "subject">
  ) => string | undefined;
  readonly name: string;
}

export interface PolicyReport {
  readonly factCount: number;
  readonly ok: boolean;
  readonly violations: readonly PolicyViolation[];
}

export interface PolicyDiffReport {
  readonly current: PolicyReport;
  readonly newViolations: readonly PolicyViolation[];
  readonly resolvedViolations: readonly PolicyViolation[];
}

export interface ModuleImport {
  readonly isTypeOnly: boolean;
  readonly specifier: string;
}

export interface PolicyThresholds {
  readonly complexityCeiling: number;
  readonly mutationStaleCeiling: number;
  readonly specCoverageFloor: {
    readonly universalTheorems: number;
    readonly verifiableFns: number;
    readonly verifiedKernels: number;
  };
}

interface JsonScanCursor {
  i: number;
  readonly text: string;
}

export const parseJsonWithTrailingCommas = parseJsonWithTrailingCommasImpl;

let cachedDefaultPolicyHints: ReadonlyMap<string, string> | undefined;

const REQUIRED_BUILD_TEST_EXCLUSIONS = ["$TURBO_DEFAULT$", "!src/**/*.test.ts", "!src/**/*.test.tsx", "!src/**/tests/**"] as const;

const WHITESPACE_RE = /\s/;

const skipJsonWs = (cursor: JsonScanCursor): void => {
  while ((cursor.i < cursor.text.length) && WHITESPACE_RE.test((cursor.text[cursor.i] ?? ""))) {
    cursor.i = cursor.i + 1;
  }
};

const readJsonString = (cursor: JsonScanCursor): string | undefined => {
  if (cursor.text[cursor.i] !== "\"") {
    return undefined;
  }
  const start = cursor.i;
  cursor.i = cursor.i + 1;
  while (cursor.i < cursor.text.length) {
    const ch = cursor.text[cursor.i];
    cursor.i = cursor.i + 1;
    if (ch === "\\") {
      cursor.i = cursor.i + 1;
      continue;
    }
    if (ch === "\"") {
      try {
        return JSON.parse(cursor.text.slice(start, cursor.i)) as string;
      } catch (_err) {
        return undefined;
      }
    }
  }
  return undefined;
};

const scanJsonObject = (cursor: JsonScanCursor, duplicates: Set<string>): void => {
  cursor.i = cursor.i + 1;
  const seen = new Set<string>();
  while (cursor.i < cursor.text.length) {
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === "}") {
      cursor.i = cursor.i + 1;
      return;
    }
    const key = readJsonString(cursor);
    if (key === undefined) {
      cursor.i = cursor.i + 1;
      return;
    }
    if (seen.has(key)) {
      duplicates.add(key);
    } else {
      seen.add(key);
    }
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === ":") {
      cursor.i = cursor.i + 1;
    }
    scanJsonValue(cursor, duplicates);
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === ",") {
      cursor.i = cursor.i + 1;
    }
  }
};

const scanJsonArray = (cursor: JsonScanCursor, duplicates: Set<string>): void => {
  cursor.i = cursor.i + 1;
  while (cursor.i < cursor.text.length) {
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === "]") {
      cursor.i = cursor.i + 1;
      return;
    }
    scanJsonValue(cursor, duplicates);
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === ",") {
      cursor.i = cursor.i + 1;
    }
  }
};

const scanJsonValue = (cursor: JsonScanCursor, duplicates: Set<string>): void => {
  skipJsonWs(cursor);
  const ch = cursor.text[cursor.i];
  if (ch === "{") {
    scanJsonObject(cursor, duplicates);
    return;
  }
  if (ch === "[") {
    scanJsonArray(cursor, duplicates);
    return;
  }
  if (ch === "\"") {
    readJsonString(cursor);
    return;
  }
  while (cursor.i < cursor.text.length) {
    const next = cursor.text[cursor.i] ?? "";
    if ((((next === ",") || (next === "}")) || (next === "]")) || WHITESPACE_RE.test(next)) {
      return;
    }
    cursor.i = cursor.i + 1;
  }
};

export const findDuplicateJsonKeys = (text: string): readonly string[] => {
  const duplicates = new Set<string>();
  scanJsonValue({ "i": 0, text }, duplicates);
  return ([...(duplicates)]).sort();
};

const turboTaskExcludesTests = (task: unknown): boolean => {
  if ((((typeof task) !== "object") || (task === null)) || Array.isArray(task)) {
    return false;
  }
  const inputs = ((task as Record<string, unknown>)).inputs;
  if (!(Array.isArray(inputs))) {
    return false;
  }
  return REQUIRED_BUILD_TEST_EXCLUSIONS.every(((item) => inputs.includes(item)));
};

const collectTurboConfigData = (repoRoot: string) => {
  const turboPath = join(repoRoot, "turbo.json");
  if (!(existsSync(turboPath))) {
    return { "turboBuildTasks": ([] as TurboBuildTaskFact[]), "turboDuplicateKeys": ([] as readonly string[]) };
  }
  const raw = readFileSync(turboPath, "utf8");
  const turboDuplicateKeys = findDuplicateJsonKeys(raw);
  const parsed = JSON.parse(raw) as {
    readonly tasks?: Readonly<Record<string, unknown>>;
  };
  const turboBuildTasks = [] as TurboBuildTaskFact[];
  for (const __item5 of Object.entries((parsed.tasks ?? {  }))) {
    const task = __item5[0];
    const config = __item5[1];
    if ((task === "build") || task.endsWith("#build")) {
      turboBuildTasks.push({ "excludesTests": turboTaskExcludesTests(config), task });
    }
  }
  return { turboBuildTasks, turboDuplicateKeys };
};

export const collectManifestDuplicateKeys = (repoRoot: string): readonly ManifestDuplicateKeyFact[] => {
  const relPaths = [] as string[];
  if (existsSync(join(repoRoot, "package.json"))) {
    relPaths.push("package.json");
  }
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    const entries = (readdirSync(packagesDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)));
    for (const entry of entries) {
      const rel = `packages/${entry.name}/package.json`;
      if (entry.isDirectory() && existsSync(join(repoRoot, rel))) {
        relPaths.push(rel);
      }
    }
  }
  const out = [] as ManifestDuplicateKeyFact[];
  for (const file of relPaths) {
    const dups = findDuplicateJsonKeys(readFileSync(join(repoRoot, file), "utf8"));
    for (const key of dups) {
      out.push({ file, key });
    }
  }
  return out;
};

export const collectPolicyProgramFiles = (repoRoot: string): readonly string[] => {
  const files = [] as string[];
  const legacyPath = join(repoRoot, "policy/repo-invariants.json");
  if (existsSync(legacyPath)) {
    files.push(legacyPath);
  }
  const dirPath = join(repoRoot, "policy/invariants");
  if (existsSync(dirPath)) {
    const entries = (((readdirSync(dirPath, { "withFileTypes": true })).filter(((entry) => entry.isFile() && entry.name.endsWith(".json")))).map(((entry) => entry.name))).sort();
    for (const name of entries) {
      files.push(join(dirPath, name));
    }
  }
  return files;
};

export const mergePolicyPrograms = (programs: readonly unknown[]): unknown[] => {
  const forms = [] as unknown[];
  for (const program of programs) {
    if (Array.isArray(program) && (program[0] === "begin")) {
      forms.push(...(program.slice(1)));
    }
  }
  return ["begin", ...(forms)];
};

const collectPolicyViolationKinds = (repoRoot: string): Set<string> => {
  const kinds = new Set<string>();
  const merged = loadPolicyProgram(repoRoot);
  if (!(Array.isArray(merged))) {
    return kinds;
  }
  for (const stmt of merged.slice(1)) {
    if ((((Array.isArray(stmt) && (stmt[0] === "rule")) && Array.isArray(stmt[1])) && (stmt[1][0] === "policy_violation")) && ((typeof stmt[1][1]) === "string")) {
      kinds.add(stmt[1][1]);
    }
  }
  return kinds;
};

const collectHistoryProbeIds = (repoRoot: string): Set<string> => {
  const ids = new Set<string>();
  const dir = join(repoRoot, "history/research/probes");
  if (!(existsSync(dir))) {
    return ids;
  }
  for (const name of readdirSync(dir)) {
    if (!(name.endsWith(".json"))) {
      continue;
    }
    const entries = readJsonFile<unknown>(join(dir, name));
    if (!(Array.isArray(entries))) {
      continue;
    }
    for (const entry of entries) {
      if (((typeof entry) !== "object") || (entry === null)) {
        continue;
      }
      const rec = entry as Record<string, unknown>;
      if ((typeof rec.case) === "string") {
        ids.add(rec.case);
      }
      if ((typeof rec.feature) === "string") {
        ids.add(rec.feature);
      }
    }
  }
  return ids;
};

const parseFrictionLessonAtom = (atom: unknown): FrictionLessonFact | undefined => {
  if ((!(Array.isArray(atom)) || (atom[0] !== "friction_lesson")) || (atom.length < 7)) {
    return undefined;
  }
  const __d3 = atom;
  const id = __d3[1];
  const source = __d3[2];
  const category = __d3[3];
  const status = __d3[4];
  const surface = __d3[5];
  const gateRef = __d3[6];
  if (((((((typeof id) === "string") && ((typeof source) === "string")) && ((typeof category) === "string")) && ((typeof status) === "string")) && ((typeof surface) === "string")) && ((typeof gateRef) === "string")) {
    return { category, gateRef, id, source, status, surface };
  }
  return undefined;
};

const readFrictionLessons = (program: unknown): FrictionLessonFact[] => {
  if (!(Array.isArray(program))) {
    return [];
  }
  const lessons = [] as FrictionLessonFact[];
  for (const stmt of program.slice(1)) {
    if (!(Array.isArray(stmt)) || (stmt[0] !== "fact")) {
      continue;
    }
    for (const atom of stmt.slice(1)) {
      const parsed = parseFrictionLessonAtom(atom);
      if (parsed !== undefined) {
        lessons.push(parsed);
      }
    }
  }
  return lessons;
};

export const collectFrictionLedgerFiles = (repoRoot: string): readonly string[] => {
  const files = [] as string[];
  const legacyPath = join(repoRoot, "policy/friction.json");
  if (existsSync(legacyPath)) {
    files.push(legacyPath);
  }
  const dirPath = join(repoRoot, "policy/friction");
  if (existsSync(dirPath)) {
    const entries = (((readdirSync(dirPath, { "withFileTypes": true })).filter(((entry) => entry.isFile() && entry.name.endsWith(".json")))).map(((entry) => entry.name))).sort();
    for (const name of entries) {
      files.push(join(dirPath, name));
    }
  }
  return files;
};

export const mergeFrictionLessonSources = (sources: readonly (readonly FrictionLessonFact[])[]): {
  readonly duplicates: readonly string[];
  readonly lessons: readonly FrictionLessonFact[];
} => {
  const byId = new Map<string, FrictionLessonFact>();
  const duplicateSet = new Set<string>();
  for (const source of sources) {
    for (const lesson of source) {
      if (byId.has(lesson.id)) {
        duplicateSet.add(lesson.id);
      } else {
        byId.set(lesson.id, lesson);
      }
    }
  }
  const lessons = ([...(byId.values())]).sort(((a, b) => a.id.localeCompare(b.id)));
  const duplicates = ([...(duplicateSet)]).sort();
  return { duplicates, lessons };
};

export const parseGitattributesDrivers = (text: string): readonly ArtifactDriverFact[] => {
  const drivers = new Map<string, string>();
  for (const entry of parseGitattributesEntries(text)) {
    (drivers).set(entry.pattern, entry.driver);
  }
  return (([...(drivers.entries())]).sort(((a, b) => a[0].localeCompare(b[0])))).map(((e) => ({ "driver": e[1], "pattern": e[0] })));
};

export const countFrictionSurfaces = (lessons: readonly Pick<FrictionLessonFact, "status" | "surface">[]): readonly FrictionSurfaceCountFact[] => {
  const counts = new Map<string, number>();
  for (const lesson of lessons) {
    if (lesson.status !== "open") {
      continue;
    }
    counts.set(lesson.surface, ((counts.get(lesson.surface) ?? 0) + 1));
  }
  return (([...(counts.entries())]).sort(((__p0, __p1) => {
  const a = __p0[0];
  const b = __p1[0];
  return a.localeCompare(b);
}))).map(((__p0) => {
  const surface = __p0[0];
  const count = __p0[1];
  return { count, surface };
}));
};

const collectArtifactDriverData = (repoRoot: string): {
  readonly gitattributesDrivers: readonly ArtifactDriverFact[];
  readonly manifestArtifacts: readonly ArtifactDriverFact[];
} => {
  const manifestPath = join(repoRoot, GENERATED_ARTIFACTS_MANIFEST_FILE);
  const manifestArtifacts = existsSync(manifestPath) ? ((readGeneratedArtifactsManifest(repoRoot)).gitattributes).map(((__p0) => {
  const driver = __p0.driver;
  const pattern = __p0.pattern;
  return { driver, pattern };
})) : [];
  const gitattributesPath = join(repoRoot, ".gitattributes");
  const gitattributesDrivers = existsSync(gitattributesPath) ? parseGitattributesDrivers(readFileSync(gitattributesPath, "utf8")) : [];
  return { gitattributesDrivers, manifestArtifacts };
};

const collectFrictionLedgerData = (repoRoot: string) => {
  const ledgerFiles = collectFrictionLedgerFiles(repoRoot);
  if (ledgerFiles.length === 0) {
    return { "duplicateFrictionLessons": [], "frictionLessons": [], "frictionSurfaceCounts": [], "legacyFrictionCount": 0, "verifiedGates": [] };
  }
  const legacyPath = join(repoRoot, "policy/friction.json");
  let legacyFrictionCount = 0;
  const sources = ledgerFiles.map(((filePath) => {
  const parsed = readFrictionLessons(readJsonFile<unknown>(filePath));
  if (filePath === legacyPath) {
    legacyFrictionCount = parsed.length;
  }
  return parsed;
}));
  const __d4 = mergeFrictionLessonSources(sources);
  const duplicates = __d4.duplicates;
  const lessons = __d4.lessons;
  const policyKinds = collectPolicyViolationKinds(repoRoot);
  const probeIds = collectHistoryProbeIds(repoRoot);
  const verifiedSet = new Set<string>();
  for (const lesson of lessons) {
    if (isGateVerified(lesson.gateRef, repoRoot, policyKinds, probeIds)) {
      verifiedSet.add(lesson.gateRef);
    }
  }
  return { "duplicateFrictionLessons": duplicates, "frictionLessons": lessons, "frictionSurfaceCounts": countFrictionSurfaces(lessons), legacyFrictionCount, "verifiedGates": ([...(verifiedSet)]).sort() };
};

const hasTestFilesUnder = (dir: string): boolean => {
  if (!(existsSync(dir))) {
    return false;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (hasTestFilesUnder(full)) {
        return true;
      }
    } else if (entry.isFile() && (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx"))) {
      return true;
    }
  }
  return false;
};

export const collectWorkspaceTestConfigs = (repoRoot: string, workspacePkgs: readonly WorkspacePackageFact[]): WorkspaceTestConfigFact[] =>
  workspacePkgs.map(((pkg) => {
  const pkgDir = join(repoRoot, pkg.dir);
  const manifestPath = join(pkgDir, "package.json");
  const manifest = existsSync(manifestPath) ? readJsonFile<{ scripts?: Record<string, string> }>(manifestPath) : {  };
  return { "dir": pkg.dir, "hasTests": hasTestFilesUnder(join(pkgDir, "src")), "hasVitestConfig": existsSync(join(pkgDir, "vitest.config.ts")), "pkg": pkg.name, "testScript": (manifest.scripts?.test ?? "") };
}));

const readReachMapForPolicy = (repoRoot: string): ReachMapLike | undefined => {
  const localPath = join(repoRoot, "out/reach/map.json");
  if (!(existsSync(localPath))) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(localPath, "utf8")) as ReachMapLike;
  } catch (_err) {
    return undefined;
  }
};

const collectGitattributesMergeDrivers = (repoRoot: string): GitattributesMergeDriverFact[] =>
  [...((getDefaultRepoScanContext(repoRoot)).parseGitattributes())];

export const collectRepoFacts = (repoRoot: string, lion: Lion): RepoFacts => {
  const pkgData = collectWorkspacePackageData(repoRoot);
  const srcData = collectCoreSourceData(repoRoot);
  const docsData = collectDocsCoverageData(repoRoot);
  const specData = collectSpecVerificationData(repoRoot);
  const guaranteeData = collectGuaranteeData(repoRoot);
  const mutationCatalog = collectMutationCatalog(repoRoot);
  const lockData = collectLockfileSyncData(repoRoot);
  const frictionData = collectFrictionLedgerData(repoRoot);
  const artifactData = collectArtifactDriverData(repoRoot);
  const rawReachMap = readReachMapForPolicy(repoRoot);
  const reachIsolationViolations = rawReachMap === undefined ? [] : findReachIsolationViolations(rawReachMap);
  const workspaceTestConfigs = collectWorkspaceTestConfigs(repoRoot, pkgData.workspacePkgs);
  const turboData = collectTurboConfigData(repoRoot);
  const mergeAttrData = collectGitattributeMergeData(repoRoot);
  const manifestDuplicateKeys = collectManifestDuplicateKeys(repoRoot);
  const rawTestTimeouts = collectRawTestTimeouts(repoRoot);
  const gitattributesMergeDrivers = collectGitattributesMergeDrivers(repoRoot);
  const semanticMergeTargets = SEMANTIC_MERGE_RULES.flatMap(((rule) => rule.gitattributesPatterns));
  const scopeOwnerOverlaps = collectScopeOwnerOverlaps(repoRoot);
  const rawWallClockAssertions = collectRawWallClockAssertions(repoRoot);
  const extraAtoms = POLICY_EXTENSIONS.flatMap(((ext) => ext.collectAtoms(repoRoot, pkgData.workspacePkgs)));
  const stdlibFns = (Object.keys(lion.stdlib)).filter(((key) => (typeof lion.stdlib[key]) === "function"));
  return { "arityEntries": extractTakesKeys(repoRoot), "cliSubcommands": docsData.cliSubcommands, "codeGuaranteeErrors": guaranteeData.codeGuaranteeErrors, "codeGuaranteeLimits": guaranteeData.codeGuaranteeLimits, "coreExports": pkgData.coreExports, "coreHardestFunctions": srcData.coreHardestFunctions, "coreMessages": srcData.coreMessages, "coreModules": srcData.coreModules, "docCliMentions": docsData.docCliMentions, "docGuaranteeErrors": guaranteeData.docGuaranteeErrors, "docGuaranteeLimits": guaranteeData.docGuaranteeLimits, "docReleaseGuides": docsData.docReleaseGuides, "docStdlibEntries": docsData.docStdlibEntries, "duplicateFrictionLessons": frictionData.duplicateFrictionLessons, extraAtoms, "fileImports": srcData.fileImports, "frictionLessons": frictionData.frictionLessons, "frictionSurfaceCounts": frictionData.frictionSurfaceCounts, "gitattributeMerges": mergeAttrData.gitattributeMerges, "gitattributesDrivers": artifactData.gitattributesDrivers, gitattributesMergeDrivers, "httpRoutes": docsData.httpRoutes, "legacyFrictionCount": frictionData.legacyFrictionCount, "lockfileWorkspaceDeps": lockData.lockfileWorkspaceDeps, "manifestArtifacts": artifactData.manifestArtifacts, manifestDuplicateKeys, "mcpTools": docsData.mcpTools, ...((mutationCatalog === undefined ? {  } : { mutationCatalog })), rawTestTimeouts, rawWallClockAssertions, reachIsolationViolations, "readMessages": collectReadMessages(repoRoot), "runtimeImports": collectWorkspaceRuntimeImports(repoRoot), scopeOwnerOverlaps, semanticMergeTargets, "semanticUnionPatterns": mergeAttrData.semanticUnionPatterns, "sourceFiles": srcData.sourceFiles, "specModules": specData.specModules, "specTheorems": specData.specTheorems, ...((specData.specTotals === undefined ? {  } : { "specTotals": specData.specTotals })), stdlibFns, "turboBuildTasks": turboData.turboBuildTasks, "turboDuplicateKeys": turboData.turboDuplicateKeys, "verifiedGates": frictionData.verifiedGates, "versionSources": [...(pkgData.versionSources), ...(collectCliVersionSources(repoRoot))], "workspaceDeclaredDeps": lockData.workspaceDeclaredDeps, "workspaceDeps": pkgData.workspaceDeps, "workspacePkgs": pkgData.workspacePkgs, workspaceTestConfigs };
};

export const loadPolicyProgram = (repoRoot: string): unknown =>
  mergePolicyPrograms((collectPolicyProgramFiles(repoRoot)).map(((filePath) => readJsonFile<unknown>(filePath))));

const policyErrorReport = (factCount: number, kind: string, subject: string, detail: string): PolicyReport =>
  ({ factCount, "ok": false, "violations": [{ detail, kind, "proofValid": false, subject, "why": null }] });

const explainViolationRow = (lion: Lion, db: unknown, row: Record<string, unknown>): Effect.Effect<PolicyViolation> =>
  Effect.gen(function* () {
  const kind = String((row.kind ?? ""));
  const subject = String((row.subject ?? ""));
  const detail = String((row.detail ?? ""));
  const whyGoal = ["policy_violation", q(kind), q(subject), q(detail)];
  const whyOutcome = yield* evaluate(lion, ["why", whyGoal], { "database": db });
  const validOutcome = whyOutcome.ok ? (yield* evaluate(lion, ["proof/valid?", ["why", whyGoal]], { "database": db })) : { "error": "why failed", "ok": (false as const) };
  return { detail, kind, "proofValid": (validOutcome.ok && (validOutcome.value === true)), subject, "why": (whyOutcome.ok ? whyOutcome.value : null) };
});

export const evaluateRepoPolicy = (lion: Lion, policyProgram: unknown, facts: RepoFacts): Effect.Effect<PolicyReport> =>
  Effect.gen(function* () {
  const db = newDatabase(lion);
  const loadOutcome = yield* evaluate(lion, policyProgram, { "database": db });
  if (!(loadOutcome.ok)) {
    return policyErrorReport(0, "policy-load-error", "policy/repo-invariants.json", loadOutcome.error);
  }
  const declaredKinds = extractPolicyViolationKinds(policyProgram);
  const atoms = [...(factsToLionAtoms(facts)), ...(declaredKinds.map(((kind) => ["policy_violation_kind", q(kind)])))];
  if (atoms.length > 0) {
    const factOutcome = yield* evaluate(lion, ["fact", ...(atoms)], { "database": db });
    if (!(factOutcome.ok)) {
      return policyErrorReport(atoms.length, "policy-fact-error", "facts", factOutcome.error);
    }
  }
  const queried = yield* evaluate(lion, ["query", ["policy_violation", "?kind", "?subject", "?detail"]], { "database": db });
  if (!((queried.ok && Array.isArray(queried.value)))) {
    return policyErrorReport(atoms.length, "policy-query-error", "policy_violation", (queried.ok ? "unexpected query output" : queried.error));
  }
  const rows = queried.value as readonly Record<string, unknown>[];
  const violations = yield* Effect.forEach(rows, ((row) => explainViolationRow(lion, db, row)));
  violations.sort(((a, b) => (`${a.kind}:${a.subject}:${a.detail}`).localeCompare(`${b.kind}:${b.subject}:${b.detail}`)));
  return { "factCount": atoms.length, "ok": (violations.length === 0), violations };
});

export const diffRepoPolicy = (lion: Lion, policyProgram: unknown, baseline: RepoFacts, candidate: RepoFacts): Effect.Effect<PolicyDiffReport> =>
  Effect.gen(function* () {
  const db = newDatabase(lion);
  yield* evaluate(lion, policyProgram, { "database": db });
  yield* evaluate(lion, ["relation", "baseline_violation", ["kind", "subject", "detail"]], { "database": db });
  const declaredKindAtoms = (extractPolicyViolationKinds(policyProgram)).map(((kind) => ["policy_violation_kind", q(kind)]));
  const baseAtoms = [...(factsToLionAtoms(baseline)), ...(declaredKindAtoms)];
  if (baseAtoms.length > 0) {
    yield* evaluate(lion, ["fact", ...(baseAtoms)], { "database": db });
  }
  const baseQueried = yield* evaluate(lion, ["query", ["policy_violation", "?kind", "?subject", "?detail"]], { "database": db });
  if (baseQueried.ok && Array.isArray(baseQueried.value)) {
    const baseViolAtoms = ((baseQueried.value as Record<string, unknown>[])).map(((row) => ["baseline_violation", q(String((row.kind ?? ""))), q(String((row.subject ?? ""))), q(String((row.detail ?? "")))]));
    if (baseViolAtoms.length > 0) {
      yield* evaluate(lion, ["fact", ...(baseViolAtoms)], { "database": db });
    }
  }
  const candAtoms = [...(factsToLionAtoms(candidate)), ...(declaredKindAtoms)];
  const changes = [] as unknown[];
  for (const atom of baseAtoms) {
    changes.push(["retract", atom]);
  }
  if (candAtoms.length > 0) {
    changes.push(["fact", ...(candAtoms)]);
  }
  const newOutcome = yield* evaluate(lion, ["assuming", ...(changes), ["find", { "detail": "?detail", "kind": "?kind", "subject": "?subject" }, ["and", ["policy_violation", "?kind", "?subject", "?detail"], ["not", ["baseline_violation", "?kind", "?subject", "?detail"]]]]], { "database": db });
  const resolvedOutcome = yield* evaluate(lion, ["assuming", ...(changes), ["find", { "detail": "?detail", "kind": "?kind", "subject": "?subject" }, ["and", ["baseline_violation", "?kind", "?subject", "?detail"], ["not", ["policy_violation", "?kind", "?subject", "?detail"]]]]], { "database": db });
  const current = yield* evaluateRepoPolicy(lion, policyProgram, candidate);
  const toViolation = (row: Record<string, unknown>) => ({ "detail": String((row.detail ?? "")), "kind": String((row.kind ?? "")), "proofValid": true, "subject": String((row.subject ?? "")), "why": null });
  const newViolations = newOutcome.ok && Array.isArray(newOutcome.value) ? ((newOutcome.value as Record<string, unknown>[])).map(toViolation) : [];
  const resolvedViolations = resolvedOutcome.ok && Array.isArray(resolvedOutcome.value) ? ((resolvedOutcome.value as Record<string, unknown>[])).map(toViolation) : [];
  return { current, newViolations, resolvedViolations };
});

export const readPolicyThresholds = (policyProgram: unknown): PolicyThresholds => {
  const factRows = ((((Array.isArray(policyProgram) ? policyProgram : [])).filter(((form) => Array.isArray(form) && (form[0] === "fact")))).flatMap(((form) => form.slice(1)))).filter(((row) => Array.isArray(row)));
  const findRow = (name: string) => factRows.find(((row) => row[0] === name));
  const complexityRow = findRow("complexity_ceiling");
  const floorRow = findRow("spec_coverage_floor");
  const staleRow = findRow("mutation_stale_ceiling");
  return { "complexityCeiling": ((typeof ((complexityRow ?? ([] as readonly unknown[])))[1]) === "number" ? ((complexityRow ?? ([] as readonly unknown[])))[1] : 0), "mutationStaleCeiling": ((typeof ((staleRow ?? ([] as readonly unknown[])))[1]) === "number" ? ((staleRow ?? ([] as readonly unknown[])))[1] : 0), "specCoverageFloor": { "universalTheorems": ((typeof ((floorRow ?? ([] as readonly unknown[])))[3]) === "number" ? ((floorRow ?? ([] as readonly unknown[])))[3] : 0), "verifiableFns": ((typeof ((floorRow ?? ([] as readonly unknown[])))[2]) === "number" ? ((floorRow ?? ([] as readonly unknown[])))[2] : 0), "verifiedKernels": ((typeof ((floorRow ?? ([] as readonly unknown[])))[1]) === "number" ? ((floorRow ?? ([] as readonly unknown[])))[1] : 0) } };
};

export const extractPolicyViolationKinds = (policyProgram: unknown): string[] => {
  const kinds = new Set<string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    if ((((Array.isArray(form) && (form[0] === "rule")) && Array.isArray(form[1])) && (form[1][0] === "policy_violation")) && ((typeof form[1][1]) === "string")) {
      kinds.add(form[1][1]);
    }
  }
  return ([...(kinds)]).sort();
};

export const extractPolicyHints = (policyProgram: unknown): ReadonlyMap<string, string> => {
  const hints = new Map<string, string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    if (!(Array.isArray(form)) || (form[0] !== "fact")) {
      continue;
    }
    for (const row of form.slice(1)) {
      if (((Array.isArray(row) && (row[0] === "policy_hint")) && ((typeof row[1]) === "string")) && ((typeof row[2]) === "string")) {
        hints.set(row[1], row[2]);
      }
    }
  }
  return hints;
};

const getDefaultPolicyHints = (): ReadonlyMap<string, string> => {
  if (cachedDefaultPolicyHints === undefined) {
    cachedDefaultPolicyHints = extractPolicyHints(loadPolicyProgram(REPOSITORY));
  }
  return cachedDefaultPolicyHints;
};

export const formatPolicyHint = (violation: Pick<PolicyViolation, "detail" | "kind" | "subject">, hints: ReadonlyMap<string, string> = getDefaultPolicyHints()): string | undefined => {
  const template = hints.get(violation.kind);
  if (template !== undefined) {
    return ((template.replaceAll("{subject_json}", JSON.stringify(violation.subject))).replaceAll("{subject}", violation.subject)).replaceAll("{detail}", violation.detail);
  }
  for (const ext of POLICY_EXTENSIONS) {
    const extHint = ext.formatHint === undefined ? undefined : ext.formatHint(violation);
    if (extHint !== undefined) {
      return extHint;
    }
  }
  return undefined;
};

/** Creates and verifies a signed Ed25519 ProofEnvelope and lion check-certificate release certificate over a PolicyReport using ephemeral or env signing keys. */
export const createPolicyProofEnvelope = (report: PolicyReport, options: { readonly issuer?: string; readonly keyPair?: SigningKeyPair; readonly writeDir?: string } = {  }): Effect.Effect<{ readonly bundle: SignedAttestationBundle; readonly written?: WrittenAttestationFiles }, unknown> => {
  return Effect.gen(function* () {
  const db = new LogicDatabase();
  const summary = { "factCount": report.factCount, "ok": report.ok, "violationCount": report.violations.length };
  const entry = yield* buildAttestationCertEntry("policy-invariants", summary, (report.ok ? "proven" : "failed"));
  const previewEnvelope = yield* createProofEnvelope({ "database": db, "issuer": (options.issuer ?? "lion-policy"), "query": ["policy_violation"], "result": summary });
  const bundle = yield* createAndVerifyAttestationBundle({ "artifactPayload": summary, "database": db, "entries": [entry], "issuer": options.issuer ?? "lion-policy", ...(options.keyPair !== undefined ? { "keyPair": options.keyPair } : {}), "kind": "policy", "meta": { "previewHash": previewEnvelope.payloadHash }, "query": ["policy_violation"], "result": summary });
  if (options.writeDir !== undefined) {
    return { bundle, "written": writeAndCheckAttestationBundle(options.writeDir, "policy-attestation", bundle) };
  }
  return { bundle };
});
};
