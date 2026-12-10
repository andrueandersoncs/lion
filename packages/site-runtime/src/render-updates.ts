import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildStaticPageHtml,
  escapeHtml,
  escapeHtmlAttr,
  renderUiToHtml,
} from "@lionlang/ui/ssr";
import type { BlogPost } from "./render-blog.ts";
import type { ImprovementRecord } from "./render-improvement.ts";
import { renderSiteFooter, renderSiteNav } from "./site-catalog.ts";

export interface UnifiedUpdateItem {
  readonly date: string;
  readonly href: string;
  readonly kind: UpdateItemKind;
  readonly meta: string;
  readonly sortKey: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly title: string;
}

export interface UpdatesFeedSnapshot {
  readonly blogCount: number;
  readonly improvementScoreCount: number;
  readonly items: readonly UnifiedUpdateItem[];
  readonly releaseCount: number;
  readonly researchCount: number;
  readonly topScores: readonly {
    readonly best: string;
    readonly first: string;
    readonly label: string;
    readonly latest: string;
  }[];
}

export type UpdateItemKind = "blog" | "changelog" | "improvement" | "research";

const UPDATES_CSS =
  "\n    .updates-shell { max-width: 1080px; margin: 0 auto; padding: 6.5rem 1.5rem 4rem; }\n    .updates-hero { margin-bottom: 1.75rem; }\n    .updates-eyebrow { font-family: var(--font-mono); font-size: 0.78rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent-bright); margin-bottom: 0.5rem; }\n    .updates-hero h1 { font-size: clamp(2rem, 4vw, 2.85rem); margin: 0 0 0.75rem; letter-spacing: -0.03em; }\n    .updates-lead { color: var(--muted); max-width: 68ch; line-height: 1.65; }\n    .updates-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0.85rem; margin: 1.5rem 0; }\n    .updates-kpi { padding: 1rem 1.15rem; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }\n    .updates-kpi-val { font-size: 1.65rem; font-weight: 700; color: var(--foreground); font-family: var(--font-mono); }\n    .updates-kpi-lbl { font-size: 0.82rem; color: var(--muted); margin-top: 0.25rem; }\n    .updates-kpi-sub { font-size: 0.76rem; color: var(--accent-bright); margin-top: 0.35rem; display: inline-block; text-decoration: none; }\n    .updates-controls { display: flex; flex-wrap: wrap; gap: 0.65rem; align-items: center; justify-content: space-between; margin: 1.5rem 0 1rem; padding: 0.85rem 1rem; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }\n    .updates-tabs { display: flex; flex-wrap: wrap; gap: 0.45rem; }\n    .updates-tab { font: inherit; font-size: 0.82rem; font-weight: 600; padding: 0.38rem 0.78rem; border-radius: 999px; border: 1px solid var(--border); background: transparent; color: var(--muted); cursor: pointer; }\n    .updates-tab.is-active, .updates-tab:hover { color: var(--foreground); border-color: var(--accent); background: var(--accent-muted); }\n    .updates-search { font: inherit; font-size: 0.85rem; padding: 0.42rem 0.75rem; border-radius: 8px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); min-width: 220px; flex: 1 1 220px; max-width: 340px; }\n    .updates-scoreboard { margin: 1rem 0 1.5rem; padding: 0.9rem 1.1rem; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }\n    .updates-scoreboard summary { cursor: pointer; font-weight: 600; font-size: 0.9rem; color: var(--foreground); }\n    .updates-score-table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; font-size: 0.83rem; }\n    .updates-score-table th, .updates-score-table td { text-align: left; padding: 0.45rem 0.55rem; border-bottom: 1px solid var(--border); }\n    .updates-score-table th { color: var(--muted); font-weight: 600; }\n    .updates-feed { display: grid; gap: 0.75rem; }\n    .update-card { display: block; padding: 1rem 1.15rem; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); text-decoration: none; color: inherit; transition: border-color 0.15s ease, transform 0.15s ease; }\n    .update-card:hover { border-color: var(--accent); transform: translateY(-1px); }\n    .update-card[hidden] { display: none; }\n    .update-card-top { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.4rem; font-size: 0.76rem; color: var(--muted); }\n    .update-kind { font-family: var(--font-mono); font-weight: 600; padding: 0.14rem 0.5rem; border-radius: 999px; text-transform: uppercase; font-size: 0.7rem; border: 1px solid var(--border); }\n    .update-kind-blog { color: #fbbf24; border-color: rgba(251, 191, 36, 0.35); background: rgba(251, 191, 36, 0.08); }\n    .update-kind-research { color: #60a5fa; border-color: rgba(96, 165, 250, 0.35); background: rgba(96, 165, 250, 0.08); }\n    .update-kind-improvement { color: #34d399; border-color: rgba(52, 211, 153, 0.35); background: rgba(52, 211, 153, 0.08); }\n    .update-kind-changelog { color: #c084fc; border-color: rgba(192, 132, 252, 0.35); background: rgba(192, 132, 252, 0.08); }\n    .update-title { margin: 0 0 0.35rem; font-size: 1.03rem; font-weight: 600; color: var(--foreground); }\n    .update-summary { margin: 0; font-size: 0.88rem; color: var(--muted); line-height: 1.55; }\n    .updates-pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; margin-top: 1.25rem; padding-top: 1rem; border-top: 1px solid var(--border); font-size: 0.84rem; color: var(--muted); }\n    .updates-pager-btns { display: flex; gap: 0.5rem; }\n    .updates-btn { font: inherit; font-size: 0.82rem; font-weight: 600; padding: 0.4rem 0.85rem; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--foreground); cursor: pointer; }\n    .updates-btn:disabled { opacity: 0.45; cursor: not-allowed; }\n    .updates-empty { padding: 1.5rem; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 12px; }\n";

const truncateOneLine = (text: string, maxLen: number): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
};

const loadResearchUpdates = (
  repoRoot: string
): readonly UnifiedUpdateItem[] => {
  const runsDir = join(repoRoot, "research/runs");
  if (!existsSync(runsDir)) {
    return [];
  }
  const slugs = readdirSync(runsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const out: UnifiedUpdateItem[] = [] as UnifiedUpdateItem[];
  for (const slug of slugs) {
    const reportPath = join(runsDir, slug, "report.md");
    if (!existsSync(reportPath)) {
      continue;
    }
    const raw = readFileSync(reportPath, "utf8");
    const lines = raw.split("\n");
    const headingLine = lines.find((l) => l.startsWith("# "));
    const title = headingLine ? headingLine.replace(/^#\s+/, "").trim() : slug;
    const dateMatch = raw.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const date = dateMatch?.[1] ?? "2026-12-01";
    const summaryLine =
      lines.find(
        (l) =>
          l.trim().length > 24 &&
          !l.startsWith("#") &&
          !l.startsWith("|") &&
          !l.startsWith("```")
      ) ?? `Research run ${slug} evaluated in Lion's logic database.`;
    out.push({
      date,
      href: `research.html#run=${encodeURIComponent(slug)}`,
      kind: "research",
      meta: `research/runs/${slug}`,
      sortKey: `${date}-r-${slug}`,
      summary: truncateOneLine(summaryLine.replace(/^[-*>\s]+/, ""), 190),
      tags: ["research", slug],
      title,
    });
  }
  return out;
};

const loadReleaseUpdates = (repoRoot: string): readonly UnifiedUpdateItem[] => {
  const relDir = join(repoRoot, "history/releases");
  if (!existsSync(relDir)) {
    return [];
  }
  const files = readdirSync(relDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse();
  const out: UnifiedUpdateItem[] = [] as UnifiedUpdateItem[];
  for (const file of files) {
    try {
      const parsed = JSON.parse(readFileSync(join(relDir, file), "utf8")) as {
        readonly date?: string;
        readonly name?: string;
        readonly ships?: readonly string[];
        readonly summary?: string;
        readonly version?: string;
      };
      const dateMatch = file.match(/^(\d{4}-\d{2}-\d{2})/);
      const date = parsed.date ?? dateMatch?.[1] ?? "2026-01-01";
      const label = parsed.name
        ? `${parsed.name}${parsed.version ? ` ${parsed.version}` : ""}`
        : file.replace(/\.json$/, "");
      const shipCount = Array.isArray(parsed.ships) ? parsed.ships.length : 0;
      out.push({
        date,
        href: "changelog.html",
        kind: "changelog",
        meta: shipCount > 0 ? `${shipCount} shipped item(s)` : "Release",
        sortKey: `${date}-c-${file}`,
        summary: truncateOneLine(
          parsed.summary ?? `Shipped release ${label}.`,
          190
        ),
        tags: ["release", "changelog"],
        title: `Release: ${label}`,
      });
    } catch (_err) {}
  }
  return out;
};

export const loadUpdatesFeed = (
  repoRoot: string,
  blogPosts: readonly BlogPost[],
  improvement: ImprovementRecord
): UpdatesFeedSnapshot => {
  const blogItems: UnifiedUpdateItem[] = blogPosts.map((post) => ({
    date: post.date,
    href: `blog/${post.slug}.html`,
    kind: "blog",
    meta: `${post.tags.slice(0, 3).join(" · ") || "Engineering"}`,
    sortKey: `${post.date}-b-${post.slug}`,
    summary: truncateOneLine(post.summary, 190),
    tags: post.tags,
    title: post.title,
  }));
  const researchItems = loadResearchUpdates(repoRoot);
  const releaseItems = loadReleaseUpdates(repoRoot);
  const impItems: UnifiedUpdateItem[] = improvement.notes
    .slice(0, 20)
    .map((note) => ({
      date: note.file.slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/)
        ? note.file.slice(0, 10)
        : "2026-12-01",
      href: "improvement.html#notes",
      kind: "improvement",
      meta: `${note.observationCount} obs · ${note.beliefCount} beliefs`,
      sortKey: `2026-11-i-${(String(note.order)).padStart(4, "0")}-${note.file}`,
      summary: truncateOneLine(
        note.highlights[0] ?? `Improvement experiment note ${note.file}`,
        190
      ),
      tags: ["improvement", "experiment"],
      title: note.title || note.file.replace(/\.json$/, ""),
    }));
  const items = [
    ...blogItems,
    ...researchItems,
    ...releaseItems,
    ...impItems,
  ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  const topScores = improvement.scores.slice(0, 10).map((s) => ({
    best: s.bestValue === undefined ? "—" : String(s.bestValue),
    first: s.firstValue === undefined ? "—" : String(s.firstValue),
    label: s.label,
    latest: s.latestValue === undefined ? "—" : String(s.latestValue),
  }));
  return {
    blogCount: blogItems.length,
    improvementScoreCount: improvement.scores.length,
    items,
    releaseCount: releaseItems.length,
    researchCount: researchItems.length,
    topScores,
  };
};

const renderUpdateCardHtml = (item: UnifiedUpdateItem): string => {
  const kindLabel =
    item.kind === "blog"
      ? "Blog"
      : item.kind === "research"
        ? "Research"
        : item.kind === "improvement"
          ? "Improvement"
          : "Changelog";
  const searchData = `${item.title} ${item.summary} ${item.meta} ${item.tags.join(" ")} ${item.kind}`;
  return `<a class="update-card" href="${escapeHtmlAttr(item.href)}" data-kind="${escapeHtmlAttr(item.kind)}" data-search="${escapeHtmlAttr(searchData)}">\n        <div class="update-card-top">\n          <span class="update-kind update-kind-${escapeHtmlAttr(item.kind)}">${kindLabel}</span>\n          <span>${escapeHtml(item.date)}</span>\n          <span>·</span>\n          <span>${escapeHtml(item.meta)}</span>\n        </div>\n        <h2 class="update-title">${escapeHtml(item.title)}</h2>\n        <p class="update-summary">${escapeHtml(item.summary)}</p>\n      </a>`;
};

export const renderUpdatesHtml = (feed: UpdatesFeedSnapshot): string => {
  const leadHtml = renderUiToHtml(
    {
      $ui: "prose",
      children: [],
      props: {
        inline: true,
        text: [
          "One concise feed uniting Lion's engineering blog posts, formally verified research runs, empirical improvement scores, and shipped releases.",
        ],
      },
    },
    { unstyled: true }
  );
  const scoreRows = feed.topScores
    .map(
      (s) =>
        `<tr><td>${escapeHtml(s.label)}</td><td>${escapeHtml(s.first)}</td><td>${escapeHtml(s.best)}</td><td><strong>${escapeHtml(s.latest)}</strong></td></tr>`
    )
    .join("\n            ");
  const cardsHtml = feed.items.map(renderUpdateCardHtml).join("\n      ");
  const bodyHtml = `<header class="updates-hero">\n      <div class="updates-eyebrow">Unified Project Stream</div>\n      <h1>Lion Updates</h1>\n      <div class="updates-lead">${leadHtml}</div>\n    </header>\n    <section class="updates-kpis" aria-label="Summary counts">\n      <div class="updates-kpi">\n        <div class="updates-kpi-val">${feed.blogCount}</div>\n        <div class="updates-kpi-lbl">Engineering Blog Posts</div>\n        <a class="updates-kpi-sub" href="blog.html">Full blog index →</a>\n      </div>\n      <div class="updates-kpi">\n        <div class="updates-kpi-val">${feed.researchCount}</div>\n        <div class="updates-kpi-lbl">Verified Research Runs</div>\n        <a class="updates-kpi-sub" href="research.html">Interactive explorer →</a>\n      </div>\n      <div class="updates-kpi">\n        <div class="updates-kpi-val">${feed.improvementScoreCount}</div>\n        <div class="updates-kpi-lbl">Tracked Improvement Scores</div>\n        <a class="updates-kpi-sub" href="improvement.html">Full scoreboard →</a>\n      </div>\n      <div class="updates-kpi">\n        <div class="updates-kpi-val">${feed.releaseCount}</div>\n        <div class="updates-kpi-lbl">Shipped Releases</div>\n        <a class="updates-kpi-sub" href="changelog.html">Full changelog →</a>\n      </div>\n    </section>\n    <details class="updates-scoreboard">\n      <summary>Improvement Scoreboard Snapshot (Top ${feed.topScores.length} metrics)</summary>\n      <table class="updates-score-table">\n        <thead><tr><th>Metric</th><th>First</th><th>Best</th><th>Latest</th></tr></thead>\n        <tbody>\n            ${scoreRows}\n        </tbody>\n      </table>\n    </details>\n    <div class="updates-controls">\n      <div class="updates-tabs" role="group" aria-label="Filter updates by category">\n        <button type="button" class="updates-tab is-active" data-updates-filter="all" aria-pressed="true">All (${feed.items.length})</button>\n        <button type="button" class="updates-tab" data-updates-filter="blog" aria-pressed="false">Blog (${feed.blogCount})</button>\n        <button type="button" class="updates-tab" data-updates-filter="research" aria-pressed="false">Research (${feed.researchCount})</button>\n        <button type="button" class="updates-tab" data-updates-filter="improvement" aria-pressed="false">Improvement</button>\n        <button type="button" class="updates-tab" data-updates-filter="changelog" aria-pressed="false">Changelog (${feed.releaseCount})</button>\n      </div>\n      <input id="updates-search" class="updates-search" type="search" placeholder="Filter updates by title, tag, or topic..." aria-label="Filter updates">\n    </div>\n    <div id="updates-feed" class="updates-feed">\n      ${cardsHtml}\n    </div>\n    <p id="updates-empty" class="updates-empty" hidden>No updates match the current filter.</p>\n    <div class="updates-pager" aria-label="Pagination">\n      <span id="updates-page-status">Showing ${feed.items.length} updates</span>\n      <div class="updates-pager-btns">\n        <button id="updates-prev" class="updates-btn" type="button">← Previous</button>\n        <button id="updates-next" class="updates-btn" type="button">Next →</button>\n      </div>\n    </div>`;
  const description =
    "Unified Lion updates stream consolidating engineering blog posts, verified research runs, empirical improvement scores, and shipped releases.";
  const canonicalUrl = "https://lionlang.dev/updates.html";
  return buildStaticPageHtml({
    body: bodyHtml,
    bodyClass: "updates-page",
    footerHtml: renderSiteFooter({ variant: "blog" }),
    generatedComment:
      "Generated from docs-model/blog/, research/runs/, improvement/notes/, and history/releases/ by `bun run docs`. Do not edit by hand.",
    inlineCss: UPDATES_CSS,
    mainClass: "updates-shell",
    mainId: "top",
    meta: {
      alternateLlmsHref: "llms.txt",
      canonicalUrl,
      description,
      ogDescription: description,
      ogSiteName: "Lion",
      ogTitle: "Lion Updates — Blog, Research, Improvement & Releases",
      ogType: "website",
      ogUrl: canonicalUrl,
      themeColor: "#09090b",
      twitterCard: "summary_large_image",
      twitterDescription: description,
      twitterTitle: "Lion Updates — Blog, Research, Improvement & Releases",
    },
    navHtml: renderSiteNav({ page: "updates", scrolled: true }),
    preambleHtml: '    <div class="vignette" aria-hidden="true"></div>',
    preconnectFonts: true,
    scripts: [
      { src: "script.js", type: "module" },
      { src: "updates.js", type: "module" },
    ],
    stylesheets: ["styles.css"],
    title: "Lion Updates — Blog, Research, Improvement & Releases",
  });
};
