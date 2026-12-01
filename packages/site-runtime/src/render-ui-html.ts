/**
 * Pure server-side HTML and Markdown renderers for `@lionlang/ui` `UiNode` trees.
 * Allows Lion documentation pages (`docs-model/`) to embed live-computed
 * `@lionlang/ui` widgets (metrics, alerts, tables, cards, proof certificates,
 * `why` trees) that render statically into `docs/docs.html` and `docs/llms-full.txt`.
 */
import type { UiChild, UiNode, UiProps } from "@lionlang/ui/types";
import { isUiNode } from "@lionlang/ui/types";

export const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const escapeAttribute = (text: string): string =>
  escapeHtml(text).replaceAll('"', "&quot;");

const asText = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
};

const asSafeUrl = (value: unknown): string => {
  const raw = asText(value).trim();
  if (
    raw.startsWith("#") ||
    raw.startsWith("/") ||
    raw.startsWith("https://") ||
    raw.startsWith("http://")
  ) {
    return raw;
  }
  return "#";
};

const renderChildHtml = (child: UiChild): string =>
  isUiNode(child) ? renderUiNodeToHtml(child) : escapeHtml(String(child));

const renderChildrenHtml = (children: readonly UiChild[]): string =>
  children.map(renderChildHtml).join("\n");

const renderTableHtml = (props: UiProps): string => {
  const cols = Array.isArray(props.columns) ? props.columns : [];
  const rows = Array.isArray(props.rows) ? props.rows : [];
  const head = cols
    .map((col) => `<th>${escapeHtml(asText(col))}</th>`)
    .join("");
  const body = rows
    .map((row) => {
      const cells = Array.isArray(row) ? row : [row];
      const tds = cells
        .map((cell) => `<td>${escapeHtml(asText(cell))}</td>`)
        .join("");
      return `<tr>${tds}</tr>`;
    })
    .join("\n");
  return `<div class="doc-table"><table class="lion-ui-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
};

const proofStatusLabel = (
  data: unknown
): { readonly ok: boolean; readonly text: string } => {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, text: "unknown" };
  }
  const rec = data as Record<string, unknown>;
  if (rec.proved === true || rec.holds === true || rec.refines === true) {
    return { ok: true, text: "verified" };
  }
  if (rec.status === "unsat") {
    return { ok: true, text: "unsat (verified)" };
  }
  if (rec.proved === false || rec.holds === false || rec.refines === false) {
    return { ok: false, text: "refuted" };
  }
  return {
    ok: true,
    text: asText(rec.kind ?? rec.status ?? "certificate") || "certificate",
  };
};

const renderProofHtml = (props: UiProps): string => {
  const title = asText(props.title) || "Proof certificate";
  const data = props.data ?? null;
  const status = proofStatusLabel(data);
  const kind =
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? asText((data as Record<string, unknown>).kind)
      : "";
  const badgeClass = status.ok ? "is-ok" : "is-error";
  const json = escapeHtml(JSON.stringify(data, null, 2));
  const kindHtml = kind
    ? `<span class="lion-ui-proof-kind">${escapeHtml(kind)}</span>`
    : "";
  return `<div class="lion-ui-proof">
  <div class="lion-ui-proof-head">
    <span class="lion-ui-proof-title">${escapeHtml(title)}</span>
    <span class="lion-ui-proof-meta">${kindHtml}<span class="lion-ui-badge ${badgeClass}">${escapeHtml(status.text)}</span></span>
  </div>
  <details class="lion-ui-proof-details">
    <summary>Inspect JSON proof certificate</summary>
    <pre class="lion-ui-code"><code>${json}</code></pre>
  </details>
</div>`;
};

const renderWhyHtml = (props: UiProps): string => {
  const title = asText(props.title) || "Derivation";
  const json = escapeHtml(JSON.stringify(props.data ?? null, null, 2));
  return `<div class="lion-ui-why">
  <div class="lion-ui-why-title">${escapeHtml(title)}</div>
  <pre class="lion-ui-code"><code>${json}</code></pre>
</div>`;
};

const gapClass = (props: UiProps): string => {
  const gap = asText(props.gap);
  if (gap === "sm" || gap === "md" || gap === "lg") {
    return ` gap-${gap}`;
  }
  return "";
};

const renderContainerHtml = (
  kind: string,
  props: UiProps,
  children: readonly UiChild[]
): string => {
  const inner = renderChildrenHtml(children);
  const gap = gapClass(props);
  if (kind === "grid") {
    const cols =
      typeof props.columns === "number" && props.columns > 0
        ? props.columns
        : 2;
    return `<div class="lion-ui-grid${gap || " gap-md"}" style="--ui-cols:${cols}">${inner}</div>`;
  }
  if (kind === "card") {
    const title = asText(props.title);
    const subtitle = asText(props.subtitle);
    const header = title
      ? `<div class="lion-ui-card-head"><div class="lion-ui-card-title">${escapeHtml(title)}</div>${
          subtitle
            ? `<div class="lion-ui-card-subtitle">${escapeHtml(subtitle)}</div>`
            : ""
        }</div>`
      : "";
    return `<div class="lion-ui-card">${header}<div class="lion-ui-card-body">${inner}</div></div>`;
  }
  if (kind === "alert") {
    const tone = asText(props.tone) || "info";
    const title = asText(props.title);
    const titleHtml = title
      ? `<p class="lion-ui-alert-title">${escapeHtml(title)}</p>`
      : "";
    return `<div class="lion-ui-alert is-${escapeAttribute(tone)}" role="note">${titleHtml}<div class="lion-ui-alert-body">${inner}</div></div>`;
  }
  return `<div class="lion-ui-${escapeAttribute(kind)}${gap}">${inner}</div>`;
};

const renderLeafHtml = (node: UiNode): string => {
  const { $ui: kind, props, children } = node;
  if (kind === "metric") {
    const label = escapeHtml(asText(props.label));
    const value = escapeHtml(asText(props.value));
    const hint = asText(props.hint);
    const hintHtml = hint
      ? `<span class="lion-ui-metric-delta">${escapeHtml(hint)}</span>`
      : "";
    return `<div class="lion-ui-metric"><span class="lion-ui-metric-label">${label}</span><strong class="lion-ui-metric-value">${value}</strong>${hintHtml}</div>`;
  }
  if (kind === "badge") {
    const tone = asText(props.tone) || "neutral";
    const text = asText(props.label) || renderChildrenHtml(children);
    return `<span class="lion-ui-badge is-${escapeAttribute(tone)}">${escapeHtml(text)}</span>`;
  }
  if (kind === "heading") {
    const rawLevel = typeof props.level === "number" ? props.level : 3;
    const level = Math.min(4, Math.max(2, Math.trunc(rawLevel)));
    return `<h${level}>${renderChildrenHtml(children)}</h${level}>`;
  }
  if (kind === "text") {
    return `<p class="lion-ui-text">${renderChildrenHtml(children)}</p>`;
  }
  if (kind === "code") {
    const text = asText(props.code) || children.map((c) => asText(c)).join("");
    return `<div class="code-block"><pre><code>${escapeHtml(text)}</code></pre></div>`;
  }
  if (kind === "link") {
    const href = escapeAttribute(asSafeUrl(props.href));
    const text = asText(props.label) || renderChildrenHtml(children);
    return `<a href="${href}">${escapeHtml(text)}</a>`;
  }
  if (kind === "list") {
    const items = Array.isArray(props.items)
      ? props.items
          .map((item) => `<li>${escapeHtml(asText(item))}</li>`)
          .join("")
      : children.map((child) => `<li>${renderChildHtml(child)}</li>`).join("");
    return `<ul class="lion-ui-list">${items}</ul>`;
  }
  if (kind === "divider") {
    return '<hr class="lion-ui-divider">';
  }
  return renderContainerHtml(kind, props, children);
};

/** Renders a `@lionlang/ui` `UiNode` tree into clean, XSS-safe static HTML. */
export const renderUiNodeToHtml = (node: UiNode): string => {
  switch (node.$ui) {
    case "table":
      return renderTableHtml(node.props);
    case "proof":
      return renderProofHtml(node.props);
    case "why":
      return renderWhyHtml(node.props);
    case "stack":
    case "row":
    case "grid":
    case "split":
    case "section":
    case "card":
    case "hero":
    case "nav":
    case "form":
    case "dialog":
    case "island":
    case "alert":
      return renderContainerHtml(node.$ui, node.props, node.children);
    default:
      return renderLeafHtml(node);
  }
};

const renderChildMarkdown = (child: UiChild): string =>
  isUiNode(child) ? renderUiNodeToMarkdown(child) : String(child);

const renderTableMarkdown = (props: UiProps): string => {
  const cols = (Array.isArray(props.columns) ? props.columns : []).map((c) =>
    asText(c).replaceAll("|", "\\|")
  );
  const rows = Array.isArray(props.rows) ? props.rows : [];
  if (cols.length === 0) {
    return "";
  }
  const lines = [
    `| ${cols.join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => {
      const cells = (Array.isArray(row) ? row : [row]).map((c) =>
        asText(c).replaceAll("|", "\\|")
      );
      return `| ${cells.join(" | ")} |`;
    }),
  ];
  return lines.join("\n");
};

/** Renders a `@lionlang/ui` `UiNode` tree into clean Markdown for `llms-full.txt`. */
export const renderUiNodeToMarkdown = (node: UiNode): string => {
  const { $ui: kind, props, children } = node;
  const inner = children.map(renderChildMarkdown).filter(Boolean).join("\n\n");
  switch (kind) {
    case "metric": {
      const label = asText(props.label);
      const value = asText(props.value);
      const hint = asText(props.hint);
      return `- **${label}**: ${value}${hint ? ` (${hint})` : ""}`;
    }
    case "alert": {
      const title = asText(props.title);
      const body = inner.replaceAll("\n", "\n> ");
      return title ? `> **${title}**: ${body}` : `> ${body}`;
    }
    case "table":
      return renderTableMarkdown(props);
    case "card": {
      const title = asText(props.title);
      return title ? `#### ${title}\n\n${inner}` : inner;
    }
    case "proof": {
      const title = asText(props.title) || "Proof certificate";
      const status = proofStatusLabel(props.data);
      return `- **${title}**: ${status.text}`;
    }
    case "why": {
      const title = asText(props.title) || "Derivation";
      return `- **${title}**: \`${JSON.stringify(props.data ?? null)}\``;
    }
    case "heading": {
      const rawLevel = typeof props.level === "number" ? props.level : 3;
      const level = Math.min(4, Math.max(2, Math.trunc(rawLevel)));
      return `${"#".repeat(level + 1)} ${inner}`;
    }
    case "code": {
      const text = asText(props.code) || inner;
      return `\`\`\`\n${text}\n\`\`\``;
    }
    case "link": {
      const label = asText(props.label) || inner;
      return `[${label}](${asSafeUrl(props.href)})`;
    }
    default:
      return inner;
  }
};
