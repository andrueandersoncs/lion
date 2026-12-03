// Generated from specs/cli/tenants-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified multi-tenant actor hibernation, LRU eviction, and prefix-isolation predicates for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] tenants with in-flight requests are never hibernated (proved: true, proof/valid?: true)
 * - [prove] tenantPrefix always begins with tenant/ and preserves distinct IDs (proved: true, proof/valid?: true)
 * - [prove] needsLruEviction triggers iff activeCount >= maxActiveTenants for positive capacity (proved: true, proof/valid?: true)
 */

/** Formats the isolated ObjectStore prefix for a tenant ID. */
export const tenantPrefix = (tenantId: string): string =>
  `${"tenant/"}${tenantId}`;

/** Returns true iff a tenant has been idle for at least idleTimeoutMs with zero active in-flight requests. */
export const shouldHibernateTenant = (nowMs: number, lastActiveMs: number, idleTimeoutMs: number, inFlight: number): boolean =>
  (inFlight === 0) && (idleTimeoutMs > 0) && ((nowMs - lastActiveMs) >= idleTimeoutMs);

/** Returns true iff active tenant count has reached or exceeded maxActiveTenants. */
export const needsLruEviction = (activeCount: number, maxActiveTenants: number): boolean =>
  (maxActiveTenants > 0) && (activeCount >= maxActiveTenants);
