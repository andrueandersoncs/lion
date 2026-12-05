// Generated from specs/rex/loopback-http-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified loopback HTTP admission guard shared across all local Lion HTTP servers (ops-server, lion serve, rex bridge, built REPL): exact Host pinning (421), W3C Sec-Fetch-Site & Origin validation (403), opt-in exact non-wildcard CORS, bearer-token admission (401), cookie parsing, and bounded server timeouts/body limits.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] DNS rebinding (hostOk = false) always rejects with reject_host_421 (HTTP 421) regardless of token or CORS (proved: true, proof/valid?: true)
 * - [prove] W3C Sec-Fetch-Site cross-site without explicit CORS allowlist always rejects with reject_cross_site_403 (HTTP 403) (proved: true, proof/valid?: true)
 * - [prove] Foreign or cross-port Origin without explicit CORS allowlist always rejects with reject_origin_403 (HTTP 403) (proved: true, proof/valid?: true)
 * - [prove] Missing or invalid bearer token when requireAuth=true always rejects with reject_auth_401 (HTTP 401) (proved: true, proof/valid?: true)
 * - [prove] isExactLoopbackHostHeader pins exact loopback host and port and rejects rebinding or wrong ports (proved: true, proof/valid?: true)
 * - [prove] isSameLoopbackOrigin pins exact origin and rejects cross-port localhost origins (proved: true, proof/valid?: true)
 * - [prove] isAllowedCorsOrigin rejects wildcard '*' and matches only explicit allowlisted origins (proved: true, proof/valid?: true)
 */

export type LoopbackAdmissionVerdict = "admit" | "reject_host_421" | "reject_cross_site_403" | "reject_origin_403" | "reject_auth_401";

export const LOOPBACK_HTTP_HEADERS_TIMEOUT_MS: number = 5000;

export const LOOPBACK_HTTP_REQUEST_TIMEOUT_MS: number = 10_000;

export const LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS: number = 5000;

export const LOOPBACK_HTTP_MAX_CONNECTIONS: number = 64;

export const LOOPBACK_HTTP_MAX_BODY_BYTES: number = 262_144;

/** Returns true iff the HTTP Host header exactly matches 127.0.0.1:<port>, localhost:<port>, or [::1]:<port> (or portless on port 80), blocking DNS rebinding. */
export const isExactLoopbackHostHeader = (hostHeader: string, port: number): boolean => {
  const norm = ((hostHeader).trim()).toLowerCase();
  const pStr = String(port);
  return (norm === `${"127.0.0.1:"}${pStr}`) || (norm === `${"localhost:"}${pStr}`) || (norm === `${"[::1]:"}${pStr}`) || ((port === 80) && ((norm === "127.0.0.1") || (norm === "localhost") || (norm === "[::1]")));
};

/** Returns true iff an HTTP Origin header matches exact http://127.0.0.1:<port>, http://localhost:<port>, or http://[::1]:<port>, rejecting cross-port localhost and foreign origins. */
export const isSameLoopbackOrigin = (originHeader: string, port: number): boolean => {
  const norm = ((originHeader).trim()).toLowerCase();
  const pStr = String(port);
  return (norm === `${"http://127.0.0.1:"}${pStr}`) || (norm === `${"http://localhost:"}${pStr}`) || (norm === `${"http://[::1]:"}${pStr}`) || ((port === 80) && ((norm === "http://127.0.0.1") || (norm === "http://localhost") || (norm === "http://[::1]")));
};

/** Returns true iff an Origin header matches an explicit non-wildcard entry in allowedOrigins; wildcard '*' is always rejected. */
export const isAllowedCorsOrigin = (originHeader: string, allowedOrigins: readonly string[]): boolean => {
  const norm = ((originHeader).trim()).toLowerCase();
  if (((norm).length === 0) || (norm === "*")) {
    return false;
  }
  return ((allowedOrigins).filter(((cand) => {
  const cNorm = ((cand).trim()).toLowerCase();
  return (cNorm !== "*") && (cNorm === norm);
}))).length > 0;
};

/** Returns true iff a W3C Sec-Fetch-Site header indicates a cross-site browser request. */
export const isCrossSiteFetchMetadata = (secFetchSite: string): boolean =>
  ((secFetchSite).trim()).toLowerCase() === "cross-site";

/** Evaluates the 4-predicate loopback HTTP admission policy (exact Host -> Sec-Fetch-Site -> exact Origin/CORS -> bearer token), failing closed on every browser attacker class. */
export const classifyLoopbackHttpAdmission = (hostOk: boolean, crossSite: boolean, hasOrigin: boolean, originSame: boolean, originAllowedCors: boolean, requireAuth: boolean, tokenOk: boolean): LoopbackAdmissionVerdict => {
  if (!(hostOk)) {
    return "reject_host_421";
  }
  if (crossSite && !(originAllowedCors)) {
    return "reject_cross_site_403";
  }
  if (hasOrigin && !(originSame) && !(originAllowedCors)) {
    return "reject_origin_403";
  }
  if (requireAuth && !(tokenOk)) {
    return "reject_auth_401";
  }
  return "admit";
};

/** Maps a LoopbackAdmissionVerdict to its canonical HTTP status code (421, 403, 401, or 200). */
export const loopbackAdmissionStatusCode = (verdict: LoopbackAdmissionVerdict): number => {
  if (verdict === "reject_host_421") {
    return 421;
  }
  if ((verdict === "reject_cross_site_403") || (verdict === "reject_origin_403")) {
    return 403;
  }
  if (verdict === "reject_auth_401") {
    return 401;
  }
  return 200;
};

/** Extracts an exact named cookie value from an HTTP Cookie header without regex backtracking. */
export const parseCookieValue = (cookieHeader: string, cookieName: string): string => {
  const prefix = `${(cookieName).trim()}${"="}`;
  const pLen = (prefix).length;
  const matches = (((cookieHeader).split(";")).map(((part) => (part).trim()))).filter(((part) => (part).startsWith(prefix)));
  if ((matches).length > 0) {
    return (((matches).slice(0, 1)).map(((hit) => (hit).slice(pLen, (hit).length)))).join("");
  }
  return "";
};
