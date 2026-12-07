// Generated from specs/metrics/policy-site-nav-hygiene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/policy/site-nav-hygiene.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const SITE_NAV_PAGES: readonly string[] = ["docs/index.html", "docs/docs.html", "docs/updates.html", "docs/playground.html", "docs/research.html", "docs/improvement.html", "docs/changelog.html", "docs/blog.html"];

export const MAX_TOP_NAV_LINKS = 7;

const NAV_BLOCK_RE = /<nav\b[^>]*>([\s\S]*?)<\/nav>/i;

const DESKTOP_LINKS_RE = /<div\s+class="nav-links"[^>]*>([\s\S]*?)<\/div>/i;

const HREF_RE = /<a\b[^>]*\bhref="([^"]+)"/gi;

export const auditSiteNavHtml = (pagePath: string, html: string, requireUpdatesLink: boolean = true): readonly string[] => {
  const issues: string[] = [] as string[];
  const navMatch = html.match(NAV_BLOCK_RE);
  if (!(navMatch)) {
    {
      issues.push("missing-nav: page has no top <nav> element");
      return issues;
    }
  }
  const navInner = navMatch[1] ?? "";
  const desktopMatch = navInner.match(DESKTOP_LINKS_RE);
  const linkRegion = desktopMatch ? (desktopMatch[1] ?? "") : navInner;
  const hrefs: string[] = [] as string[];
  for (const m of navInner.matchAll(HREF_RE)) {
    {
      const href = ((m[1] ?? "")).trim();
      if (href.startsWith("#")) {
        {
          issues.push(`same-page-hash: nav contains non-page-changing anchor "${href}"`);
        }
      }
    }
  }
  const pageFile = basename(pagePath);
  for (const m of linkRegion.matchAll(HREF_RE)) {
    {
      const href = ((m[1] ?? "")).trim();
      hrefs.push(href);
      const norm = href.replace(/^\.\//, "");
      if (norm === pageFile) {
        {
          issues.push(`self-page-link: nav contains no-op link to current page "${href}"`);
        }
      }
    }
  }
  if (hrefs.length > MAX_TOP_NAV_LINKS) {
    {
      issues.push(`too-many-links: found ${hrefs.length} top-nav links (max ${MAX_TOP_NAV_LINKS})`);
    }
  }
  const hasUpdatesLink = hrefs.some(((h) => h.replace(/^(?:\.\.\/|\.\/)+/, "") === "updates.html"));
  if ((requireUpdatesLink && (pageFile !== "updates.html")) && !(hasUpdatesLink)) {
    {
      issues.push("missing-updates-link: top nav must link to consolidated updates.html");
    }
  }
  return issues;
};

export const collectSiteNavHygieneAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms: unknown[] = [] as unknown[];
  const root = resolve(repoRoot);
  const seen = new Set<string>();
  for (const rel of SITE_NAV_PAGES) {
    {
      seen.add(rel);
      const full = join(root, rel);
      if (!(existsSync(full))) {
        {
          atoms.push(["site_nav_hygiene_problem", ["quote", rel], ["quote", "missing"], ["quote", `${rel} does not exist`]]);
          continue;
        }
      }
      const html = readFileSync(full, "utf8");
      for (const issue of auditSiteNavHtml(rel, html, true)) {
        {
          atoms.push(["site_nav_hygiene_problem", ["quote", rel], ["quote", "nav"], ["quote", issue]]);
        }
      }
    }
  }
  const extraDirs = ["docs/blog", "docs/artifacts"];
  for (const sub of extraDirs) {
    {
      const dirPath = join(root, sub);
      if (!(existsSync(dirPath))) {
        {
          continue;
        }
      }
      const reqUpdates = sub === "docs/blog";
      for (const fname of (readdirSync(dirPath)).sort()) {
        {
          if (!(fname.endsWith(".html"))) {
            {
              continue;
            }
          }
          const rel = `${sub}/${fname}`;
          if (seen.has(rel)) {
            {
              continue;
            }
          }
          seen.add(rel);
          const html = readFileSync(join(dirPath, fname), "utf8");
          for (const issue of auditSiteNavHtml(rel, html, reqUpdates)) {
            {
              atoms.push(["site_nav_hygiene_problem", ["quote", rel], ["quote", "nav"], ["quote", issue]]);
            }
          }
        }
      }
    }
  }
  return atoms;
};

export const SITE_NAV_HYGIENE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSiteNavHygieneAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "site-nav-hygiene-problem" ? `Keep ${violation.subject} top nav <= ${MAX_TOP_NAV_LINKS} page-changing links with updates.html (${violation.detail}).` : undefined), "name": "site-nav-hygiene" };
