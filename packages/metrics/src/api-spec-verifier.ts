/**
 * Declarative versioned public API lifecycle verifier validating api_spec/v1/ metadata, module symbol lifecycles and monotone transitions, and live @lionlang/core + @lionlang/cli exports.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  isApiLifecycleState,
  isApiLifecycleTransitionValid,
  isValidMaxMsBudget,
  MAX_CONFIRMATION_RUNS,
  MIN_CONFIRMATION_RUNS,
} from "./paired-bench-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface ApiBwcPolicySpec {
  readonly default_initial_pair_runs: number;
  readonly fixture_cadence: string;
  readonly max_confirmation_runs: number;
  readonly max_fixtures_per_minor: number;
  readonly min_confirmation_runs: number;
}

export interface ApiSpecMetadata {
  readonly api_version: string;
  readonly bwc_policy: ApiBwcPolicySpec;
  readonly current_release: string;
  readonly known_versions: readonly string[];
  readonly lifecycle_states: readonly string[];
  readonly modules: readonly string[];
  readonly package: string;
  readonly schema_version: string;
}

export interface ApiSymbolSpec {
  readonly deprecated_in?: string;
  readonly kind: "function" | "class" | "constant" | "cli-flag";
  readonly lifecycle: string;
  readonly name: string;
  readonly notes: string;
  readonly removed_in?: string;
  readonly since: string;
  readonly subpath: string;
}

export interface ApiModuleSpec {
  readonly description: string;
  readonly module: string;
  readonly package: string;
  readonly symbols: readonly ApiSymbolSpec[];
}

export interface ApiSpecVerifyOptions {
  readonly checkLiveExports?: boolean;
  readonly repoRoot?: string;
  readonly specDir?: string;
}

export interface ApiSpecVerificationReport {
  readonly checkedModules: number;
  readonly checkedSymbols: number;
  readonly currentRelease: string;
  readonly errors: readonly string[];
  readonly ok: boolean;
}

export const DEFAULT_API_SPEC_DIR: string = join(REPOSITORY, "api_spec", "v1");

const parseSemverParts = (
  version: string
): readonly [number, number, number] | undefined => {
  const parts = version.split(".");
  if (parts.length !== 3) {
    return undefined;
  }
  const maj = Number(parts[0]);
  const min = Number(parts[1]);
  const pat = Number(parts[2]);
  if (
    !(
      Number.isInteger(maj) &&
      Number.isInteger(min) &&
      Number.isInteger(pat)
    ) ||
    maj < 0 ||
    min < 0 ||
    pat < 0
  ) {
    return undefined;
  }
  return [maj, min, pat] as const;
};

/** Compares two x.y.z semver strings, returning negative if a < b, 0 if equal, positive if a > b. */
export const compareSemver = (a: string, b: string): number => {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (pa === undefined || pb === undefined) {
    return a.localeCompare(b);
  }
  if (pa[0] !== pb[0]) {
    return pa[0] - pb[0];
  }
  if (pa[1] !== pb[1]) {
    return pa[1] - pb[1];
  }
  return pa[2] - pb[2];
};

/** Validates one declarative API symbol's lifecycle state, version ordering, and optional transition from a previous lifecycle state. */
export const validateSymbolLifecycle = (
  sym: ApiSymbolSpec,
  knownVersions: ReadonlySet<string>,
  previousLifecycle: string | undefined
): readonly string[] => {
  const errors = [] as string[];
  if (!isApiLifecycleState(sym.lifecycle)) {
    errors.push(
      `Symbol ${sym.name} has invalid lifecycle state ${sym.lifecycle}`
    );
  }
  if (!knownVersions.has(sym.since)) {
    errors.push(
      `Symbol ${sym.name} declares unknown since version ${sym.since}`
    );
  }
  const depIn = sym.deprecated_in;
  if (
    depIn !== undefined &&
    (!knownVersions.has(depIn) || compareSemver(depIn, sym.since) < 0)
  ) {
    errors.push(`Symbol ${sym.name} has invalid deprecated_in ${depIn}`);
  }
  const remIn = sym.removed_in;
  if (
    remIn !== undefined &&
    (!knownVersions.has(remIn) || compareSemver(remIn, sym.since) < 0)
  ) {
    errors.push(`Symbol ${sym.name} has invalid removed_in ${remIn}`);
  }
  if (
    previousLifecycle !== undefined &&
    !isApiLifecycleTransitionValid(previousLifecycle, sym.lifecycle)
  ) {
    errors.push(
      `Symbol ${sym.name} has forbidden lifecycle transition ${previousLifecycle} -> ${sym.lifecycle}`
    );
  }
  return errors;
};

const validateMetadata = (meta: ApiSpecMetadata): readonly string[] => {
  const errors = [] as string[];
  if (!meta.known_versions.includes(meta.current_release)) {
    errors.push("current_release must appear in known_versions");
  }
  for (let i = 1; i < meta.known_versions.length; i += 1) {
    if (
      compareSemver(
        meta.known_versions[i] ?? "",
        meta.known_versions[i - 1] ?? ""
      ) <= 0
    ) {
      errors.push("known_versions must be strictly increasing semver");
    }
  }
  const pol = meta.bwc_policy;
  if (
    pol.min_confirmation_runs !== MIN_CONFIRMATION_RUNS ||
    pol.max_confirmation_runs !== MAX_CONFIRMATION_RUNS ||
    !isValidMaxMsBudget(pol.default_initial_pair_runs)
  ) {
    errors.push(
      "bwc_policy confirmation run bounds disagree with paired-bench-kernel"
    );
  }
  return errors;
};

const verifyCoreExportLive = async (
  sym: ApiSymbolSpec,
  coreExports: Readonly<Record<string, unknown>>,
  repoRoot: string
): Promise<string | undefined> => {
  if (sym.lifecycle === "removed") {
    return undefined;
  }
  if (coreExports[sym.subpath] === undefined) {
    return `Missing @lionlang/core package export subpath ${sym.subpath} for ${sym.name}`;
  }
  const relTs = sym.subpath === "." ? "index" : sym.subpath.replace("./", "");
  const flatPath = join(repoRoot, "packages", "core", "src", `${relTs}.ts`);
  const barrelPath = join(
    repoRoot,
    "packages",
    "core",
    "src",
    relTs,
    "index.ts"
  );
  const srcPath = existsSync(flatPath) ? flatPath : barrelPath;
  try {
    const text = await readFile(srcPath, "utf8");
    const declRe = new RegExp(
      `\\bexport\\s+(?:(?:const|class|function|let)\\s+|\\{[^}]*\\b)${sym.name}\\b`
    );
    if (!declRe.test(text)) {
      return `Symbol ${sym.name} not exported by ${sym.subpath}`;
    }
    return undefined;
  } catch (err) {
    return `Failed reading ${sym.subpath}: ${err instanceof Error ? err.message : String(err)}`;
  }
};

const verifyCliExportLive = async (
  sym: ApiSymbolSpec,
  repoRoot: string
): Promise<string | undefined> => {
  if (sym.lifecycle === "removed") {
    return undefined;
  }
  const relPath = sym.subpath.replace("./", "");
  const fullPath = join(repoRoot, "packages", "cli", relPath);
  try {
    const text = await readFile(fullPath, "utf8");
    if (sym.kind === "cli-flag") {
      return text.includes(`"${sym.name}"`)
        ? undefined
        : `CLI flag --${sym.name} missing in ${sym.subpath}`;
    }
    return text.includes(`export const ${sym.name}`)
      ? undefined
      : `CLI export ${sym.name} missing in ${sym.subpath}`;
  } catch (err) {
    return `Failed reading CLI source ${sym.subpath}: ${err instanceof Error ? err.message : String(err)}`;
  }
};

/** Loads and validates api_spec/v1/ metadata, module specs, lifecycle invariants, and live package exports. */
export const verifyApiSpec = async (
  options: ApiSpecVerifyOptions | undefined
): Promise<ApiSpecVerificationReport> => {
  const opts = options ?? {};
  const repoRoot = resolve(opts.repoRoot ?? REPOSITORY);
  const specDir = resolve(opts.specDir ?? DEFAULT_API_SPEC_DIR);
  const checkLive = opts.checkLiveExports ?? true;
  const metaRaw = await readFile(join(specDir, "metadata.json"), "utf8");
  const meta = JSON.parse(metaRaw) as ApiSpecMetadata;
  const errors = [...validateMetadata(meta)] as string[];
  const knownVersions = new Set(meta.known_versions);
  const corePkgRaw = await readFile(
    join(repoRoot, "packages", "core", "package.json"),
    "utf8"
  );
  const corePkg = JSON.parse(corePkgRaw) as {
    readonly exports?: Record<string, unknown>;
    readonly version?: string;
  };
  const coreExports = corePkg.exports ?? {};
  if (checkLive && corePkg.version !== meta.current_release) {
    errors.push(
      `api_spec current_release (${meta.current_release}) does not match @lionlang/core package.json version (${corePkg.version})`
    );
  }
  let checkedSymbols = 0;
  for (const modName of meta.modules) {
    const modRaw = await readFile(
      join(specDir, "modules", `${modName}.json`),
      "utf8"
    );
    const modSpec = JSON.parse(modRaw) as ApiModuleSpec;
    for (const sym of modSpec.symbols) {
      checkedSymbols += 1;
      const lcErrs = validateSymbolLifecycle(sym, knownVersions, undefined);
      for (const e of lcErrs) {
        errors.push(e);
      }
      if (checkLive) {
        const liveErr =
          modSpec.package === "@lionlang/core"
            ? await verifyCoreExportLive(sym, coreExports, repoRoot)
            : await verifyCliExportLive(sym, repoRoot);
        if (liveErr !== undefined) {
          errors.push(liveErr);
        }
      }
    }
  }
  return {
    checkedModules: meta.modules.length,
    checkedSymbols,
    currentRelease: meta.current_release,
    errors,
    ok: errors.length === 0,
  };
};

/** Formats a concise human-readable summary of a declarative API lifecycle verification run. */
export const formatApiSpecReport = (
  report: ApiSpecVerificationReport
): string => {
  const lines = [] as string[];
  lines.push(
    `API Spec v1 (release ${report.currentRelease}): ${report.ok ? "PASS" : "FAIL"} (${report.checkedModules} modules, ${report.checkedSymbols} symbols)`
  );
  for (const err of report.errors) {
    lines.push(`  - ${err}`);
  }
  return lines.join("\n");
};
