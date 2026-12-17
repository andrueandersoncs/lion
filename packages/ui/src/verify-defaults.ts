/**
 * Default Lion UI design tokens, budgets, motion settings, and WCAG color
 * contrast math for `@lionlang/ui/verify`.
 */

import {
  type DesignIntentSpec,
  type MotionSpec,
  UNIFIED_CRAFT_DEFAULT_BUDGETS,
} from "./craft-rules.ts";
import { wcagContrastThreshold } from "./verify-color-kernel.ts";
import type {
  DesignTokensSpec,
  UxBudgetsSpec,
  WcagLevel,
} from "./verify-types.ts";

const HEX_3_RE = /^#([0-9a-fA-F]{3})$/;
const HEX_6_RE = /^#([0-9a-fA-F]{6})$/;

export const DEFAULT_LION_UI_TOKENS: DesignTokensSpec = {
  colors: {
    accent: "#f59e0b",
    bg: "#0b0c10",
    error: "#fda4af",
    fg: "#f8f7f4",
    muted: "#9e9ca6",
    ok: "#34d399",
    surface: "#14161f",
  },
  contrastPairs: [
    { bg: "bg", fg: "fg", id: "body-on-bg", level: "AA" },
    { bg: "surface", fg: "fg", id: "body-on-surface", level: "AA" },
    { bg: "bg", fg: "muted", id: "muted-on-bg", level: "AA" },
    { bg: "surface", fg: "muted", id: "muted-on-surface", level: "AA" },
    { bg: "bg", fg: "accent", id: "accent-on-bg", level: "AA" },
    { bg: "surface", fg: "accent", id: "accent-on-surface", level: "AA" },
    { bg: "bg", fg: "ok", id: "ok-on-bg", level: "AA" },
    { bg: "bg", fg: "error", id: "error-on-bg", level: "AA" },
  ],
  fonts: {
    body: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    display:
      '"Instrument Serif", "Newsreader", Georgia, "Iowan Old Style", serif',
    mono: '"JetBrains Mono", "Fira Code", monospace',
  },
  lineHeight: { body: 1.5, heading: 1.2 },
  minTouchTarget: 44,
  radii: { containerPadding: 5, inner: 7, outer: 12 },
  spacingBase: 4,
  spacingScale: [4, 8, 12, 16, 20, 24, 32],
  themes: {
    light: {
      accent: "#b45309",
      bg: "#faf8f4",
      error: "#be123c",
      fg: "#1c1917",
      muted: "#57534e",
      ok: "#047857",
      surface: "#fdfcf9",
    },
  },
  typeScale: { body: 16, h1: 32, h2: 24, h3: 18 },
  zLayers: { base: 0, dialog: 300, dropdown: 200, sticky: 100 },
};

export const DEFAULT_LION_UI_DESIGN: DesignIntentSpec = {
  aesthetic: "Editorial obsidian & warm paper proof studio",
  colorStrategy: "restrained",
  surfaceMode: "operate",
  themeRationale:
    "Obsidian dark default for analytical proof studios with warm editorial paper light preset.",
};

export const DEFAULT_LION_UI_MOTION: MotionSpec = {
  reducedMotionSupported: true,
  transitions: [
    {
      durationMs: 180,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      id: "interactive-hover",
      kind: "button",
      properties: ["opacity", "transform"],
      scaleFrom: 0.98,
    },
    {
      durationMs: 220,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      id: "dialog-enter",
      kind: "modal",
      properties: ["opacity", "transform"],
      scaleFrom: 0.96,
    },
  ],
};

export const DEFAULT_LION_UI_BUDGETS: UxBudgetsSpec = {
  ...UNIFIED_CRAFT_DEFAULT_BUDGETS,
  maxNavDepth: 3,
  maxNavItems: 7,
  maxPrimaryCtas: 1,
  maxSimultaneousDialogs: 1,
  minBodyFontSize: 16,
  minTouchTarget: 44,
  requireConfirmDestructive: true,
  spacingBase: 4,
};

export const parseHexColor = (
  hex: string
): readonly [number, number, number] | null => {
  const trimmed = hex.trim();
  const shortMatch = HEX_3_RE.exec(trimmed);
  if (shortMatch?.[1]) {
    const [r, g, b] = shortMatch[1].split("");
    return [
      Number.parseInt(`${r}${r}`, 16),
      Number.parseInt(`${g}${g}`, 16),
      Number.parseInt(`${b}${b}`, 16),
    ];
  }
  const fullMatch = HEX_6_RE.exec(trimmed);
  if (fullMatch?.[1]) {
    const digits = fullMatch[1];
    return [
      Number.parseInt(digits.slice(0, 2), 16),
      Number.parseInt(digits.slice(2, 4), 16),
      Number.parseInt(digits.slice(4, 6), 16),
    ];
  }
  return null;
};

const linearizeChannel = (channel255: number): number => {
  const s = channel255 / 255;
  return s <= 0.040_45 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const relativeLuminance = (hex: string): number | null => {
  const rgb = parseHexColor(hex);
  if (!rgb) {
    return null;
  }
  const [r, g, b] = rgb;
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
};

export const contrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  if (l1 === null || l2 === null) {
    return 0;
  }
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
};

export const requiredWcagRatio = (
  level: WcagLevel = "AA",
  largeText = false
): number => wcagContrastThreshold(level, largeText);
