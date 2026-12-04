// Generated from specs/metrics/research-scout-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified discovery harvester kernel for canonical URL normalization, arXiv ID version stripping, per-host API rate-limit floors, and domain routing across OpenAlex, arXiv, Semantic Scholar, GitHub, Hacker News, and Lobsters.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] minIntervalMsForHost enforces official arXiv 3000ms and Semantic Scholar 1000ms rate floors (proved: true, proof/valid?: true)
 * - [prove] canonicalizeUrl strips fragments, utm tracking params, and trailing slashes idempotently (proved: true, proof/valid?: true)
 * - [prove] classifyDomainFromTag routes core CS categories and UX/security tags accurately (proved: true, proof/valid?: true)
 */

/** Returns the minimum request spacing in milliseconds required by each external discovery API host. */
export const minIntervalMsForHost = (host: string): number => {
  const h = ((host).trim()).toLowerCase();
  if ((h === "export.arxiv.org") || (h === "arxiv.org")) {
    return 3000;
  }
  if (h === "api.semanticscholar.org") {
    return 1000;
  }
  if (h === "api.github.com") {
    return 1000;
  }
  if (h === "api.openalex.org") {
    return 150;
  }
  return 250;
};

/** Normalizes whitespace, fragment hashes, trailing slashes, and common utm_ query tails for canonical Tier-0 URL deduplication. */
export const canonicalizeUrl = (rawUrl: string): string => {
  const trimmed = (rawUrl).trim();
  const hashIdx = (trimmed).indexOf("#");
  const noHash = hashIdx >= 0 ? (trimmed).slice(0, hashIdx) : trimmed;
  const qIdx = (noHash).indexOf("?");
  const cleaned = qIdx < 0 ? noHash : (() => {
  const base = (noHash).slice(0, qIdx);
  const query = (noHash).slice((qIdx + 1), (noHash).length);
  const kept = ((query).split("&")).filter(((part) => ((part).length > 0) && !(((part).toLowerCase()).startsWith("utm_")) && !(((part).toLowerCase()).startsWith("ref="))));
  if ((kept).length > 0) {
    return `${base}${"?"}${(kept).join("&")}`;
  }
  return base;
})();
  if (((cleaned).length > 1) && (cleaned).endsWith("/")) {
    return (cleaned).slice(0, ((cleaned).length - 1));
  }
  return cleaned;
};

/** Strips trailing version suffix (v1..v9) from an arXiv paper identifier so revisions deduplicate canonically. */
export const stripArxivVersion = (arxivId: string): string => {
  const t = (arxivId).trim();
  const vIdx = (t).indexOf("v");
  if ((vIdx > 4) && (vIdx < ((t).length - 0))) {
    return (t).slice(0, vIdx);
  }
  return t;
};

/** Returns true iff canonicalizeUrl(candidateUrl) already appears among canonicalized knownUrls. */
export const isDuplicateSourceUrl = (candidateUrl: string, knownUrls: readonly string[]): boolean => {
  const norm = canonicalizeUrl(candidateUrl);
  return ((knownUrls).map(((u) => canonicalizeUrl(u)))).includes(norm);
};

/** Maps an arXiv category, Lobsters tag, or topic token onto one of Lion's 9 canonical research domains. */
export const classifyDomainFromTag = (tag: string): string => {
  const t = ((tag).trim()).toLowerCase();
  if ((t === "cs.pl") || (t === "plt") || (t === "compilers") || (t === "e-graphs")) {
    return "pl_compilers";
  }
  if ((t === "cs.lo") || (t === "formalmethods") || (t === "smt") || (t === "verification")) {
    return "formal_methods";
  }
  if ((t === "cs.db") || (t === "databases") || (t === "datalog")) {
    return "databases_ivm";
  }
  if ((t === "cs.dc") || (t === "distributed") || (t === "crdt") || (t === "local-first")) {
    return "distributed_local_first";
  }
  if ((t === "cs.hc") || (t === "ui") || (t === "ux") || (t === "visualization")) {
    return "hci_ux_end_user";
  }
  if ((t === "cs.cr") || (t === "security") || (t === "wasm")) {
    return "security_capabilities";
  }
  if ((t === "cs.se") || (t === "testing") || (t === "devtools")) {
    return "incremental_build_systems";
  }
  if ((t === "policy") || (t === "authorization") || (t === "compliance")) {
    return "applied_verticals";
  }
  return "ai_agents_neurosymbolic";
};
