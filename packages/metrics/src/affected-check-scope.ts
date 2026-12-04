// Generated from specs/metrics/affected-check-scope.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Scopes bun run affected --check mutations to changed or --only selected files while preserving full-corpus checks when unscoped.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export interface PackageScopeDeps {
  readonly changedSince: (ref: string) => readonly string[];
  readonly classifyLiveMerge: (mergeBase: string, mergeHead: string) => { readonly conflict: readonly string[]; readonly head: readonly string[] };
  readonly detectLiveMerge: () => { readonly mergeBase: string; readonly mergeHead: string } | undefined;
  readonly expandSpecTargets: (files: readonly string[]) => readonly string[];
  readonly mergeBaseMain: () => string;
}

const normalizeScopeEntry = (raw: string): string => {
  const trimmed = (raw.trim()).replace(/^\.\/+/, "");
  return trimmed;
};

/** Returns true iff a mutation target path matches any normalized scope entry (exact file path or directory prefix). */
export const matchesCheckScope = (targetFile: string, scopedFiles: readonly string[]): boolean => {
  const normTarget = normalizeScopeEntry(targetFile);
  for (const rawEntry of scopedFiles) {
    const entry = normalizeScopeEntry(rawEntry);
    if (entry.length === 0) {
      continue;
    }
    if ((normTarget === entry) || (entry.endsWith("/") && normTarget.startsWith(entry))) {
      return true;
    }
  }
  return false;
};

/** Filters listed mutations to those touching scopedFiles when provided; returns all mutations unchanged when scopedFiles is undefined. */
export const filterMutationsForCheckScope = <T extends { readonly file: string }>(mutations: readonly T[], scopedFiles: readonly string[] | undefined): readonly T[] => {
  if (scopedFiles === undefined) {
    return mutations;
  }
  return mutations.filter(((m) => matchesCheckScope(m.file, scopedFiles)));
};

/** Resolves the optional file scope for affected --check from --only or --changed. */
export const resolveCheckScopeFiles = (check: boolean, changed: boolean, only: string | undefined, getChanged: () => readonly string[]): readonly string[] | undefined => {
  if (!(check)) {
    return undefined;
  }
  if (only !== undefined) {
    return (only.split(",")).filter(((s) => (s.trim()).length > 0));
  }
  if (changed) {
    return getChanged();
  }
  return undefined;
};

/** Resolves --check scope from options and filters mutations accordingly. */
export const selectCheckMutations = <T extends { readonly file: string }>(options: { readonly changed: boolean; readonly check: boolean; readonly only?: string | undefined }, mutations: readonly T[], getChanged: () => readonly string[]): readonly T[] => {
  return filterMutationsForCheckScope(mutations, resolveCheckScopeFiles(options.check, options.changed, options.only, getChanged));
};

/** Returns the upper-middle median of a numeric array (0 for empty). */
export const medianNumber = (values: readonly number[]): number => {
  const sorted = (Array.from(values)).sort(((a, b) => a - b));
  return sorted[Math.floor((sorted.length / 2))] ?? 0;
};

/** Resolves changed files for --check --changed-packages; during an active 2-parent merge (MERGE_HEAD), scopes strictly to conflict U head so incoming MERGE_HEAD-only files do not pull untouched packages into scope. */
export const changedFilesForPackageScope = (against: string | undefined, deps: PackageScopeDeps): readonly string[] => {
  if (!(((against) === undefined))) {
    return deps.expandSpecTargets(deps.changedSince(against));
  }
  const liveMerge = deps.detectLiveMerge();
  if (!(((liveMerge) === undefined))) {
    {
      const sets = deps.classifyLiveMerge(liveMerge.mergeBase, liveMerge.mergeHead);
      const merged = [...(new Set([...(sets.conflict), ...(sets.head)]))];
      return deps.expandSpecTargets(merged);
    }
  }
  return deps.expandSpecTargets(deps.changedSince(deps.mergeBaseMain()));
};

/** Sums the seconds field across a list of timed test entries. */
export const sumSeconds = (items: readonly { readonly seconds: number }[]): number => {
  return items.reduce(((sum, item) => sum + item.seconds), 0);
};
