// Generated from specs/repl/editor-fixtures-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure fixture depth and leaf-partitioning kernel for @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] deepFixtureLayers stays in [1, 100] for all totalNodes >= 2 (proved: true, proof/valid?: true)
 * - [prove] deepFixtureLeafCount returns exact balanced leaf counts for 100, 1000, and 5000 nodes (proved: true, proof/valid?: true)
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
