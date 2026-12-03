// Generated from specs/metrics/merge-file-sets.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zero-dependency 3-way merge file partition helper shared by extract-batch.ts and affected.ts without coupling extraction bootstrap to policy/extensions.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export interface MergeFileSets {
  readonly conflict: readonly string[];
  readonly head: readonly string[];
  readonly other: readonly string[];
}

export interface ClassifyMergeFilesInput {
  readonly headToWt: readonly string[];
  readonly mergeBaseToHead: readonly string[];
  readonly mergeBaseToMergeHead: readonly string[];
  readonly mergeHeadToWt: readonly string[];
  readonly untracked?: readonly string[];
}

/** Classifies files in a live 2-parent merge commit into conflict (differs from both HEAD and MERGE_HEAD, plus untracked), head, and other. */
export const classifyMergeFiles = (input: ClassifyMergeFilesInput): MergeFileSets => {
  const mergeHeadChanged = new Set(input.mergeHeadToWt);
  const conflict = new Set((input.untracked ?? []));
  for (const file of input.headToWt) {
    if (mergeHeadChanged.has(file)) {
      conflict.add(file);
    }
  }
  return { "conflict": (Array.from(conflict)).sort(), "head": (Array.from(new Set(input.mergeBaseToHead))).sort(), "other": (Array.from(new Set(input.mergeBaseToMergeHead))).sort() };
};
