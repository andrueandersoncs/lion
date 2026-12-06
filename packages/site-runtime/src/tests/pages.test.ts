/**
 * What the pages of lionlang.dev decide without a page: which section of a
 * document "On this page" marks as the one being read, and how an example
 * shows how long its program ran.
 *
 * A page here is a model: headings at places down a document that can scroll
 * so far, moved the way a browser moves it.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { slugifyHeading, vnodeToHtml } from "@lionlang/ui/html";
import {
  parseInlineProse,
  renderUiToHtml,
  type UiNode,
} from "@lionlang/ui/ssr";
import { Arbitrary, Effect, Schema } from "effect";
import { sectionBeingRead, timeLabel } from "../../../../docs/pure.js";
import { evaluateSource } from "../evaluate.ts";
import {
  BLOG_SITE_ORIGIN,
  type BlogBlock,
  type BlogPost,
  renderBlogBlockHtml,
  renderBlogFiles,
  renderBlogIndexHtml,
  renderBlogPostHtml,
} from "../render-blog.ts";
import {
  canonicalQuestionKey,
  extractNoteOrder,
  formatQuestionLabel,
  IMPROVEMENT_SITE_ORIGIN,
  type ImprovementRecord,
  isBetterMetricValue,
  loadImprovementRecord,
  renderImprovementHtml,
} from "../render-improvement.ts";
import { renderIndexHtml } from "../render-index.ts";
import { renderUiNodeToHtml } from "../render-ui-html.ts";
import {
  ARTIFACT_SPECS,
  countUiPrimitives,
  expandSiteCatalogTokens,
  renderSiteFooter,
  renderSiteNav,
  siteNavLinksFor,
} from "../site-catalog.ts";

const OPTIONS = { arbitrary: { runs: 300 } };
const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc=)[^>]*>/;
const SPEC_IDENT_RE = /[A-Za-z_][A-Za-z0-9_]*/g;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

interface Page {
  /** How far the page can scroll. */
  readonly end: number;
  /** Each heading's scroll-margin-top. */
  readonly margins: readonly number[];
  /** The page's scroll-padding-top. */
  readonly padding: number;
  /** How far down the document each section's heading is. */
  readonly places: readonly number[];
}

const MARGINS = [0, 16, 88, 120];
const MOST_SECTIONS = 8;
/** Headings are at least a line apart. */
const LINE = 24;

/**
 * How far a link to a section would scroll the page if the page could scroll
 * any distance: until the heading is the page's scroll padding and its own
 * scroll margin below the top of the window, as CSS says.
 */
const wants = (
  { margins, padding, places }: Omit<Page, "end">,
  section: number
) => (places[section] as number) - padding - (margins[section] as number);

/**
 * A document of one to eight sections in a window. Its headings share one
 * scroll margin, as the site's do, or each has its own. Places are in half
 * pixels, since a browser lays out between pixels. One page in three can
 * scroll just as far as a link to one of its sections wants, so that the
 * link leaves the page at its end.
 */
const page = (shared: boolean) =>
  Arbitrary.map(
    Arbitrary.all([
      int(0, 1200),
      Arbitrary.array(int(2 * LINE, 1800), { maxLength: MOST_SECTIONS - 1 }),
      Arbitrary.array(int(0, MARGINS.length - 1), {
        maxLength: MOST_SECTIONS,
        minLength: MOST_SECTIONS,
      }),
      int(0, 120),
      int(200, 1400),
      int(0, 3000),
      int(0, 3 * MOST_SECTIONS - 1),
    ]),
    ([first, gaps, picks, padding, height, tail, fit]): Page => {
      const places = [first / 2];
      for (const gap of gaps) {
        places.push((places.at(-1) as number) + gap / 2);
      }
      const margins = places.map(
        (_, at) => MARGINS[picks[shared ? 0 : at] as number] as number
      );
      const laid = { margins, padding, places };
      const length = (places.at(-1) as number) + LINE + tail / 2;
      const end =
        fit < MOST_SECTIONS
          ? wants(laid, fit % places.length)
          : length - height;
      return { ...laid, end: Math.max(0, end) };
    }
  );

/** Where following a link to a section leaves the page. */
const leaves = (document: Page, section: number) =>
  Math.min(document.end, Math.max(0, wants(document, section)));

/** The section being read with the page scrolled so far, after a link or not. */
const read = (
  { end, margins, padding, places }: Page,
  scrolled: number,
  link = { leftAt: 0, named: -1 }
) =>
  sectionBeingRead({
    end,
    margins,
    padding,
    scrolled,
    tops: places.map((place) => place - scrolled),
    ...link,
  });

/** A place to scroll to, as a share of how far the page can scroll. */
const share = int(0, 1000);
const scrolledTo = ({ end }: Page, part: number) => (end * part) / 1000;

const section = int(0, MOST_SECTIONS - 1);

describe("the section being read", () => {
  it.prop(
    "is the one a link was followed to, wherever that leaves the page",
    { document: page(false), pick: section },
    ({ document, pick }) => {
      const named = pick % document.places.length;
      const leftAt = leaves(document, named);
      expect(read(document, leftAt, { leftAt, named })).toBe(named);
    },
    OPTIONS
  );

  it.prop(
    "is the same for a reader who scrolls to where a link leaves the page, and the one before for a reader who stops short",
    { document: page(true), pick: section },
    ({ document, pick }) => {
      const named = pick % document.places.length;
      const wanted = wants(document, named);
      if (wanted < 0 || wanted > document.end) {
        // The page cannot scroll there, so no reader can either.
        return;
      }
      const last = document.places.length - 1;
      // At its end, a page that scrolls is past every heading it can reach.
      const atEnd = wanted > 0 && wanted >= document.end - 1;
      expect(read(document, wanted)).toBe(atEnd ? last : named);
      if (wanted >= 2) {
        expect(read(document, wanted - 2)).toBe(named - 1);
      }
    },
    OPTIONS
  );

  it.prop(
    "never goes back as the page scrolls down",
    { document: page(false), from: share, to: share },
    ({ document, from, to }) => {
      const higher = scrolledTo(document, Math.min(from, to));
      const lower = scrolledTo(document, Math.max(from, to));
      expect(read(document, higher)).toBeLessThanOrEqual(read(document, lower));
    },
    OPTIONS
  );

  it.prop(
    "is the last at the end of a page that scrolls, and none while every heading is below where a link would put it",
    { document: page(false) },
    ({ document }) => {
      const last = document.places.length - 1;
      if (document.end > 0) {
        expect(read(document, document.end)).toBe(last);
      }
      const reached = document.places.some((_, at) => wants(document, at) <= 1);
      if (!reached) {
        expect(read(document, 0)).toBe(-1);
      }
    },
    OPTIONS
  );

  it.prop(
    "does not depend on a link once the page has moved from where the link left it",
    { document: page(false), part: share, pick: section },
    ({ document, part, pick }) => {
      const named = pick % document.places.length;
      const leftAt = leaves(document, named);
      const scrolled = scrolledTo(document, part);
      if (scrolled !== leftAt) {
        expect(read(document, scrolled, { leftAt, named })).toBe(
          read(document, scrolled)
        );
      }
    },
    OPTIONS
  );
});

/**
 * A time a clock can measure, in milliseconds: none at all, under one, one,
 * a few, ten, or many. A coarse clock often sees no time pass over a short
 * program.
 */
const measured = Arbitrary.flatMap(int(0, 5), (pick) =>
  Arbitrary.map(
    [
      int(0, 0),
      int(1, 99),
      int(100, 100),
      int(101, 999),
      int(1000, 1000),
      int(1001, 500_000),
    ][pick] as Arbitrary.Arbitrary<number>,
    (hundredths) => hundredths / 100
  )
);

/** A program that is JSON, some of which fail when they run. */
const program = Arbitrary.map(
  Arbitrary.all([int(-50, 50), int(-50, 50), int(0, 5)]),
  ([a, b, pick]): unknown =>
    [
      a,
      ["number/add", a, b],
      ["quote", { a, b }],
      ["array/make", a, b],
      ["number/add", a, ["quote", "b"]],
      ["nothing", a],
    ][pick]
);

/** The text of a program, whole or broken so that it may not be JSON. */
const source = Arbitrary.map(
  Arbitrary.all([program, int(0, 3), int(0, 60)]),
  ([made, how, cut]) => {
    const text = JSON.stringify(made);
    return [
      text,
      text.slice(0, cut % (text.length + 1)),
      `${text}]`,
      text.replace('"', "'"),
    ][how] as string;
  }
);

const isJson = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const TENTHS = /^\d+\.\d ms$/;
const WHOLE = /^\d+ ms$/;

describe("the time an example shows", () => {
  it.prop(
    "is how long its program ran, also when the clock saw no time pass, and nothing for no time",
    { ms: measured },
    ({ ms }) => {
      const label = timeLabel(ms);
      expect(label === "<1 ms").toBe(ms < 1);
      if (ms >= 1) {
        // To a tenth of a millisecond under ten, and to a whole one from ten.
        const [form, within] = ms < 10 ? [TENTHS, 0.05] : [WHOLE, 0.5];
        expect(label).toMatch(form);
        expect(Math.abs(Number.parseFloat(label) - ms)).toBeLessThanOrEqual(
          within + 1e-9
        );
      }
      expect(timeLabel(undefined)).toBe("");
    },
    OPTIONS
  );

  it.effect.prop(
    "is there exactly when the program ran, which it does when its text is JSON",
    { text: source },
    ({ text }) =>
      Effect.gen(function* () {
        const response = yield* Effect.promise(() =>
          evaluateSource({ id: 1, source: text })
        );
        const ran = isJson(text);
        expect(response.ms !== undefined).toBe(ran);
        expect(timeLabel(response.ms) !== "").toBe(ran);
        if (!ran) {
          expect(response).toMatchObject({ ok: false });
        }
      }),
    OPTIONS
  );
});

describe("the unified site navigation and generated landing page", () => {
  const versionPick = Arbitrary.map(
    Arbitrary.all([int(0, 9), int(0, 99), int(0, 9)]),
    ([major, minor, patch]) => `${major}.${minor}.${patch}`
  );

  it.prop(
    "keeps index.html counts, dual Studio/Standalone links, building-block chips, and cross-page nav anchors consistent",
    {
      cli: versionPick,
      core: versionPick,
      flagshipTake: int(
        1,
        ARTIFACT_SPECS.filter((a) => a.group === "flagship").length
      ),
      primitives: int(10, 80),
      typesafeAi: versionPick,
      ui: versionPick,
    },
    ({ cli, core, flagshipTake, primitives, typesafeAi, ui }) => {
      const flagship = ARTIFACT_SPECS.filter(
        (a) => a.group === "flagship"
      ).slice(0, flagshipTake);
      const nonFlagship = ARTIFACT_SPECS.filter((a) => a.group !== "flagship");
      const artifacts = [...flagship, ...nonFlagship];
      const html = renderIndexHtml({
        artifacts,
        packageVersions: { cli, core, typesafeAi, ui },
        uiPrimitiveCount: primitives,
      });

      expect(html).toContain("Flagship proof apps");
      expect(html).toContain("Open Lion Studio");
      expect(html).toContain("Browse all apps in Studio");
      expect(html).toContain(`${primitives} pure JSON UI primitives`);
      expect(html).not.toContain("ui-stage.js");

      for (const app of flagship) {
        expect(html).toContain(`playground.html#preset=${app.id}`);
        expect(html).toContain(`artifacts/${app.slug}`);
      }

      for (const block of nonFlagship.filter(
        (a) => a.group === "building-blocks"
      )) {
        expect(html).toContain(`playground.html#preset=${block.id}`);
      }

      for (const page of [
        "blog",
        "docs",
        "changelog",
        "improvement",
        "research",
      ] as const) {
        const navLinks = siteNavLinksFor(page);
        expect(navLinks.some((l) => l.href === "playground.html")).toBe(true);
        expect(navLinks.some((l) => l.href === "docs.html")).toBe(true);
        expect(
          navLinks.some((l) => l.href === "artifacts/capability-atlas.html")
        ).toBe(true);
        expect(navLinks.some((l) => l.href === "blog.html")).toBe(true);
        expect(navLinks.some((l) => l.href === "research.html")).toBe(true);
        expect(
          navLinks.some(
            (l) =>
              l.href === "improvement.html" &&
              Boolean(l.current) === (page === "improvement")
          )
        ).toBe(true);
        expect(navLinks.some((l) => l.href === "llms.txt")).toBe(true);
        expect(navLinks.some((l) => l.href === "changelog.html")).toBe(true);
        for (const link of navLinks) {
          if (link.href.startsWith("index.html#")) {
            const anchorId = link.href.slice("index.html#".length);
            expect(html).toContain(`id="${anchorId}"`);
          }
        }
      }

      const nestedNav = siteNavLinksFor("blog", "../");
      expect(
        nestedNav.some((l) => l.href === "../blog.html" && l.current)
      ).toBe(true);
      expect(nestedNav.some((l) => l.href === "../docs.html")).toBe(true);
      expect(nestedNav.some((l) => l.href === "../improvement.html")).toBe(
        true
      );
      expect(
        nestedNav.some((l) => l.href === "../artifacts/capability-atlas.html")
      ).toBe(true);
      expect(renderSiteNav({ page: "improvement", scrolled: true })).toContain(
        'href="improvement.html" aria-current="page"'
      );
      expect(renderSiteFooter({ variant: "index" })).toContain(
        'href="improvement.html"'
      );
      expect(
        renderSiteFooter({ basePrefix: "../", variant: "blog" })
      ).toContain('href="../improvement.html"');
      expect(
        ARTIFACT_SPECS.some(
          (a) =>
            a.id === "capability-atlas" &&
            a.slug === "capability-atlas.html" &&
            a.exampleFile === "capability-atlas.json"
        )
      ).toBe(true);
      expect(
        nestedNav.some((l) => l.external && l.href.startsWith("https://"))
      ).toBe(true);

      expect(renderSiteNav({ page: "docs", scrolled: true })).toContain(
        'href="playground.html"'
      );
      expect(countUiPrimitives()).toBeGreaterThanOrEqual(40);

      const expanded = expandSiteCatalogTokens(
        "<p>Intro</p>\n{{ARTIFACT_CATALOG_HTML}}\n<h2>UI ({{UI_PRIMITIVE_COUNT}})</h2>",
        artifacts,
        primitives
      );
      expect(expanded).not.toContain("{{ARTIFACT_CATALOG_HTML}}");
      expect(expanded).not.toContain("{{UI_PRIMITIVE_COUNT}}");
      expect(expanded).toContain(
        `Explore all ${artifacts.length} live public artifacts`
      );
      expect(expanded).toContain(`UI (${primitives})`);
      for (const app of artifacts) {
        expect(expanded).toContain(`./artifacts/${app.slug}`);
      }
    },
    { arbitrary: { runs: 60 } }
  );
});

describe("blog renderer", () => {
  const slugArb = Arbitrary.map(
    Arbitrary.all([
      Arbitrary.schema(Schema.Literals(["jaz", "lion", "proof", "ui", "eval"])),
      int(1, 999),
    ]),
    ([prefix, n]) => `${prefix}-post-${n}`
  );
  const unsafeArb = Arbitrary.schema(
    Schema.Literals([
      "<script>alert(1)</script>",
      '"><img src=x onerror=alert(1)>',
      "Exact `proof/smt` & **100%** *verified*",
      "Zero `@lionlang/core` changes",
    ])
  );

  it.prop(
    "escapes untrusted text, emits canonical OpenGraph and Twitter/X cards, and stamps asset versions without inline JS",
    {
      body: unsafeArb,
      slug: slugArb,
      summary: unsafeArb,
      tag: unsafeArb,
      title: unsafeArb,
      version: Arbitrary.map(int(100, 9999), (n) => `v${n}`),
    },
    ({ body, slug, summary, tag, title, version }) => {
      const post: BlogPost = {
        blocks: [
          { kind: "heading", level: 2, text: title },
          { kind: "prose", text: body },
          {
            items: [{ label: tag, note: summary, value: body }],
            kind: "metrics",
          },
          { columns: [tag], kind: "table", rows: [[body]] },
          { code: body, kind: "code", label: title, lang: "json" },
          { kind: "callout", text: body, title, tone: "amber" },
          { items: [body], kind: "list" },
        ],
        date: "2026-12-04",
        slug,
        summary,
        tags: [tag],
        title,
      };

      const indexHtml = renderBlogIndexHtml([post], version);
      const postHtml = renderBlogPostHtml(post, version);
      const files = renderBlogFiles([post], version);
      const canonical = `${BLOG_SITE_ORIGIN}/blog/${encodeURIComponent(slug)}.html`;

      expect(files.map(([path]) => path)).toEqual([
        "docs/blog.html",
        `docs/blog/${slug}.html`,
      ]);
      for (const html of [indexHtml, postHtml]) {
        expect(html).not.toContain("<script>alert(1)</script>");
        expect(html).not.toContain('"><img src=x');
        expect(html).toContain(
          'name="twitter:card" content="summary_large_image"'
        );
        expect(html).not.toMatch(INLINE_SCRIPT_RE);
      }

      expect(indexHtml).toContain(`href="styles.css?v=${version}"`);
      expect(indexHtml).toContain(`src="script.js?v=${version}"`);
      expect(indexHtml).toContain(
        `href="blog/${encodeURIComponent(slug)}.html"`
      );

      expect(postHtml).toContain(`href="../styles.css?v=${version}"`);
      expect(postHtml).toContain(`src="../script.js?v=${version}"`);
      expect(postHtml).toContain(`<link rel="canonical" href="${canonical}">`);
      expect(postHtml).toContain('<meta property="og:type" content="article">');
      expect(postHtml).toContain(
        `<meta property="og:url" content="${canonical}">`
      );
      expect(postHtml).toContain("https://x.com/intent/tweet?text=");
      expect(postHtml).toContain(`data-copy-text="${canonical}"`);
      expect(postHtml).toContain('href="../blog.html"');
    },
    { arbitrary: { runs: 60 } }
  );

  const renderBlogSpec = JSON.parse(
    readFileSync(
      resolve(
        import.meta.dirname,
        "../../../../specs/site-runtime/render-blog.lion.json"
      ),
      "utf8"
    )
  ) as {
    readonly constants?: readonly {
      readonly export?: boolean;
      readonly name: string;
      readonly value?: unknown;
    }[];
    readonly functions?: readonly unknown[];
    readonly imports?: readonly {
      readonly from: string;
      readonly names?: readonly string[];
      readonly typeNames?: readonly string[];
    }[];
    readonly interfaces?: Readonly<Record<string, string>>;
    readonly types?: { readonly BlogBlock?: string };
  };
  const retiredOrUnknownKindArb = Arbitrary.map(
    Arbitrary.all([
      Arbitrary.schema(
        Schema.Literals(["html", "raw", "iframe", "script", "invalid"])
      ),
      int(1, 99),
    ]),
    ([kind, n]) => (kind === "invalid" ? `unknown-${n}` : kind)
  );

  it.prop(
    "retires the raw html BlogBlock variant from render-blog spec and rejects retired or unknown block kinds at runtime instead of emitting unescaped markup",
    {
      htmlPayload: unsafeArb,
      retiredKind: retiredOrUnknownKindArb,
      slug: slugArb,
    },
    ({ htmlPayload, retiredKind, slug }) => {
      const blockType = renderBlogSpec.types?.BlogBlock ?? "";
      expect(blockType).not.toContain('kind: "html"');
      for (const activeKind of [
        "heading",
        "prose",
        "metrics",
        "table",
        "code",
        "callout",
        "list",
      ] as const) {
        expect(blockType).toContain(`kind: "${activeKind}"`);
      }

      const retiredBlock = {
        html: htmlPayload,
        kind: retiredKind,
      } as unknown as BlogBlock;
      expect(() => renderBlogBlockHtml(retiredBlock)).toThrow(
        `Unsupported blog block kind: ${retiredKind}`
      );
      expect(() =>
        renderBlogPostHtml({
          blocks: [
            { kind: "prose", text: "Verified structured content" },
            retiredBlock,
          ],
          date: "2026-12-06",
          slug,
          summary: "Structured blog summary",
          tags: ["blog"],
          title: "Structured blog post",
        })
      ).toThrow(`Unsupported blog block kind: ${retiredKind}`);
    },
    { arbitrary: { runs: 60 } }
  );

  const validToneArb = Arbitrary.schema(
    Schema.Literals(["default", "amber", "emerald", "info", "warn"])
  );
  const badToneArb = Arbitrary.map(
    Arbitrary.all([
      Arbitrary.schema(Schema.Literals(["green", "note", "danger", "invalid"])),
      int(1, 99),
    ]),
    ([tone, n]) => (tone === "invalid" ? `unknown-${n}` : tone)
  );

  it.prop(
    "renders every supported callout tone with its exact CSS class and rejects retired or unknown callout tones at runtime",
    {
      badTone: badToneArb,
      body: unsafeArb,
      slug: slugArb,
      title: unsafeArb,
      toneChoice: validToneArb,
    },
    ({ badTone, body, slug, title, toneChoice }) => {
      const tone = toneChoice === "default" ? undefined : toneChoice;
      const validCallout: BlogBlock =
        tone === undefined
          ? { kind: "callout", text: body, title }
          : { kind: "callout", text: body, title, tone };
      const expectedClass =
        tone === undefined || tone === "amber"
          ? "blog-callout"
          : `blog-callout blog-callout-${tone}`;

      const blockHtml = renderBlogBlockHtml(validCallout);
      expect(blockHtml).toContain(`<aside class="${expectedClass}">`);
      expect(blockHtml).not.toContain("<script>alert(1)</script>");
      expect(blockHtml).not.toContain('"><img src=x');

      const postHtml = renderBlogPostHtml({
        blocks: [validCallout],
        date: "2026-12-06",
        slug,
        summary: "Callout tone alignment check",
        tags: ["blog"],
        title: "Callout tone check",
      });
      expect(postHtml).toContain(`<aside class="${expectedClass}">`);
      if (tone !== undefined && tone !== "amber") {
        expect(postHtml).toContain(`.blog-callout-${tone}`);
      }

      const invalidCallout = {
        kind: "callout",
        text: body,
        title,
        tone: badTone,
      } as unknown as BlogBlock;
      expect(() => renderBlogBlockHtml(invalidCallout)).toThrow(
        `Unsupported blog callout tone: ${badTone}`
      );
      expect(() =>
        renderBlogPostHtml({
          blocks: [invalidCallout],
          date: "2026-12-06",
          slug,
          summary: "Invalid callout tone check",
          tags: ["blog"],
          title: "Invalid callout tone check",
        })
      ).toThrow(`Unsupported blog callout tone: ${badTone}`);
    },
    { arbitrary: { runs: 60 } }
  );

  const declaredBlogSymbols = [
    ...(renderBlogSpec.imports ?? []).flatMap((imp) => [
      ...(imp.names ?? []),
      ...(imp.typeNames ?? []),
    ]),
    ...(renderBlogSpec.constants ?? [])
      .filter((c) => !c.export)
      .map((c) => c.name),
  ];
  const referencedBlogIdentifiers = new Set(
    JSON.stringify({
      constants: (renderBlogSpec.constants ?? []).map((c) => c.value),
      functions: renderBlogSpec.functions ?? [],
      interfaces: renderBlogSpec.interfaces ?? {},
      types: renderBlogSpec.types ?? {},
    }).match(SPEC_IDENT_RE) ?? []
  );
  const headingTextArb = Arbitrary.map(
    Arbitrary.all([
      Arbitrary.schema(
        Schema.Literals([
          "Verified Extraction",
          "TLA+ & SMT Proofs",
          "Benchmarks: 2026-12",
          "UI/HTML — DOM-Free",
        ])
      ),
      int(0, 99),
    ]),
    ([prefix, n]) => `${prefix} ${n}`
  );
  const headingLevelArb = Arbitrary.schema(Schema.Literals([2, 3]));

  it.prop(
    "keeps every import and private constant in render-blog spec referenced and delegates heading slugs to slugifyHeading",
    {
      headingLevel: headingLevelArb,
      headingText: headingTextArb,
      symbolIndex: int(0, Math.max(0, declaredBlogSymbols.length - 1)),
    },
    ({ headingLevel, headingText, symbolIndex }) => {
      expect(declaredBlogSymbols.length).toBeGreaterThan(0);
      const symbol = declaredBlogSymbols[symbolIndex];
      expect(symbol).toBeDefined();
      expect(referencedBlogIdentifiers.has(symbol ?? "")).toBe(true);

      const html = renderBlogBlockHtml({
        kind: "heading",
        level: headingLevel,
        text: headingText,
      });
      const expectedSlug = slugifyHeading(headingText);
      expect(html).toContain(`<h${headingLevel} id="${expectedSlug}">`);
    },
    { arbitrary: { runs: 60 } }
  );

  const inlineTokenArb = Arbitrary.schema(
    Schema.Literals(["alpha", "number/add", "proof/valid?", "a*b", "a]b"])
  );
  const inlineTailArb = Arbitrary.schema(
    Schema.Literals(["ui/prose", "parseInlineProse", "vnodeToHtml", "ok"])
  );
  const safeHrefArb = Arbitrary.schema(
    Schema.Literals([
      "#section",
      "../docs.html",
      "https://lionlang.dev/docs.html",
    ])
  );
  const unsafeHrefArb = Arbitrary.schema(
    Schema.Literals([
      "javascript:alert(1)",
      "JAVASCRIPT:void(0)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
    ])
  );
  const keyLabelArb = Arbitrary.schema(
    Schema.Literals(["Ctrl", "Cmd", "Enter", "Esc"])
  );
  const inlineBlockKindArb = Arbitrary.schema(
    Schema.Literals(["heading", "metrics", "table", "callout", "list"])
  );

  it.prop(
    "delegates blog heading, metric note, table cell, callout, and list inline formatting to @lionlang/ui parseInlineProse + vnodeToHtml with CommonMark multi-backtick code spans and safe links",
    {
      badHref: unsafeHrefArb,
      blockKind: inlineBlockKindArb,
      headingLevel: headingLevelArb,
      innerToken: inlineTokenArb,
      keyLabel: keyLabelArb,
      ordered: Arbitrary.schema(Schema.Boolean),
      safeHref: safeHrefArb,
      tailToken: inlineTailArb,
      xss: unsafeArb,
    },
    ({
      badHref,
      blockKind,
      headingLevel,
      innerToken,
      keyLabel,
      ordered,
      safeHref,
      tailToken,
      xss,
    }) => {
      const constantNames = new Set(
        (renderBlogSpec.constants ?? []).map((c) => c.name)
      );
      expect(constantNames.has("INLINE_CODE_RE")).toBe(false);
      expect(constantNames.has("INLINE_BOLD_RE")).toBe(false);
      expect(constantNames.has("INLINE_ITALIC_RE")).toBe(false);

      const rawInline = `Double \`\` \`${innerToken}\` \`\` and \`\`**\`${innerToken}\`**\`\` before \`${tailToken}\`, **\`${innerToken}\`**, [[${keyLabel}]], [docs](${safeHref}), [evil](${badHref}), and ${xss}`;
      const expectedInlineHtml = parseInlineProse(rawInline)
        .map(vnodeToHtml)
        .join("");

      const blocksByKind: Record<
        "heading" | "metrics" | "table" | "callout" | "list",
        BlogBlock
      > = {
        callout: { kind: "callout", text: rawInline, title: "Inline Parity" },
        heading: { kind: "heading", level: headingLevel, text: rawInline },
        list: { items: [rawInline], kind: "list", ordered },
        metrics: {
          items: [{ label: "Check", note: rawInline, value: "100%" }],
          kind: "metrics",
        },
        table: { columns: ["Detail"], kind: "table", rows: [[rawInline]] },
      };
      const block = blocksByKind[blockKind];

      const html = renderBlogBlockHtml(block);
      expect(html).toContain(expectedInlineHtml);
      expect(html).toContain(`<code>\`${innerToken}\`</code>`);
      expect(html).toContain(`<code>**\`${innerToken}\`**</code>`);
      expect(html).toContain(`<code>${tailToken}</code>`);
      expect(html).toContain(`<strong><code>${innerToken}</code></strong>`);
      expect(html).toContain(`<kbd>${keyLabel}</kbd>`);
      expect(html).toContain(`href="${safeHref}"`);
      if (safeHref.startsWith("https://")) {
        expect(html).toContain('rel="noopener" target="_blank"');
      }
      expect(html).toContain('<a href="#">evil</a>');
      expect(html).not.toContain("javascript:");
      expect(html).not.toContain("JAVASCRIPT:");
      expect(html).not.toContain("data:text/html");
      expect(html).not.toContain("vbscript:");
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).not.toContain('"><img src=x');
    },
    { arbitrary: { runs: 60 } }
  );

  const ssrMigratedModuleArb = Arbitrary.schema(
    Schema.Literals(["render-blog", "render-index", "render-ui-html"])
  );
  const ssrUiKindArb = Arbitrary.schema(
    Schema.Literals(["prose", "metric", "link", "heading"])
  );

  it.prop(
    "migrates render-blog, render-index, and render-ui-html from @lionlang/ui/lower-ui to DOM-free @lionlang/ui/ssr renderUiToHtml with exact HTML parity",
    {
      label: inlineTokenArb,
      moduleName: ssrMigratedModuleArb,
      safeHref: safeHrefArb,
      tail: inlineTailArb,
      uiKind: ssrUiKindArb,
    },
    ({ label, moduleName, safeHref, tail, uiKind }) => {
      const repoRoot = resolve(import.meta.dirname, "../../../..");
      const specText = readFileSync(
        join(repoRoot, `specs/site-runtime/${moduleName}.lion.json`),
        "utf8"
      );
      const tsText = readFileSync(
        join(repoRoot, `packages/site-runtime/src/${moduleName}.ts`),
        "utf8"
      );

      expect(specText).toContain('"@lionlang/ui/ssr"');
      expect(specText).toContain('"renderUiToHtml"');
      expect(specText).not.toContain("@lionlang/ui/lower-ui");
      expect(specText).not.toContain("lowerUiToVNode");

      expect(tsText).toContain("@lionlang/ui/ssr");
      expect(tsText).toContain("renderUiToHtml");
      expect(tsText).not.toContain("@lionlang/ui/lower-ui");
      expect(tsText).not.toContain("lowerUiToVNode");

      const paragraphs = [`Inspect \`${label}\` with **${tail}**`];
      expect(renderBlogBlockHtml({ kind: "prose", text: paragraphs })).toBe(
        renderUiToHtml(
          {
            $ui: "prose",
            children: [],
            props: { inline: true, text: paragraphs },
          },
          { unstyled: true }
        )
      );

      const nodeByKind: Record<typeof uiKind, UiNode> = {
        heading: {
          $ui: "heading",
          children: [],
          props: { level: 3, text: label },
        },
        link: {
          $ui: "link",
          children: [label],
          props: { className: "studio-chip", href: safeHref },
        },
        metric: {
          $ui: "metric",
          children: [],
          props: { label, value: tail },
        },
        prose: {
          $ui: "prose",
          children: [],
          props: { inline: true, text: paragraphs },
        },
      };
      const sampleNode = nodeByKind[uiKind];
      expect(renderUiNodeToHtml(sampleNode)).toBe(renderUiToHtml(sampleNode));

      const flagship = ARTIFACT_SPECS.find((a) => a.group === "flagship");
      expect(flagship).toBeDefined();
      if (flagship) {
        const indexHtml = renderIndexHtml({
          artifacts: [flagship],
          packageVersions: {
            cli: "0.14.0",
            core: "0.14.0",
            typesafeAi: "0.14.0",
            ui: "0.14.0",
          },
          uiPrimitiveCount: 47,
        });
        expect(indexHtml).toContain(
          renderUiToHtml(
            {
              $ui: "link",
              children: ["Open in Studio →"],
              props: {
                className: "package-link",
                href: `playground.html#preset=${flagship.id}`,
              },
            },
            { unstyled: true }
          )
        );
      }
    },
    { arbitrary: { runs: 60 } }
  );
});

describe("improvement record loader and DOM-free SSR renderer", () => {
  const unsafeArb = Arbitrary.schema(
    Schema.Literals([
      "<script>alert(1)</script>",
      '"><img src=x onerror=alert(1)>',
      "capability passed & <latency>",
      "proof/prove & exact rationals",
    ])
  );
  const directionArb = Arbitrary.schema(Schema.Literals(["higher", "lower"]));

  it.prop(
    "escapes untrusted strings, renders SEO/OpenGraph/Twitter metadata with zero inline JS, and marks improvement.html current in nav",
    {
      better: directionArb,
      label: unsafeArb,
      statement: unsafeArb,
      tries: unsafeArb,
      valA: int(-100, 500),
      valB: int(-100, 500),
      version: Arbitrary.map(int(100, 9999), (n) => `v${n}`),
    },
    ({ better, label, statement, tries, valA, valB, version }) => {
      expect(isBetterMetricValue("higher", valA, valA)).toBe(false);
      expect(isBetterMetricValue("lower", valA, valA)).toBe(false);
      expect(isBetterMetricValue("higher", valA, valB)).toBe(valA > valB);
      expect(isBetterMetricValue("lower", valA, valB)).toBe(valA < valB);

      expect(canonicalQuestionKey({ a: label, b: tries })).toBe(
        canonicalQuestionKey({ b: tries, a: label })
      );
      expect(formatQuestionLabel({ a: label, b: tries })).toContain(label);

      const bestVal = isBetterMetricValue(better, valB, valA) ? valB : valA;
      const record: ImprovementRecord = {
        beliefs: [
          {
            id: "b-1",
            noteFile: "02-belief.json",
            predictsCount: 3,
            statement,
            tries,
          },
        ],
        directions: [
          {
            addresses: ["p-1"],
            beliefCount: 1,
            id: tries,
            needsCount: 0,
            noteFile: "01-frame.json",
            observationNotes: 1,
            patience: 2,
            statement,
          },
        ],
        notes: [
          {
            beliefCount: 1,
            directionCount: 1,
            file: "02-run.json",
            highlights: [statement],
            id: "02-run",
            kinds: ["beliefs", "observations"],
            observationCount: 2,
            order: 2,
            problemCount: 1,
            scoreCount: 1,
            title: label,
            tries: [tries],
          },
        ],
        problems: [
          {
            id: "p-1",
            noteFile: "01-frame.json",
            questionLabel: label,
            statement,
            targetValue: String(valA),
          },
        ],
        scores: [
          {
            bestSource: "run-2",
            bestValue: bestVal,
            better,
            firstSource: "run-1",
            firstValue: valA,
            key: canonicalQuestionKey({ metric: label }),
            label,
            latestSource: "run-2",
            latestValue: valB,
            observationCount: 2,
            requiresCount: 5,
          },
        ],
        totalObservations: 2,
      };

      const html = renderImprovementHtml(record, version);
      const canonical = `${IMPROVEMENT_SITE_ORIGIN}/improvement.html`;

      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).not.toContain('"><img src=x');
      expect(html).not.toMatch(INLINE_SCRIPT_RE);
      expect(html).toContain(`<link rel="canonical" href="${canonical}">`);
      expect(html).toContain(`<meta property="og:url" content="${canonical}">`);
      expect(html).toContain(
        'name="twitter:card" content="summary_large_image"'
      );
      expect(html).toContain('href="improvement.html" aria-current="page"');
      expect(html).toContain(`href="styles.css?v=${version}"`);
      expect(html).toContain(`src="script.js?v=${version}"`);
      expect(html).toContain('id="scoreboard"');
      expect(html).toContain('id="directions"');
      expect(html).toContain('id="beliefs"');
      expect(html).toContain('id="notes"');
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "aggregates synthetic improvement/notes/*.json in natural numeric order with exact first/best/latest tracking",
    {
      better: directionArb,
      v1: int(1, 500),
      v2: int(1, 500),
      v3: int(1, 500),
    },
    ({ better, v1, v2, v3 }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-imp-notes-"));
      try {
        const notesDir = join(root, "improvement/notes");
        mkdirSync(notesDir, { recursive: true });
        writeFileSync(
          join(notesDir, "1-frame.json"),
          JSON.stringify({
            directions: [{ id: "dir-a", statement: "Improve metric" }],
            problems: [
              {
                id: "p-a",
                question: { metric: "core" },
                statement: "Too slow",
                value: v1,
              },
            ],
            scores: [{ better, question: { metric: "core" }, requires: [] }],
          })
        );
        writeFileSync(
          join(notesDir, "2-first.json"),
          JSON.stringify({
            observations: [
              {
                id: "o1",
                question: { metric: "core" },
                source: "s1",
                tries: "dir-a",
                value: v1,
              },
            ],
          })
        );
        writeFileSync(
          join(notesDir, "10-third.json"),
          JSON.stringify({
            observations: [
              {
                id: "o3",
                question: { metric: "core" },
                source: "s3",
                tries: "dir-a",
                value: v3,
              },
            ],
          })
        );
        writeFileSync(
          join(notesDir, "3-second.json"),
          JSON.stringify({
            beliefs: [
              {
                id: "b1",
                predicts: [{ question: { metric: "core" }, value: v2 }],
                statement: "Predicts v2",
                tries: "dir-a",
              },
            ],
            observations: [
              {
                id: "o2",
                question: { metric: "core" },
                source: "s2",
                tries: "dir-a",
                value: v2,
              },
            ],
          })
        );

        const rec = loadImprovementRecord(root);
        expect(extractNoteOrder("10-third.json")).toBe(10);
        expect(rec.notes.map((n) => n.order)).toEqual([10, 3, 2, 1]);
        expect(rec.totalObservations).toBe(3);
        expect(rec.scores.length).toBe(1);
        const s = rec.scores[0];
        expect(s?.firstValue).toBe(v1);
        expect(s?.latestValue).toBe(v3);
        expect(s?.bestValue).toBe(
          better === "higher" ? Math.max(v1, v2, v3) : Math.min(v1, v2, v3)
        );
        expect(rec.directions[0]?.beliefCount).toBe(1);
        expect(rec.directions[0]?.observationNotes).toBe(3);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it("loads the live repository improvement/notes/ record read-only without error", () => {
    const repoRoot = resolve(import.meta.dirname, "../../../..");
    const rec = loadImprovementRecord(repoRoot);
    expect(rec.notes.length).toBeGreaterThanOrEqual(50);
    expect(rec.scores.length).toBeGreaterThanOrEqual(20);
    expect(rec.directions.length).toBeGreaterThanOrEqual(8);
    expect(rec.totalObservations).toBeGreaterThanOrEqual(500);
    expect(rec.notes[0]?.order).toBeGreaterThan(rec.notes.at(-1)?.order ?? 0);
  });
});
