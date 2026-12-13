/**
 * Property-based tests for Lion's Formal UI/UX Verification, Skills,
 * Proof-Gated Compilers, and Generic Browser Oracle (`@lionlang/ui`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "@effect/vitest";
import { verifyProofEnvelope } from "@lionlang/core/logic";
import { Arbitrary, Effect, Schema } from "effect";
import { compileToHtml, compileToReact } from "../compile.ts";
import { createUiSession } from "../index.ts";
import {
  BROWSER_SNAPSHOT_SCRIPT,
  type BrowserNodeFact,
  type BrowserOracleDriver,
  type BrowserSnapshot,
  generateOracleCases,
  runGenericBrowserOracle,
  type TraceEvent,
  verifyBrowserSnapshots,
  verifyBrowserTrace,
} from "../oracle.ts";
import {
  applySkillsToSpec,
  calibrateSkills,
  checkSkillConsistency,
  editorialCraftSkill,
  nielsenHeuristicsSkill,
  responsiveLayoutSkill,
  type UiUxSkill,
  wcagAaSkill,
} from "../skills.ts";
import type { UiNode } from "../types.ts";
import {
  contrastRatio,
  type InteractionFlowSpec,
  synthesizeResponsiveLayout,
  type UiUxSpec,
  verifyGridCellFitSmt,
  verifyUiStylesheet,
  verifyUiTree,
  verifyUiUx,
} from "../verify.ts";

const RUNS_FAST = { arbitrary: { runs: 25 } };
const RUNS_SOLVER = { arbitrary: { runs: 15 } };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const hexByte = Arbitrary.map(int(0, 255), (n) =>
  n.toString(16).padStart(2, "0")
);

const hexColor = Arbitrary.map(
  Arbitrary.all([hexByte, hexByte, hexByte]),
  ([r, g, b]) => `#${r}${g}${b}`
);

// ---------------------------------------------------------------------------
// Reusable spec builders (parameterized by arbitrary inputs)
// ---------------------------------------------------------------------------

const makeSafeModalFlow = (
  broken = false,
  withBmc = false
): InteractionFlowSpec => ({
  actions: {
    closeModal: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s", "modalOpen"], 1],
        ["=", ["object/get", "s2", "modalOpen"], 0],
        ["=", ["object/get", "s2", "confirmPending"], 0],
        ["=", ["object/get", "s2", "deleted"], ["object/get", "s", "deleted"]],
      ],
    ],
    confirmDelete: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        ["=", ["object/get", "s", "modalOpen"], 1],
        ["=", ["object/get", "s", "confirmPending"], 1],
        ["=", ["object/get", "s2", "modalOpen"], 0],
        ["=", ["object/get", "s2", "confirmPending"], 0],
        ["=", ["object/get", "s2", "deleted"], 1],
      ],
    ],
    openConfirm: broken
      ? // BUG: allows opening another modal even when modalOpen is already 1!
        [
          "lambda",
          ["s", "s2"],
          [
            "and",
            [
              "number/greaterThanOrEqualTo",
              ["object/get", "s", "modalOpen"],
              0,
            ],
            ["number/lessThanOrEqualTo", ["object/get", "s", "modalOpen"], 1],
            [
              "=",
              ["object/get", "s2", "modalOpen"],
              ["number/add", ["object/get", "s", "modalOpen"], 1],
            ],
            ["=", ["object/get", "s2", "confirmPending"], 1],
            [
              "=",
              ["object/get", "s2", "deleted"],
              ["object/get", "s", "deleted"],
            ],
          ],
        ]
      : [
          "lambda",
          ["s", "s2"],
          [
            "and",
            ["=", ["object/get", "s", "modalOpen"], 0],
            ["=", ["object/get", "s", "deleted"], 0],
            ["=", ["object/get", "s2", "modalOpen"], 1],
            ["=", ["object/get", "s2", "confirmPending"], 1],
            ["=", ["object/get", "s2", "deleted"], 0],
          ],
        ],
  },
  ...(withBmc
    ? {
        bmcDepth: 1,
        bmcProperty: [
          "lambda",
          ["s"],
          ["number/lessThanOrEqualTo", ["object/get", "s", "modalOpen"], 1],
        ],
      }
    : {}),
  init: [
    "lambda",
    ["s"],
    [
      "and",
      ["=", ["object/get", "s", "modalOpen"], 0],
      ["=", ["object/get", "s", "confirmPending"], 0],
      ["=", ["object/get", "s", "deleted"], 0],
    ],
  ],
  initialValues: {
    confirmPending: 0,
    deleted: 0,
    modalOpen: 0,
  },
  invariants: {
    atMostOneModal: [
      "lambda",
      ["s"],
      [
        "and",
        ["number/greaterThanOrEqualTo", ["object/get", "s", "modalOpen"], 0],
        ["number/lessThanOrEqualTo", ["object/get", "s", "modalOpen"], 1],
      ],
    ],
    confirmMatchesModal: [
      "lambda",
      ["s"],
      [
        "and",
        [
          "number/greaterThanOrEqualTo",
          ["object/get", "s", "confirmPending"],
          0,
        ],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s", "confirmPending"],
          ["object/get", "s", "modalOpen"],
        ],
      ],
    ],
  },
  liveness: [
    {
      actions: ["openConfirm", "closeModal"],
      init: ["quote", [{ confirmPending: 0, deleted: 0, modalOpen: 0 }]],
      name: "modalEventuallyCloses",
      p: ["lambda", ["s"], ["=", ["object/get", "s", "modalOpen"], 1]],
      q: ["lambda", ["s"], ["=", ["object/get", "s", "modalOpen"], 0]],
      step: [
        "lambda",
        ["s", "act"],
        [
          "cond",
          [
            [
              "and",
              ["=", "act", "openConfirm"],
              ["=", ["object/get", "s", "modalOpen"], 0],
            ],
            ["quote", { confirmPending: 1, deleted: 0, modalOpen: 1 }],
          ],
          [
            [
              "and",
              ["=", "act", "closeModal"],
              ["=", ["object/get", "s", "modalOpen"], 1],
            ],
            ["quote", { confirmPending: 0, deleted: 0, modalOpen: 0 }],
          ],
          ["else", null],
        ],
      ],
      wf: ["closeModal"],
    },
  ],
  stateSchema: {
    confirmPending: "int",
    deleted: "int",
    modalOpen: "int",
  },
  transitionDescriptors: [
    {
      guard: { deleted: 0, modalOpen: 0 },
      label: "Request archive",
      name: "openConfirm",
      update: { confirmPending: 1, modalOpen: 1 },
    },
    {
      guard: { modalOpen: 1 },
      label: "Dismiss dialog",
      name: "closeModal",
      update: { confirmPending: 0, modalOpen: 0 },
    },
    {
      destructive: true,
      guard: { confirmPending: 1, modalOpen: 1 },
      label: "Confirm archive",
      name: "confirmDelete",
      requiresConfirm: true,
      update: { confirmPending: 0, deleted: 1, modalOpen: 0 },
    },
  ],
  vars: ["modalOpen", "confirmPending", "deleted"],
});

const makeValidSpec = (
  id: string,
  opts: {
    readonly breakpoint?: number;
    readonly columns?: number;
    readonly gap?: number;
    readonly includeFlow?: boolean;
    readonly includeIsland?: boolean;
    readonly minColumnWidth?: number;
    readonly padding?: number;
    readonly primaryLabel?: string;
    readonly touchTarget?: number;
    readonly viewportMax?: number;
    readonly viewportMin?: number;
  } = {}
): UiUxSpec => {
  const touchTarget = opts.touchTarget ?? 44;
  const padding = opts.padding ?? 16;
  const gap = opts.gap ?? 16;
  const columns = opts.columns ?? 2;
  const minColumnWidth = opts.minColumnWidth ?? 240;
  const breakpoint =
    opts.breakpoint ??
    2 * padding + (columns - 1) * gap + columns * minColumnWidth;

  const children: UiNode[] = [
    {
      $ui: "nav",
      children: [
        {
          $ui: "link",
          children: [],
          props: { href: "#overview", id: "nav-overview", label: "Overview" },
        },
        {
          $ui: "link",
          children: [],
          props: { href: "#settings", id: "nav-settings", label: "Settings" },
        },
      ],
      props: { depth: 1, id: "main-nav", label: "Primary navigation" },
    },
    {
      $ui: "heading",
      children: ["Workspace Settings"],
      props: { id: "page-h1", level: 1 },
    },
    {
      $ui: "heading",
      children: ["Danger Zone"],
      props: { id: "section-h2", level: 2 },
    },
    {
      $ui: "form",
      children: [
        {
          $ui: "input",
          children: [],
          props: {
            id: "workspace-name",
            label: "Workspace name",
            value: "Acme",
          },
        },
        {
          $ui: "button",
          children: [],
          props: {
            id: "save-btn",
            label: opts.primaryLabel ?? "Save settings",
            onClick: "openConfirm",
            variant: "primary",
          },
        },
        {
          $ui: "button",
          children: [],
          props: {
            confirmDialog: "confirm-archive",
            destructive: true,
            id: "archive-btn",
            label: "Archive workspace",
            onClick: "openConfirm",
            variant: "danger",
          },
        },
      ],
      props: { id: "settings-form", label: "Workspace settings form" },
    },
    {
      $ui: "dialog",
      children: [
        {
          $ui: "text",
          children: ["This action archives the workspace."],
          props: { id: "dlg-text" },
        },
        {
          $ui: "button",
          children: [],
          props: {
            confirmed: true,
            destructive: true,
            id: "confirm-btn",
            label: "Confirm archive",
            onClick: "confirmDelete",
            variant: "danger",
          },
        },
      ],
      props: {
        id: "confirm-archive",
        onClose: "closeModal",
        open: true,
        title: "Confirm archive",
      },
    },
  ];

  if (opts.includeIsland) {
    children.push({
      $ui: "island",
      children: [
        { $ui: "text", children: ["Custom WebGL preview"], props: {} },
      ],
      props: { id: "webgl-canvas", reason: "Custom WebGL canvas widget" },
    });
  }

  return {
    budgets: {
      maxNavDepth: 3,
      maxNavItems: 7,
      maxPrimaryCtas: 1,
      maxSimultaneousDialogs: 1,
      minBodyFontSize: 16,
      requireConfirmDestructive: true,
    },
    description: "Verified workspace settings flow",
    ...(opts.includeFlow ? { flow: makeSafeModalFlow(false) } : {}),
    id,
    layout: {
      breakpoint,
      columns,
      gap,
      minColumnWidth,
      padding,
      touchTargetHeight: touchTarget,
      touchTargetWidth: touchTarget,
      viewportMax: opts.viewportMax ?? 2560,
      viewportMin: opts.viewportMin ?? 320,
    },
    title: "Workspace Settings",
    tokens: {
      colors: {
        accent: "#f59e0b",
        accentFg: "#0b0c10",
        bg: "#0b0c10",
        border: "#3f3f46",
        danger: "#e11d48",
        dangerFg: "#ffffff",
        fg: "#f8f7f4",
        surface: "#14161f",
      },
      contrastPairs: [
        { bg: "bg", fg: "fg", id: "body-text", level: "AA" },
        { bg: "surface", fg: "fg", id: "surface-text", level: "AA" },
        { bg: "accent", fg: "accentFg", id: "primary-cta", level: "AA" },
        { bg: "danger", fg: "dangerFg", id: "danger-cta", level: "AA" },
      ],
      minTouchTarget: touchTarget,
      spacingBase: 4,
      spacingScale: [4, 8, 12, 16, 24, 32],
      typeScale: { body: 16, h1: 32, h2: 24, h3: 20, small: 14 },
      zLayers: { base: 0, dialog: 300, dropdown: 200, sticky: 100 },
    },
    views: [
      {
        id: "settings",
        navDepth: 1,
        title: "Settings",
        tree: {
          $ui: "stack",
          children,
          props: { id: "settings-root" },
        },
      },
    ],
  };
};

// ---------------------------------------------------------------------------
// 1. Hard Formal Verification Properties (`@lionlang/ui/verify`)
// ---------------------------------------------------------------------------

describe("@lionlang/ui/verify formal properties", () => {
  it.prop(
    "WCAG contrastRatio is symmetric, bounded in [1, 21], and 1 for identical colors",
    { a: hexColor, b: hexColor },
    ({ a, b }) => {
      const ab = contrastRatio(a, b);
      const ba = contrastRatio(b, a);
      expect(ab).toBe(ba);
      expect(ab).toBeGreaterThanOrEqual(1);
      expect(ab).toBeLessThanOrEqual(21);
      expect(contrastRatio(a, a)).toBe(1);
      expect(contrastRatio("#000000", "#ffffff")).toBe(21);
    },
    RUNS_FAST
  );

  it.effect.prop(
    "symbolic layout proof agrees with exact responsive geometry over all viewport widths",
    {
      columns: int(1, 3),
      gap: pick([8, 12, 16, 24]),
      minColumnWidth: int(180, 300),
      padding: pick([8, 16, 24, 32]),
      viewportMin: int(280, 380),
      breakpointOffset: int(-80, 120),
    },
    ({
      columns,
      gap,
      minColumnWidth,
      padding,
      viewportMin,
      breakpointOffset,
    }) =>
      Effect.gen(function* () {
        const needed =
          2 * padding + (columns - 1) * gap + columns * minColumnWidth;
        const breakpoint = Math.max(viewportMin, needed + breakpointOffset);
        const spec = makeValidSpec("layout-prop", {
          breakpoint,
          columns,
          gap,
          minColumnWidth,
          padding,
          viewportMax: Math.max(2560, breakpoint + 400),
          viewportMin,
        });
        const result = yield* verifyUiUx(spec);

        // Independent arithmetic reference oracle
        const mobileOk = viewportMin - 2 * padding >= minColumnWidth;
        const multiOk =
          columns === 1 ||
          breakpoint - 2 * padding - (columns - 1) * gap >=
            columns * minColumnWidth;
        const expectedProved = mobileOk && multiOk;

        expect(result.layout?.proved).toBe(expectedProved);
        if (expectedProved) {
          expect(result.layout?.kernelValid).toBe(true);
          expect(result.hardPassed).toBe(true);
        } else {
          expect(result.hardPassed).toBe(false);
        }
      }),
    RUNS_SOLVER
  );

  it.effect.prop(
    "synthesizeResponsiveLayout produces optimal breakpoints that pass symbolic SMT verification",
    {
      columns: int(2, 4),
      minColumnWidth: int(200, 260),
      minGap: int(8, 20),
      minPadding: int(12, 24),
      spacingBase: pick([4, 8]),
    },
    ({ columns, minColumnWidth, minGap, minPadding, spacingBase }) =>
      Effect.gen(function* () {
        const synth = yield* synthesizeResponsiveLayout({
          columns,
          minColumnWidth,
          minGap,
          minPadding,
          spacingBase,
          viewportMax: 2560,
          viewportMin: 320,
        });
        expect(synth.proved).toBe(true);
        expect(synth.kernelValid).toBe(true);
        const layout = synth.layout;
        expect(layout).toBeDefined();
        if (!layout) {
          return;
        }
        expect(layout.padding % spacingBase).toBe(0);
        expect(layout.gap % spacingBase).toBe(0);

        // If mobile viewport fits 1 column, full symbolic verification must pass
        if (layout.viewportMin - 2 * layout.padding >= layout.minColumnWidth) {
          const spec = makeValidSpec("synth-check", {
            ...(layout.breakpoint === undefined
              ? {}
              : { breakpoint: layout.breakpoint }),
            columns: layout.columns,
            gap: layout.gap,
            minColumnWidth: layout.minColumnWidth,
            padding: layout.padding,
            viewportMax: layout.viewportMax,
            viewportMin: layout.viewportMin,
          });
          const verified = yield* verifyUiUx(spec);
          expect(verified.layout?.proved).toBe(true);
          expect(verified.layout?.kernelValid).toBe(true);
        }
      }),
    RUNS_SOLVER
  );

  it.effect.prop(
    "catches every structural, a11y, token, and IA violation with Lion why provenance",
    {
      defect: pick([
        "a11y/missing-accessible-name",
        "a11y/skipped-heading-level",
        "a11y/multiple-h1",
        "a11y/unsafe-href",
        "a11y/dialog-missing-close",
        "a11y/contrast-below-wcag",
        "tokens/unknown-color-token",
        "tokens/spacing-off-grid",
        "tokens/non-monotonic-type-scale",
        "tokens/touch-target-too-small",
        "tokens/z-layer-inversion",
        "ia/too-many-primary-ctas",
        "ia/nav-too-deep",
        "ia/too-many-nav-items",
        "flow/multiple-open-dialogs",
        "flow/unconfirmed-destructive-action",
      ] as const),
    },
    ({ defect }) =>
      Effect.gen(function* () {
        const base = makeValidSpec(`defect-${defect}`);
        let mutated: UiUxSpec = base;
        const firstView = base.views[0];
        if (!firstView) {
          throw new Error("Expected at least one view");
        }
        const root = firstView.tree;

        switch (defect) {
          case "a11y/missing-accessible-name":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "button",
                        children: [],
                        props: { id: "ghost-btn" },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "a11y/skipped-heading-level":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "heading",
                        children: ["Jump"],
                        props: { id: "h5-skip", level: 5 },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "a11y/multiple-h1":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "heading",
                        children: ["Extra H1"],
                        props: { id: "h1-dup", level: 1 },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "a11y/unsafe-href":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "link",
                        children: [],
                        props: {
                          href: "javascript:alert(1)",
                          id: "bad-link",
                          label: "Click",
                        },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "a11y/dialog-missing-close":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "dialog",
                        children: [
                          { $ui: "text", children: ["Trapped"], props: {} },
                        ],
                        props: {
                          id: "trap-dlg",
                          open: false,
                          title: "Trapped",
                        },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "a11y/contrast-below-wcag":
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                colors: { ...base.tokens.colors, lowContrast: "#222222" },
                contrastPairs: [
                  ...base.tokens.contrastPairs,
                  { bg: "bg", fg: "lowContrast", id: "bad-pair", level: "AA" },
                ],
              },
            };
            break;
          case "tokens/unknown-color-token":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "text",
                        children: ["Rogue"],
                        props: { colorToken: "neonPink999", id: "rogue-text" },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "tokens/spacing-off-grid":
            mutated = {
              ...base,
              tokens: { ...base.tokens, spacingScale: [4, 7, 16] },
            };
            break;
          case "tokens/non-monotonic-type-scale":
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                typeScale: { body: 16, h1: 20, h2: 24, h3: 18 },
              },
            };
            break;
          case "tokens/touch-target-too-small":
            mutated = {
              ...base,
              tokens: { ...base.tokens, minTouchTarget: 32 },
            };
            break;
          case "tokens/z-layer-inversion":
            mutated = {
              ...base,
              tokens: {
                ...base.tokens,
                zLayers: { base: 0, dialog: 50, dropdown: 200, sticky: 100 },
              },
            };
            break;
          case "ia/too-many-primary-ctas":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "button",
                        children: [],
                        props: {
                          id: "extra-primary",
                          label: "Buy now",
                          variant: "primary",
                        },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "ia/nav-too-deep":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "nav",
                        children: [],
                        props: { depth: 5, id: "deep-nav", label: "Deep" },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "ia/too-many-nav-items":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "nav",
                        children: Array.from({ length: 9 }, (_, i) => ({
                          $ui: "link" as const,
                          children: [],
                          props: {
                            href: `#item-${i}`,
                            id: `ni-${i}`,
                            label: `Item ${i}`,
                          },
                        })),
                        props: {
                          depth: 1,
                          id: "bloated-nav",
                          label: "Bloated",
                        },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "flow/multiple-open-dialogs":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "dialog",
                        children: [],
                        props: {
                          id: "second-dlg",
                          onClose: "closeModal",
                          open: true,
                          title: "Second",
                        },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          case "flow/unconfirmed-destructive-action":
            mutated = {
              ...base,
              views: [
                {
                  ...firstView,
                  tree: {
                    ...root,
                    children: [
                      ...root.children,
                      {
                        $ui: "button",
                        children: [],
                        props: {
                          destructive: true,
                          id: "nuke-btn",
                          label: "Delete all",
                        },
                      },
                    ],
                  },
                },
              ],
            };
            break;
          default:
            throw new Error(`Unhandled defect: ${String(defect)}`);
        }

        const res = yield* verifyUiUx(mutated);
        expect(res.hardPassed).toBe(false);
        const match = res.violations.find((v) => v.rule === defect);
        expect(match).toBeDefined();
        expect(match?.why).toBeDefined();
      }),
    RUNS_FAST
  );

  it.effect.prop(
    "proves safe interaction flow invariants + liveness and refutes broken modal flows",
    { broken: pick([false, true]) },
    ({ broken }) =>
      Effect.gen(function* () {
        const spec: UiUxSpec = {
          ...makeValidSpec(`flow-${broken ? "bad" : "good"}`, {
            includeIsland: !broken,
          }),
          flow: makeSafeModalFlow(broken, !broken),
        };
        const res = yield* verifyUiUx(spec, { sign: !broken });

        if (broken) {
          expect(res.hardPassed).toBe(false);
          expect(res.flow?.invariant?.proved).toBe(false);
          expect(res.flow?.invariant?.failedAction).toBe("openConfirm");
        } else {
          expect(res.hardPassed).toBe(true);
          expect(res.flow?.invariant?.proved).toBe(true);
          expect(res.flow?.invariant?.kernelValid).toBe(true);
          expect(res.flow?.bmc?.proved).toBe(true);
          expect(res.flow?.liveness[0]?.proved).toBe(true);
          expect(res.flow?.liveness[0]?.kernelValid).toBe(true);
          expect(res.unverifiedBoundaries.length).toBe(1);
          const envelope = res.envelope;
          expect(envelope).toBeDefined();
          if (envelope) {
            const envCheck = yield* verifyProofEnvelope(envelope);
            expect(envCheck.valid).toBe(true);
            expect(envCheck.signatureValid).toBe(true);
          }
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "soft empirical rubrics are strictly separated and never alter hardPassed",
    {
      hardValid: pick([true, false]),
      softScore: pick([0.2, 0.95]),
    },
    ({ hardValid, softScore }) =>
      Effect.gen(function* () {
        const base = makeValidSpec("hybrid-layer", {
          touchTarget: hardValid ? 44 : 28,
        });
        const spec = applySkillsToSpec(base, [editorialCraftSkill]);
        const res = yield* verifyUiUx(spec, {
          rubricEvaluator: (_s, rubric) =>
            Effect.succeed({
              id: rubric.id,
              passed: softScore >= rubric.threshold,
              rationale: `Synthetic score ${softScore}`,
              score: softScore,
              threshold: rubric.threshold,
            }),
        });
        expect(res.hardPassed).toBe(hardValid);
        expect(res.empirical?.layer).toBe("empirical");
        expect(res.empirical?.passed).toBe(softScore >= 0.7);
        expect(res.empirical?.sensitivity).toBeDefined();
      }),
    RUNS_SOLVER
  );

  it.effect.prop(
    "catches grid-cell metric text overflow across both cols and columns props via Datalog",
    {
      cols: int(2, 5),
      containerWidth: pick([560, 640, 900] as const),
      propKey: pick(["cols", "columns"] as const),
      rigid: pick([false, true] as const),
      tokenLen: int(5, 22),
    },
    ({ cols, containerWidth, propKey, rigid, tokenLen }) =>
      Effect.gen(function* () {
        const token = "X".repeat(tokenLen);
        const tree: UiNode = {
          $ui: "stack",
          children: [
            {
              $ui: "heading",
              children: ["Audit"],
              props: { id: "h1", level: 1 },
            },
            {
              $ui: "grid",
              children: Array.from({ length: cols }, (_, i) => ({
                $ui: "metric" as const,
                children: [],
                props: {
                  id: `kpi-${i}`,
                  label: `Metric ${i}`,
                  value: i === 0 ? token : "OK",
                },
              })),
              props: {
                gap: "md",
                id: "kpi-grid",
                [propKey]: cols,
                ...(rigid ? { rigid: true } : {}),
              },
            },
          ],
          props: { id: "root" },
        };

        const result = yield* verifyUiTree(tree, {
          budgets: {
            gridMinTrackPx: 175,
            minGridContainerWidth: containerWidth,
          },
          id: "grid-fit-prop",
        });

        const charPx = rigid ? 13 : 9.5;
        const requiredPx = Math.ceil(tokenLen * charPx) + 36;
        const equalTrackPx = Math.floor(
          (containerWidth - (cols - 1) * 14) / cols
        );
        const availablePx = rigid ? equalTrackPx : Math.max(175, equalTrackPx);
        const expectedOverflow = requiredPx > availablePx;

        const match = result.violations.find(
          (v) => v.rule === "layout/grid-cell-text-overflow"
        );
        expect(match !== undefined).toBe(expectedOverflow);
        if (expectedOverflow) {
          expect(match?.nodeId).toBe("kpi-0");
          expect(match?.why).toBeDefined();
        }
      }),
    RUNS_FAST
  );

  it.effect.prop(
    "verifyGridCellFitSmt proves or refutes cell text fit across all container widths",
    {
      columns: int(2, 4),
      longestTokenChars: int(6, 20),
      minTrackPx: pick([0, 140, 175, 220] as const),
      viewportMin: pick([320, 600, 960] as const),
    },
    ({ columns, longestTokenChars, minTrackPx, viewportMin }) =>
      Effect.gen(function* () {
        const gap = 14;
        const charWidthPx = minTrackPx > 0 ? 9.5 : 13;
        const cardPaddingPx = 36;
        const res = yield* verifyGridCellFitSmt({
          cardPaddingPx,
          charWidthPx,
          columns,
          gap,
          longestTokenChars,
          minTrackPx,
          viewportMax: 1920,
          viewportMin,
        });

        const requiredPx =
          Math.ceil(longestTokenChars * charWidthPx) + cardPaddingPx;
        const totalGap = (columns - 1) * gap;
        const expectedProved =
          minTrackPx > 0
            ? viewportMin >= requiredPx &&
              (minTrackPx >= requiredPx ||
                viewportMin - totalGap >= columns * requiredPx)
            : viewportMin - totalGap >= columns * requiredPx;

        expect(res.proved).toBe(expectedProved);
        if (expectedProved) {
          expect(res.kernelValid).toBe(true);
        } else {
          const w = Number(
            (res.counterexample as Record<string, unknown> | undefined)?.w
          );
          expect(Number.isFinite(w)).toBe(true);
          expect(w).toBeGreaterThanOrEqual(viewportMin);
          expect(w).toBeLessThanOrEqual(1920);
        }
      }),
    RUNS_SOLVER
  );

  it.effect.prop(
    "verifyUiStylesheet proves universal containment, [hidden] safety, and symmetric theme scoping with why provenance",
    {
      missingContainerBodyGap: pick([false, true] as const),
      missingHiddenGuard: pick([false, true] as const),
      missingUniversalMinW: pick([false, true] as const),
      missingUniversalWrap: pick([false, true] as const),
      nonWrappingHeader: pick([false, true] as const),
      rigidGrid: pick([false, true] as const),
      shrinkableOverflowBox: pick([false, true] as const),
      themeMode: pick(["both", "light-only", "dark-only", "none"] as const),
      uncontainedNowrap: pick([false, true] as const),
    },
    ({
      missingContainerBodyGap,
      missingHiddenGuard,
      missingUniversalMinW,
      missingUniversalWrap,
      nonWrappingHeader,
      rigidGrid,
      shrinkableOverflowBox,
      themeMode,
      uncontainedNowrap,
    }) =>
      Effect.gen(function* () {
        const themeCssByMode = {
          both: ':root, [data-lion-theme="dark"] { --lion-ui-bg: #0b0c10; --lion-ui-fg: #f8f7f4; }\n[data-lion-theme="light"] { --lion-ui-bg: #faf8f4; --lion-ui-fg: #1c1917; }',
          "dark-only":
            '[data-lion-theme="dark"] { --lion-ui-bg: #0b0c10; --lion-ui-fg: #f8f7f4; }',
          "light-only":
            ':root { --lion-ui-bg: #0b0c10; }\n[data-lion-theme="light"] { --lion-ui-bg: #faf8f4; --lion-ui-fg: #1c1917; }',
          none: "",
        } as const;
        const themeCss = themeCssByMode[themeMode];
        const css = `
          ${themeCss}
          ${missingHiddenGuard ? "" : "[hidden] { display: none !important; }"}
          :where([class*="lion-ui-"]) {
            ${missingUniversalMinW ? "" : "min-width: 0;"}
            ${missingUniversalWrap ? "" : "overflow-wrap: anywhere;"}
          }
          .lion-ui-card {
            padding: 1rem;
          }
          ${
            missingContainerBodyGap
              ? ""
              : ".lion-ui-card-body { display: flex; flex-direction: column; gap: 0.85rem; }"
          }
          .lion-ui-kv-grid {
            display: grid;
            grid-template-columns: ${
              rigidGrid
                ? "repeat(var(--ui-kv-cols, 2), minmax(0, 1fr))"
                : "repeat(auto-fit, minmax(min(100%, 135px), 1fr))"
            };
          }
          .lion-ui-proof-note {
            white-space: ${uncontainedNowrap ? "nowrap" : "normal"};
          }
          .lion-ui-accordion-summary {
            display: flex;
            ${nonWrappingHeader ? "" : "flex-wrap: wrap;"}
          }
          .lion-ui-table-wrap {
            ${shrinkableOverflowBox ? "" : "flex-shrink: 0;"}
            overflow-x: auto;
          }
        `;
        const res = yield* verifyUiStylesheet(css);
        const rules = new Set(res.violations.map((v) => v.rule));
        expect(rules.has("css/shrinkable-overflow-scroll-box")).toBe(
          shrinkableOverflowBox
        );
        expect(rules.has("css/missing-container-body-gap")).toBe(
          missingContainerBodyGap
        );
        expect(rules.has("css/missing-universal-text-containment")).toBe(
          missingUniversalWrap
        );
        expect(rules.has("css/missing-universal-min-width-zero")).toBe(
          missingUniversalMinW
        );
        expect(rules.has("css/missing-hidden-attribute-guard")).toBe(
          missingHiddenGuard
        );
        expect(rules.has("css/asymmetric-theme-token-scoping")).toBe(
          themeMode === "light-only" || themeMode === "dark-only"
        );
        expect(rules.has("css/rigid-multi-column-grid")).toBe(rigidGrid);
        expect(rules.has("css/uncontained-nowrap-text")).toBe(
          uncontainedNowrap
        );
        expect(rules.has("css/non-wrapping-flex-header")).toBe(
          nonWrappingHeader
        );
        for (const v of res.violations) {
          expect(v.why).toBeDefined();
        }
      }),
    RUNS_FAST
  );

  it.effect(
    "built-in @lionlang/ui styles.css passes formal Lion Datalog containment, [hidden], and symmetric theme verification",
    () =>
      Effect.gen(function* () {
        const cssPath = join(import.meta.dirname, "../styles.css");
        const css = readFileSync(cssPath, "utf8");
        const res = yield* verifyUiStylesheet(css);
        expect(res.violations).toEqual([]);
        expect(res.passed).toBe(true);
        // Verify dark and light core text/surface tokens achieve WCAG AA >= 4.5:1
        expect(contrastRatio("#f8f7f4", "#0b0c10")).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio("#9e9ca6", "#14161f")).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio("#1c1917", "#faf8f4")).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio("#57534e", "#fdfcf9")).toBeGreaterThanOrEqual(4.5);
      })
  );
});

// ---------------------------------------------------------------------------
// 2. Skills, Consistency & Calibration Properties (`@lionlang/ui/skills`)
// ---------------------------------------------------------------------------

describe("@lionlang/ui/skills consistency & calibration properties", () => {
  it.effect.prop(
    "checkSkillConsistency proves satisfiability vs UNSAT contradictions via SMT",
    {
      minCols: int(2, 3),
      minColWidth: int(240, 320),
      maxContentWidth: int(400, 1400),
    },
    ({ minCols, minColWidth, maxContentWidth }) =>
      Effect.gen(function* () {
        const skillA: UiUxSkill = {
          description: "Column floor",
          hard: {
            minColumnWidth: minColWidth,
            minColumns: minCols,
            minGap: 16,
            minPadding: 16,
          },
          id: "cols",
          name: "Cols",
          soft: [],
        };
        const skillB: UiUxSkill = {
          description: "Container cap",
          hard: { maxContentWidth },
          id: "cap",
          name: "Cap",
          soft: [],
        };

        const check = yield* checkSkillConsistency([skillA, skillB]);
        const minRequired = 32 + (minCols - 1) * 16 + minCols * minColWidth;
        const feasible = maxContentWidth >= minRequired;

        expect(check.consistent).toBe(feasible);
        expect(check.kernelValid).toBe(true);
        if (feasible) {
          expect(check.witness).toBeDefined();
        } else {
          expect(check.certificate).toBeDefined();
        }
      }),
    RUNS_SOLVER
  );

  it.effect.prop(
    "calibrateSkills passes balanced suites and flags false positives/negatives",
    {
      injectFalsePositive: pick([false, true]),
    },
    ({ injectFalsePositive }) =>
      Effect.gen(function* () {
        const good = makeValidSpec("good-ex");
        const bad = makeValidSpec("bad-ex", { touchTarget: 30 });
        const skills: UiUxSkill[] = [
          wcagAaSkill,
          nielsenHeuristicsSkill,
          responsiveLayoutSkill,
          ...(injectFalsePositive
            ? [
                {
                  description: "Impossibly strict CTA cap",
                  hard: { budgets: { maxPrimaryCtas: 0 } },
                  id: "too-strict",
                  name: "Too strict",
                  soft: [],
                } satisfies UiUxSkill,
              ]
            : []),
        ];

        const report = yield* calibrateSkills(skills, {
          bad: [
            {
              expectedRules: ["tokens/touch-target-too-small"],
              reason: "30px touch targets fail WCAG 44px floor",
              spec: bad,
            },
          ],
          good: [good],
        });

        expect(report.consistency.consistent).toBe(true);
        if (injectFalsePositive) {
          expect(report.calibrated).toBe(false);
          expect(report.failures.some((f) => f.kind === "false-positive")).toBe(
            true
          );
        } else {
          expect(report.calibrated).toBe(true);
          expect(report.goodPassRate).toBe(1);
          expect(report.badCatchRate).toBe(1);
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});

// ---------------------------------------------------------------------------
// 3. Proof-Gated React & HTML Compiler Properties (`@lionlang/ui/compile`)
// ---------------------------------------------------------------------------

describe("@lionlang/ui/compile proof-gated codegen properties", () => {
  it.effect.prop(
    "compilers emit React TSX and HTML iff hard formal verification passes",
    {
      valid: pick([true, false]),
      htmlMode: pick(["static", "lion-runtime"] as const),
      label: pick(["Save changes", "Apply policy", "Deploy release"]),
    },
    ({ valid, htmlMode, label }) =>
      Effect.gen(function* () {
        const spec = makeValidSpec("checkout-settings", {
          includeFlow: true,
          primaryLabel: label,
          touchTarget: valid ? 44 : 24,
        });

        const reactExit = yield* Effect.exit(compileToReact(spec));
        const htmlExit = yield* Effect.exit(
          compileToHtml(spec, { mode: htmlMode })
        );

        if (valid) {
          expect(reactExit._tag).toBe("Success");
          expect(htmlExit._tag).toBe("Success");
          if (reactExit._tag === "Success") {
            expect(reactExit.value.tsx).toContain(
              "export function CheckoutSettings"
            );
            expect(reactExit.value.tsx).toContain("export function reducer");
            expect(reactExit.value.tsx).toContain('role="dialog"');
            expect(reactExit.value.tsx).toContain('aria-modal="true"');
            expect(reactExit.value.tsx).toContain(label);
            expect(reactExit.value.css).toContain("--ux-touch-min: 44px");
            expect(reactExit.value.css).toContain("@media (min-width:");
          }
          if (htmlExit._tag === "Success") {
            expect(htmlExit.value.html).toContain("<!doctype html>");
            if (htmlMode === "static") {
              expect(htmlExit.value.html).toContain('role="dialog"');
              expect(htmlExit.value.html).toContain("__lionUxDispatch");
            } else {
              expect(htmlExit.value.html).toContain("lion-artifact-program");
            }
          }
        } else {
          expect(reactExit._tag).toBe("Failure");
          expect(htmlExit._tag).toBe("Failure");
          if (reactExit._tag === "Failure") {
            expect(String(reactExit.cause)).toContain("VerificationGateError");
          }
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "invariant-guarded @lionlang/ui session rejects illegal runtime dispatches",
    {
      badCount: int(2, 5),
    },
    ({ badCount }) =>
      Effect.gen(function* () {
        const session = createUiSession({
          invariants: [
            [
              "invariant",
              [
                "and",
                ["modal_count", "main", "?n"],
                ["number/greaterThan", "?n", 1],
              ],
              { assert: "none" },
            ],
          ],
        });
        yield* session.load([
          "begin",
          ["relation", "modal_count", ["k", "n"], { key: ["k"] }],
          ["fact", ["modal_count", "main", 0]],
          [
            "define",
            "view",
            ["lambda", [], ["ui/text", "Guarded runtime"]],
            { persist: true },
          ],
          ["view"],
        ]);

        // Valid transition to 1 modal succeeds
        yield* session.dispatch(["fact", ["modal_count", "main", 1]]);
        // Illegal transition to >= 2 modals is rejected by Lion invariant
        const exit = yield* Effect.exit(
          session.dispatch(["fact", ["modal_count", "main", badCount]])
        );
        expect(exit._tag).toBe("Failure");
      }),
    { arbitrary: { runs: 10 } }
  );
});

// ---------------------------------------------------------------------------
// 4. Generic Browser Physics Oracle & Trace Properties (`@lionlang/ui/oracle`)
// ---------------------------------------------------------------------------

describe("@lionlang/ui/oracle browser physics & trace conformance properties", () => {
  it.effect.prop(
    "verifyBrowserSnapshots catches real DOM geometry defects with Lion why traces",
    {
      defect: pick([
        "none",
        "browser/horizontal-overflow",
        "browser/interactive-overlap",
        "browser/touch-target-too-small",
        "browser/occluded-interactive",
        "browser/dialog-focus-escape",
      ] as const),
    },
    ({ defect }) =>
      Effect.gen(function* () {
        const spec = makeValidSpec("oracle-phys");
        let secondBox = { height: 48, width: 140, x: 180, y: 16 };
        if (defect === "browser/interactive-overlap") {
          secondBox = { height: 48, width: 140, x: 80, y: 20 };
        } else if (defect === "browser/touch-target-too-small") {
          secondBox = { height: 30, width: 30, x: 180, y: 16 };
        }
        const nodes: BrowserNodeFact[] = [
          {
            box: { height: 48, width: 140, x: 16, y: 16 },
            disabled: false,
            fontSize: 16,
            id: "btn-a",
            inOpenDialog: false,
            interactive: true,
            name: "Save",
            occluded: defect === "browser/occluded-interactive",
            role: "button",
            tag: "button",
            visible: true,
            zIndex: 1,
          },
          {
            box: secondBox,
            disabled: false,
            fontSize: 16,
            id: "btn-b",
            inOpenDialog: false,
            interactive: true,
            name: "Cancel",
            occluded: false,
            role: "button",
            tag: "button",
            visible: true,
            zIndex: 1,
          },
        ];

        const snapshot: BrowserSnapshot = {
          activeElementId:
            defect === "browser/dialog-focus-escape" ? "btn-a" : null,
          horizontalOverflow: defect === "browser/horizontal-overflow",
          id: "snap-1",
          nodes,
          openDialogIds:
            defect === "browser/dialog-focus-escape" ? ["dlg-1"] : [],
          viewport: { height: 800, width: 400 },
        };

        const report = yield* verifyBrowserSnapshots(spec, [snapshot]);
        if (defect === "none") {
          expect(report.passed).toBe(true);
          expect(report.violations.length).toBe(0);
        } else {
          expect(report.passed).toBe(false);
          const found = report.violations.find((v) => v.rule === defect);
          expect(found).toBeDefined();
          expect(found?.why).toBeDefined();
        }
      }),
    RUNS_FAST
  );

  it.effect.prop(
    "generic oracle generates cases and proves runtime trace refinement via proof/trace",
    {
      injectIllegalJump: pick([false, true]),
    },
    ({ injectIllegalJump }) =>
      Effect.gen(function* () {
        const spec = makeValidSpec("oracle-e2e", { includeFlow: true });
        const generated = generateOracleCases(spec);
        expect(generated.some((c) => c.kind === "viewport-boundary")).toBe(
          true
        );
        expect(generated.some((c) => c.kind === "content-stress")).toBe(true);
        expect(generated.some((c) => c.kind === "flow-trace")).toBe(true);
        expect(generated.some((c) => c.kind === "adversarial-action")).toBe(
          true
        );

        const driver: BrowserOracleDriver = {
          capture: (c) =>
            Effect.sync(() => {
              let state = { confirmPending: 0, deleted: 0, modalOpen: 0 };
              const trace: TraceEvent[] = [{ state }];
              for (const action of c.actions) {
                if (
                  action === "openConfirm" &&
                  state.modalOpen === 0 &&
                  state.deleted === 0
                ) {
                  state = { confirmPending: 1, deleted: 0, modalOpen: 1 };
                } else if (action === "closeModal" && state.modalOpen === 1) {
                  state = { confirmPending: 0, deleted: 0, modalOpen: 0 };
                } else if (
                  action === "confirmDelete" &&
                  state.modalOpen === 1 &&
                  state.confirmPending === 1
                ) {
                  state = { confirmPending: 0, deleted: 1, modalOpen: 0 };
                } else if (injectIllegalJump && action === "openConfirm") {
                  // Simulated React stale-closure bug opening 2 modals!
                  state = { confirmPending: 1, deleted: 0, modalOpen: 2 };
                }
                trace.push({ action, state });
              }
              const snapshot: BrowserSnapshot = {
                activeElementId: null,
                horizontalOverflow: false,
                id: c.id,
                nodes: [
                  {
                    box: { height: 48, width: 120, x: 16, y: 16 },
                    disabled: false,
                    fontSize: 16,
                    id: "cta",
                    inOpenDialog: false,
                    interactive: true,
                    name: "Save",
                    occluded: false,
                    role: "button",
                    tag: "button",
                    visible: true,
                    zIndex: 1,
                  },
                ],
                openDialogIds: state.modalOpen > 0 ? ["confirm-archive"] : [],
                viewport: c.viewport,
              };
              return { snapshot, trace };
            }),
        };

        const report = yield* runGenericBrowserOracle(spec, driver);
        expect(report.casesRun).toBe(generated.length);
        if (injectIllegalJump) {
          expect(report.passed).toBe(false);
          expect(report.traceReports.some((r) => !r.result.proved)).toBe(true);
        } else {
          expect(report.passed).toBe(true);
          expect(report.traceReports.every((r) => r.result.kernelValid)).toBe(
            true
          );
        }

        const missing = yield* runGenericBrowserOracle(spec, {
          capture: (c) =>
            driver
              .capture(c)
              .pipe(Effect.map(({ snapshot }) => ({ snapshot }))),
        });
        expect(missing.passed).toBe(false);
        expect(missing.traceReports.some((r) => !r.result.kernelValid)).toBe(
          true
        );
        const before = { confirmPending: 0, deleted: 0, modalOpen: 0 };
        const mislabeled = yield* verifyBrowserTrace(spec, [
          { state: before },
          { action: "closeModal", state: before },
        ]);
        expect(mislabeled.proved).toBe(false);
        expect(mislabeled.kernelValid).toBe(false);
        // Direct trace check sanity
        const badDirect = yield* verifyBrowserTrace(spec, [
          { state: { confirmPending: 0, deleted: 0, modalOpen: 0 } },
          {
            action: "openConfirm",
            state: { confirmPending: 1, deleted: 0, modalOpen: 2 },
          },
        ]);
        expect(badDirect.proved).toBe(false);
        expect(badDirect.failedAt).toBe(1);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "detects cross-render control remounting and dropped focus via Lion Datalog rules",
    {
      droppedFocus: pick([false, true]),
      openedDialog: pick([false, true]),
      remountedControl: pick([false, true]),
    },
    ({ droppedFocus, openedDialog, remountedControl }) =>
      Effect.gen(function* () {
        const spec = makeValidSpec("oracle-dom-stability");
        const before: BrowserSnapshot = {
          activeElementId: "partner-slider",
          horizontalOverflow: false,
          id: "drag-before",
          nodes: [
            {
              box: { height: 48, width: 220, x: 16, y: 16 },
              disabled: false,
              domInstanceId: 101,
              fontSize: 16,
              id: "partner-slider",
              inOpenDialog: false,
              interactive: true,
              name: "Partner Tier Discount (%)",
              occluded: false,
              role: "slider",
              tag: "input",
              visible: true,
              zIndex: 1,
            },
          ],
          openDialogIds: [],
          viewport: { height: 800, width: 1024 },
        };
        let nextActiveElementId: string | null = "partner-slider";
        if (droppedFocus) {
          nextActiveElementId = openedDialog ? "dialog-close" : null;
        }
        const after: BrowserSnapshot = {
          activeElementId: nextActiveElementId,
          horizontalOverflow: false,
          id: "drag-after",
          interactionTargetId: "partner-slider",
          nodes: [
            {
              box: { height: 48, width: 220, x: 16, y: 16 },
              disabled: false,
              domInstanceId: remountedControl ? 102 : 101,
              fontSize: 16,
              id: "partner-slider",
              inOpenDialog: openedDialog,
              interactive: true,
              name: "Partner Tier Discount (%)",
              occluded: false,
              role: "slider",
              tag: "input",
              visible: true,
              zIndex: 1,
            },
            ...(openedDialog
              ? [
                  {
                    box: { height: 48, width: 48, x: 300, y: 16 },
                    disabled: false,
                    domInstanceId: 201,
                    fontSize: 16,
                    id: "dialog-close",
                    inOpenDialog: true,
                    interactive: true,
                    name: "Close",
                    occluded: false,
                    role: "button",
                    tag: "button",
                    visible: true,
                    zIndex: 300,
                  },
                ]
              : []),
          ],
          openDialogIds: openedDialog ? ["modal-1"] : [],
          previousSnapshotId: "drag-before",
          viewport: { height: 800, width: 1024 },
        };

        const report = yield* verifyBrowserSnapshots(spec, [before, after]);
        const rules = new Set(report.violations.map((v) => v.rule));
        expect(rules.has("browser/control-remounted-on-input")).toBe(
          remountedControl
        );
        expect(rules.has("browser/focus-dropped-on-input")).toBe(
          droppedFocus && !openedDialog
        );
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "detects child elements overflowing their parent or card container via Lion Datalog",
    {
      boxWidth: int(100, 240),
      clientWidth: int(120, 200),
      parentRightOffset: int(-40, 60),
      scrollDelta: int(-20, 48),
      visible: pick([true, false] as const),
    },
    ({ boxWidth, clientWidth, parentRightOffset, scrollDelta, visible }) =>
      Effect.gen(function* () {
        const spec = makeValidSpec("oracle-container-overflow");
        const boxX = 24;
        const scrollWidth = Math.max(0, clientWidth + scrollDelta);
        const parentRight = boxX + boxWidth + parentRightOffset;
        const snapshot: BrowserSnapshot = {
          activeElementId: null,
          horizontalOverflow: false,
          id: "snap-overflow",
          nodes: [
            {
              box: { height: 28, width: boxWidth, x: boxX, y: 40 },
              clientWidth,
              disabled: false,
              fontSize: 18,
              id: "metric-val",
              inOpenDialog: false,
              interactive: false,
              name: "EXPLOITABLE",
              occluded: false,
              parentRight,
              role: "text",
              scrollWidth,
              tag: "div",
              visible,
              zIndex: 1,
            },
          ],
          openDialogIds: [],
          viewport: { height: 800, width: 1024 },
        };

        const report = yield* verifyBrowserSnapshots(spec, [snapshot]);
        const expectedOverflow =
          visible &&
          (scrollWidth > clientWidth + 1 || boxX + boxWidth > parentRight + 1);
        const match = report.violations.find(
          (v) => v.rule === "browser/element-overflows-container"
        );
        expect(match !== undefined).toBe(expectedOverflow);
        if (expectedOverflow) {
          expect(match?.nodeId).toBe("metric-val");
          expect(match?.why).toBeDefined();
        }
      }),
    RUNS_FAST
  );

  it.effect.prop(
    "BROWSER_SNAPSHOT_SCRIPT suppresses ancestor card parentRight when a scrollable wrapper sits between badge and card, while catching unguarded card overflow",
    {
      badgeLeft: int(40, 180),
      cardRight: int(280, 420),
      hasScrollableWrapper: pick([true, false] as const),
      overflowPx: int(12, 140),
    },
    ({ badgeLeft, cardRight, hasScrollableWrapper, overflowPx }) =>
      Effect.gen(function* () {
        interface MockStyle {
          readonly display: string;
          readonly fontSize: string;
          readonly opacity: string;
          readonly overflowX: string;
          readonly visibility: string;
          readonly zIndex: string;
        }
        interface MockEl {
          readonly className: string;
          readonly clientWidth: number;
          readonly closest: (selector: string) => MockEl | null;
          readonly contains: (other: unknown) => boolean;
          readonly getAttribute: (name: string) => string | null;
          readonly getBoundingClientRect: () => {
            readonly height: number;
            readonly left: number;
            readonly right: number;
            readonly top: number;
            readonly width: number;
          };
          readonly id: string;
          readonly matches: () => boolean;
          readonly parentElement: MockEl | null;
          readonly querySelectorAll: () => readonly MockEl[];
          readonly scrollWidth: number;
          readonly tagName: string;
          readonly textContent: string;
        }

        const styles = new Map<MockEl, MockStyle>();
        const badgeRight = cardRight + overflowPx;
        const badgeWidth = badgeRight - badgeLeft;

        const makeEl = (opts: {
          readonly className: string;
          readonly clientWidth: number;
          readonly id: string;
          readonly left: number;
          readonly overflowX: string;
          readonly parent: MockEl | null;
          readonly right: number;
          readonly scrollWidth: number;
          readonly tagName: string;
          readonly textContent: string;
        }): MockEl => {
          const el: MockEl = {
            className: opts.className,
            clientWidth: opts.clientWidth,
            closest: (selector: string) => {
              let cur: MockEl | null = el;
              while (cur !== null) {
                if (
                  selector.includes(".lion-ui-card") &&
                  cur.className.includes("lion-ui-card")
                ) {
                  return cur;
                }
                cur = cur.parentElement;
              }
              return null;
            },
            contains: (other: unknown) => other === el,
            getAttribute: () => null,
            getBoundingClientRect: () => ({
              height: 24,
              left: opts.left,
              right: opts.right,
              top: 40,
              width: opts.right - opts.left,
            }),
            id: opts.id,
            matches: () => false,
            parentElement: opts.parent,
            querySelectorAll: () => [],
            scrollWidth: opts.scrollWidth,
            tagName: opts.tagName,
            textContent: opts.textContent,
          };
          styles.set(el, {
            display: "block",
            fontSize: "12px",
            opacity: "1",
            overflowX: opts.overflowX,
            visibility: "visible",
            zIndex: "0",
          });
          return el;
        };

        const body = makeEl({
          className: "",
          clientWidth: 375,
          id: "",
          left: 0,
          overflowX: "visible",
          parent: null,
          right: 375,
          scrollWidth: 375,
          tagName: "BODY",
          textContent: "",
        });
        const card = makeEl({
          className: "lion-ui-card",
          clientWidth: cardRight - 16,
          id: "card-1",
          left: 16,
          overflowX: "visible",
          parent: body,
          right: cardRight,
          scrollWidth: cardRight - 16,
          tagName: "DIV",
          textContent: "",
        });
        const wrap = hasScrollableWrapper
          ? makeEl({
              className: "lion-ui-table-wrap",
              clientWidth: cardRight - 32,
              id: "wrap-1",
              left: 24,
              overflowX: "auto",
              parent: card,
              right: cardRight - 8,
              scrollWidth: badgeRight + 24,
              tagName: "DIV",
              textContent: "",
            })
          : card;
        const badge = makeEl({
          className: "lion-ui-badge",
          clientWidth: badgeWidth,
          id: "badge-1",
          left: badgeLeft,
          overflowX: "visible",
          parent: wrap,
          right: badgeRight,
          scrollWidth: badgeWidth,
          tagName: "SPAN",
          textContent: "Lion does this already",
        });

        const doc = {
          activeElement: body,
          body,
          documentElement: {
            clientHeight: 812,
            clientWidth: 375,
            scrollWidth: 375,
          },
          querySelector: () => card,
          querySelectorAll: (sel: string) =>
            sel.includes(".lion-ui-badge") ? [badge] : [],
        };
        const sandbox = {
          document: doc,
          window: {
            getComputedStyle: (el: MockEl) => styles.get(el),
            innerHeight: 812,
            innerWidth: 375,
          },
        };
        const snapshot = runInNewContext(
          `(${BROWSER_SNAPSHOT_SCRIPT})("snap-table-badge", "#card-1")`,
          sandbox
        ) as BrowserSnapshot;
        const badgeNode = snapshot.nodes.find((n) => n.id === "badge-1");
        expect(badgeNode).toBeDefined();
        expect(badgeNode?.parentRight).toBe(
          hasScrollableWrapper ? 0 : cardRight
        );

        const report = yield* verifyBrowserSnapshots(
          makeValidSpec("oracle-scrollable-table-badge"),
          [snapshot]
        );
        const overflowViolations = report.violations.filter(
          (v) => v.rule === "browser/element-overflows-container"
        );
        expect(overflowViolations.length > 0).toBe(!hasScrollableWrapper);
      }),
    RUNS_FAST
  );

  it.effect.prop(
    "BROWSER_SNAPSHOT_SCRIPT ignores empty aria-hidden decorative overflow (e.g. animated pulse-dot) while catching non-decorative or content-bearing overflow",
    {
      ariaHidden: pick([true, false] as const),
      childCount: pick([0, 1] as const),
      hasText: pick([true, false] as const),
      overflowPx: int(4, 32),
    },
    ({ ariaHidden, childCount, hasText, overflowPx }) =>
      Effect.gen(function* () {
        interface MockStyle {
          readonly display: string;
          readonly fontSize: string;
          readonly opacity: string;
          readonly overflowX: string;
          readonly visibility: string;
          readonly zIndex: string;
        }
        interface MockEl {
          readonly childElementCount: number;
          readonly className: string;
          readonly clientWidth: number;
          readonly closest: () => null;
          readonly contains: (other: unknown) => boolean;
          readonly getAttribute: (name: string) => string | null;
          readonly getBoundingClientRect: () => {
            readonly height: number;
            readonly left: number;
            readonly right: number;
            readonly top: number;
            readonly width: number;
          };
          readonly id: string;
          readonly matches: () => boolean;
          readonly parentElement: MockEl | null;
          readonly querySelectorAll: (sel: string) => readonly MockEl[];
          readonly scrollWidth: number;
          readonly tagName: string;
          readonly textContent: string;
        }

        const styles = new Map<MockEl, MockStyle>();
        const makeEl = (opts: {
          readonly ariaHidden?: boolean;
          readonly childElementCount?: number;
          readonly className: string;
          readonly clientWidth: number;
          readonly id: string;
          readonly parent: MockEl | null;
          readonly queryAll?: readonly MockEl[];
          readonly scrollWidth: number;
          readonly tagName: string;
          readonly textContent: string;
        }): MockEl => {
          const el: MockEl = {
            childElementCount: opts.childElementCount ?? 0,
            className: opts.className,
            clientWidth: opts.clientWidth,
            closest: () => null,
            contains: (other: unknown) => other === el,
            getAttribute: (name: string) =>
              name === "aria-hidden" && opts.ariaHidden ? "true" : null,
            getBoundingClientRect: () => ({
              height: 8,
              left: 24,
              right: 24 + opts.clientWidth,
              top: 24,
              width: opts.clientWidth,
            }),
            id: opts.id,
            matches: () => false,
            parentElement: opts.parent,
            querySelectorAll: (sel: string) =>
              sel === "*" ? (opts.queryAll ?? []) : [],
            scrollWidth: opts.scrollWidth,
            tagName: opts.tagName,
            textContent: opts.textContent,
          };
          styles.set(el, {
            display: "inline-block",
            fontSize: "12px",
            opacity: "1",
            overflowX: "visible",
            visibility: "visible",
            zIndex: "0",
          });
          return el;
        };

        const body = makeEl({
          className: "",
          clientWidth: 1280,
          id: "",
          parent: null,
          scrollWidth: 1280,
          tagName: "BODY",
          textContent: "",
        });
        const dot = makeEl({
          ariaHidden,
          childElementCount: childCount,
          className: "pulse-dot",
          clientWidth: 8,
          id: "dot-1",
          parent: body,
          scrollWidth: 8 + overflowPx,
          tagName: "SPAN",
          textContent: hasText ? "badge" : "",
        });
        const main = makeEl({
          childElementCount: 1,
          className: "",
          clientWidth: 1280,
          id: "top",
          parent: body,
          queryAll: [dot],
          scrollWidth: 1280,
          tagName: "MAIN",
          textContent: "",
        });

        const doc = {
          activeElement: body,
          body,
          documentElement: {
            clientHeight: 720,
            clientWidth: 1280,
            scrollWidth: 1280,
          },
          querySelector: () => main,
          querySelectorAll: () => [],
        };
        const sandbox = {
          document: doc,
          window: {
            getComputedStyle: (el: MockEl) => styles.get(el),
            innerHeight: 720,
            innerWidth: 1280,
          },
        };
        const snapshot = runInNewContext(
          `(${BROWSER_SNAPSHOT_SCRIPT})("snap-decorative-dot", "#top")`,
          sandbox
        ) as BrowserSnapshot;
        const isPurelyDecorativeEmpty =
          ariaHidden && childCount === 0 && !hasText;
        const flagged = snapshot.nodes.some(
          (n) => n.overflowsContainer && n.id === "overflow:dot-1"
        );
        expect(flagged).toBe(!isPurelyDecorativeEmpty);
      }),
    RUNS_FAST
  );
});
