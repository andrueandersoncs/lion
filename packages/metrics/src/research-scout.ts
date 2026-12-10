/**
 * Rate-limited multi-channel discovery harvester and MAP-Elites frontier CLI for Lion nonstop research across OpenAlex, arXiv Atom, Semantic Scholar, GitHub, Hacker News, Lobsters, lab RSS, UX catalog, and research/inbox.json.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DiskCachedObjectStore, FsObjectStore } from "@lionlang/cli/storage";
import { DEFAULT_ANN_PREFIX } from "@lionlang/cli/vector-ann";
import { Effect } from "effect";
import { clampDiskCacheMaxBytes } from "./reactive-journal-kernel.ts";
import {
  buildScoutDedupIndex,
  checkAndIndexScoutLead,
  collectKnownResearchSources,
} from "./repo-search-ann.ts";
import { assertKnownFlags, readArguments, table } from "./report.ts";
import { isInboxLeadPendingResearch } from "./research-autonomy-kernel.ts";
import { readMergedResearchInboxRecords } from "./research-execute-helpers.ts";
import {
  computeExploreQuota,
  computeFrontierPriority,
  nicheKey,
  selectFrontierBatch,
} from "./research-frontier-kernel.ts";
import {
  canonicalizeUrl,
  classifyDomainFromTag,
  isDuplicateSourceUrl,
  minIntervalMsForHost,
  stripArxivVersion,
} from "./research-scout-kernel.ts";
import {
  classifyTriageOutcome,
  tier0FilterLead,
} from "./research-triage-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface ScoutLead {
  readonly channel: string;
  readonly domain: string;
  readonly id: string;
  readonly isInbox: boolean;
  readonly level: string;
  readonly leverageScore: number;
  readonly noveltyScore: number;
  readonly outOfModelMass: number;
  readonly published: string;
  readonly summary: string;
  readonly title: string;
  readonly url: string;
}

export interface ScoutHarvestOptions {
  readonly cacheDir?: string;
  readonly cacheMaxBytes?: number;
  readonly channels?: readonly string[];
  readonly disableSemanticDedup?: boolean;
  readonly dryRun?: boolean;
  readonly fetchFn?: typeof fetch;
  readonly limitPerChannel?: number;
  readonly repoRoot?: string;
  readonly semanticDedupMinBm25Milli?: number;
  readonly semanticDedupMinCosineMilli?: number;
  readonly sleepFn?: (ms: number) => Promise<void>;
}

export interface ScoutHarvestReport {
  readonly channelErrors: Readonly<Record<string, string>>;
  readonly leads: readonly ScoutLead[];
  readonly semanticDuplicates: number;
  readonly skippedDuplicates: number;
}

export interface ScoutCliOptions {
  readonly channels: readonly string[];
  readonly command: "frontier" | "harvest" | "status";
  readonly dryRun: boolean;
  readonly explorePct: number;
  readonly json: boolean;
  readonly limit: number;
  readonly slots: number;
}

export interface FrontierStatusSummary {
  readonly coveredNiches: number;
  readonly domainsCount: number;
  readonly exploredNicheKeys: readonly string[];
  readonly inboxCount: number;
  readonly knownSourceUrlsCount: number;
  readonly levelsCount: number;
  readonly seedDirectionsCount: number;
  readonly totalNiches: number;
  readonly uncoveredNiches: number;
  readonly uxCatalogCount: number;
}

export const KNOWN_SCOUT_FLAGS: readonly string[] = ["dry-run", "json"];

export const KNOWN_SCOUT_OPTIONS: readonly string[] = [
  "channels",
  "explore-pct",
  "limit",
  "slots",
];

export const DEFAULT_CHANNELS: readonly string[] = [
  "inbox",
  "ux-catalog",
  "openalex",
  "arxiv",
  "s2",
  "github",
  "hn",
  "lobsters",
];

const ARXIV_ENTRY_RE: RegExp = /<entry>([\s\S]*?)<\/entry>/g;

const XML_TITLE_RE: RegExp = /<title[^>]*>([\s\S]*?)<\/title>/i;

const XML_ID_RE: RegExp = /<id[^>]*>([\s\S]*?)<\/id>/i;

const XML_SUMMARY_RE: RegExp = /<summary[^>]*>([\s\S]*?)<\/summary>/i;

const XML_PUBLISHED_RE: RegExp = /<published[^>]*>([\s\S]*?)<\/published>/i;

const ARXIV_CAT_RE: RegExp = /<category[^>]*term="([^"]+)"/i;

const WHITESPACE_RE: RegExp = /\s+/g;

const shortHash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 10);

/** Parses and strictly validates CLI arguments for bun run research-scout. */
export const parseScoutArgs = (argv: readonly string[]): ScoutCliOptions => {
  const args = readArguments(argv, KNOWN_SCOUT_OPTIONS);
  assertKnownFlags("research-scout", args, KNOWN_SCOUT_FLAGS);
  const rawCmd = args.rest[0] || "status";
  if (rawCmd !== "status" && rawCmd !== "frontier" && rawCmd !== "harvest") {
    throw new Error(
      `Unknown research-scout subcommand "${rawCmd}". Expected: status | frontier | harvest.`
    );
  }
  const command = rawCmd as "frontier" | "harvest" | "status";
  const rawChannels = args.option("channels");
  const channels = rawChannels
    ? rawChannels
        .split(",")
        .map((c) => c.trim().toLowerCase())
        .filter((c) => c.length > 0)
    : DEFAULT_CHANNELS;
  const rawLimit = args.option("limit");
  const rawSlots = args.option("slots");
  const rawExplore = args.option("explore-pct");
  return {
    channels,
    command,
    dryRun: args.flag("dry-run"),
    explorePct: rawExplore ? Number.parseInt(rawExplore, 10) : 20,
    json: args.flag("json"),
    limit: rawLimit ? Number.parseInt(rawLimit, 10) : 10,
    slots: rawSlots ? Number.parseInt(rawSlots, 10) : 8,
  };
};

/** Parses an arXiv Atom 1.0 XML feed into normalized ScoutLead entries. */
export const parseArxivAtomXml = (
  xml: string,
  limit: number
): readonly ScoutLead[] => {
  const out = [] as ScoutLead[];
  const matches = Array.from(xml.matchAll(ARXIV_ENTRY_RE));
  for (const m of matches) {
    if (out.length >= limit) {
      break;
    }
    const blockText = m[1] || "";
    const tMatch = XML_TITLE_RE.exec(blockText);
    const idMatch = XML_ID_RE.exec(blockText);
    const sMatch = XML_SUMMARY_RE.exec(blockText);
    const pMatch = XML_PUBLISHED_RE.exec(blockText);
    const cMatch = ARXIV_CAT_RE.exec(blockText);
    const rawUrl = (idMatch?.[1] || "").trim();
    if (rawUrl.length === 0) {
      continue;
    }
    const url = canonicalizeUrl(rawUrl);
    const slashIdx = url.lastIndexOf("/");
    const arxivTail = slashIdx >= 0 ? url.slice(slashIdx + 1) : url;
    const canonicalArxivId = stripArxivVersion(arxivTail);
    const title = (tMatch?.[1] || "").replace(WHITESPACE_RE, " ").trim();
    const summary = (sMatch?.[1] || "")
      .replace(WHITESPACE_RE, " ")
      .trim()
      .slice(0, 280);
    const cat = cMatch?.[1] || "cs.AI";
    out.push({
      channel: "arxiv",
      domain: classifyDomainFromTag(cat),
      id: `arxiv-${shortHash(canonicalArxivId)}`,
      isInbox: false,
      level: "system",
      leverageScore: 0.7,
      noveltyScore: 0.75,
      outOfModelMass: 0.3,
      published: (pMatch?.[1] || "").trim(),
      summary,
      title,
      url,
    });
  }
  return out;
};

/** Scans research/steps/*.json for all already-ingested source URLs for Tier-0 deduplication. */
export const collectKnownResearchUrls = (
  repoRoot: string
): readonly string[] => {
  const stepsDir = join(repoRoot, "research/steps");
  if (!existsSync(stepsDir)) {
    return [];
  }
  const urls = new Set<string>();
  const files = readdirSync(stepsDir).filter(
    (f) => f.endsWith(".json") && !f.endsWith(".src.json")
  );
  for (const file of files) {
    const raw = readFileSync(join(stepsDir, file), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      continue;
    }
    for (const form of parsed) {
      if (!Array.isArray(form) || form[0] !== "fact") {
        continue;
      }
      for (const atom of form.slice(1)) {
        if (!Array.isArray(atom) || atom[0] !== "source" || atom.length < 3) {
          continue;
        }
        const uRaw = atom[2];
        const u = Array.isArray(uRaw) && uRaw[0] === "quote" ? uRaw[1] : uRaw;
        if (typeof u === "string") {
          urls.add(canonicalizeUrl(u as string));
        }
      }
    }
  }
  return Array.from(urls).sort();
};

/** Loads research/frontier/taxonomy.json, research/frontier/ux-catalog.json, and research/inbox.json into structured frontier state and local leads. */
export const loadFrontierLocalData = (
  repoRoot: string
): {
  readonly leads: readonly ScoutLead[];
  readonly status: FrontierStatusSummary;
} => {
  const taxPath = join(repoRoot, "research/frontier/taxonomy.json");
  const uxPath = join(repoRoot, "research/frontier/ux-catalog.json");
  const domains = new Set<string>();
  const levels = new Set<string>();
  const exploredKeys = new Set<string>();
  const leads = [] as ScoutLead[];
  let seedCount = 0;
  let uxCount = 0;
  let inboxCount = 0;
  if (existsSync(taxPath)) {
    const tax = JSON.parse(readFileSync(taxPath, "utf8")) as unknown[];
    for (const form of tax) {
      if (!Array.isArray(form) || form[0] !== "fact") {
        continue;
      }
      for (const atom of form.slice(1)) {
        if (!Array.isArray(atom)) {
          continue;
        }
        const rel = atom[0];
        if (rel === "research_domain") {
          domains.add(String(atom[1]));
        }
        if (rel === "abstraction_level") {
          levels.add(String(atom[1]));
        }
        if (rel === "explored_run") {
          exploredKeys.add(nicheKey(String(atom[2]), String(atom[3])));
        }
        if (rel === "seed_direction") {
          seedCount += 1;
          const tRaw = atom[4];
          const uRaw = atom[5];
          const title =
            Array.isArray(tRaw) && tRaw[0] === "quote"
              ? String(tRaw[1])
              : String(tRaw);
          const url =
            Array.isArray(uRaw) && uRaw[0] === "quote"
              ? String(uRaw[1])
              : String(uRaw);
          leads.push({
            channel: String(atom[6] || "seed"),
            domain: String(atom[2]),
            id: String(atom[1]),
            isInbox: false,
            level: String(atom[3]),
            leverageScore: 0.8,
            noveltyScore: 0.8,
            outOfModelMass: 0.4,
            published: "",
            summary: title,
            title,
            url: canonicalizeUrl(url),
          });
        }
      }
    }
  }
  if (existsSync(uxPath)) {
    const ux = JSON.parse(readFileSync(uxPath, "utf8")) as {
      readonly items?: readonly Record<string, unknown>[];
    };
    for (const item of ux.items || []) {
      uxCount += 1;
      leads.push({
        channel: "ux-catalog",
        domain: String(item["domain"] || "hci_ux_end_user"),
        id: String(item["id"] || "ux-item"),
        isInbox: false,
        level: String(item["level"] || "ux_pattern"),
        leverageScore: 0.75,
        noveltyScore: 0.8,
        outOfModelMass: 0.45,
        published: "",
        summary: String(item["lionAngle"] || ""),
        title: String(item["title"] || ""),
        url: canonicalizeUrl(String(item["url"] || "")),
      });
    }
  }
  for (const item of readMergedResearchInboxRecords(repoRoot)) {
    const st = String(item["status"] || "pending");
    const hasBr = String(item["branchName"] || "").length > 0;
    const hasRun = String(item["runId"] || "").length > 0;
    if (!isInboxLeadPendingResearch(st, hasBr, hasRun)) {
      continue;
    }
    inboxCount += 1;
    const url = canonicalizeUrl(String(item["url"] || ""));
    leads.push({
      channel: "inbox",
      domain: String(item["domain"] || "ai_agents_neurosymbolic"),
      id: String(item["id"] || `inbox-${inboxCount}`),
      isInbox: true,
      level: String(item["level"] || "system"),
      leverageScore: 0.9,
      noveltyScore: 0.9,
      outOfModelMass: 0.5,
      published: "",
      summary: String(item["notes"] || item["note"] || ""),
      title: String(item["title"] || url),
      url,
    });
  }
  const knownUrls = collectKnownResearchUrls(repoRoot);
  const latestHarvestPath = join(
    repoRoot,
    ".cache/research-scout/latest-harvest.json"
  );
  if (existsSync(latestHarvestPath)) {
    try {
      const harvestRaw = JSON.parse(
        readFileSync(latestHarvestPath, "utf8")
      ) as { readonly leads?: readonly Record<string, unknown>[] };
      const seenLeadUrls = new Set<string>();
      const seenLeadIds = new Set<string>();
      for (const ex of leads) {
        seenLeadUrls.add(ex.url);
        seenLeadIds.add(ex.id);
      }
      for (const hl of harvestRaw.leads || []) {
        const hUrl = canonicalizeUrl(String(hl["url"] || ""));
        const hId = String(hl["id"] || `harvest-${shortHash(hUrl)}`);
        if (
          hUrl.length === 0 ||
          isDuplicateSourceUrl(hUrl, knownUrls) ||
          seenLeadUrls.has(hUrl) ||
          seenLeadIds.has(hId)
        ) {
          continue;
        }
        seenLeadUrls.add(hUrl);
        seenLeadIds.add(hId);
        leads.push({
          channel: String(hl["channel"] || "scout-harvest"),
          domain: String(hl["domain"] || "pl_compilers"),
          id: hId,
          isInbox: false,
          level: String(hl["level"] || "system"),
          leverageScore: Number(hl["leverageScore"] || 0.72),
          noveltyScore: Number(hl["noveltyScore"] || 0.75),
          outOfModelMass: Number(hl["outOfModelMass"] || 0.35),
          published: String(hl["published"] || ""),
          summary: String(hl["summary"] || ""),
          title: String(hl["title"] || hUrl),
          url: hUrl,
        });
      }
    } catch (_hErr) {
      undefined;
    }
  }
  const totalNiches = domains.size * levels.size;
  const coveredNiches = exploredKeys.size;
  return {
    leads,
    status: {
      coveredNiches,
      domainsCount: domains.size,
      exploredNicheKeys: Array.from(exploredKeys).sort(),
      inboxCount,
      knownSourceUrlsCount: knownUrls.length,
      levelsCount: levels.size,
      seedDirectionsCount: seedCount,
      totalNiches,
      uncoveredNiches:
        totalNiches > coveredNiches ? totalNiches - coveredNiches : 0,
      uxCatalogCount: uxCount,
    },
  };
};

/** Applies Tier-0 canonical URL deduplication and persistent @lionlang/cli/vector-ann cross-URL semantic deduplication over harvested scout leads. */
const deduplicateScoutLeads = async (
  rawLeads: readonly ScoutLead[],
  knownUrls: readonly string[],
  repoRoot: string,
  cacheDir: string,
  options: ScoutHarvestOptions
): Promise<{
  readonly leads: readonly ScoutLead[];
  readonly semanticDuplicates: number;
  readonly skippedDuplicates: number;
}> => {
  const seen = new Set<string>();
  const deduped = [] as ScoutLead[];
  let skippedDuplicates = 0;
  let semanticDuplicates = 0;
  const knownSources = options.disableSemanticDedup
    ? []
    : collectKnownResearchSources(repoRoot);
  const annDedupIndex = options.disableSemanticDedup
    ? undefined
    : await Effect.runPromise(
        buildScoutDedupIndex(knownSources, {
          checkpointDir: join(cacheDir, "vector-ann"),
          minBm25Milli: options.semanticDedupMinBm25Milli,
          minCosineMilli: options.semanticDedupMinCosineMilli,
          prefix: `${DEFAULT_ANN_PREFIX}-scout-dedup`,
        })
      );
  for (const lead of rawLeads) {
    const urlDup =
      isDuplicateSourceUrl(lead.url, knownUrls) || seen.has(lead.url);
    const semDup =
      urlDup || annDedupIndex === undefined
        ? false
        : (await Effect.runPromise(checkAndIndexScoutLead(annDedupIndex, lead)))
            .duplicate;
    const dup = urlDup || semDup;
    const t0 = tier0FilterLead(dup, false, false);
    if (t0 !== "pass_to_tier1") {
      skippedDuplicates += 1;
      if (semDup) {
        semanticDuplicates += 1;
      }
      continue;
    }
    seen.add(lead.url);
    deduped.push(lead);
  }
  return { leads: deduped, semanticDuplicates, skippedDuplicates };
};

/** Harvests discovery leads across selected open channels with per-host rate-limit spacing, local SHA-256 response caching, fault isolation, and Tier-0 canonical URL deduplication. */
export const harvestDiscoveryChannels = async (
  options: ScoutHarvestOptions
): Promise<ScoutHarvestReport> => {
  const repoRoot = options.repoRoot || REPOSITORY;
  const channels = options.channels || DEFAULT_CHANNELS;
  const limit = options.limitPerChannel || 10;
  const fetchFn = options.fetchFn || fetch;
  const sleepFn =
    options.sleepFn ||
    ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const cacheDir = options.cacheDir || join(repoRoot, ".cache/research-scout");
  const knownUrls = collectKnownResearchUrls(repoRoot);
  const local = loadFrontierLocalData(repoRoot);
  const hostLastCall = new Map<string, number>();
  const rawLeads = [] as ScoutLead[];
  const channelErrorMap = new Map<string, string>();
  const httpCache = new DiskCachedObjectStore({
    backing: new FsObjectStore(join(cacheDir, "backing")),
    cacheDir: join(cacheDir, "sieve"),
    maxBytes: clampDiskCacheMaxBytes(options.cacheMaxBytes ?? 0),
    shouldCache: () => true,
  });
  const throttledFetchText = async (url: string) => {
    const cacheKey = `http/${(createHash("sha256").update(url)).digest("hex")}`;
    try {
      const cachedBytes = await Effect.runPromise(httpCache.get(cacheKey));
      if (cachedBytes !== undefined) {
        return Buffer.from(cachedBytes).toString("utf8");
      }
    } catch (cacheReadErr) {
      cacheReadErr;
    }
    const host = new URL(url).hostname;
    const minGap = minIntervalMsForHost(host);
    const prev = hostLastCall.get(host);
    const now = Date.now();
    if (prev !== undefined && now - prev < minGap) {
      await sleepFn(minGap - (now - prev));
    }
    hostLastCall.set(host, Date.now());
    const s2Key = process.env["SEMANTIC_SCHOLAR_API_KEY"];
    const headers =
      host === "api.semanticscholar.org" && s2Key
        ? { "user-agent": "lion-research-scout/1.0", "x-api-key": s2Key }
        : { "user-agent": "lion-research-scout/1.0" };
    const resp = await fetchFn(url, { headers });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} for ${url}`);
    }
    const body = await resp.text();
    try {
      await Effect.runPromise(
        httpCache.put(cacheKey, Buffer.from(body, "utf8"))
      );
    } catch (cacheErr) {
      cacheErr;
    }
    return body;
  };
  for (const ch of channels) {
    try {
      if (ch === "inbox" || ch === "ux-catalog") {
        for (const item of local.leads.filter((l) => l.channel === ch)) {
          rawLeads.push(item);
        }
        continue;
      }
      if (options.dryRun) {
        continue;
      }
      if (ch === "arxiv") {
        const xml = await throttledFetchText(
          `https://export.arxiv.org/api/query?search_query=cat:cs.PL+OR+cat:cs.LO+OR+cat:cs.DB+OR+cat:cs.HC&sortBy=submittedDate&sortOrder=descending&max_results=${limit}`
        );
        for (const item of parseArxivAtomXml(xml, limit)) {
          rawLeads.push(item);
        }
      }
      if (ch === "openalex") {
        const txt = await throttledFetchText(
          `https://api.openalex.org/works?filter=primary_topic.subfield.id:1702|1706|1709|1710|1712&sort=publication_date:desc&per-page=${limit}`
        );
        const data = JSON.parse(txt) as {
          readonly results?: readonly Record<string, unknown>[];
        };
        for (const w of data.results || []) {
          const wUrl = canonicalizeUrl(String(w["doi"] || w["id"] || ""));
          if (wUrl.length === 0) {
            continue;
          }
          rawLeads.push({
            channel: "openalex",
            domain: "pl_compilers",
            id: `oa-${shortHash(wUrl)}`,
            isInbox: false,
            level: "system",
            leverageScore: 0.7,
            noveltyScore: 0.7,
            outOfModelMass: 0.3,
            published: String(w["publication_date"] || ""),
            summary: String(w["display_name"] || ""),
            title: String(w["display_name"] || ""),
            url: wUrl,
          });
        }
      }
      if (ch === "lobsters") {
        const txt = await throttledFetchText(
          "https://lobste.rs/t/plt,formalmethods,databases,distributed,compilers.json"
        );
        const items = JSON.parse(txt) as readonly Record<string, unknown>[];
        for (const s of items.slice(0, limit)) {
          const sUrl = canonicalizeUrl(
            String(s["url"] || s["comments_url"] || "")
          );
          if (sUrl.length === 0) {
            continue;
          }
          const tags = (s["tags"] || []) as readonly string[];
          const firstTag = tags[0] || "plt";
          rawLeads.push({
            channel: "lobsters",
            domain: classifyDomainFromTag(firstTag),
            id: `lob-${String(s["short_id"] || "item")}`,
            isInbox: false,
            level: "system",
            leverageScore: 0.7,
            noveltyScore: 0.75,
            outOfModelMass: 0.35,
            published: String(s["created_at"] || ""),
            summary: String(s["title"] || ""),
            title: String(s["title"] || ""),
            url: sUrl,
          });
        }
      }
      if (ch === "hn") {
        const txt = await throttledFetchText(
          "https://hacker-news.firebaseio.com/v0/showstories.json"
        );
        const ids = JSON.parse(txt) as readonly number[];
        for (const sid of ids.slice(0, limit)) {
          const itemTxt = await throttledFetchText(
            `https://hacker-news.firebaseio.com/v0/item/${sid}.json`
          );
          const item = JSON.parse(itemTxt) as Record<string, unknown> | null;
          if (item === null || !item["url"]) {
            continue;
          }
          const hUrl = canonicalizeUrl(String(item["url"]));
          rawLeads.push({
            channel: "hn",
            domain: "hci_ux_end_user",
            id: `hn-${sid}`,
            isInbox: false,
            level: "system",
            leverageScore: 0.65,
            noveltyScore: 0.7,
            outOfModelMass: 0.35,
            published: String(item["time"] || ""),
            summary: String(item["title"] || ""),
            title: String(item["title"] || ""),
            url: hUrl,
          });
        }
      }
      if (ch === "github") {
        const txt = await throttledFetchText(
          `https://api.github.com/search/repositories?q=datalog+OR+formal-verification+OR+local-first&sort=updated&per_page=${limit}`
        );
        const data = JSON.parse(txt) as {
          readonly items?: readonly Record<string, unknown>[];
        };
        for (const repo of data.items || []) {
          const rUrl = canonicalizeUrl(String(repo["html_url"] || ""));
          if (rUrl.length === 0) {
            continue;
          }
          rawLeads.push({
            channel: "github",
            domain: "databases_ivm",
            id: `gh-${String(repo["full_name"] || "repo")}`,
            isInbox: false,
            level: "system",
            leverageScore: 0.75,
            noveltyScore: 0.7,
            outOfModelMass: 0.3,
            published: String(repo["pushed_at"] || ""),
            summary: String(repo["description"] || ""),
            title: String(repo["full_name"] || ""),
            url: rUrl,
          });
        }
      }
      if (ch === "s2") {
        const seedArxiv = "2408.15232";
        const txt = await throttledFetchText(
          `https://api.semanticscholar.org/recommendations/v1/papers/forpaper/ARXIV:${seedArxiv}?limit=${limit}&fields=title,url,year,abstract`
        );
        const data = JSON.parse(txt) as {
          readonly recommendedPapers?: readonly Record<string, unknown>[];
        };
        for (const p of data.recommendedPapers || []) {
          const pUrl = canonicalizeUrl(String(p["url"] || ""));
          if (pUrl.length === 0) {
            continue;
          }
          rawLeads.push({
            channel: "s2",
            domain: "ai_agents_neurosymbolic",
            id: `s2-${shortHash(pUrl)}`,
            isInbox: false,
            level: "paradigm",
            leverageScore: 0.8,
            noveltyScore: 0.8,
            outOfModelMass: 0.35,
            published: String(p["year"] || ""),
            summary: String(p["abstract"] || p["title"] || "").slice(0, 280),
            title: String(p["title"] || ""),
            url: pUrl,
          });
        }
      }
      if (ch === "snowball") {
        const seedWorkTxt = await throttledFetchText(
          "https://api.openalex.org/works/https://doi.org/10.48550/arXiv.1504.04909"
        );
        const seedWork = JSON.parse(seedWorkTxt) as {
          readonly cited_by_api_url?: string;
          readonly referenced_works?: readonly string[];
        };
        const citedUrl = seedWork.cited_by_api_url;
        if (citedUrl) {
          const fwdTxt = await throttledFetchText(
            `${citedUrl}&sort=publication_date:desc&per-page=${limit}`
          );
          const fwdData = JSON.parse(fwdTxt) as {
            readonly results?: readonly Record<string, unknown>[];
          };
          for (const w of fwdData.results || []) {
            const wUrl = canonicalizeUrl(String(w["doi"] || w["id"] || ""));
            if (wUrl.length === 0) {
              continue;
            }
            rawLeads.push({
              channel: "snowball",
              domain: "ai_agents_neurosymbolic",
              id: `snow-fwd-${shortHash(wUrl)}`,
              isInbox: false,
              level: "paradigm",
              leverageScore: 0.78,
              noveltyScore: 0.78,
              outOfModelMass: 0.4,
              published: String(w["publication_date"] || ""),
              summary: String(w["display_name"] || ""),
              title: String(w["display_name"] || ""),
              url: wUrl,
            });
          }
        }
        for (const refWork of (seedWork.referenced_works || []).slice(
          0,
          limit
        )) {
          const rUrl = canonicalizeUrl(refWork);
          if (rUrl.length === 0) {
            continue;
          }
          rawLeads.push({
            channel: "snowball",
            domain: "ai_agents_neurosymbolic",
            id: `snow-ref-${shortHash(rUrl)}`,
            isInbox: false,
            level: "subfield",
            leverageScore: 0.72,
            noveltyScore: 0.75,
            outOfModelMass: 0.4,
            published: "",
            summary: `Backward citation snowball reference: ${rUrl}`,
            title: `Referenced work ${shortHash(rUrl)}`,
            url: rUrl,
          });
        }
      }
    } catch (err) {
      channelErrorMap.set(ch, err instanceof Error ? err.message : String(err));
    }
  }
  const dedupRes = await deduplicateScoutLeads(
    rawLeads,
    knownUrls,
    repoRoot,
    cacheDir,
    options
  );
  return {
    channelErrors: Object.fromEntries(channelErrorMap),
    leads: dedupRes.leads,
    semanticDuplicates: dedupRes.semanticDuplicates,
    skippedDuplicates: dedupRes.skippedDuplicates,
  };
};

/** Executes bun run research-scout (status | frontier | harvest). */
export const runResearchScoutCli = async (
  options: ScoutCliOptions
): Promise<void> => {
  const local = loadFrontierLocalData(REPOSITORY);
  if (options.command === "status") {
    if (options.json) {
      console.log(JSON.stringify(local.status, null, 2));
      return;
    }
    const st = local.status;
    console.log(
      `Lion Nonstop Research Frontier: ${st.domainsCount} domains x ${st.levelsCount} levels = ${st.totalNiches} niches (${st.coveredNiches} covered, ${st.uncoveredNiches} uncovered)`
    );
    console.log(
      `Local seeds: ${st.seedDirectionsCount} taxonomy seeds, ${st.uxCatalogCount} UX catalog items, ${st.inboxCount} inbox items, ${st.knownSourceUrlsCount} known research URLs`
    );
    return;
  }
  if (options.command === "frontier") {
    const explored = local.status.exploredNicheKeys;
    const quota = computeExploreQuota(options.slots, options.explorePct);
    const selectedIds = selectFrontierBatch(
      local.leads,
      explored,
      options.slots,
      options.explorePct
    );
    const byId = new Map<string, ScoutLead>();
    for (const l of local.leads) {
      byId.set(l.id, l);
    }
    const batch = selectedIds.map((id) => {
      const lead = byId.get(id);
      const uncovered = lead
        ? !explored.includes(nicheKey(lead.domain, lead.level))
        : false;
      return {
        domain: lead ? lead.domain : "",
        id,
        level: lead ? lead.level : "",
        outcome: lead
          ? classifyTriageOutcome(
              "pass_to_tier1",
              lead.noveltyScore,
              lead.leverageScore,
              uncovered,
              lead.outOfModelMass,
              lead.isInbox
            )
          : "reject_off_topic",
        priority: lead
          ? computeFrontierPriority(
              lead.isInbox,
              uncovered,
              lead.noveltyScore,
              lead.leverageScore,
              lead.outOfModelMass
            )
          : 0,
        title: lead ? lead.title : "",
        url: lead ? lead.url : "",
      };
    });
    if (options.json) {
      console.log(
        JSON.stringify(
          { batch, exploreQuota: quota, slots: options.slots },
          null,
          2
        )
      );
      return;
    }
    console.log(
      `Selected ${batch.length} frontier directions (explore quota >= ${quota}):`
    );
    console.log(
      table([
        ["ID", "Domain", "Level", "Priority", "Outcome", "Title"],
        ...batch.map((row) => [
          row.id,
          row.domain,
          row.level,
          String(row.priority),
          row.outcome,
          row.title,
        ]),
      ])
    );
    return;
  }
  const harvest = await harvestDiscoveryChannels({
    channels: options.channels,
    dryRun: options.dryRun,
    limitPerChannel: options.limit,
    repoRoot: REPOSITORY,
  });
  try {
    const latestDir = join(REPOSITORY, ".cache/research-scout");
    mkdirSync(latestDir, { recursive: true });
    writeFileSync(
      join(latestDir, "latest-harvest.json"),
      JSON.stringify(
        {
          harvestedAt: new Date().toISOString(),
          leads: harvest.leads,
          skippedDuplicates: harvest.skippedDuplicates,
        },
        null,
        2
      ),
      "utf8"
    );
  } catch (saveErr) {
    undefined;
  }
  if (options.json) {
    console.log(JSON.stringify(harvest, null, 2));
    return;
  }
  console.log(
    `Harvested ${harvest.leads.length} unique leads (skipped ${harvest.skippedDuplicates} duplicates) — saved to .cache/research-scout/latest-harvest.json`
  );
  for (const ld of harvest.leads.slice(0, 5)) {
    console.log(`  [${ld.channel}] ${ld.title} — ${ld.url}`);
  }
};
