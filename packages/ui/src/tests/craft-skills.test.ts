/**
 * Property-based tests for the four unified real-world UI/UX skill packs:
 * - `anthropics/frontend-design` (`anthropicFrontendDesignSkill`)
 * - `emilkowalski/skills` (`emilDesignEngSkill`)
 * - `nextlevelbuilder/ui-ux-pro-max` (`uiUxProMaxSkill`)
 * - `pbakaus/impeccable` (`impeccableSkill`)
 * - `unifiedDesignCraftSkill`
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { compileToReact } from "../compile.ts";
import { createUiSession } from "../index.ts";
import { type BrowserSnapshot, verifyBrowserSnapshots } from "../oracle.ts";
import {
  anthropicFrontendDesignSkill,
  applySkillsToSpec,
  calibrateSkills,
  checkSkillConsistency,
  emilDesignEngSkill,
  impeccableSkill,
  nielsenHeuristicsSkill,
  responsiveLayoutSkill,
  type UiUxSkill,
  uiUxProMaxSkill,
  unifiedDesignCraftSkill,
  wcagAaSkill,
} from "../skills.ts";
import type { UiNode } from "../types.ts";
import {
  DEFAULT_LION_UI_TOKENS,
  type UiUxSpec,
  verifyUiProgram,
  verifyUiUx,
} from "../verify.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const makeUnifiedCraftSpec = (id = "unified-studio"): UiUxSpec => ({
  design: {
    aesthetic: "Editorial Instrument",
    colorStrategy: "restrained",
    surfaceMode: "operate",
    themeRationale: "Low-glare dark workspace with crisp daylight paper mode",
  },
  id,
  layout: {
    breakpoint: 540,
    columns: 2,
    gap: 16,
    minColumnWidth: 240,
    padding: 16,
    touchTargetHeight: 44,
    touchTargetWidth: 44,
    viewportMax: 2560,
    viewportMin: 320,
  },
  motion: {
    reducedMotionSupported: true,
    transitions: [
      {
        durationMs: 180,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        id: "popover-enter",
        kind: "dropdown",
        properties: ["transform", "opacity"],
        scaleFrom: 0.96,
      },
      {
        durationMs: 260,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        id: "dialog-enter",
        kind: "modal",
        properties: ["transform", "opacity"],
        scaleFrom: 0.95,
      },
    ],
  },
  title: "Unified Craft Workspace",
  tokens: {
    colors: {
      accent: "#f59e0b",
      accentFg: "#0c0d12",
      bg: "#0c0d12",
      border: "#3f3f46",
      fg: "#f8f7f4",
      surface: "#151722",
    },
    contrastPairs: [
      { bg: "bg", fg: "fg", id: "body-text", level: "AA" },
      { bg: "surface", fg: "fg", id: "surface-text", level: "AA" },
      { bg: "accent", fg: "accentFg", id: "primary-cta", level: "AA" },
    ],
    fonts: {
      body: '"Plus Jakarta Sans", system-ui, sans-serif',
      display: '"Instrument Serif", Georgia, serif',
      mono: '"JetBrains Mono", ui-monospace, monospace',
    },
    lineHeight: { body: 1.55, heading: 1.2 },
    minTouchTarget: 44,
    radii: { containerPadding: 12, inner: 8, outer: 20 },
    spacingBase: 4,
    spacingScale: [4, 8, 12, 16, 24, 32],
    themes: {
      light: {
        accent: "#9a4a06",
        accentFg: "#faf8f4",
        bg: "#faf8f4",
        fg: "#1c1917",
        surface: "#f3efe8",
      },
    },
    typeScale: { body: 16, h1: 36, h2: 24, h3: 20, small: 14 },
    zLayers: { base: 0, dialog: 300, dropdown: 200, sticky: 100 },
  },
  views: [
    {
      id: "home",
      navDepth: 1,
      title: "Home",
      tree: {
        $ui: "stack",
        children: [
          {
            $ui: "nav",
            children: [
              {
                $ui: "link",
                children: [],
                props: { href: "#home", id: "n1", label: "Home" },
              },
              {
                $ui: "link",
                children: [],
                props: { href: "#audit", id: "n2", label: "Audit" },
              },
            ],
            props: {
              depth: 1,
              id: "bottom-nav",
              label: "Primary nav",
              placement: "bottom",
            },
          },
          {
            $ui: "heading",
            children: ["Operations Console"],
            props: { id: "h1", level: 1 },
          },
          {
            $ui: "input",
            children: [],
            props: {
              id: "filter-input",
              label: "Filter policies",
              placeholder: "Search by id",
            },
          },
          {
            $ui: "badge",
            children: ["Verified"],
            props: { id: "status-badge", tone: "ok" },
          },
          {
            $ui: "button",
            children: [],
            props: { id: "deploy-btn", label: "Deploy", variant: "primary" },
          },
        ],
        props: { id: "home-root" },
      },
    },
  ],
});

describe("Unified 4-skill SMT consistency (Anthropic + Emil + UI/UX Pro Max + Impeccable)", () => {
  it.prop(
    "proves all 4 external skills + WCAG/Nielsen/Responsive are mutually consistent and catches motion contradictions",
    {
      conflictingMaxMotionMs: pick([80, 120, 220, 300]),
    },
    ({ conflictingMaxMotionMs }) => {
      const allSkills: UiUxSkill[] = [
        anthropicFrontendDesignSkill,
        emilDesignEngSkill,
        uiUxProMaxSkill,
        impeccableSkill,
        wcagAaSkill,
        nielsenHeuristicsSkill,
        responsiveLayoutSkill,
        {
          description: "Extra motion ceiling",
          hard: { budgets: { maxMotionMs: conflictingMaxMotionMs } },
          id: "extra-motion",
          name: "Extra motion",
          soft: [],
        },
      ];

      const check = checkSkillConsistency(allSkills);
      // uiUxProMaxSkill demands minMotionMs >= 150
      const feasible = conflictingMaxMotionMs >= 150;
      expect(check.consistent).toBe(feasible);
      expect(check.kernelValid).toBe(true);
    },
    { arbitrary: { runs: 12 } }
  );
});

describe("Emil Kowalski motion verification properties", () => {
  it.effect.prop(
    "enforces scaleFrom >= 0.9, duration bounds by kind, no ease-in, GPU-only props, and reduced-motion",
    {
      durationMs: pick([0, 80, 180, 350, 560]),
      easing: pick(["cubic-bezier(0.23, 1, 0.32, 1)", "ease-in"]),
      kind: pick(["button", "dropdown", "modal"] as const),
      prop: pick(["transform", "opacity", "width", "height"]),
      reducedMotionSupported: pick([true, false]),
      scaleTenths: pick([0, 5, 9, 10]),
    },
    ({ durationMs, easing, kind, prop, reducedMotionSupported, scaleTenths }) =>
      Effect.promise(async () => {
        const scaleFrom = scaleTenths / 10;
        const base = applySkillsToSpec(makeUnifiedCraftSpec("motion-prop"), [
          emilDesignEngSkill,
        ]);
        const spec: UiUxSpec = {
          ...base,
          motion: {
            reducedMotionSupported,
            transitions: [
              {
                durationMs,
                easing,
                id: "t1",
                kind,
                properties: [prop],
                scaleFrom,
              },
            ],
          },
        };
        const res = await verifyUiUx(spec);
        const rules = new Set(res.violations.map((v) => v.rule));

        expect(rules.has("motion/no-scale-zero")).toBe(scaleFrom < 0.9);
        expect(rules.has("motion/no-ease-in")).toBe(easing === "ease-in");
        expect(rules.has("motion/duration-too-short")).toBe(durationMs < 100);
        const maxForKind = kind === "modal" ? 500 : 300;
        expect(rules.has("motion/duration-too-long")).toBe(
          durationMs > maxForKind
        );
        expect(rules.has("motion/layout-property-animated")).toBe(
          prop === "width" || prop === "height"
        );
        expect(rules.has("motion/missing-reduced-motion")).toBe(
          !reducedMotionSupported
        );
      }),
    { arbitrary: { runs: 25 } }
  );
});

describe("Impeccable concentric radii, pure neutrals, AI-slop & stale-waiver properties", () => {
  it.effect.prop(
    "enforces concentric border-radius geometry (outer >= inner + padding)",
    {
      containerPadding: int(4, 24),
      inner: int(4, 16),
      outer: int(8, 36),
    },
    ({ containerPadding, inner, outer }) =>
      Effect.promise(async () => {
        const base = applySkillsToSpec(makeUnifiedCraftSpec("radii-prop"), [
          impeccableSkill,
        ]);
        const spec: UiUxSpec = {
          ...base,
          tokens: {
            ...base.tokens,
            radii: { containerPadding, inner, outer },
          },
        };
        const res = await verifyUiUx(spec);
        const hasMismatch = res.violations.some(
          (v) => v.rule === "layout/nested-radius-mismatch"
        );
        expect(hasMismatch).toBe(outer < inner + containerPadding);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "suppresses active waived violations and catches stale waivers via stratified Datalog negation",
    {
      hasPureWhite: pick([true, false]),
      includeWaiver: pick([true, false]),
    },
    ({ hasPureWhite, includeWaiver }) =>
      Effect.promise(async () => {
        const base = applySkillsToSpec(makeUnifiedCraftSpec("waiver-prop"), [
          impeccableSkill,
        ]);
        const spec: UiUxSpec = {
          ...base,
          tokens: {
            ...base.tokens,
            colors: {
              ...base.tokens.colors,
              ...(hasPureWhite ? { fg: "#ffffff" } : {}),
            },
          },
          ...(includeWaiver
            ? {
                waivers: [
                  {
                    reason: "Brand logo lockup requires pure white",
                    rule: "color/pure-black-or-white",
                    target: "fg",
                  },
                ],
              }
            : {}),
        };
        const res = await verifyUiUx(spec);
        const rules = new Set(res.violations.map((v) => v.rule));

        if (hasPureWhite && !includeWaiver) {
          expect(rules.has("color/pure-black-or-white")).toBe(true);
          expect(res.hardPassed).toBe(false);
        } else if (hasPureWhite && includeWaiver) {
          expect(rules.has("color/pure-black-or-white")).toBe(false);
          expect(rules.has("governance/stale-waiver")).toBe(false);
          expect(res.waivedViolations?.length).toBe(1);
          expect(res.hardPassed).toBe(true);
        } else if (!hasPureWhite && includeWaiver) {
          // Stale waiver! The rule didn't fire, so Lion flags governance/stale-waiver
          expect(rules.has("governance/stale-waiver")).toBe(true);
          expect(res.hardPassed).toBe(false);
        } else {
          expect(res.hardPassed).toBe(true);
        }
      }),
    { arbitrary: { runs: 12 } }
  );
});

describe("UI/UX Pro Max & Anthropic frontend-design rules + Unified compilation", () => {
  it.effect.prop(
    "catches emoji icons, placeholder-only inputs, color-only status, cliché display font, dual-theme contrast, AI slop, and tight touch spacing",
    {
      defect: pick([
        "icons/emoji-as-ui-icon",
        "a11y/placeholder-only-input",
        "a11y/color-only-status",
        "tokens/line-height-too-tight",
        "tokens/micro-typography",
        "ia/too-many-bottom-nav-items",
        "layout/touch-spacing-too-tight",
        "typography/cliche-display-font",
        "tokens/palette-sprawl",
        "craft/ai-slop-tell",
        "design/missing-strategy",
        "a11y/contrast-below-wcag",
      ] as const),
    },
    ({ defect }) =>
      Effect.promise(async () => {
        const base = applySkillsToSpec(makeUnifiedCraftSpec(`u-${defect}`), [
          unifiedDesignCraftSkill,
        ]);
        const firstView = base.views[0];
        if (!firstView) {
          throw new Error("Expected view");
        }
        const root = firstView.tree;
        let mutated: UiUxSpec = base;

        const addChild = (child: UiNode): UiUxSpec => ({
          ...base,
          views: [
            {
              ...firstView,
              tree: { ...root, children: [...root.children, child] },
            },
          ],
        });

        switch (defect) {
          case "icons/emoji-as-ui-icon":
            mutated = addChild({
              $ui: "button",
              children: [],
              props: { id: "emoji-btn", label: "🚀 Launch" },
            });
            break;
          case "a11y/placeholder-only-input":
            mutated = addChild({
              $ui: "input",
              children: [],
              props: { id: "no-label", placeholder: "Enter email" },
            });
            break;
          case "a11y/color-only-status":
            mutated = addChild({
              $ui: "badge",
              children: [],
              props: { id: "dot", tone: "error" },
            });
            break;
          case "tokens/line-height-too-tight":
            mutated = {
              ...base,
              tokens: { ...base.tokens, lineHeight: { body: 1.15 } },
            };
            break;
          case "tokens/micro-typography":
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                typeScale: { ...base.tokens.typeScale, micro: 10 },
              },
            };
            break;
          case "ia/too-many-bottom-nav-items":
            mutated = addChild({
              $ui: "nav",
              children: Array.from({ length: 6 }, (_, i) => ({
                $ui: "link" as const,
                children: [],
                props: { href: `#b-${i}`, id: `b-${i}`, label: `Tab ${i}` },
              })),
              props: {
                depth: 1,
                id: "crowded-bottom",
                label: "Bottom",
                placement: "bottom",
              },
            });
            break;
          case "layout/touch-spacing-too-tight":
            mutated = {
              ...base,
              layout: {
                ...(base.layout ?? {
                  columns: 1,
                  gap: 4,
                  minColumnWidth: 240,
                  padding: 16,
                  viewportMax: 2560,
                  viewportMin: 320,
                }),
                gap: 4,
              },
            };
            break;
          case "typography/cliche-display-font":
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                fonts: { ...base.tokens.fonts, display: "Inter, sans-serif" },
              },
            };
            break;
          case "tokens/palette-sprawl":
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                colors: {
                  ...base.tokens.colors,
                  c1: "#111218",
                  c2: "#222328",
                  c3: "#333438",
                  c4: "#444548",
                  c5: "#555658",
                  c6: "#666768",
                  c7: "#777878",
                  c8: "#888988",
                },
              },
            };
            break;
          case "craft/ai-slop-tell":
            mutated = addChild({
              $ui: "card",
              children: [{ $ui: "text", children: ["Slop"], props: {} }],
              props: {
                id: "slop-card",
                sideAccentBorder: true,
                title: "Metric",
              },
            });
            break;
          case "design/missing-strategy":
            mutated = { ...base, design: {} };
            break;
          case "a11y/contrast-below-wcag":
            // Dark theme passes, but light theme breaks contrast!
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                themes: {
                  light: {
                    accent: "#f59e0b",
                    accentFg: "#faf8f4",
                    bg: "#faf8f4",
                    fg: "#e5e3df",
                    surface: "#f3efe8",
                  },
                },
              },
            };
            break;
          default:
            throw new Error(`Unhandled defect: ${String(defect)}`);
        }

        const res = await verifyUiUx(mutated);
        expect(res.hardPassed).toBe(false);
        expect(res.violations.some((v) => v.rule === defect)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "calibrates unifiedDesignCraftSkill, catches tight browser button spacing, and emits craft CSS tokens",
    {
      gapPx: pick([4, 12]),
    },
    ({ gapPx }) =>
      Effect.promise(async () => {
        const good = makeUnifiedCraftSpec("good-unified");
        const badPureBlack: UiUxSpec = {
          ...makeUnifiedCraftSpec("bad-black"),
          tokens: {
            ...good.tokens,
            colors: { ...good.tokens.colors, bg: "#000000" },
          },
        };
        const calibration = await calibrateSkills([unifiedDesignCraftSkill], {
          bad: [
            {
              expectedRules: ["color/pure-black-or-white"],
              reason:
                "Pure black neutral violates Impeccable tinted-neutral law",
              spec: badPureBlack,
            },
          ],
          good: [good],
        });
        expect(calibration.calibrated).toBe(true);

        // Proof-gated React compilation emits Emil easing, reduced-motion, display font, concentric radii, and light theme
        const compiled = await compileToReact(good, {
          skills: [unifiedDesignCraftSkill],
        });
        expect(compiled.css).toContain(
          "--ux-ease-out: cubic-bezier(0.23, 1, 0.32, 1)"
        );
        expect(compiled.css).toContain(
          "@media (prefers-reduced-motion: reduce)"
        );
        expect(compiled.css).toContain("--ux-radius-outer: 20px");
        expect(compiled.css).toContain("--ux-radius-inner: 8px");
        expect(compiled.css).toContain('[data-ux-theme="light"]');

        // Browser physics oracle enforces >= 8px gap between adjacent interactive buttons
        const effective = applySkillsToSpec(good, [unifiedDesignCraftSkill]);
        const snap: BrowserSnapshot = {
          activeElementId: null,
          horizontalOverflow: false,
          id: "spacing-snap",
          nodes: [
            {
              box: { height: 44, width: 100, x: 16, y: 16 },
              disabled: false,
              fontSize: 16,
              id: "b1",
              inOpenDialog: false,
              interactive: true,
              name: "Save",
              occluded: false,
              role: "button",
              tag: "button",
              visible: true,
              zIndex: 1,
            },
            {
              box: { height: 44, width: 100, x: 116 + gapPx, y: 16 },
              disabled: false,
              fontSize: 16,
              id: "b2",
              inOpenDialog: false,
              interactive: true,
              name: "Cancel",
              occluded: false,
              role: "button",
              tag: "button",
              visible: true,
              zIndex: 1,
            },
          ],
          openDialogIds: [],
          viewport: { height: 800, width: 640 },
        };
        const oracleRes = verifyBrowserSnapshots(effective, [snap]);
        const tight = oracleRes.violations.some(
          (v) => v.rule === "browser/touch-spacing-too-tight"
        );
        expect(tight).toBe(gapPx < 8);
      }),
    { arbitrary: { runs: 6 } }
  );
});

describe("Direct interpreted @lionlang/ui verification (no compilation required)", () => {
  it.effect.prop(
    "verifies interpreted Lion UI programs directly against unified craft rules and catches UI regressions",
    {
      defect: pick([
        "none",
        "emoji-button",
        "heading-skip",
        "unconfirmed-delete",
      ] as const),
    },
    ({ defect }) =>
      Effect.promise(async () => {
        const headingLevel = defect === "heading-skip" ? 3 : 2;
        const buttonPropsByDefect = {
          "emoji-button": {
            id: ["quote", "act"],
            label: ["quote", "🚀 Launch"],
            variant: ["quote", "primary"],
          },
          "heading-skip": {
            id: ["quote", "act"],
            label: ["quote", "Launch"],
            variant: ["quote", "primary"],
          },
          none: {
            id: ["quote", "act"],
            label: ["quote", "Launch"],
            variant: ["quote", "primary"],
          },
          "unconfirmed-delete": {
            destructive: true,
            id: ["quote", "act"],
            label: ["quote", "Delete"],
          },
        } as const;
        const buttonProps = buttonPropsByDefect[defect];

        const program = [
          "fn",
          [],
          [
            "ui/stack",
            { id: ["quote", "root"] },
            [
              "ui/heading",
              { id: ["quote", "h1"], level: 1 },
              ["quote", "Proof Studio"],
            ],
            [
              "ui/heading",
              { id: ["quote", "h2"], level: headingLevel },
              ["quote", "Overview"],
            ],
            ["ui/button", buttonProps],
          ],
        ];

        const { verification } = await verifyUiProgram(program, {
          id: `interpreted-${defect}`,
          title: "Interpreted Studio",
        });

        const rules = new Set(verification.violations.map((v) => v.rule));
        if (defect === "none") {
          expect(verification.hardPassed).toBe(true);
          expect(rules.has("tokens/palette-sprawl")).toBe(false);
        } else if (defect === "emoji-button") {
          expect(verification.hardPassed).toBe(false);
          expect(rules.has("icons/emoji-as-ui-icon")).toBe(true);
        } else if (defect === "heading-skip") {
          expect(verification.hardPassed).toBe(false);
          expect(rules.has("a11y/skipped-heading-level")).toBe(true);
        } else {
          expect(verification.hardPassed).toBe(false);
          expect(rules.has("flow/unconfirmed-destructive-action")).toBe(true);
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "automatically verifies live createUiSession renders in report and strict modes",
    {
      mode: pick(["report", "strict"] as const),
      openSecondDialog: pick([true, false]),
    },
    ({ mode, openSecondDialog }) =>
      Effect.promise(async () => {
        let observedCount = 0;
        const session = createUiSession({
          onVerification: () => {
            observedCount += 1;
          },
          verify: mode,
        });

        const program = [
          "begin",
          ["store/commit", ["store/rev"], { second: 0 }],
          [
            "fn",
            [],
            [
              "ui/stack",
              { id: ["quote", "root"] },
              [
                "ui/heading",
                { id: ["quote", "h1"], level: 1 },
                ["quote", "Live Session"],
              ],
              [
                "ui/dialog",
                {
                  closeAction: ["quote", "close-first"],
                  id: ["quote", "d1"],
                  open: true,
                  title: ["quote", "First"],
                },
                ["ui/text", ["quote", "Dialog 1"]],
              ],
              [
                "ui/dialog",
                {
                  closeAction: ["quote", "close-second"],
                  id: ["quote", "d2"],
                  open: ["=", ["store/get", ["quote", "second"]], 1],
                  title: ["quote", "Second"],
                },
                ["ui/text", ["quote", "Dialog 2"]],
              ],
            ],
          ],
        ];

        await session.load(program);
        expect(observedCount).toBe(1);
        expect(session.lastVerification?.hardPassed).toBe(true);

        const nextAction = [
          "store/commit",
          ["store/rev"],
          { second: openSecondDialog ? 1 : 0 },
        ];
        let rejected = false;
        try {
          await session.dispatch(nextAction);
        } catch {
          rejected = true;
        }

        if (openSecondDialog && mode === "strict") {
          expect(rejected).toBe(true);
        } else {
          expect(rejected).toBe(false);
          expect(session.lastVerification?.hardPassed).toBe(!openSecondDialog);
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "keeps @lionlang/ui/styles.css synchronized with unified craft CSS contracts and non-pure neutrals",
    {
      tokenCheck: pick([
        "ease-out",
        "reduced-motion",
        "concentric-radii",
        "light-tinted-surface",
        "toggle-no-flex-crush",
      ] as const),
    },
    ({ tokenCheck }) => {
      const cssPath = join(import.meta.dirname, "..", "styles.css");
      const css = readFileSync(cssPath, "utf8");
      if (tokenCheck === "ease-out") {
        expect(css).toContain(
          "--lion-ui-ease: cubic-bezier(0.23, 1, 0.32, 1);"
        );
      } else if (tokenCheck === "reduced-motion") {
        expect(css).toContain("@media (prefers-reduced-motion: reduce)");
      } else if (tokenCheck === "concentric-radii") {
        expect(css).toContain(
          `--lion-ui-radius-outer: ${DEFAULT_LION_UI_TOKENS.radii?.outer}px;`
        );
        expect(css).toContain(
          `--lion-ui-radius-inner: ${DEFAULT_LION_UI_TOKENS.radii?.inner}px;`
        );
      } else if (tokenCheck === "toggle-no-flex-crush") {
        expect(css).toContain("flex-shrink: 0;");
        expect(css).toContain("min-width: 38px;");
      } else {
        expect(css).toContain("--lion-ui-surface: #fdfcf9;");
        expect(css).not.toContain("--lion-ui-surface: #ffffff;");
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
