/**
 * Deterministic CSS generation from verified `UiUxSpec` tokens and responsive
 * layout contracts (extracted from `./compile.ts`).
 */
import type { UiUxSpec } from "./verify.ts";

export const toCssTokenName = (raw: string): string =>
  raw.replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase();

const compileThemeBlocks = (spec: UiUxSpec): string =>
  Object.entries(spec.tokens.themes ?? {})
    .map(([themeName, overrides]) => {
      const vars = Object.entries(overrides)
        .map(([k, v]) => `  --ux-color-${toCssTokenName(k)}: ${v};`)
        .join("\n");
      return `[data-ux-theme="${toCssTokenName(themeName)}"] {\n${vars}\n}`;
    })
    .join("\n\n");

export const compileCss = (spec: UiUxSpec): string => {
  const colorVars = Object.entries(spec.tokens.colors)
    .map(([k, v]) => `  --ux-color-${toCssTokenName(k)}: ${v};`)
    .join("\n");
  const typeVars = Object.entries(spec.tokens.typeScale)
    .map(([k, v]) => `  --ux-font-${toCssTokenName(k)}: ${v}px;`)
    .join("\n");
  const zLayers = {
    base: 0,
    dialog: 300,
    dropdown: 200,
    sticky: 100,
    ...spec.tokens.zLayers,
  };
  const zVars = Object.entries(zLayers)
    .map(([k, v]) => `  --ux-z-${toCssTokenName(k)}: ${v};`)
    .join("\n");

  const pad = spec.layout?.padding ?? Math.max(16, spec.tokens.spacingBase * 4);
  const gap = spec.layout?.gap ?? Math.max(12, spec.tokens.spacingBase * 3);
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
  const displayFamily =
    spec.tokens.fonts?.display ??
    '"Instrument Serif", Georgia, "Times New Roman", serif';
  const bodyFamily =
    spec.tokens.fonts?.body ?? "system-ui, -apple-system, sans-serif";
  const monoFamily =
    spec.tokens.fonts?.mono ?? '"JetBrains Mono", ui-monospace, monospace';
  const bodyLineHeight = spec.tokens.lineHeight?.body ?? 1.5;
  const radiusOuter = spec.tokens.radii?.outer ?? 16;
  const radiusInner = spec.tokens.radii?.inner ?? 8;
  const motionMs = Math.min(300, spec.budgets?.maxMotionMs ?? 180);
  const themeBlocks = compileThemeBlocks(spec);

  return `/* Generated from verified Lion UiUxSpec "${spec.id}" — do not edit by hand */
:root {
${colorVars}
${typeVars}
${zVars}
  --ux-font-display: ${displayFamily};
  --ux-font-body-family: ${bodyFamily};
  --ux-font-mono: ${monoFamily};
  --ux-line-height-body: ${bodyLineHeight};
  --ux-space-base: ${spec.tokens.spacingBase}px;
  --ux-padding: ${pad}px;
  --ux-gap: ${gap}px;
  --ux-touch-min: ${touch}px;
  --ux-max-width: ${maxWidth}px;
  --ux-radius-outer: ${radiusOuter}px;
  --ux-radius-inner: ${radiusInner}px;
  --ux-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ux-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ux-motion-ms: ${motionMs}ms;
}

${themeBlocks}

*, *::before, *::after {
  box-sizing: border-box;
}

.ux-root {
  margin: 0 auto;
  max-width: var(--ux-max-width);
  padding: var(--ux-padding);
  background: var(--ux-color-bg, ${bg});
  color: var(--ux-color-fg, ${fg});
  font-family: var(--ux-font-body-family);
  font-size: var(--ux-font-body, ${bodyFont}px);
  line-height: var(--ux-line-height-body);
  overflow-x: clip;
}

.ux-stack, .ux-row, .ux-grid, .ux-card, .ux-form, .ux-nav, .ux-section {
  min-width: 0;
}

.ux-stack {
  display: flex;
  flex-direction: column;
  gap: var(--ux-gap);
}

.ux-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ux-gap);
}

.ux-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--ux-gap);
}

@media (min-width: ${bp}px) {
  .ux-grid {
    grid-template-columns: repeat(${cols}, minmax(0, 1fr));
  }
}

.ux-card {
  background: var(--ux-color-surface, ${surface});
  border: 1px solid var(--ux-color-border, ${border});
  border-radius: var(--ux-radius-outer);
  padding: var(--ux-padding);
}

.ux-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ux-gap);
  align-items: center;
  z-index: var(--ux-z-sticky, 100);
}

.ux-form {
  display: flex;
  flex-direction: column;
  gap: var(--ux-gap);
}

.ux-button,
.ux-input,
.ux-select,
.ux-link,
.ux-dialog-close {
  min-width: var(--ux-touch-min);
  min-height: var(--ux-touch-min);
  font: inherit;
  overflow-wrap: anywhere;
}

.ux-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid var(--ux-color-border, ${border});
  background: var(--ux-color-surface, ${surface});
  color: var(--ux-color-fg, ${fg});
  cursor: pointer;
}

.ux-button-primary {
  background: var(--ux-color-accent, ${accent});
  color: var(--ux-color-accent-fg, #0b0c10);
  border-color: transparent;
  font-weight: 600;
}

.ux-button-danger {
  background: var(--ux-color-danger, ${danger});
  color: var(--ux-color-danger-fg, #ffffff);
  border-color: transparent;
  font-weight: 600;
}

.ux-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ux-heading-1 { font-size: var(--ux-font-h1, 32px); margin: 0; overflow-wrap: anywhere; }
.ux-heading-2 { font-size: var(--ux-font-h2, 24px); margin: 0; overflow-wrap: anywhere; }
.ux-heading-3 { font-size: var(--ux-font-h3, 20px); margin: 0; overflow-wrap: anywhere; }
.ux-heading-4 { font-size: var(--ux-font-h4, 18px); margin: 0; overflow-wrap: anywhere; }
.ux-text { margin: 0; overflow-wrap: anywhere; }

.ux-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ux-input, .ux-select {
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--ux-color-border, ${border});
  background: var(--ux-color-bg, ${bg});
  color: var(--ux-color-fg, ${fg});
}

.ux-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--ux-z-dialog, 300);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ux-padding);
  background: rgba(0, 0, 0, 0.65);
}

.ux-dialog {
  width: min(100%, 32rem);
  max-height: calc(100vh - 2 * var(--ux-padding));
  overflow: auto;
  padding: var(--ux-padding);
  border-radius: 12px;
  background: var(--ux-color-surface, ${surface});
  color: var(--ux-color-fg, ${fg});
  border: 1px solid var(--ux-color-border, ${border});
}

.ux-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.ux-island {
  border: 1px dashed var(--ux-color-border, ${border});
  border-radius: var(--ux-radius-inner);
  padding: 12px;
}

.ux-button,
.ux-dialog {
  transition: transform var(--ux-motion-ms) var(--ux-ease-out), opacity var(--ux-motion-ms) var(--ux-ease-out);
}

.ux-button:active:not(:disabled) {
  transform: scale(0.97);
}

@media (prefers-reduced-motion: reduce) {
  .ux-button,
  .ux-dialog {
    transition: none;
    animation: none;
  }
}
`;
};
