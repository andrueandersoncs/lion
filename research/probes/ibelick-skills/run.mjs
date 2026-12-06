#!/usr/bin/env node
// Host codebase audit probe for the `ibelick-skills` research run.
// Measures concrete Lion skills, loopback server hardening, transcript redaction,
// @lionlang/ui formal craft/VDOM rules, <lion-rex-canvas> gestures, site-runtime
// metadata, and @lionlang/core purity at HEAD.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitOrSnapshot } from "../safe-runner.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..", "..");

const LINE_SPLIT_RE = /\r?\n/;
const BUILTIN_SKILL_KEY_RE = /"[a-z0-9-]+":\s+[a-zA-Z0-9]+Skill\b/g;
const RAW_UX_RULE_RE = /\["rule",\s*\["raw_ux_violation"/g;
const SECRET_SHAPE_RULE_RE = /"keepGroup1":/g;
const HOST_PIN_RE = /req\.headers\.host\s*!==|headers\["host"\]\s*!==/i;
const SEC_FETCH_SITE_RE = /sec-fetch-site/i;
const STRICT_COOKIE_RE = /HttpOnly;\s*SameSite=Strict/i;
const CSP_FRAME_NONE_RE = /frame-ancestors\s+'none'/i;
const NOSNIFF_RE = /x-content-type-options[\s\S]{0,40}nosniff/i;
const CORP_SAME_ORIGIN_RE =
  /cross-origin-resource-policy[\s\S]{0,40}same-origin/i;
const WILDCARD_CORS_RE = /access-control-allow-origin["']?\s*[:=]\s*["']\*/i;
const QUERY_TOKEN_RE = /searchParams\.get\(["']token["']\)/;
const ANSI_ESCAPE_RE = /\\x1b|\\u001b|\\u001B/;
const BIDI_CONTROL_RE = /202e|200b|e0000/i;
const SENSITIVE_FILE_RE = /isSensitiveFile|\.npmrc|\.tfstate/;
const MAX_TEXT_CAP_RE = /MAX_TEXT|slice\(0,\s*\d/;
const REVIEW_HASH_RE = /reviewOf|--reviewed/;
const OVERSCROLL_RE = /overscroll-behavior/i;
const POINTER_CANCEL_RE = /pointercancel|lostpointercapture/i;
const RAF_RE = /requestAnimationFrame/;
const KEYDOWN_RE = /keydown/;
const LOCAL_STORAGE_RE = /localStorage/;
const CANONICAL_RE = /rel="canonical"/i;
const OG_IMAGE_RE = /property="og:image"/i;
const TWITTER_IMAGE_RE = /name="twitter:image"/i;
const SUMMARY_LARGE_IMAGE_RE = /summary_large_image/i;
const CDP_PIPE_RE = /remote-debugging-pipe/;
const DESIGN_MD_PARSE_RE = /DESIGN\.md/;
const CORE_FORBIDDEN_RE =
  /node:child_process|node:http|remote-debugging-pipe|ffmpeg/;

const readRel = (relPath) => readFileSync(join(REPO_ROOT, relPath), "utf8");

const listFilesRecursive = (dirAbs, results = []) => {
  if (!existsSync(dirAbs)) {
    return results;
  }
  for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".git" ||
      entry.name === ".cache"
    ) {
      continue;
    }
    const full = join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      listFilesRecursive(full, results);
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
};

const countMatches = (text, re) => (text.match(re) ?? []).length;

const auditServer = (relPath) => {
  const src = readRel(relPath);
  return {
    corpSameOrigin: CORP_SAME_ORIGIN_RE.test(src) ? 1 : 0,
    cspFrameAncestorsNone: CSP_FRAME_NONE_RE.test(src) ? 1 : 0,
    hostPinning: HOST_PIN_RE.test(src) ? 1 : 0,
    nosniffHeader: NOSNIFF_RE.test(src) ? 1 : 0,
    path: relPath,
    queryStringToken: QUERY_TOKEN_RE.test(src) ? 1 : 0,
    secFetchSite: SEC_FETCH_SITE_RE.test(src) ? 1 : 0,
    strictCookieAuth: STRICT_COOKIE_RE.test(src) ? 1 : 0,
    wildcardCors: WILDCARD_CORS_RE.test(src) ? 1 : 0,
  };
};

const main = () => {
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  const coreVersion = JSON.parse(readRel("packages/core/package.json")).version;
  const cliVersion = JSON.parse(readRel("packages/cli/package.json")).version;

  // 1. Lion skills/ audit
  const skillsDir = join(REPO_ROOT, "skills");
  const skillNames = readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const skillStats = skillNames.map((name) => {
    const file = join(skillsDir, name, "SKILL.md");
    const raw = readFileSync(file, "utf8");
    const lines = raw.split(LINE_SPLIT_RE).length;
    const bytes = statSync(file).size;
    return { bytes, lines, name, over500: lines > 500 };
  });
  const skillsOver500Count = skillStats.filter((s) => s.over500).length;
  const manifestPaths = [
    ".claude-plugin/plugin.json",
    ".claude-plugin/marketplace.json",
    "opencode.json",
  ];
  const presentManifests = manifestPaths.filter((p) =>
    existsSync(join(REPO_ROOT, p))
  ).length;
  const skillPolicyFiles = readdirSync(join(REPO_ROOT, "policy", "invariants"))
    .filter((f) => f.includes("skill"))
    .sort();

  // 2. Loopback HTTP server hardening audit
  const servers = [
    auditServer("packages/metrics/src/ops-server.ts"),
    auditServer("packages/rex/src/bridge.ts"),
    auditServer("packages/cli/src/server.ts"),
  ];
  const serversWithHostPin = servers.reduce((s, r) => s + r.hostPinning, 0);
  const serversWithSecFetchSite = servers.reduce(
    (s, r) => s + r.secFetchSite,
    0
  );
  const serversWithStrictCookie = servers.reduce(
    (s, r) => s + r.strictCookieAuth,
    0
  );
  const serversWithCsp = servers.reduce(
    (s, r) => s + r.cspFrameAncestorsNone,
    0
  );
  const serversWithNosniff = servers.reduce((s, r) => s + r.nosniffHeader, 0);
  const serversWithWildcardCors = servers.reduce(
    (s, r) => s + r.wildcardCors,
    0
  );

  // 3. Diagnostic redaction & review-gated export audit
  const diagSrc = readRel("packages/agent/src/diagnostics.ts");
  const diagRuleCount = countMatches(diagSrc, SECRET_SHAPE_RULE_RE);
  const diagHasAnsiStrip = ANSI_ESCAPE_RE.test(diagSrc) ? 1 : 0;
  const diagHasBidiStrip = BIDI_CONTROL_RE.test(diagSrc) ? 1 : 0;
  const diagHasSensitiveFile = SENSITIVE_FILE_RE.test(diagSrc) ? 1 : 0;
  const diagHasMaxTextCap = MAX_TEXT_CAP_RE.test(diagSrc) ? 1 : 0;
  const diagHasReviewHash = REVIEW_HASH_RE.test(diagSrc) ? 1 : 0;

  // 4. @lionlang/ui formal craft/VDOM & DESIGN.md audit
  const uiSkillsSrc = readRel("packages/ui/src/skills.ts");
  const uiCraftSrc = readRel("packages/ui/src/craft-rules.ts");
  const uiVdomSrc = readRel("packages/ui/src/vdom-verify.ts");
  const builtinUiSkillsCount = countMatches(uiSkillsSrc, BUILTIN_SKILL_KEY_RE);
  const craftDatalogRuleCount = countMatches(uiCraftSrc, RAW_UX_RULE_RE);
  const vdomDatalogRuleCount = countMatches(uiVdomSrc, RAW_UX_RULE_RE);
  const uiSrcFiles = listFilesRecursive(join(REPO_ROOT, "packages/ui/src"));
  const uiHasCdpCheck = uiSrcFiles.some((f) =>
    CDP_PIPE_RE.test(readFileSync(f, "utf8"))
  )
    ? 1
    : 0;
  const uiHasDesignMdSync = uiSrcFiles.some((f) =>
    DESIGN_MD_PARSE_RE.test(readFileSync(f, "utf8"))
  )
    ? 1
    : 0;
  const designMdFiles = listFilesRecursive(join(REPO_ROOT, "packages")).filter(
    (f) => f.endsWith("/DESIGN.md")
  );

  // 5. <lion-rex-canvas> gesture & layout audit
  const rexCanvasSrc = readRel("packages/rex/src/canvas-element.ts");
  const rexCanvasKernelSrc = readRel("packages/rex/src/canvas-kernel.ts");
  const rexCombined = `${rexCanvasSrc}\n${rexCanvasKernelSrc}`;
  const rexHasOverscroll = OVERSCROLL_RE.test(rexCombined) ? 1 : 0;
  const rexHasPointerCancel = POINTER_CANCEL_RE.test(rexCanvasSrc) ? 1 : 0;
  const rexHasRafBatching = RAF_RE.test(rexCanvasSrc) ? 1 : 0;
  const rexHasKeyNav = KEYDOWN_RE.test(rexCanvasSrc) ? 1 : 0;
  const rexHasLocalStorage = LOCAL_STORAGE_RE.test(rexCanvasSrc) ? 1 : 0;

  // 6. @lionlang/site-runtime SEO & social card metadata audit
  const indexHtmlSrc = readRel("packages/site-runtime/src/render-index.ts");
  const blogHtmlSrc = readRel("packages/site-runtime/src/render-blog.ts");
  const indexHasCanonical = CANONICAL_RE.test(indexHtmlSrc) ? 1 : 0;
  const indexHasOgImage = OG_IMAGE_RE.test(indexHtmlSrc) ? 1 : 0;
  const indexHasSummaryLarge = SUMMARY_LARGE_IMAGE_RE.test(indexHtmlSrc)
    ? 1
    : 0;
  const blogHasCanonical = CANONICAL_RE.test(blogHtmlSrc) ? 1 : 0;
  const blogHasOgImage = OG_IMAGE_RE.test(blogHtmlSrc) ? 1 : 0;
  const blogHasTwitterImage = TWITTER_IMAGE_RE.test(blogHtmlSrc) ? 1 : 0;
  const blogHasSummaryLarge = SUMMARY_LARGE_IMAGE_RE.test(blogHtmlSrc) ? 1 : 0;

  // 7. @lionlang/core in-memory purity check
  const coreSrcFiles = listFilesRecursive(
    join(REPO_ROOT, "packages/core/src")
  ).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const coreForbiddenHits = coreSrcFiles.filter((f) =>
    CORE_FORBIDDEN_RE.test(readFileSync(f, "utf8"))
  ).length;

  // 8. Saved ibelick/skills primary source verification
  const savedIsSources = readdirSync(join(REPO_ROOT, "research/sources"))
    .filter((f) => f.startsWith("is-") && f.endsWith(".txt"))
    .sort();
  const savedSkillDocs = savedIsSources.filter((f) =>
    f.startsWith("is-skill-")
  ).length;
  const savedExtSources = savedIsSources.filter((f) =>
    f.startsWith("is-ext-")
  ).length;

  const lines = [
    `Lion host audit probe for ibelick-skills run at commit ${commit} (@lionlang/core ${coreVersion}, @lionlang/cli ${cliVersion}), 2026-12-05.`,
    "",
    "== 1. Lion skills/ & progressive-disclosure audit",
    `lion_skills_count: ${skillStats.length}`,
    ...skillStats.map(
      (s) =>
        `  skill ${s.name}: ${s.lines} lines, ${s.bytes} bytes (over_500_lines=${s.over500})`
    ),
    `lion_skills_over_500_lines: ${skillsOver500Count}`,
    `lion_cross_harness_manifests_present: ${presentManifests} of ${manifestPaths.length}`,
    `lion_skill_policy_invariants: ${skillPolicyFiles.length}`,
    "",
    "== 2. Loopback HTTP server hardening audit (ops-server, rex-bridge, cli-server)",
    ...servers.map(
      (s) =>
        `  ${s.path}: host_pin=${s.hostPinning} sec_fetch_site=${s.secFetchSite} strict_cookie=${s.strictCookieAuth} csp_frame_none=${s.cspFrameAncestorsNone} nosniff=${s.nosniffHeader} corp=${s.corpSameOrigin} wildcard_cors=${s.wildcardCors} query_token=${s.queryStringToken}`
    ),
    `lion_loopback_servers_audited: ${servers.length}`,
    `lion_loopback_servers_with_host_pinning: ${serversWithHostPin}`,
    `lion_loopback_servers_with_sec_fetch_site: ${serversWithSecFetchSite}`,
    `lion_loopback_servers_with_strict_cookie: ${serversWithStrictCookie}`,
    `lion_loopback_servers_with_csp_frame_none: ${serversWithCsp}`,
    `lion_loopback_servers_with_nosniff: ${serversWithNosniff}`,
    `lion_loopback_servers_with_wildcard_cors: ${serversWithWildcardCors}`,
    "",
    "== 3. Diagnostic transcript redaction & review-code gate audit (@lionlang/agent)",
    `agent_diagnostic_secret_shape_rules: ${diagRuleCount}`,
    `agent_diagnostic_ansi_strip: ${diagHasAnsiStrip}`,
    `agent_diagnostic_bidi_control_strip: ${diagHasBidiStrip}`,
    `agent_diagnostic_sensitive_file_filter: ${diagHasSensitiveFile}`,
    `agent_diagnostic_max_text_redos_cap: ${diagHasMaxTextCap}`,
    `agent_diagnostic_review_hash_gate: ${diagHasReviewHash}`,
    "",
    "== 4. @lionlang/ui formal craft/VDOM verification & DESIGN.md audit",
    `ui_builtin_formal_skills: ${builtinUiSkillsCount}`,
    `ui_craft_datalog_rules: ${craftDatalogRuleCount}`,
    `ui_vdom_datalog_rules: ${vdomDatalogRuleCount}`,
    `ui_cdp_rendered_check_gate: ${uiHasCdpCheck}`,
    `ui_design_md_token_sync: ${uiHasDesignMdSync}`,
    `repo_design_md_files_count: ${designMdFiles.length}`,
    ...designMdFiles.map(
      (f) => `  design_md: ${f.slice(REPO_ROOT.length + 1)}`
    ),
    "",
    "== 5. <lion-rex-canvas> spatial canvas gesture & persistence audit",
    `rex_canvas_overscroll_guard: ${rexHasOverscroll}`,
    `rex_canvas_pointer_cancel_recovery: ${rexHasPointerCancel}`,
    `rex_canvas_raf_batching: ${rexHasRafBatching}`,
    `rex_canvas_keyboard_camera_nav: ${rexHasKeyNav}`,
    `rex_canvas_local_storage_layout: ${rexHasLocalStorage}`,
    "",
    "== 6. @lionlang/site-runtime SEO & social card metadata audit",
    `site_index_has_canonical: ${indexHasCanonical}`,
    `site_index_has_og_image: ${indexHasOgImage}`,
    `site_index_has_summary_large_image: ${indexHasSummaryLarge}`,
    `site_blog_has_canonical: ${blogHasCanonical}`,
    `site_blog_has_og_image: ${blogHasOgImage}`,
    `site_blog_has_twitter_image: ${blogHasTwitterImage}`,
    `site_blog_has_summary_large_image: ${blogHasSummaryLarge}`,
    "",
    "== 7. @lionlang/core in-memory purity audit",
    `core_non_test_ts_files: ${coreSrcFiles.length}`,
    `core_forbidden_io_or_cdp_hits: ${coreForbiddenHits}`,
    "",
    "== 8. ibelick/skills saved primary source inventory",
    `ibelick_saved_source_files: ${savedIsSources.length}`,
    `ibelick_saved_skill_md_files: ${savedSkillDocs}`,
    `ibelick_saved_external_corroboration_files: ${savedExtSources}`,
  ];

  emitOrSnapshot(
    REPO_ROOT,
    "research/sources/lion-host-is-20261205.txt",
    `${lines.join("\n")}\n`
  );
};

main();
