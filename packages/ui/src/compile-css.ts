// Generated from specs/ui/compile-css.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Deterministic CSS generation from verified `UiUxSpec` tokens and responsive layout contracts (extracted from `./compile.ts`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { UiUxSpec } from "./verify.ts";

export const toCssTokenName = (raw: string): string =>
  (raw.replace(/[^a-zA-Z0-9_-]+/g, "-")).toLowerCase();

const compileThemeBlocks = (spec: UiUxSpec): string =>
  ((Object.entries((spec.tokens.themes ?? {  }))).map(((__p0) => {
  const themeName = __p0[0];
  const overrides = __p0[1];
  const vars = ((Object.entries(overrides)).map(((__p0) => {
  const k = __p0[0];
  const v = __p0[1];
  return `  --ux-color-${toCssTokenName(k)}: ${v};`;
}))).join("\n");
  return `[data-ux-theme="${toCssTokenName(themeName)}"] {\n${vars}\n}`;
}))).join("\n\n");

export const compileCss = (spec: UiUxSpec): string => {
  const colorVars = ((Object.entries(spec.tokens.colors)).map(((__p0) => {
  const k = __p0[0];
  const v = __p0[1];
  return `  --ux-color-${toCssTokenName(k)}: ${v};`;
}))).join("\n");
  const typeVars = ((Object.entries(spec.tokens.typeScale)).map(((__p0) => {
  const k = __p0[0];
  const v = __p0[1];
  return `  --ux-font-${toCssTokenName(k)}: ${v}px;`;
}))).join("\n");
  const zLayers = { "base": 0, "dialog": 300, "dropdown": 200, "sticky": 100, ...(spec.tokens.zLayers) };
  const zVars = ((Object.entries(zLayers)).map(((__p0) => {
  const k = __p0[0];
  const v = __p0[1];
  return `  --ux-z-${toCssTokenName(k)}: ${v};`;
}))).join("\n");
  const pad = spec.layout?.padding ?? Math.max(16, (spec.tokens.spacingBase * 4));
  const gap = spec.layout?.gap ?? Math.max(12, (spec.tokens.spacingBase * 3));
  const cols = spec.layout?.columns ?? 1;
  const bp = spec.layout?.breakpoint ?? 768;
  const maxWidth = spec.layout?.maxContentWidth ?? 1200;
  const touch = spec.tokens.minTouchTarget;
  const bg = spec.tokens.colors.bg ?? "#0b0c10";
  const surface = spec.tokens.colors.surface ?? "#14161f";
  const fg = spec.tokens.colors.fg ?? "#f8f7f4";
  const accent = spec.tokens.colors.accent ?? "#f59e0b";
  const border = spec.tokens.colors.border ?? "rgba(255,255,255,0.16)";
  const danger = spec.tokens.colors.danger ?? "#e11d48";
  const bodyFont = spec.tokens.typeScale.body ?? 16;
  const displayFamily = spec.tokens.fonts?.display ?? "\"Instrument Serif\", Georgia, \"Times New Roman\", serif";
  const bodyFamily = spec.tokens.fonts?.body ?? "system-ui, -apple-system, sans-serif";
  const monoFamily = spec.tokens.fonts?.mono ?? "\"JetBrains Mono\", ui-monospace, monospace";
  const bodyLineHeight = spec.tokens.lineHeight?.body ?? 1.5;
  const radiusOuter = spec.tokens.radii?.outer ?? 16;
  const radiusInner = spec.tokens.radii?.inner ?? 8;
  const motionMs = Math.min(300, (spec.budgets?.maxMotionMs ?? 180));
  const themeBlocks = compileThemeBlocks(spec);
  return `/* Generated from verified Lion UiUxSpec "${spec.id}" — do not edit by hand */\n:root {\n${colorVars}\n${typeVars}\n${zVars}\n  --ux-font-display: ${displayFamily};\n  --ux-font-body-family: ${bodyFamily};\n  --ux-font-mono: ${monoFamily};\n  --ux-line-height-body: ${bodyLineHeight};\n  --ux-space-base: ${spec.tokens.spacingBase}px;\n  --ux-padding: ${pad}px;\n  --ux-gap: ${gap}px;\n  --ux-touch-min: ${touch}px;\n  --ux-max-width: ${maxWidth}px;\n  --ux-radius-outer: ${radiusOuter}px;\n  --ux-radius-inner: ${radiusInner}px;\n  --ux-ease-out: cubic-bezier(0.23, 1, 0.32, 1);\n  --ux-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);\n  --ux-motion-ms: ${motionMs}ms;\n}\n\n${themeBlocks}\n\n*, *::before, *::after {\n  box-sizing: border-box;\n}\n\n.ux-root {\n  margin: 0 auto;\n  max-width: var(--ux-max-width);\n  padding: var(--ux-padding);\n  background: var(--ux-color-bg, ${bg});\n  color: var(--ux-color-fg, ${fg});\n  font-family: var(--ux-font-body-family);\n  font-size: var(--ux-font-body, ${bodyFont}px);\n  line-height: var(--ux-line-height-body);\n  overflow-x: clip;\n}\n\n.ux-stack, .ux-row, .ux-grid, .ux-card, .ux-form, .ux-nav, .ux-section {\n  min-width: 0;\n}\n\n.ux-stack {\n  display: flex;\n  flex-direction: column;\n  gap: var(--ux-gap);\n}\n\n.ux-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: var(--ux-gap);\n}\n\n.ux-grid {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: var(--ux-gap);\n}\n\n@media (min-width: ${bp}px) {\n  .ux-grid {\n    grid-template-columns: repeat(${cols}, minmax(0, 1fr));\n  }\n}\n\n.ux-card {\n  background: var(--ux-color-surface, ${surface});\n  border: 1px solid var(--ux-color-border, ${border});\n  border-radius: var(--ux-radius-outer);\n  padding: var(--ux-padding);\n}\n\n.ux-nav {\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--ux-gap);\n  align-items: center;\n  z-index: var(--ux-z-sticky, 100);\n}\n\n.ux-form {\n  display: flex;\n  flex-direction: column;\n  gap: var(--ux-gap);\n}\n\n.ux-button,\n.ux-input,\n.ux-select,\n.ux-link,\n.ux-dialog-close {\n  min-width: var(--ux-touch-min);\n  min-height: var(--ux-touch-min);\n  font: inherit;\n  overflow-wrap: anywhere;\n}\n\n.ux-button {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  padding: 0 16px;\n  border-radius: 8px;\n  border: 1px solid var(--ux-color-border, ${border});\n  background: var(--ux-color-surface, ${surface});\n  color: var(--ux-color-fg, ${fg});\n  cursor: pointer;\n}\n\n.ux-button-primary {\n  background: var(--ux-color-accent, ${accent});\n  color: var(--ux-color-accent-fg, #0b0c10);\n  border-color: transparent;\n  font-weight: 600;\n}\n\n.ux-button-danger {\n  background: var(--ux-color-danger, ${danger});\n  color: var(--ux-color-danger-fg, #ffffff);\n  border-color: transparent;\n  font-weight: 600;\n}\n\n.ux-button:disabled {\n  opacity: 0.5;\n  cursor: not-allowed;\n}\n\n.ux-heading-1 { font-size: var(--ux-font-h1, 32px); margin: 0; overflow-wrap: anywhere; }\n.ux-heading-2 { font-size: var(--ux-font-h2, 24px); margin: 0; overflow-wrap: anywhere; }\n.ux-heading-3 { font-size: var(--ux-font-h3, 20px); margin: 0; overflow-wrap: anywhere; }\n.ux-heading-4 { font-size: var(--ux-font-h4, 18px); margin: 0; overflow-wrap: anywhere; }\n.ux-text { margin: 0; overflow-wrap: anywhere; }\n\n.ux-field {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.ux-input, .ux-select {\n  padding: 8px 12px;\n  border-radius: 8px;\n  border: 1px solid var(--ux-color-border, ${border});\n  background: var(--ux-color-bg, ${bg});\n  color: var(--ux-color-fg, ${fg});\n}\n\n.ux-dialog-backdrop {\n  position: fixed;\n  inset: 0;\n  z-index: var(--ux-z-dialog, 300);\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: var(--ux-padding);\n  background: rgba(0, 0, 0, 0.65);\n}\n\n.ux-dialog {\n  width: min(100%, 32rem);\n  max-height: calc(100vh - 2 * var(--ux-padding));\n  overflow: auto;\n  padding: var(--ux-padding);\n  border-radius: 12px;\n  background: var(--ux-color-surface, ${surface});\n  color: var(--ux-color-fg, ${fg});\n  border: 1px solid var(--ux-color-border, ${border});\n}\n\n.ux-dialog-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n  margin-bottom: 12px;\n}\n\n.ux-island {\n  border: 1px dashed var(--ux-color-border, ${border});\n  border-radius: var(--ux-radius-inner);\n  padding: 12px;\n}\n\n.ux-button,\n.ux-dialog {\n  transition: transform var(--ux-motion-ms) var(--ux-ease-out), opacity var(--ux-motion-ms) var(--ux-ease-out);\n}\n\n.ux-button:active:not(:disabled) {\n  transform: scale(0.97);\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .ux-button,\n  .ux-dialog {\n    transition: none;\n    animation: none;\n  }\n}\n`;
};
