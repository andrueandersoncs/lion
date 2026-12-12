// Generated from specs/metrics/component-boundaries-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for component-level file_exposed surface enforcement, shrink-only set-inclusion component cycle baselining, gravity-well fan-in thresholds (>= 3), and Clauset-Newman-Moore split-cluster modularity criteria (Q >= 0.30).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isGravityWell agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isSetInclusionSubset agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] qualifiesForSplitCluster agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] cnmModularityDelta agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isGravityWell never flags any exposed facade regardless of external caller fan-in (proved: true, proof/valid?: true)
 * - [prove] isGravityWell never flags a file with external fan-in below threshold (proved: true, proof/valid?: true)
 * - [prove] isSurfaceViolation enforces closed exposes surfaces strictly on cross-component reach-ins (proved: true, proof/valid?: true)
 * - [prove] isUnbaselinedCycleMember fails closed on any unbaselined cyclic component and permits non-cyclic or baselined components (proved: true, proof/valid?: true)
 * - [prove] isStaleCycleBaselineMember flags stale baseline entries iff inBaseline and not inCycle and is mutually exclusive with isUnbaselinedCycleMember (proved: true, proof/valid?: true)
 * - [prove] qualifiesForSplitCluster rejects any component below file count 12, modularity Q 0.30, or 2 clusters (proved: true, proof/valid?: true)
 * - [prove] isSetInclusionSubset rejects every key-swap widening with addedOutside >= 1 even when cardinality shrinks (proved: true, proof/valid?: true)
 */

/** Minimum distinct external caller components required to flag an unexposed file as an advisory gravity well. */
export const GRAVITY_WELL_FAN_IN: number = 3;

/** Minimum file count within a single component before Clauset-Newman-Moore split-cluster modularity analysis runs. */
export const SPLIT_MIN_FILES: number = 12;

/** Minimum greedy Newman-Girvan modularity Q required to propose an advisory split-cluster partition. */
export const SPLIT_MIN_MODULARITY: number = 0.3;

/** Minimum number of files in a community for it to count as a qualifying split cluster. */
export const SPLIT_MIN_CLUSTER: number = 3;

/** Returns true iff a non-exposed file has external caller component fan-in at least threshold. */
export const isGravityWell = (externalCallerCount: number, isExposed: boolean, threshold: number): boolean =>
  !(isExposed) && (externalCallerCount >= threshold);

/** Returns true iff a cross-component import targets an unexposed file inside a component that declares a public file_exposed surface. */
export const isSurfaceViolation = (sameComponent: boolean, componentHasExposes: boolean, targetIsExposed: boolean): boolean =>
  !(sameComponent) && (componentHasExposes && !(targetIsExposed));

/** Returns true iff a component participates in an intra-package SCC cycle and is not in the frozen shrink-only cycle baseline. */
export const isUnbaselinedCycleMember = (inCycle: boolean, inBaseline: boolean): boolean =>
  inCycle && !(inBaseline);

/** Returns true iff a component listed in comp_cycle_baseline is no longer participating in any intra-package SCC cycle, requiring the baseline to shrink. */
export const isStaleCycleBaselineMember = (inCycle: boolean, inBaseline: boolean): boolean =>
  inBaseline && !(inCycle);

/** Returns true iff a component meets all Clauset-Newman-Moore advisory split-cluster thresholds (files >= 12, Q >= 0.30, and >= 2 clusters of size >= 3). */
export const qualifiesForSplitCluster = (fileCount: number, modularityQ: number, qualifyingClusters: number): boolean =>
  (fileCount >= SPLIT_MIN_FILES) && ((modularityQ >= SPLIT_MIN_MODULARITY) && (qualifyingClusters >= 2));

/** Returns true iff a new cycle-baseline set satisfies strict set inclusion (zero keys added outside the prior frozen baseline). */
export const isSetInclusionSubset = (baselineSize: number, retainedCount: number, addedOutsideCount: number): boolean =>
  (baselineSize >= 0) && ((retainedCount >= 0) && ((retainedCount <= baselineSize) && (addedOutsideCount === 0)));

/** Computes the Clauset-Newman-Moore modularity delta 2 * (eij - ai * aj) for merging two connected communities. */
export const cnmModularityDelta = (eij: number, ai: number, aj: number): number =>
  2 * (eij - (ai * aj));
