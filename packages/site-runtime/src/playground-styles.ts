/**
 * Inline stylesheet for the calm, gallery-first Lion Browser Studio
 * (`docs/playground.html`).
 */

export const PLAYGROUND_CSS = `    * { box-sizing: border-box; }
    @keyframes pg-fade-up {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    body {
      margin: 0;
      min-height: 100vh;
      background-color: var(--lion-ui-bg, #0b0c10);
      background-image: radial-gradient(
        ellipse 74% 38% at 62% -8%,
        rgba(245, 158, 11, 0.13),
        transparent 70%
      );
      color: var(--lion-ui-fg, #f8f7f4);
      font-family: var(--lion-ui-font-sans, system-ui, sans-serif);
      -webkit-font-smoothing: antialiased;
      display: flex;
      flex-direction: column;
    }
    [data-lion-theme="light"] body {
      background-image: radial-gradient(
        ellipse 74% 38% at 62% -8%,
        rgba(194, 101, 12, 0.08),
        transparent 70%
      );
    }
    .pg-header {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.7rem 1.35rem;
      border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: color-mix(in srgb, var(--lion-ui-bg, #0b0c10) 82%, transparent);
      backdrop-filter: blur(14px);
    }
    .pg-brand {
      display: flex;
      align-items: center;
      gap: 0.9rem;
      font-weight: 600;
      font-size: 0.92rem;
      letter-spacing: -0.01em;
    }
    .pg-logo {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      color: var(--lion-ui-fg, #f8f7f4);
      text-decoration: none;
      font-weight: 700;
    }
    .pg-logo-mark {
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--lion-ui-accent, #f59e0b);
      padding: 0.12rem 0.38rem;
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: 6px;
      background: rgba(245, 158, 11, 0.09);
    }
    .pg-brand-sep {
      width: 1px;
      height: 16px;
      background: var(--lion-ui-border-strong, rgba(255,255,255,0.16));
    }
    .pg-brand-sub {
      color: var(--lion-ui-muted, #9e9ca6);
      font-weight: 500;
      font-size: 0.84rem;
    }
    .pg-brand nav {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-left: 0.25rem;
    }
    .pg-brand nav a {
      color: var(--lion-ui-muted, #9e9ca6);
      text-decoration: none;
      font-weight: 500;
      font-size: 0.8rem;
      transition: color 0.15s ease;
    }
    .pg-brand nav a:hover { color: var(--lion-ui-fg, #f8f7f4); }
    .pg-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.45rem;
    }
    .pg-select, .pg-btn {
      font: inherit;
      font-size: 0.79rem;
      font-weight: 500;
      border-radius: 8px;
      padding: 0.4rem 0.75rem;
      border: 1px solid var(--lion-ui-border, rgba(255,255,255,0.1));
      background: var(--lion-ui-surface-elevated, #14161f);
      color: var(--lion-ui-fg, #f8f7f4);
      cursor: pointer;
      transition: border-color 0.15s ease, transform 0.15s ease, background-color 0.15s ease;
    }
    .pg-btn-primary {
      background: linear-gradient(180deg, #fbbf24, #f59e0b);
      border-color: rgba(255, 255, 255, 0.18);
      color: #0b0c10;
      font-weight: 600;
      box-shadow: 0 4px 16px -4px rgba(245, 158, 11, 0.5);
    }
    .pg-btn[aria-pressed="true"] {
      border-color: var(--lion-ui-accent, #f59e0b);
      color: var(--lion-ui-accent-bright, #fbbf24);
      background: rgba(245, 158, 11, 0.1);
    }
    .pg-btn:hover {
      border-color: var(--lion-ui-border-strong, rgba(255,255,255,0.22));
      transform: translateY(-0.5px);
    }
    .pg-shell {
      flex: 1;
      display: grid;
      grid-template-columns: 282px minmax(0, 1fr);
      min-height: calc(100vh - 54px);
    }
    .pg-shell.is-code-open {
      grid-template-columns: 260px minmax(340px, 0.85fr) minmax(420px, 1.35fr);
    }
    @media (max-width: 1080px) {
      .pg-shell, .pg-shell.is-code-open { grid-template-columns:minmax(0,1fr); }
      .pg-shell .pg-preview-pane {order:-1; overflow:visible}
      .pg-shell .pg-preview{padding:1rem;min-width:0}
      .pg-brand,.pg-brand nav,.pg-pane-bar {flex-wrap:wrap}
      .pg-header{position:relative;padding:.75rem}
      .pg-brand-sep{display:none}
      .pg-shell.is-code-open .pg-editor-pane {order:-2;min-height:22rem}
      .pg-preview * {scroll-margin-block:1rem}
      .pg-gallery { border-right: 0; border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085)); }
    }
    .pg-gallery {
      border-right: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: color-mix(in srgb, var(--lion-ui-surface-inset, #0e1017) 75%, transparent);
      padding: 1.15rem 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      overflow-y: auto;
    }
    .pg-gallery-heading {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.69rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--lion-ui-muted-strong, #73717d);
      padding: 0 0.5rem 0.45rem;
    }
    .pg-card {
      text-align: left;
      display: flex;
      flex-direction: column;
      gap: 0.22rem;
      width: 100%;
      padding: 0.72rem 0.82rem;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--lion-ui-fg, #f8f7f4);
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.16s ease;
    }
    .pg-card:hover {
      background: var(--lion-ui-surface-elevated, #14161f);
      border-color: var(--lion-ui-border, rgba(255,255,255,0.085));
    }
    .pg-card.is-active {
      background: var(--lion-ui-surface-elevated, #14161f);
      border-color: rgba(245, 158, 11, 0.45);
      box-shadow: inset 3px 0 0 var(--lion-ui-accent, #f59e0b), 0 8px 20px -14px rgba(0, 0, 0, 0.7);
    }
    .pg-card-head {
      display: flex;
      align-items: center;
      gap: 0.45rem;
    }
    .pg-card-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .pg-card-cat {
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.67rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .pg-card.is-active .pg-card-cat {
      color: var(--lion-ui-accent-bright, #fbbf24);
    }
    .pg-card-title {
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--lion-ui-fg, #f8f7f4);
      letter-spacing: -0.01em;
    }
    .pg-card-sum {
      font-size: 0.75rem;
      line-height: 1.42;
      color: var(--lion-ui-muted, #9e9ca6);
    }
    .pg-editor-pane {
      display: none;
      flex-direction: column;
      border-right: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
      background: var(--lion-ui-surface-inset, #0e1017);
      min-height: 460px;
    }
    .pg-shell.is-code-open .pg-editor-pane {
      display: flex;
    }
    .pg-pane-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.55rem 1.25rem;
      font-family: var(--lion-ui-font-mono, monospace);
      font-size: 0.74rem;
      color: var(--lion-ui-muted, #9e9ca6);
      border-bottom: 1px solid var(--lion-ui-border, rgba(255,255,255,0.085));
    }
    .pg-editor {
      flex: 1;
      width: 100%;
      border: 0;
      outline: none;
      resize: none;
      padding: 1rem 1.15rem;
      background: transparent;
      color: var(--lion-ui-fg, #f8f7f4);
      font-family: var(--lion-ui-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 0.78rem;
      line-height: 1.55;
      tab-size: 2;
    }
    .pg-preview-pane {
      display: flex;
      flex-direction: column;
      overflow: auto;
    }
    .pg-preview {
      max-width: 1060px;
      width: 100%;
      margin: 0 auto;
      padding: 1.75rem 2rem 3.5rem;
      flex: 1;
    }
    .pg-editor:focus-visible{outline:2px solid currentColor;outline-offset:-3px}
    .pg-preview.is-entering {
      animation: pg-fade-up 0.28s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .pg-status {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      font-size: 0.74rem;
      color: var(--lion-ui-ok, #34d399);
    }
    .pg-status::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
    }
    .pg-status[data-error="true"] {
      color: var(--lion-ui-error, #fda4af);
    }
    .pg-standalone-link {
      color: var(--lion-ui-accent-bright, #fbbf24);
      text-decoration: none;
      font-weight: 500;
    }
    .pg-standalone-link:hover { text-decoration: underline; }
    .pg-sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }`;
