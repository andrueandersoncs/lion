import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const THREE_DIGIT_STEP_RE = /^\d{3}-/;
const STEP_NUM_RE = /^(\d+)/;
const STEP_PREFIX_RE = /^\d+[a-z]*-([a-z0-9]+)-/;
const RESEARCH_TOPICS_RE = /export const RESEARCH_TOPICS[^=]*=\s*(\[[^\]]+\])/;
const PAGE_TIMEOUT_RE = /AbortSignal\.timeout|AbortController/;
const PAGE_BYTE_CAP_RE = /maxBytes|MAX_BYTES|content-length/i;
const PAGE_SSRF_RE = /127\.0\.0\.1|169\.254|localhost|isPrivate/i;
const HARVESTER_FILE_RE =
  /openalex|arxiv|semanticscholar|hackernews|lobsters|scout|harvester|frontier/i;
const UX_RUN_RE =
  /ux|interaction|visual-prog|moldable|notebook|canvas-ux|end-user/i;

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(
  readFileSync(resolve(root, "packages/core/package.json"), "utf8")
).version;

const dirBytes = (dir) => {
  let total = 0;
  let files = 0;
  if (!existsSync(dir)) {
    return { bytes: 0, files: 0 };
  }
  const walk = (p) => {
    for (const entry of readdirSync(p, { withFileTypes: true })) {
      const full = join(p, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        total += statSync(full).size;
        files += 1;
      }
    }
  };
  walk(dir);
  return { bytes: total, files };
};

const stepsDir = resolve(root, "research/steps");
const stepFiles = readdirSync(stepsDir)
  .filter((f) => f.endsWith(".json") && !f.endsWith(".src.json"))
  .sort();

const indexOf99 = stepFiles.indexOf("99-ru-frame.json");
const indexOf100 = stepFiles.indexOf("100-ru-lion.json");
const indexOf11 = stepFiles.indexOf("11-li-frame.json");
const threeDigitBefore11 = stepFiles.filter(
  (f, idx) => THREE_DIGIT_STEP_RE.test(f) && idx < indexOf11
);

const byNum = new Map();
for (const f of stepFiles) {
  const m = f.match(STEP_NUM_RE);
  if (m) {
    const num = m[1];
    const runMatch = f.match(STEP_PREFIX_RE);
    const prefix = runMatch ? runMatch[1] : f;
    if (!byNum.has(num)) {
      byNum.set(num, new Set());
    }
    byNum.get(num).add(prefix);
  }
}
const collidedNumbers = [...byNum.entries()]
  .filter(([, s]) => s.size > 1)
  .map(([num, s]) => ({ num, prefixes: [...s].sort() }))
  .sort((a, b) => Number(a.num) - Number(b.num));

const runsDir = resolve(root, "research/runs");
const runFolders = readdirSync(runsDir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

const sourcesStats = dirBytes(resolve(root, "research/sources"));
const stepsStats = dirBytes(stepsDir);
const researchViewerBytes = existsSync(resolve(root, "docs/research.html"))
  ? statSync(resolve(root, "docs/research.html")).size
  : 0;

const avgSourceBytesPerRun = Math.round(sourcesStats.bytes / runFolders.length);
const avgSourceKbPerRun = Math.round(avgSourceBytesPerRun / 1024);
const researchViewerKbPerRun = Math.round(
  researchViewerBytes / runFolders.length / 1024
);

const replaySrc = readFileSync(
  resolve(root, "skills/lion-research/scripts/replay.mjs"),
  "utf8"
);
const viewerSrc = readFileSync(
  resolve(root, "packages/site-runtime/src/research-viewer.ts"),
  "utf8"
);
const markdownSrc = readFileSync(
  resolve(root, "packages/site-runtime/src/research-markdown.ts"),
  "utf8"
);
const pageTextSrc = readFileSync(
  resolve(root, "skills/lion-research/scripts/page-text.mjs"),
  "utf8"
);
const gitattributesSrc = readFileSync(resolve(root, ".gitattributes"), "utf8");

const replayUsesPlainSort = replaySrc.includes(".sort()");
const viewerUsesPlainSort = viewerSrc.includes(".sort()");
const researchTopicsMatch = markdownSrc.match(RESEARCH_TOPICS_RE);
const flatTopicCount = researchTopicsMatch
  ? JSON.parse(researchTopicsMatch[1]).length
  : 0;

const pageTextHasTimeout = PAGE_TIMEOUT_RE.test(pageTextSrc);
const pageTextHasByteCap = PAGE_BYTE_CAP_RE.test(pageTextSrc);
const pageTextHasSsrfGuard = PAGE_SSRF_RE.test(pageTextSrc);

const metricsFiles = readdirSync(resolve(root, "packages/metrics/src"));
const skillScripts = readdirSync(resolve(root, "skills/lion-research/scripts"));
const discoveryHarvesterFiles = [...metricsFiles, ...skillScripts].filter((f) =>
  HARVESTER_FILE_RE.test(f)
);

const uxPatternRuns = runFolders.filter((r) => UX_RUN_RE.test(r));

const lines = [
  `# Lion nonstop-research host audit (${commit}, @lionlang/core ${coreVersion})`,
  `run_folders_count=${runFolders.length}`,
  `step_files_count=${stepFiles.length}`,
  `source_files_count=${sourcesStats.files}`,
  `sources_total_bytes=${sourcesStats.bytes}`,
  `sources_avg_bytes_per_run=${avgSourceBytesPerRun}`,
  `sources_avg_kb_per_run=${avgSourceKbPerRun}`,
  `steps_total_bytes=${stepsStats.bytes}`,
  `docs_research_html_bytes=${researchViewerBytes}`,
  `docs_research_html_kb_per_run=${researchViewerKbPerRun}`,
  `lexicographic_sort_index_99_ru_frame=${indexOf99}`,
  `lexicographic_sort_index_100_ru_lion=${indexOf100}`,
  `lexicographic_sort_three_digit_before_11_count=${threeDigitBefore11.length}`,
  `lexicographic_sort_three_digit_before_11_list=${threeDigitBefore11.join(",")}`,
  `step_numeric_prefix_collision_count=${collidedNumbers.length}`,
  `step_numeric_prefix_collisions=${collidedNumbers.map((c) => `${c.num}(${c.prefixes.join("+")})`).join(" ")}`,
  `replay_mjs_uses_plain_lexicographic_sort=${replayUsesPlainSort}`,
  `research_viewer_uses_plain_lexicographic_sort=${viewerUsesPlainSort}`,
  `research_markdown_flat_topic_buckets=${flatTopicCount}`,
  `ux_pattern_research_runs_count=${uxPatternRuns.length}`,
  `discovery_harvester_files_count=${discoveryHarvesterFiles.length}`,
  `page_text_has_timeout=${pageTextHasTimeout}`,
  `page_text_has_byte_cap=${pageTextHasByteCap}`,
  `page_text_has_ssrf_guard=${pageTextHasSsrfGuard}`,
  `has_live_datalog_research_model=${existsSync(resolve(root, "research/steps/01-frame.src.json"))}`,
  `has_quote_and_report_verifiers=${existsSync(resolve(root, "skills/lion-research/scripts/check-quotes.mjs")) && existsSync(resolve(root, "skills/lion-research/scripts/check-report.mjs"))}`,
  `has_readme_semantic_merge_driver=${gitattributesSrc.includes("research/README.md merge=lion-generated")}`,
  `has_worktree_merge_main=${existsSync(resolve(root, "packages/metrics/src/merge-main.ts"))}`,
  `has_bayesian_abstention_and_evolution=${existsSync(resolve(root, "packages/metrics/src/bayesian-posterior.ts")) && existsSync(resolve(root, "packages/metrics/src/evolution-search.ts"))}`,
  `has_agent_hitl_and_env_scrubbed_exec=${existsSync(resolve(root, "packages/agent/src/harness.json")) && existsSync(resolve(root, "packages/agent/src/runtime.ts"))}`,
];

console.log(lines.join("\n"));
