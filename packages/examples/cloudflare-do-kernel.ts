// Generated from specs/examples/cloudflare-do-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Durable Object HTTP route dispatch, read/write mutability classification, and tenant prefix isolation kernel for @lionlang/examples.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] GET requests never dispatch to mutating Durable Object actions (proved: true, proof/valid?: true)
 * - [prove] all six documented Durable Object endpoints dispatch uniquely (proved: true, proof/valid?: true)
 * - [prove] only commit and compact are classified as mutating actions (proved: true, proof/valid?: true)
 * - [prove] doTenantStoragePrefix isolates distinct tenant IDs under tenant/ (proved: true, proof/valid?: true)
 */

/** Maps an HTTP (method, pathname) pair to its canonical Lion Durable Object action, or 'not_found'. */
export const classifyDoRoute = (method: string, pathname: string): "calm" | "commit" | "compact" | "eval" | "merkle" | "not_found" | "prolly_blocks" => {
  if ((method === "GET") && (pathname === "/merkle")) {
    return "merkle";
  }
  if ((method === "GET") && (pathname === "/calm")) {
    return "calm";
  }
  if ((method === "POST") && (pathname === "/prolly/blocks")) {
    return "prolly_blocks";
  }
  if ((method === "POST") && (pathname === "/compact")) {
    return "compact";
  }
  if ((method === "POST") && (pathname === "/eval")) {
    return "eval";
  }
  if ((method === "POST") && (pathname === "/commit")) {
    return "commit";
  }
  return "not_found";
};

/** Returns true iff a Durable Object route action writes or compacts durable storage. */
export const isMutatingDoAction = (action: string): boolean =>
  (action === "commit") || (action === "compact");

/** Formats the isolated Durable Object KV prefix for a tenant ID. */
export const doTenantStoragePrefix = (tenantId: string): string =>
  `${"tenant/"}${tenantId}`;
