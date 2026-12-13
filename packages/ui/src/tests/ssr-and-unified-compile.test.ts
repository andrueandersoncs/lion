import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { makeUiBindings } from "../bindings.ts";
import { compileToHtml } from "../compile.ts";
import { vnodeToHtml } from "../html.ts";
import { sanitizeHref } from "../render-rich.ts";
import {
  buildStaticPageHtml,
  parseInlineProse,
  renderUiToHtml,
} from "../ssr.ts";
import { UI_KINDS, type UiKind, type UiNode } from "../types.ts";
import {
  isSafeHrefProtocol,
  normalizeCodeSpanContent,
} from "../vdom-kernel.ts";
import type { UiUxSpec } from "../verify.ts";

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

  it.prop(
    "ui/prose lists, inline links, nested bold+code, kbd, ui/heading data-*, ui/table structured rows, and ui/kv entries lower safely without XSS leaks",
    {
      badHref: pick([
        "javascript:alert(1)",
        "data:text/html,boom",
        "//evil.example/x",
      ]),
      entryName: pick(["number/add", "proof/valid?", "run", "watch"]),
      headingId: pick(["form-quote", "release-0-27", "guarantees-limits"]),
      keyLabel: pick(["Ctrl", "Enter", "/"]),
      ordered: pick([true, false] as const),
      safeHref: pick([
        "#logic-asking",
        "https://diataxis.fr/",
        "./playground.html",
      ]),
      xss: pick([
        "<script>alert(1)</script>",
        '"><img src=x onerror=alert(1)>',
      ]),
    },
    ({ badHref, entryName, headingId, keyLabel, ordered, safeHref, xss }) => {
      const tree: UiNode = {
        $ui: "prose",
        children: [
          {
            $ui: "heading",
            children: [],
            props: {
              data: {
                "bad key!": "drop",
                cliRelease: "0.27.0",
                release: "0.27.0",
              },
              id: headingId,
              inline: true,
              level: 2,
              text: `\`${entryName}\` ${xss}`,
            },
          },
          {
            $ui: "table",
            children: [],
            props: {
              columns: ["Fn", "Desc"],
              inline: true,
              rows: [
                {
                  cells: [`\`${entryName}\`\n\`second\``, `[see](${safeHref})`],
                  data: {
                    guaranteeLimit: "DEFAULT_MAX_BODY_BYTES",
                    guaranteeValue: "67108864",
                  },
                  entry: entryName,
                },
              ],
            },
          },
          {
            $ui: "kv",
            children: [],
            props: {
              inline: true,
              items: [
                {
                  entry: entryName,
                  label: `\`${entryName}\``,
                  value: [`**\`${entryName}\` doc**`, `Bad [link](${badHref})`],
                },
              ],
              variant: "entries",
            },
          },
        ],
        props: {
          items: [
            {
              entry: entryName,
              text: `Press [[${keyLabel}]] for [docs](${safeHref})`,
            },
            `Blocked [evil](${badHref}) and ${xss}`,
          ],
          lead: `Lead **\`${entryName}\`**`,
          ordered,
        },
      };

      const html = renderUiToHtml(tree);
      expect(html).toContain(`id="${headingId}"`);
      expect(html).toContain('data-release="0.27.0"');
      expect(html).toContain('data-cli-release="0.27.0"');
      expect(html).not.toContain("bad key!");
      expect(html).toContain(`data-entry="${entryName}"`);
      expect(html).toContain('data-guarantee-limit="DEFAULT_MAX_BODY_BYTES"');
      expect(html).toContain(`href="${safeHref}"`);
      expect(html).toContain('href="#"');
      expect(html).not.toContain("javascript:");
      expect(html).not.toContain("data:text/html");
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).not.toContain('"><img src=x');
      expect(html).toContain(`<kbd>${keyLabel}</kbd>`);
      expect(html).toContain("<strong><code>");
      expect(html).toContain("<br>");
      expect(html).toContain(
        ordered
          ? '<ol class="lion-ui-prose-list">'
          : '<ul class="lion-ui-prose-list">'
      );
      expect(html).toContain('class="lion-ui-kv-entries entries"');
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "ui/prose CommonMark double- and triple-backtick code spans preserve literal backticks without inverting subsequent code spans",
    {
      innerToken: pick(["alpha", "number/add", "proof/valid?", "a*b", "a]b"]),
      tailToken: pick(["ui/prose", "parseInlineProse", "safeDataset", "ok"]),
      xss: pick([
        "<script>alert(1)</script>",
        '"><img src=x onerror=alert(1)>',
      ]),
    },
    ({ innerToken, tailToken, xss }) => {
      const proseHtml = renderUiToHtml({
        $ui: "prose",
        children: [],
        props: {
          text: [
            `Literal \`\` \` \`\` and \`\` \`${innerToken}\` \`\` and \`\`**\`${innerToken}\`**\`\` before \`${tailToken}\`.`,
            `Unclosed \`\`prefix before \`${tailToken}\` stays balanced.`,
            `Nested **\`\` \`${innerToken}\` \`\`**, [\`\`${innerToken}\`\`](#sec), and *\`\`${innerToken}\`\`* plus \`\`\` \`\`${innerToken}\`\` \`\`\` before \`${tailToken}\`.`,
            `XSS \`\` \`${xss}\` \`\` before \`${tailToken}\`.`,
          ],
        },
      });

      expect(proseHtml).toContain("<code>`</code>");
      expect(proseHtml).toContain(`<code>\`${innerToken}\`</code>`);
      expect(proseHtml).toContain(`<code>**\`${innerToken}\`**</code>`);
      expect(proseHtml).toContain(`<code>${tailToken}</code>`);
      expect(proseHtml).toContain(
        `Unclosed \`\`prefix before <code>${tailToken}</code> stays balanced.`
      );
      expect(proseHtml).toContain(
        `<strong><code>\`${innerToken}\`</code></strong>`
      );
      expect(proseHtml).toContain(
        `<a href="#sec"><code>${innerToken}</code></a>`
      );
      expect(proseHtml).toContain(`<em><code>${innerToken}</code></em>`);
      expect(proseHtml).toContain(`<code>\`\`${innerToken}\`\`</code>`);
      expect(proseHtml).not.toContain("<script>alert(1)</script>");
      expect(proseHtml).not.toContain('"><img src=x');
      expect(proseHtml).not.toContain("<code>**</code>");

      const directInlineHtml = parseInlineProse(
        `Literal \`\` \`${innerToken}\` \`\` and [doc](#sec) and [bad](javascript:alert(1)) before \`${tailToken}\``
      )
        .map(vnodeToHtml)
        .join("");
      expect(directInlineHtml).toContain(`<code>\`${innerToken}\`</code>`);
      expect(directInlineHtml).toContain('<a href="#sec">doc</a>');
      expect(directInlineHtml).toContain('<a href="#">bad</a>');
      expect(directInlineHtml).not.toContain("javascript:");
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "normalizeCodeSpanContent enforces CommonMark 6.1 symmetric single-space stripping and all-space preservation",
    {
      core: pick(["`", "`code`", "a", "**`code`**", "x `y` z"]),
      spaces: pick([" ", "  ", "   ", "    "]),
    },
    ({ core, spaces }) => {
      expect(normalizeCodeSpanContent(` ${core} `)).toBe(core);
      expect(normalizeCodeSpanContent(`  ${core}  `)).toBe(` ${core} `);
      expect(normalizeCodeSpanContent(` ${core}`)).toBe(` ${core}`);
      expect(normalizeCodeSpanContent(`${core} `)).toBe(`${core} `);
      expect(normalizeCodeSpanContent(core)).toBe(core);
      expect(normalizeCodeSpanContent(spaces)).toBe(spaces);
      expect(normalizeCodeSpanContent(`\n${core}\n`)).toBe(core);
      expect(normalizeCodeSpanContent(`${core}\r\n${core}`)).toBe(
        `${core} ${core}`
      );
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "live SSR and unified HTML compile traces over untrusted payloads satisfy zero-inline-XSS invariant under proof/trace and proof/valid?",
    {
      kind: pick(UI_KINDS),
      payload: unsafeArb,
    },
    ({ kind, payload }) =>
      Effect.gen(function* () {
        const node = makeSampleNodeForKind(kind, payload);
        const ssrHtml = renderUiToHtml(node);
        const pageHtml = buildStaticPageHtml({
          body: ssrHtml,
          title: payload,
        });
        const compiled = yield* compileToHtml(makeSpecWithKind(kind, payload), {
          mode: "static",
        });
        const countInlineXss = (html: string) =>
          (html.match(INLINE_SCRIPT_RE) ?? []).length;

        const trace = [
          {
            bytes: ssrHtml.length,
            inlineXssCount: countInlineXss(ssrHtml),
            stage: 1,
          },
          {
            bytes: pageHtml.length,
            inlineXssCount: countInlineXss(pageHtml),
            stage: 2,
          },
          {
            bytes: compiled.html.length,
            inlineXssCount: countInlineXss(compiled.html),
            stage: 3,
          },
        ];

        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "tr",
              [
                "proof/prove",
                {
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "stage"], 1],
                      ["=", ["object/get", "s", "inlineXssCount"], 0],
                      ["number/greaterThan", ["object/get", "s", "bytes"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "inlineXssCount"], 0],
                      ["number/greaterThan", ["object/get", "s", "bytes"], 0],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "stage"],
                        ["number/add", ["object/get", "s", "stage"], 1],
                      ],
                      ["=", ["object/get", "s2", "inlineXssCount"], 0],
                    ],
                  ],
                  trace: ["quote", trace],
                },
              ],
            ],
            {
              proved: ["object/get", "tr", "proved"],
              steps: ["object/get", "tr", "steps"],
              valid: ["proof/valid?", "tr"],
            },
          ],
          stdlib
        )) as { proved: boolean; steps: number; valid: boolean };
        expect(res).toEqual({ proved: true, steps: 2, valid: true });
      }),
    { arbitrary: { runs: 15 } }
  );
});

it.prop(
  "a proof card reports the outcome independently from the replay verdict",
  {
    outcome: pick([
      [{ proved: true }, "proved"],
      [{ proved: false }, "refuted"],
      [{ holds: true }, "holds"],
      [{ holds: false }, "counterexample"],
      [{ refines: true }, "refines"],
      [{ refines: false }, "counterexample"],
      [{ satisfiable: false }, "unsat"],
      [{ satisfiable: true }, "sat"],
      [{ kind: "optimize", status: "optimal" }, "optimal"],
      [{ min: 1, max: 2 }, "bounds"],
    ] as const),
  },
  ({ outcome: [data, label] }) => {
    for (const [valid, status] of [
      [true, "verified"],
      [false, "rejected"],
      [undefined, "unchecked"],
      ["true", "unchecked"],
    ] as const) {
      const html = renderUiToHtml({
        $ui: "proof",
        props: { data, valid },
        children: [],
      });
      expect(html).toContain(`data-proof-status="${status}"`);
      expect(html).toContain(`${label} · ${status}`);
      expect(html.includes("is-ok")).toBe(valid === true);
    }
  }
);
