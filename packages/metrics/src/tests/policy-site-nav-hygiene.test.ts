import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  auditSiteNavHtml,
  MAX_TOP_NAV_LINKS,
} from "../policy/site-nav-hygiene.ts";
import { emptyFacts } from "./policy-test-helpers.ts";

const hashTarget = Arbitrary.schema(
  Schema.Literals(["#top", "#proof-apps", "#agents", "#packages", "#faq"])
);

const pageFile = Arbitrary.schema(
  Schema.Literals([
    "docs/index.html",
    "docs/docs.html",
    "docs/playground.html",
    "docs/research.html",
    "docs/changelog.html",
  ])
);

describe("site-nav-hygiene modular policy invariant", () => {
  it.prop(
    "rejects any top nav containing same-page hash anchors",
    { anchor: hashTarget, page: pageFile },
    ({ anchor, page }) => {
      const html = `<nav><div class="nav-links"><a href="${anchor}">Jump</a><a href="updates.html">Updates</a></div></nav>`;
      const issues = auditSiteNavHtml(page, html);
      expect(issues.some((i) => i.includes("same-page-hash"))).toBe(true);
    }
  );

  it.prop(
    "accepts clean slim page-changing top navs linking to updates.html",
    {
      extraCount: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ minimum: 0, maximum: MAX_TOP_NAV_LINKS - 2 })
        )
      ),
      page: pageFile,
    },
    ({ extraCount, page }) => {
      const extras = Array.from(
        { length: extraCount },
        (_, i) => `<a href="page-${i}.html">Page ${i}</a>`
      ).join("");
      const html = `<nav><div class="nav-links">${extras}<a href="updates.html">Updates</a></div></nav>`;
      expect(auditSiteNavHtml(page, html)).toEqual([]);
      expect(emptyFacts()).toBeDefined();
    }
  );

  it.prop(
    "rejects top navs exceeding MAX_TOP_NAV_LINKS",
    {
      over: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
      ),
    },
    ({ over }) => {
      const links = Array.from(
        { length: MAX_TOP_NAV_LINKS + over },
        (_, i) => `<a href="p${i}.html">P${i}</a>`
      ).join("");
      const html = `<nav><div class="nav-links">${links}<a href="updates.html">Updates</a></div></nav>`;
      expect(
        auditSiteNavHtml("docs/index.html", html).some((i) =>
          i.includes("too-many-links")
        )
      ).toBe(true);
    }
  );
});
