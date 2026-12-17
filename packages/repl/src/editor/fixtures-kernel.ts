/**
 * Pure fixture depth and leaf-partitioning helpers for @lionlang/repl.
 */

/** Computes the bounded layer count (1..100) for a deep synthetic fixture of totalNodes >= 2. */
export const deepFixtureLayers = (totalNodes: number): number =>
  Math.min(100, (totalNodes - 1));

/** Computes the non-negative leaf count assigned to layer index for a deep synthetic fixture. */
export const deepFixtureLeafCount = (totalNodes: number, layer: number): number => {
  const layers = deepFixtureLayers(totalNodes);
  const extras = (totalNodes - 1) - layers;
  const perLayer = Math.floor((extras / layers));
  const rem = extras % layers;
  return perLayer + (layer < rem ? 1 : 0);
};
