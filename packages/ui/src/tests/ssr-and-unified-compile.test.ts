import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { makeUiBindings } from "../bindings.ts";
import { compileToHtml } from "../compile.ts";
import { sanitizeHref } from "../render-rich.ts";
import { buildStaticPageHtml, renderUiToHtml } from "../ssr.ts";
import { UI_KINDS, type UiKind, type UiNode } from "../types.ts";
import { isSafeHrefProtocol } from "../vdom-kernel.ts";
import type { UiUxSpec } from "../verify.ts";

const UI_PKG_ROOT = join(import.meta.dirname, "../..");
const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc=)[^>]*>/;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const unsafeArb = pick([
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
  "Use `proof/smt` & **100%** *verified* SSR",
  "A & B < C > D",
]);

const makeSampleNodeForKind = (kind: UiKind, label: string): UiNode => ({
  $ui: kind,
  children:
    kind === "divider" || kind === "playground" || kind === "prose"
      ? []
      : [label],
  props: {
    closeAction: "close-modal",
    code: label,
    columns: ["Key", "Value"],
    data:
      kind === "chart"
        ? [{ label: "Coverage", value: 100 }]
        : { kind: "calc", proved: true },
    edges: [{ from: "a", to: "b" }],
    href: "https://lionlang.dev/docs.html",
    id: `node-${kind}`,
    items: [{ id: "1", label: "Item", title: label, value: "100%" }],
    label,
    level: 2,
    name: `demo-${kind}`,
    nodes: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
    open: true,
    options: [{ label: "One", value: "1" }],
    result: "42",
    rows: [["k", label]],
    source: '["number/add", 40, 2]',
    status: "ok",
    tabs: [{ id: "t1", label: "Overview" }],
    text: label,
    title: label,
    value: "42",
  },
});

const makeSpecWithKind = (kind: UiKind, label: string): UiUxSpec => ({
  id: `ssr-kind-${kind}`,
  title: `SSR Kind ${kind}`,
  tokens: {
    colors: {
      accent: "#f59e0b",
      bg: "#0b0c10",
      border: "#27272a",
      danger: "#e11d48",
      fg: "#f8f7f4",
      surface: "#14161f",
    },
    contrastPairs: [{ bg: "bg", fg: "fg" }],
    minTouchTarget: 44,
    spacingBase: 4,
    typeScale: { body: 16, h1: 28, h2: 22 },
  },
  views: [
    {
      id: "main",
      title: "Main",
      tree: {
        $ui: "stack",
        children: [
          {
            $ui: "heading",
            children: [`Demo ${kind}`],
            props: { id: "demo-h1", level: 1 },
          },
          makeSampleNodeForKind(kind, label),
        ],
        props: { gap: "md" },
      },
    },
  ],
});

describe("@lionlang/ui/ssr and unified static compileToHtml properties", () => {
  it.effect.prop(
    "renders and statically compiles every registered UI_KIND through the single lowerUiToVNode + vnodeToHtml pipeline without XSS leaks",
    {
      kind: pick(UI_KINDS),
      payload: unsafeArb,
    },
    ({ kind, payload }) =>
      Effect.gen(function* () {
        expect(UI_KINDS).toContain("prose");
        expect(UI_KINDS).toContain("playground");
        expect(UI_KINDS.length).toBeGreaterThanOrEqual(47);

        const bindings = makeUiBindings();
        expect(typeof bindings[`ui/${kind}`]).toBe("function");

        const node = makeSampleNodeForKind(kind, payload);
        const ssrHtml = renderUiToHtml(node);
        expect(ssrHtml).toContain(`data-ui-kind="${kind}"`);
        expect(ssrHtml).not.toContain("<script>alert(1)</script>");
        expect(ssrHtml).not.toContain('"><img src=x');

        const compiled = yield* compileToHtml(makeSpecWithKind(kind, payload), {
          mode: "static",
        });
        expect(compiled.mode).toBe("static");
        expect(compiled.html).toContain(`data-ui-kind="${kind}"`);
        expect(compiled.html).not.toContain("<script>alert(1)</script>");
        expect(compiled.html).not.toContain('"><img src=x');
      }),
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "ui/prose formats inline code/bold/italic safely and ui/playground emits hydratable playground markup",
    {
      name: pick(["arith-demo", "proof-check", "query-example"]),
      payload: unsafeArb,
      status: pick(["ok", "error"] as const),
    },
    ({ name, payload, status }) => {
      const proseHtml = renderUiToHtml({
        $ui: "prose",
        children: [],
        props: {
          lead: payload,
          text: [
            `Check \`${payload}\` with **bold** and *italic* text.`,
            payload,
          ],
          title: payload,
        },
      });
      expect(proseHtml).toContain('data-ui-kind="prose"');
      expect(proseHtml).toContain("<strong>bold</strong>");
      expect(proseHtml).toContain("<em>italic</em>");
      expect(proseHtml).toContain("<code>");
      expect(proseHtml).not.toContain("<script>alert(1)</script>");
      expect(proseHtml).not.toContain('"><img src=x');

      const playgroundHtml = renderUiToHtml({
        $ui: "playground",
        children: [],
        props: {
          name,
          result: payload,
          source: '["number/add", 1, 2]',
          status,
        },
      });
      expect(playgroundHtml).toContain(`data-playground="${name}"`);
      expect(playgroundHtml).toContain(`playground-status is-${status}`);
      expect(playgroundHtml).toContain(
        status === "error" ? "playground-result is-error" : "playground-result"
      );
      expect(playgroundHtml).not.toContain("<script>alert(1)</script>");
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "buildStaticPageHtml preserves SEO/OpenGraph/Twitter cards, renders UiNode bodies, escapes XSS, and emits zero inline scripts by default",
    {
      canonicalSlug: pick(["ssr", "blog-post", "docs-guide"]),
      payload: unsafeArb,
      theme: pick(["dark", "light"] as const),
    },
    ({ canonicalSlug, payload, theme }) => {
      const canonicalUrl = `https://lionlang.dev/${canonicalSlug}.html`;
      const html = buildStaticPageHtml({
        body: {
          $ui: "prose",
          children: [],
          props: { text: payload, title: payload },
        },
        bodyClass: "static-page",
        generatedComment: `Generated -> ${payload}`,
        meta: {
          canonicalUrl,
          description: payload,
          ogDescription: payload,
          ogSiteName: "Lion",
          ogTitle: payload,
          ogType: "article",
          ogUrl: canonicalUrl,
          themeColor: "#09090b",
          twitterCard: "summary_large_image",
          twitterDescription: payload,
          twitterTitle: payload,
        },
        scripts: [{ src: "script.js", type: "module" }],
        stylesheets: ["styles.css"],
        theme,
        title: payload,
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain(`data-lion-theme="${theme}"`);
      expect(html).toContain(`<link rel="canonical" href="${canonicalUrl}">`);
      expect(html).toContain('<meta property="og:type" content="article">');
      expect(html).toContain(
        '<meta name="twitter:card" content="summary_large_image">'
      );
      expect(html).toContain('<script type="module" src="script.js"></script>');
      expect(html).not.toMatch(INLINE_SCRIPT_RE);
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).not.toContain('"><img src=x');
      expect(html).toContain('data-ui-kind="prose"');
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "isSafeHrefProtocol and sanitizeHref accept safe site-relative paths and reject unsafe URI schemes and protocol-relative URLs",
    {
      badHref: pick([
        "",
        "//evil.example/payload",
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "vbscript:msgbox(1)",
        "file:///etc/passwd",
      ]),
      safeHref: pick([
        "https://lionlang.dev/docs.html",
        "http://127.0.0.1:3040/",
        "/docs.html",
        "#proof-apps",
        "playground.html#preset=verified-escrow",
        "../blog.html",
        "artifacts/capability-atlas.html",
      ]),
    },
    ({ badHref, safeHref }) => {
      expect(isSafeHrefProtocol(safeHref)).toBe(true);
      expect(sanitizeHref(safeHref)).toBe(safeHref);
      expect(isSafeHrefProtocol(badHref)).toBe(false);
      expect(sanitizeHref(badHref)).toBe("#");
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "packages/ui/formal-spec.lion.json and packages/ui/tla-model.lion.json pass all kernel-checked formal and TLA+ proofs",
    {
      target: pick(["formal-spec.lion.json", "tla-model.lion.json"] as const),
    },
    ({ target }) =>
      Effect.gen(function* () {
        const program = JSON.parse(
          readFileSync(join(UI_PKG_ROOT, target), "utf8")
        ) as unknown;
        const result = (yield* run(program, stdlib)) as Readonly<
          Record<string, unknown>
        >;
        expect(result.all_valid).toBe(true);
        if (target === "tla-model.lion.json") {
          expect(result.invariant_proved).toBe(true);
          expect(result.bug_bmc_caught).toBe(true);
          expect(result.liveness_holds).toBe(true);
          expect(result.refines).toBe(true);
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
