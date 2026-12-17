/**
 * Verified Durable Object HTTP route dispatch, read/write mutability
 * classification, and tenant prefix isolation kernel for `@lionlang/examples`.
 */

export type DoRouteAction =
  | "calm"
  | "commit"
  | "compact"
  | "diff"
  | "eval"
  | "merkle"
  | "not_found";

/** Maps an HTTP `(method, pathname)` pair to its canonical Lion Durable Object action, or `"not_found"`. */
export const classifyDoRoute = (
  method: string,
  pathname: string
): DoRouteAction => {
  if (method === "GET" && pathname === "/merkle") {
    return "merkle";
  }
  if (method === "GET" && pathname === "/calm") {
    return "calm";
  }
  if (method === "GET" && pathname === "/diff") {
    return "diff";
  }
  if (method === "POST" && pathname === "/compact") {
    return "compact";
  }
  if (method === "POST" && pathname === "/eval") {
    return "eval";
  }
  if (method === "POST" && pathname === "/commit") {
    return "commit";
  }
  return "not_found";
};

/** Returns true iff a Durable Object route action writes or compacts durable storage. */
export const isMutatingDoAction = (action: DoRouteAction): boolean =>
  action === "commit" || action === "compact";

/** Formats the isolated Durable Object KV prefix for a tenant ID. */
export const doTenantStoragePrefix = (tenantId: string): string =>
  `tenant/${tenantId}`;
