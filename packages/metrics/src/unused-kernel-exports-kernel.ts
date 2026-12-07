// Generated from specs/metrics/unused-kernel-exports-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel classifying production TypeScript source paths, pass-through barrel paths, and monotonic unused verified-kernel export violations.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isExportUnreachableViolation fires exclusively when an export is neither reachable nor grandfathered (proved: true, proof/valid?: true)
 * - [prove] isProductionTsPath accepts production modules and rejects tests, specs, and declarations (proved: true, proof/valid?: true)
 * - [prove] isBarrelReexportPath matches barrel.ts and index.ts entrypoints only (proved: true, proof/valid?: true)
 */

/** Returns true iff relPath is a non-test, non-declaration TypeScript source path eligible as a production caller. */
export const isProductionTsPath = (relPath: string): boolean =>
  ((relPath).endsWith(".ts") || (relPath).endsWith(".tsx")) && !((relPath).endsWith(".d.ts")) && !((relPath).endsWith(".test.ts")) && !((relPath).endsWith(".test.tsx")) && !((relPath).endsWith(".spec.ts")) && !((relPath).includes("/tests/")) && !((relPath).includes("/__tests__/"));

/** Returns true iff relPath is a barrel or index re-export entrypoint whose bare pass-through export lines must not count as production calls. */
export const isBarrelReexportPath = (relPath: string): boolean =>
  (relPath).endsWith("/barrel.ts") || (relPath).endsWith("/index.ts");

/** Returns true iff a verified-kernel export is unreachable from production callers and not in the shrink-only legacy baseline. */
export const isExportUnreachableViolation = (reachable: boolean, grandfathered: boolean): boolean =>
  !(reachable) && !(grandfathered);
