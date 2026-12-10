/**
 * Progressive-disclosure Agent Skills catalog discovery, YAML frontmatter parser, supply-chain & manifest parity auditor, deterministic max-3 skill router with ambiguity fallback, and routing recall/latency benchmark.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampSelectedSkillCount,
  estimatedProgressiveTokens,
  isSkillAuditPassing,
  isSkillCompatibilityLengthValid,
  isSkillDescriptionLengthValid,
  isSkillNameLengthValid,
  isWithinSkillLineBudget,
  MAX_ACTIVE_SKILLS,
  MAX_SKILL_COMPAT_LEN,
  MAX_SKILL_DESC_LEN,
  MAX_SKILL_MD_LINES,
  MAX_SKILL_NAME_LEN,
} from "./skill-router-kernel.ts";

export interface SkillAuditIssue {
  readonly category:
    | "frontmatter"
    | "line-budget"
    | "supply-chain"
    | "manifest";
  readonly detail: string;
  readonly file: string;
}

export interface ParsedSkillFrontmatter {
  readonly compatibility: string;
  readonly description: string;
  readonly hasFrontmatter: boolean;
  readonly license: string;
  readonly lineCount: number;
  readonly metadata: Readonly<Record<string, string>>;
  readonly name: string;
  readonly parseError: string | undefined;
}

export interface SkillDocumentAudit {
  readonly description: string;
  readonly dirName: string;
  readonly file: string;
  readonly issues: readonly SkillAuditIssue[];
  readonly lineCount: number;
  readonly name: string;
  readonly ok: boolean;
}

export interface SkillManifestAudit {
  readonly coreVersion: string;
  readonly issues: readonly SkillAuditIssue[];
  readonly ok: boolean;
}

export interface SkillCatalogEntry {
  readonly description: string;
  readonly dirName: string;
  readonly estimatedBodyTokens: number;
  readonly isRootRouter: boolean;
  readonly keywords: readonly string[];
  readonly lineCount: number;
  readonly name: string;
  readonly path: string;
}

export interface SkillRouteResult {
  readonly action: "no-skill-needed" | "route" | "clarify";
  readonly ambiguous: boolean;
  readonly clarifyingQuestion: string | undefined;
  readonly eagerTokens: number;
  readonly estimatedTokens: number;
  readonly reason: string;
  readonly reductionRatio: number;
  readonly selected: readonly string[];
}

export interface SkillRouterBenchmarkCase {
  readonly expected: readonly string[];
  readonly name: string;
  readonly query: string;
}

export interface SkillRouterBenchmarkResult {
  readonly expected: readonly string[];
  readonly latencyMs: number;
  readonly matched: boolean;
  readonly name: string;
  readonly selected: readonly string[];
}

export interface SkillRouterBenchmarkReport {
  readonly avgLatencyMs: number;
  readonly avgTokenReduction: number;
  readonly exactMatchRate: number;
  readonly maxSelectedCount: number;
  readonly recall: number;
  readonly results: readonly SkillRouterBenchmarkResult[];
  readonly totalCases: number;
}

const SKILL_NAME_RE: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const PIPE_TO_SHELL_RE: RegExp =
  /\b(?:curl|wget)\b[^\n|]{0,240}\|\s*(?:sh|bash|zsh)\b/i;

const PARENT_TRAVERSAL_LINK_RE: RegExp = /\]\((?:\.\/)?\.\.\//;

const HARDCODED_SECRET_RE: RegExp =
  /(?:ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;

const TOKEN_SPLIT_RE: RegExp = /[^a-z0-9]+/;

const STOP_WORDS: ReadonlySet<string> = new Set<string>([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "your",
  "use",
  "when",
  "what",
  "how",
  "are",
  "can",
  "not",
  "one",
  "all",
  "you",
]);

export const DEFAULT_ROUTER_BENCHMARK_CASES: readonly SkillRouterBenchmarkCase[] =
  [
    {
      expected: ["lion-arch"],
      name: "arch-model-update",
      query:
        "update living software architecture model and verify anchors with reflexion",
    },
    {
      expected: ["lion-research"],
      name: "deep-research-comparison",
      query:
        "run a deep research multi-source competitive comparison and due diligence",
    },
    {
      expected: ["lion-reasoning"],
      name: "debugging-working-memory",
      query:
        "debug hard failure and track beliefs and stale evidence across experiments",
    },
    {
      expected: [],
      name: "trivial-typo-no-skill",
      query: "fix typo in greeting banner",
    },
  ];

const stripQuotes = (raw: string): string => {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

/** Validates an Agent Skills Specification name (1..64 chars, lowercase alphanumeric + single hyphens, no leading/trailing/consecutive hyphens). */
export const isValidSkillName = (name: string): boolean =>
  isSkillNameLengthValid(name.length) && SKILL_NAME_RE.test(name);

const countMarkdownLines = (markdown: string): number => {
  if (markdown.length === 0) {
    return 0;
  }
  const norm = markdown.replaceAll("\r\n", "\n");
  const trimmedEnd = norm.endsWith("\n") ? norm.slice(0, -1) : norm;
  if (trimmedEnd.length === 0) {
    return 0;
  }
  return trimmedEnd.split("\n").length;
};

/** Parses Agent Skills YAML frontmatter and counts exact SKILL.md lines. */
export const parseSkillFrontmatter = (
  markdown: string
): ParsedSkillFrontmatter => {
  const norm = markdown.replaceAll("\r\n", "\n");
  const lineCount = countMarkdownLines(norm);
  const lines = norm.split("\n");
  const firstLine = lines[0];
  if (
    lines.length === 0 ||
    firstLine === undefined ||
    firstLine.trim() !== "---"
  ) {
    return {
      compatibility: "",
      description: "",
      hasFrontmatter: false,
      license: "",
      lineCount,
      metadata: {},
      name: "",
      parseError: "SKILL.md must begin with YAML frontmatter delimited by ---",
    };
  }
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const candLine = lines[i];
    if (candLine !== undefined && candLine.trim() === "---") {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    return {
      compatibility: "",
      description: "",
      hasFrontmatter: false,
      license: "",
      lineCount,
      metadata: {},
      name: "",
      parseError: "YAML frontmatter opening --- is not closed with ---",
    };
  }
  let name = "";
  let description = "";
  let license = "";
  let compatibility = "";
  const metadata = {} as Record<string, string>;
  let inMetadata = false;
  for (let i = 1; i < closeIdx; i += 1) {
    const rawItem = lines[i];
    const rawLine = rawItem === undefined ? "" : rawItem;
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    const indented = rawLine.startsWith("  ") || rawLine.startsWith("\t");
    const colon = trimmed.indexOf(":");
    if (colon === -1) {
      continue;
    }
    const key = trimmed.slice(0, colon).trim();
    const val = stripQuotes(trimmed.slice(colon + 1));
    if (indented && inMetadata) {
      metadata[key] = val;
      continue;
    }
    inMetadata = key === "metadata";
    if (key === "name") {
      name = val;
    }
    if (key === "description") {
      description = val;
    }
    if (key === "license") {
      license = val;
    }
    if (key === "compatibility") {
      compatibility = val;
    }
  }
  return {
    compatibility,
    description,
    hasFrontmatter: true,
    license,
    lineCount,
    metadata,
    name,
    parseError: undefined,
  };
};

/** Scans skill markdown for supply-chain hazards: remote pipe-to-shell, parent-directory traversal links, and hardcoded secrets. */
export const detectSkillSupplyChainIssues = (
  relPath: string,
  markdown: string
): readonly SkillAuditIssue[] => {
  const issues = [] as SkillAuditIssue[];
  if (PIPE_TO_SHELL_RE.test(markdown)) {
    issues.push({
      category: "supply-chain",
      detail:
        "contains unpinned remote pipe-to-shell command (curl/wget | sh/bash)",
      file: relPath,
    });
  }
  if (PARENT_TRAVERSAL_LINK_RE.test(markdown)) {
    issues.push({
      category: "supply-chain",
      detail:
        "contains parent-directory traversal markdown link (../); keep references one level deep inside the skill folder",
      file: relPath,
    });
  }
  if (HARDCODED_SECRET_RE.test(markdown)) {
    issues.push({
      category: "supply-chain",
      detail: "contains hardcoded token or private key material",
      file: relPath,
    });
  }
  return issues;
};

/** Mechanically audits a single SKILL.md document against Agent Skills frontmatter rules, <=500-line progressive-disclosure budget, and supply-chain safety. */
export const auditSkillDocument = (
  dirName: string,
  relPath: string,
  markdown: string
): SkillDocumentAudit => {
  const parsed = parseSkillFrontmatter(markdown);
  const issues = [] as SkillAuditIssue[];
  let frontmatterValid = true;
  if (!parsed.hasFrontmatter) {
    frontmatterValid = false;
    issues.push({
      category: "frontmatter",
      detail:
        parsed.parseError === undefined
          ? "missing YAML frontmatter"
          : parsed.parseError,
      file: relPath,
    });
  }
  if (parsed.hasFrontmatter) {
    if (!isValidSkillName(parsed.name)) {
      frontmatterValid = false;
      issues.push({
        category: "frontmatter",
        detail: `invalid skill name "${parsed.name}" (must be 1..${MAX_SKILL_NAME_LEN} lowercase alphanumeric/hyphen chars without leading/trailing/double hyphens)`,
        file: relPath,
      });
    }
    if (parsed.name !== dirName) {
      frontmatterValid = false;
      issues.push({
        category: "frontmatter",
        detail: `frontmatter name "${parsed.name}" does not match parent directory "${dirName}"`,
        file: relPath,
      });
    }
    if (!isSkillDescriptionLengthValid(parsed.description.length)) {
      frontmatterValid = false;
      issues.push({
        category: "frontmatter",
        detail: `description length ${parsed.description.length} violates 1..${MAX_SKILL_DESC_LEN} character budget`,
        file: relPath,
      });
    }
    if (!isSkillCompatibilityLengthValid(parsed.compatibility.length)) {
      frontmatterValid = false;
      issues.push({
        category: "frontmatter",
        detail: `compatibility length ${parsed.compatibility.length} exceeds ${MAX_SKILL_COMPAT_LEN} chars`,
        file: relPath,
      });
    }
  }
  if (!isWithinSkillLineBudget(parsed.lineCount)) {
    issues.push({
      category: "line-budget",
      detail: `SKILL.md has ${parsed.lineCount} lines (must be 1..${MAX_SKILL_MD_LINES})`,
      file: relPath,
    });
  }
  const supplyIssues = detectSkillSupplyChainIssues(relPath, markdown);
  for (const si of supplyIssues) {
    issues.push(si);
  }
  const ok = isSkillAuditPassing(
    frontmatterValid,
    parsed.lineCount,
    supplyIssues.length,
    0
  );
  return {
    description: parsed.description,
    dirName,
    file: relPath,
    issues,
    lineCount: parsed.lineCount,
    name: parsed.name,
    ok,
  };
};

const readJsonRecord = (
  filePath: string
): Record<string, unknown> | undefined => {
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
    return undefined;
  } catch (_err) {
    return undefined;
  }
};

/** Verifies opencode.json, .claude-plugin/plugin.json, and .claude-plugin/marketplace.json presence, version parity with @lionlang/core, and complete skill registration. */
export const auditSkillManifests = (
  repoRoot: string,
  discoveredSkillDirs: readonly string[]
): SkillManifestAudit => {
  const issues = [] as SkillAuditIssue[];
  const corePkg = readJsonRecord(join(repoRoot, "packages/core/package.json"));
  const coreVersion =
    corePkg !== undefined && typeof corePkg["version"] === "string"
      ? (corePkg["version"] as string)
      : "";
  if (coreVersion.length === 0) {
    issues.push({
      category: "manifest",
      detail: "unable to read version from packages/core/package.json",
      file: "packages/core/package.json",
    });
  }
  const opencodePath = join(repoRoot, "opencode.json");
  if (existsSync(opencodePath)) {
    const oc = readJsonRecord(opencodePath);
    const ocSkills =
      oc !== undefined && Array.isArray(oc["skills"])
        ? (oc["skills"] as unknown[])
        : [];
    if (!ocSkills.includes("./skills")) {
      issues.push({
        category: "manifest",
        detail: 'opencode.json skills array must include "./skills"',
        file: "opencode.json",
      });
    }
  } else {
    issues.push({
      category: "manifest",
      detail: "missing root opencode.json manifest",
      file: "opencode.json",
    });
  }
  const pluginPath = join(repoRoot, ".claude-plugin/plugin.json");
  if (existsSync(pluginPath)) {
    const pl = readJsonRecord(pluginPath);
    const plVer =
      pl !== undefined && typeof pl["version"] === "string"
        ? (pl["version"] as string)
        : "";
    if (coreVersion.length > 0 && plVer !== coreVersion) {
      issues.push({
        category: "manifest",
        detail: `plugin.json version "${plVer}" drifted from @lionlang/core "${coreVersion}"`,
        file: ".claude-plugin/plugin.json",
      });
    }
    const plSkills =
      pl !== undefined && Array.isArray(pl["skills"])
        ? (pl["skills"] as unknown[])
        : [];
    for (const dir of discoveredSkillDirs) {
      const expectedEntry = `./skills/${dir}`;
      if (!plSkills.includes(expectedEntry)) {
        issues.push({
          category: "manifest",
          detail: `plugin.json skills array is missing "${expectedEntry}"`,
          file: ".claude-plugin/plugin.json",
        });
      }
    }
  } else {
    issues.push({
      category: "manifest",
      detail: "missing .claude-plugin/plugin.json",
      file: ".claude-plugin/plugin.json",
    });
  }
  const mktPath = join(repoRoot, ".claude-plugin/marketplace.json");
  if (existsSync(mktPath)) {
    const mk = readJsonRecord(mktPath);
    const meta =
      mk !== undefined &&
      typeof mk["metadata"] === "object" &&
      mk["metadata"] !== null
        ? (mk["metadata"] as Record<string, unknown>)
        : undefined;
    const metaVer =
      meta !== undefined && typeof meta["version"] === "string"
        ? (meta["version"] as string)
        : "";
    if (coreVersion.length > 0 && metaVer !== coreVersion) {
      issues.push({
        category: "manifest",
        detail: `marketplace.json metadata.version "${metaVer}" drifted from @lionlang/core "${coreVersion}"`,
        file: ".claude-plugin/marketplace.json",
      });
    }
    const plugins =
      mk !== undefined && Array.isArray(mk["plugins"])
        ? (mk["plugins"] as Record<string, unknown>[])
        : [];
    const firstPlugin = plugins[0];
    const pluginVer =
      firstPlugin !== undefined && typeof firstPlugin["version"] === "string"
        ? (firstPlugin["version"] as string)
        : "";
    if (coreVersion.length > 0 && pluginVer !== coreVersion) {
      issues.push({
        category: "manifest",
        detail: `marketplace.json plugins[0].version "${pluginVer}" drifted from @lionlang/core "${coreVersion}"`,
        file: ".claude-plugin/marketplace.json",
      });
    }
    const mkSkills =
      firstPlugin !== undefined && Array.isArray(firstPlugin["skills"])
        ? (firstPlugin["skills"] as unknown[])
        : [];
    for (const dir of discoveredSkillDirs) {
      const expectedEntry = `./skills/${dir}`;
      if (!mkSkills.includes(expectedEntry)) {
        issues.push({
          category: "manifest",
          detail: `marketplace.json plugins[0].skills is missing "${expectedEntry}"`,
          file: ".claude-plugin/marketplace.json",
        });
      }
    }
  } else {
    issues.push({
      category: "manifest",
      detail: "missing .claude-plugin/marketplace.json",
      file: ".claude-plugin/marketplace.json",
    });
  }
  return {
    coreVersion,
    issues,
    ok: isSkillAuditPassing(true, 1, 0, issues.length),
  };
};

const tokenizeKeywords = (text: string): readonly string[] => {
  const raw = text.toLowerCase().split(TOKEN_SPLIT_RE);
  const seen = new Set<string>();
  for (const tok of raw) {
    if (tok.length >= 3 && !STOP_WORDS.has(tok)) {
      seen.add(tok);
    }
  }
  return Array.from(seen);
};

/** Discovers all skill directories under skills/* in deterministic sorted order. */
export const discoverSkills = (
  repoRoot: string
): readonly SkillCatalogEntry[] => {
  const skillsDir = join(repoRoot, "skills");
  if (!existsSync(skillsDir)) {
    return [];
  }
  const dirs = readdirSync(skillsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
  const catalog = [] as SkillCatalogEntry[];
  for (const entry of dirs) {
    const dirName = entry.name;
    const relPath = `skills/${dirName}/SKILL.md`;
    const absPath = join(repoRoot, relPath);
    if (!existsSync(absPath)) {
      continue;
    }
    const md = readFileSync(absPath, "utf8");
    const parsed = parseSkillFrontmatter(md);
    const name = parsed.name.length > 0 ? parsed.name : dirName;
    const estimatedBodyTokens = Math.max(1, Math.ceil(md.length / 4));
    catalog.push({
      description: parsed.description,
      dirName,
      estimatedBodyTokens,
      isRootRouter: dirName.includes("root"),
      keywords: tokenizeKeywords(`${name} ${parsed.description}`),
      lineCount: parsed.lineCount,
      name,
      path: relPath,
    });
  }
  return catalog;
};

/** Deterministically selects 0..3 leaf skills from the catalog using token overlap, max-3 progressive-disclosure clamping, and ambiguity fallback. */
export const routeSkillsDeterministic = (
  query: string,
  catalog: readonly SkillCatalogEntry[],
  maxSkills: number | undefined = MAX_ACTIVE_SKILLS
): SkillRouteResult => {
  const limit = clampSelectedSkillCount(
    maxSkills === undefined ? MAX_ACTIVE_SKILLS : maxSkills
  );
  const leafSkills = catalog.filter((s) => !s.isRootRouter);
  const avgBody =
    leafSkills.length > 0
      ? Math.round(
          leafSkills.reduce((acc, s) => acc + s.estimatedBodyTokens, 0) /
            leafSkills.length
        )
      : 1000;
  const eagerTokens = leafSkills.length * avgBody;
  const queryTokens = tokenizeKeywords(query);
  const lowerQuery = query.toLowerCase();
  const scored = [] as { readonly name: string; readonly score: number }[];
  for (const skill of leafSkills) {
    let score = 0;
    if (lowerQuery.includes(skill.name)) {
      score = score + 10;
    }
    const kwSet = new Set<string>(skill.keywords);
    for (const qt of queryTokens) {
      if (kwSet.has(qt)) {
        score = score + 2;
      }
    }
    if (score > 0) {
      scored.push({ name: skill.name, score });
    }
  }
  scored.sort((a, b) =>
    b.score === a.score ? a.name.localeCompare(b.name) : b.score - a.score
  );
  if (scored.length === 0 || limit === 0) {
    const est = estimatedProgressiveTokens(catalog.length, 0, 100, avgBody);
    return {
      action: "no-skill-needed",
      ambiguous: false,
      clarifyingQuestion: undefined,
      eagerTokens,
      estimatedTokens: est,
      reason: "No specialized Lion skill matched the request.",
      reductionRatio: est > 0 ? Math.round((eagerTokens / est) * 100) / 100 : 1,
      selected: [],
    };
  }
  const top = scored[0];
  const second = scored[1];
  const topScore = top === undefined ? 0 : top.score;
  const secondScore = second === undefined ? 0 : second.score;
  const ambiguous =
    second !== undefined && topScore === secondScore && topScore <= 4;
  const picked = [] as string[];
  for (const item of scored) {
    if (picked.length >= limit) {
      break;
    }
    if (picked.length === 0 || item.score * 2 >= topScore) {
      picked.push(item.name);
    }
  }
  const est = estimatedProgressiveTokens(
    catalog.length,
    picked.length,
    100,
    avgBody
  );
  const ratio = est > 0 ? Math.round((eagerTokens / est) * 100) / 100 : 1;
  return {
    action: ambiguous ? "clarify" : "route",
    ambiguous,
    clarifyingQuestion: ambiguous
      ? `Multiple Lion skills tied (${picked.join(", ")}); which angle is primary?`
      : undefined,
    eagerTokens,
    estimatedTokens: est,
    reason: ambiguous
      ? "Top skills tied with low confidence; clarify or start with the narrowest skill."
      : `Selected ${picked.length} skill(s) within max-${MAX_ACTIVE_SKILLS} progressive-disclosure budget.`,
    reductionRatio: ratio,
    selected: picked,
  };
};

/** Benchmarks deterministic progressive-disclosure skill routing recall, exact match rate, latency, and token reduction. */
export const benchmarkSkillRouter = (
  catalog: readonly SkillCatalogEntry[],
  cases:
    | readonly SkillRouterBenchmarkCase[]
    | undefined = DEFAULT_ROUTER_BENCHMARK_CASES
): SkillRouterBenchmarkReport => {
  const suite = cases === undefined ? DEFAULT_ROUTER_BENCHMARK_CASES : cases;
  const results = [] as SkillRouterBenchmarkResult[];
  let exactHits = 0;
  let expectedTotal = 0;
  let recalledTotal = 0;
  let maxSelected = 0;
  let totalLatency = 0;
  let totalReduction = 0;
  for (const item of suite) {
    const t0 = performance.now();
    const res = routeSkillsDeterministic(
      item.query,
      catalog,
      MAX_ACTIVE_SKILLS
    );
    const dt = performance.now() - t0;
    totalLatency = totalLatency + dt;
    totalReduction = totalReduction + res.reductionRatio;
    if (res.selected.length > maxSelected) {
      maxSelected = res.selected.length;
    }
    const selectedSet = new Set<string>(res.selected);
    for (const exp of item.expected) {
      expectedTotal = expectedTotal + 1;
      if (selectedSet.has(exp)) {
        recalledTotal = recalledTotal + 1;
      }
    }
    const matched =
      res.selected.length === item.expected.length &&
      item.expected.every((e) => selectedSet.has(e));
    if (matched) {
      exactHits = exactHits + 1;
    }
    results.push({
      expected: item.expected,
      latencyMs: dt,
      matched,
      name: item.name,
      selected: res.selected,
    });
  }
  const total = suite.length;
  return {
    avgLatencyMs: total > 0 ? totalLatency / total : 0,
    avgTokenReduction: total > 0 ? totalReduction / total : 1,
    exactMatchRate: total > 0 ? exactHits / total : 1,
    maxSelectedCount: maxSelected,
    recall: expectedTotal > 0 ? recalledTotal / expectedTotal : 1,
    results,
    totalCases: total,
  };
};
