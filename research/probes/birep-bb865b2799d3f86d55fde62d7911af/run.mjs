#!/usr/bin/env node
// Host codebase audit probe for the `birep-bb865b2799d3f86d55fde62d7911af` research run.
// Audits Lion's @lionlang/ui verification rules, stylesheets, site-runtime renderers,
// docs/styles.css, skills catalog, DESIGN.md, and @lionlang/core purity against
// birep's 8 LLM UI Smells at HEAD.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..", "..");

const BUILTIN_SKILL_KEY_RE = /"[a-z0-9-]+":\s+[a-zA-Z0-9]+Skill\b/g;
const RAW_UX_RULE_RE = /\["rule",\s*\["raw_ux_violation"/g;
const CSS_VIOLATION_RULE_RE = /\["rule",\s*\["css_violation"/g;
const ANTI_SLOP_FLAG_PAIR_RE = /\["[a-zA-Z0-9]+",\s*"[^"]+"\](?=,|\])/g;
const PULSE_DOT_RE = /pulse-dot/g;
const AMBIENT_GLOW_RE = /ambient-glow/g;
const SHINE_CLASS_RE = /class="shine"/g;
const SECTION_BADGE_RE = /section-badge/g;
const DEMO_KICKER_RE = /demo-kicker/g;
const UPDATES_EYEBROW_RE = /updates-eyebrow/g;
const BLOG_KICKER_RE = /blog-kicker/g;
const BACKDROP_BLUR_RE = /backdrop-filter:\s*blur\(/g;
const INFINITE_ANIM_RE = /animation:[^;]*\binfinite\b/g;
const KEYFRAME_DECL_RE = /@keyframes\s+[a-z0-9-]+/gi;
const GRADIENT_135_RE = /linear-gradient\(\s*135deg/gi;
const BG_CLIP_TEXT_RE = /background-clip:\s*text/gi;
const BORDER_LEFT_ACCENT_RE = /border-left:\s*3px\s+solid/gi;
const REDUCED_MOTION_RE = /prefers-reduced-motion/g;
const EMOJI_RULE_RE = /icons\/emoji-as-ui-icon/;
const CARD_INCEPTION_RULE_RE = /card_inception|nested-card-inception/i;
const EYEBROW_RULE_RE = /copy\/tactical-eyebrow|eyebrow/i;
const MARKETING_COPY_RULE_RE = /copy\/marketing-buzzword|supercharge|unleash/i;
const PULSE_CSS_RULE_RE = /css\/unmotivated-infinite-pulse|pulse-dot/i;
const PURPLE_HEX_RULE_RE = /#6366f1|#8b5cf6/i;
const LIGHT_CREAM_BG_RE = /--lion-ui-bg:\s*#faf8f4/i;
const EDITORIAL_SERIF_RE = /Instrument Serif|Newsreader|Fraunces|Playfair/i;
const JETBRAINS_MONO_RE = /JetBrains Mono/i;
const TERRACOTTA_AMBER_RE = /--lion-ui-accent:\s*#b45309/i;
const DEFAULT_SANS_INTER_RE = /--lion-ui-font-sans:\s*["']?Inter["']?/i;
const HERO_EYEBROW_PULSE_RE =
  /\.lion-ui-hero-eyebrow::before\s*\{[^}]*animation:\s*lion-pulse-dot[^;]*\binfinite\b/s;
const REDUCED_MOTION_BLOCK_RE =
  /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{([\s\S]*?)\n\}/g;
const INFINITE_SELECTOR_RE =
  /([.#a-z0-9_:[=\]"'-\s,]+)\s*\{[^{}]*animation:[^;{}]*\binfinite\b[^{}]*\}/gi;
const STYLESHEET_REDUCED_MOTION_RULE_RE =
  /css\/unprotected-reduced-motion|css\/unmotivated-infinite-pulse/i;
const CORE_FORBIDDEN_UI_RE =
  /backdrop-filter|pulse-dot|ambient-glow|querySelector|LLM_UI_SMELLS/;
const CORE_FORBIDDEN_DEP_RE =
  /@lionlang\/ui|playwright|puppeteer|tailwindcss|postcss/;

const readRel = (relPath) => readFileSync(join(REPO_ROOT, relPath), "utf8");

const countMatches = (text, re) => (text.match(re) ?? []).length;

const countUnprotectedInfiniteSelectors = (cssText) => {
  const reducedBlocks = [];
  for (const match of cssText.matchAll(REDUCED_MOTION_BLOCK_RE)) {
    reducedBlocks.push(match[1] ?? "");
  }
  const combinedReduced = reducedBlocks.join("\n");
  if (
    combinedReduced.includes("*") &&
    combinedReduced.includes("animation-iteration-count: 1")
  ) {
    return 0;
  }
  let unprotected = 0;
  for (const match of cssText.matchAll(INFINITE_SELECTOR_RE)) {
    const rawSelector =
      (match[1] ?? "").trim().split("\n").at(-1)?.trim() ?? "";
    if (rawSelector.length === 0) {
      continue;
    }
    const baseSelector = rawSelector.split("::")[0]?.trim() ?? rawSelector;
    const covered =
      combinedReduced.includes(rawSelector) ||
      combinedReduced.includes(baseSelector);
    if (!covered) {
      unprotected += 1;
    }
  }
  return unprotected;
};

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

const header = probeHeader(REPO_ROOT, {
  title: "Lion live UI anti-slop host audit (birep/LLM_UI_SMELLS)",
});

const craftRulesSrc = readRel("packages/ui/src/craft-rules.ts");
const skillsSrc = readRel("packages/ui/src/skills.ts");
const vdomVerifySrc = readRel("packages/ui/src/vdom-verify.ts");
const verifySrc = readRel("packages/ui/src/verify.ts");
const renderRichSrc = readRel("packages/ui/src/render-rich.ts");
const uiStylesCss = readRel("packages/ui/src/styles.css");
const docsStylesCss = readRel("docs/styles.css");
const renderIndexSrc = readRel("packages/site-runtime/src/render-index.ts");
const renderUpdatesSrc = readRel("packages/site-runtime/src/render-updates.ts");
const renderBlogSrc = readRel("packages/site-runtime/src/render-blog.ts");
const replDesignMd = readRel("packages/repl/DESIGN.md");
const corePackageJson = JSON.parse(readRel("packages/core/package.json"));

const antiSlopFlagsSection =
  craftRulesSrc.split("const ANTI_SLOP_FLAGS")[1]?.split(";")[0] ?? "";
const craftDatalogRulesCount = countMatches(craftRulesSrc, RAW_UX_RULE_RE);
const vdomDatalogRulesCount = countMatches(vdomVerifySrc, RAW_UX_RULE_RE);
const stylesheetDatalogRulesCount = countMatches(
  verifySrc,
  CSS_VIOLATION_RULE_RE
);
const builtinUiSkillsCount = countMatches(skillsSrc, BUILTIN_SKILL_KEY_RE);
const selfDeclaredAntiSlopFlags = countMatches(
  antiSlopFlagsSection,
  ANTI_SLOP_FLAG_PAIR_RE
);

const structuralEmojiCovered = EMOJI_RULE_RE.test(craftRulesSrc) ? 1 : 0;
const structuralCardInceptionCovered = CARD_INCEPTION_RULE_RE.test(
  craftRulesSrc
)
  ? 1
  : 0;
const structuralEyebrowCovered = EYEBROW_RULE_RE.test(craftRulesSrc) ? 1 : 0;
const structuralMarketingCopyCovered = MARKETING_COPY_RULE_RE.test(
  craftRulesSrc
)
  ? 1
  : 0;
const structuralPulseCssCovered = PULSE_CSS_RULE_RE.test(verifySrc) ? 1 : 0;
const structuralPurpleHexCovered = PURPLE_HEX_RULE_RE.test(craftRulesSrc)
  ? 1
  : 0;
const structuralSmellsCoveredOf8 =
  structuralEmojiCovered +
  structuralCardInceptionCovered +
  structuralEyebrowCovered +
  structuralMarketingCopyCovered +
  structuralPulseCssCovered +
  structuralPurpleHexCovered;

const uiStylesheetReducedMotionRulePresent =
  STYLESHEET_REDUCED_MOTION_RULE_RE.test(verifySrc) ? 1 : 0;
const uiStylesheetRequiresAutoFitGrid = verifySrc.includes(
  "css/rigid-multi-column-grid"
)
  ? 1
  : 0;
const uiVerifyEmitsParentEdge = verifySrc.includes(
  '["ui_node", st.view.id, nodeId, node.$ui, parentId'
)
  ? 1
  : 0;
const uiCraftHasStaleWaiverRule = craftRulesSrc.includes(
  "governance/stale-waiver"
)
  ? 1
  : 0;

const indexPulseDotCount = countMatches(renderIndexSrc, PULSE_DOT_RE);
const indexAmbientGlowCount = countMatches(renderIndexSrc, AMBIENT_GLOW_RE);
const indexShineCount = countMatches(renderIndexSrc, SHINE_CLASS_RE);
const indexSectionBadgeCount = countMatches(renderIndexSrc, SECTION_BADGE_RE);
const indexDemoKickerCount = countMatches(renderIndexSrc, DEMO_KICKER_RE);
const indexEyebrowTotal = indexSectionBadgeCount + indexDemoKickerCount;
const updatesEyebrowCount = countMatches(renderUpdatesSrc, UPDATES_EYEBROW_RE);
const blogKickerCount = countMatches(renderBlogSrc, BLOG_KICKER_RE);
const blog135GradientCount = countMatches(renderBlogSrc, GRADIENT_135_RE);
const blogLeftAccentCount = countMatches(renderBlogSrc, BORDER_LEFT_ACCENT_RE);

const docsInfiniteAnimCount = countMatches(docsStylesCss, INFINITE_ANIM_RE);
const docsKeyframesCount = countMatches(docsStylesCss, KEYFRAME_DECL_RE);
const docsBackdropBlurCount = countMatches(docsStylesCss, BACKDROP_BLUR_RE);
const docsBgClipTextCount = countMatches(docsStylesCss, BG_CLIP_TEXT_RE);
const docsReducedMotionCount = countMatches(docsStylesCss, REDUCED_MOTION_RE);
const docsReducedMotionUniversalGuard =
  countUnprotectedInfiniteSelectors(docsStylesCss) === 0 ? 1 : 0;

const uiCssInfiniteAnimCount = countMatches(uiStylesCss, INFINITE_ANIM_RE);
const uiCssInfiniteUnprotectedByReducedMotion =
  countUnprotectedInfiniteSelectors(uiStylesCss);
const uiHeroEyebrowBakedPulse =
  renderRichSrc.includes("lion-ui-hero-eyebrow") &&
  HERO_EYEBROW_PULSE_RE.test(uiStylesCss)
    ? 1
    : 0;
const uiCssDefaultSansIsInter = DEFAULT_SANS_INTER_RE.test(uiStylesCss) ? 1 : 0;
const uiCssBackdropBlurCount = countMatches(uiStylesCss, BACKDROP_BLUR_RE);
const uiCssReducedMotionCount = countMatches(uiStylesCss, REDUCED_MOTION_RE);
const uiCssSecondOrderTells =
  (LIGHT_CREAM_BG_RE.test(uiStylesCss) ? 1 : 0) +
  (EDITORIAL_SERIF_RE.test(uiStylesCss) ? 1 : 0) +
  (JETBRAINS_MONO_RE.test(uiStylesCss) ? 1 : 0) +
  (TERRACOTTA_AMBER_RE.test(uiStylesCss) ? 1 : 0);

const skillsDirEntries = readdirSync(join(REPO_ROOT, "skills"), {
  withFileTypes: true,
})
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const hasLionUiSkill = skillsDirEntries.includes("lion-ui") ? 1 : 0;
const hasLionSkillsRoot = skillsDirEntries.includes("lion-skills-root") ? 1 : 0;

const coreNonTestFiles = listFilesRecursive(
  join(REPO_ROOT, "packages/core/src")
).filter((f) => f.endsWith(".ts") && !f.includes("/tests/"));
let coreForbiddenUiHits = 0;
for (const file of coreNonTestFiles) {
  if (CORE_FORBIDDEN_UI_RE.test(readFileSync(file, "utf8"))) {
    coreForbiddenUiHits += 1;
  }
}

const coreAllDepNames = [
  ...Object.keys(corePackageJson.dependencies ?? {}),
  ...Object.keys(corePackageJson.peerDependencies ?? {}),
];
const coreForbiddenUiDepHits = coreAllDepNames.filter((dep) =>
  CORE_FORBIDDEN_DEP_RE.test(dep)
).length;

const replDesignHasWarmWashi = replDesignMd.includes("warm-washi") ? 1 : 0;
const replDesignHasCondensedSans = replDesignMd.includes(
  "IBM Plex Sans Condensed"
)
  ? 1
  : 0;

const lines = [
  header.line,
  "",
  "=== 1. @lionlang/ui Formal Verification Baseline ===",
  `ui_builtin_formal_skills: ${builtinUiSkillsCount}`,
  `ui_craft_datalog_rules: ${craftDatalogRulesCount}`,
  `ui_vdom_datalog_rules: ${vdomDatalogRulesCount}`,
  `ui_stylesheet_datalog_rules: ${stylesheetDatalogRulesCount}`,
  `ui_self_declared_anti_slop_flags: ${selfDeclaredAntiSlopFlags}`,
  `ui_structural_smells_covered_of_8: ${structuralSmellsCoveredOf8}`,
  `ui_structural_emoji_rule_present: ${structuralEmojiCovered}`,
  `ui_structural_card_inception_rule_present: ${structuralCardInceptionCovered}`,
  `ui_structural_eyebrow_rule_present: ${structuralEyebrowCovered}`,
  `ui_structural_marketing_copy_rule_present: ${structuralMarketingCopyCovered}`,
  `ui_structural_pulse_css_rule_present: ${structuralPulseCssCovered}`,
  `ui_structural_purple_hex_rule_present: ${structuralPurpleHexCovered}`,
  `ui_stylesheet_reduced_motion_rule_present: ${uiStylesheetReducedMotionRulePresent}`,
  `ui_stylesheet_requires_auto_fit_grid: ${uiStylesheetRequiresAutoFitGrid}`,
  `ui_verify_emits_ui_node_parent_edge: ${uiVerifyEmitsParentEdge}`,
  `ui_craft_has_stale_waiver_rule: ${uiCraftHasStaleWaiverRule}`,
  "",
  "=== 2. Live Lion Site & UI Stylesheet Smell Audit ===",
  `site_index_pulse_dot_instances: ${indexPulseDotCount}`,
  `site_index_ambient_glow_instances: ${indexAmbientGlowCount}`,
  `site_index_shine_gradient_text_instances: ${indexShineCount}`,
  `site_index_eyebrow_kicker_instances: ${indexEyebrowTotal}`,
  `site_updates_eyebrow_rules: ${updatesEyebrowCount}`,
  `site_blog_kicker_rules: ${blogKickerCount}`,
  `site_blog_135deg_gradient_rules: ${blog135GradientCount}`,
  `site_blog_left_accent_border_rules: ${blogLeftAccentCount}`,
  `docs_css_infinite_animations: ${docsInfiniteAnimCount}`,
  `docs_css_keyframes_total: ${docsKeyframesCount}`,
  `docs_css_backdrop_blur_rules: ${docsBackdropBlurCount}`,
  `docs_css_bg_clip_text_rules: ${docsBgClipTextCount}`,
  `docs_css_reduced_motion_guards: ${docsReducedMotionCount}`,
  `docs_css_reduced_motion_universal_guard: ${docsReducedMotionUniversalGuard}`,
  `ui_css_infinite_animations: ${uiCssInfiniteAnimCount}`,
  `ui_css_infinite_unprotected_by_reduced_motion: ${uiCssInfiniteUnprotectedByReducedMotion}`,
  `ui_hero_eyebrow_baked_pulse: ${uiHeroEyebrowBakedPulse}`,
  `ui_css_default_sans_is_inter: ${uiCssDefaultSansIsInter}`,
  `ui_css_backdrop_blur_rules: ${uiCssBackdropBlurCount}`,
  `ui_css_reduced_motion_guards: ${uiCssReducedMotionCount}`,
  `ui_css_second_order_palette_tells: ${uiCssSecondOrderTells}`,
  "",
  "=== 3. Agent Skills Catalog, DESIGN.md & @lionlang/core Boundary ===",
  `repo_skill_directories_total: ${skillsDirEntries.length}`,
  `repo_has_lion_skills_root: ${hasLionSkillsRoot}`,
  `repo_has_lion_ui_skill: ${hasLionUiSkill}`,
  `repl_design_md_warm_washi_intentional: ${replDesignHasWarmWashi}`,
  `repl_design_md_condensed_sans: ${replDesignHasCondensedSans}`,
  `core_non_test_ts_files: ${coreNonTestFiles.length}`,
  `core_forbidden_ui_smell_scraper_hits: ${coreForbiddenUiHits}`,
  `core_forbidden_ui_dep_hits: ${coreForbiddenUiDepHits}`,
];

emitOrSnapshot(
  REPO_ROOT,
  "research/sources/lion-host-bb-20261208.txt",
  `${lines.join("\n")}\n`
);
