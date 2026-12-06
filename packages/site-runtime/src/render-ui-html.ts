// Generated from specs/site-runtime/render-ui-html.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure HTML and Markdown renderer for UiNode trees in @lionlang/site-runtime.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { lowerUiToVNode } from "@lionlang/ui/lower-ui";
import { isUiNode, type UiChild, type UiNode, type UiProps } from "@lionlang/ui/types";
import { vnodeToHtml } from "@lionlang/ui/html";
import { summarizeProofStatus } from "@lionlang/ui/proof-inspect";

const asText = (value: unknown): string => {
  if ((typeof value) === "string") {
    return value;
  }
  if (((typeof value) === "number") || ((typeof value) === "boolean")) {
    return String(value);
  }
  return "";
};

const asSafeUrl = (value: unknown): string => {
  const raw = (asText(value)).trim();
  if (((raw.startsWith("#") || raw.startsWith("/")) || raw.startsWith("https://")) || raw.startsWith("http://")) {
    return raw;
  }
  return "#";
};

export const renderUiNodeToHtml = (node: UiNode): string =>
  vnodeToHtml(lowerUiToVNode(node));

const renderChildMarkdown = (child: UiChild): string =>
  isUiNode(child) ? renderUiNodeToMarkdown(child) : String(child);

const renderTableMarkdown = (props: UiProps): string => {
  const cols = ((Array.isArray(props.columns) ? props.columns : [])).map(((c) => (asText(c)).replaceAll("|", "\\|")));
  const rows = Array.isArray(props.rows) ? props.rows : [];
  if (cols.length === 0) {
    return "";
  }
  const lines = [`| ${cols.join(" | ")} |`, `| ${(cols.map((() => "---"))).join(" | ")} |`, ...(rows.map(((row) => {
  const rawCells = Array.isArray(row) ? row : ((((typeof row) === "object") && (row !== null)) && Array.isArray(((row as Record<string, unknown>)).cells) ? (((row as Record<string, unknown>)).cells as readonly unknown[]) : [row]);
  const cells = rawCells.map(((c) => (((isUiNode(c) ? renderUiNodeToMarkdown(c) : asText(c))).replaceAll("|", "\\|")).replaceAll("\n", " / ")));
  return `| ${cells.join(" | ")} |`;
})))];
  return lines.join("\n");
};

const renderKvValueMarkdown = (val: unknown): string => {
  if (isUiNode(val)) {
    return renderUiNodeToMarkdown(val);
  }
  if (Array.isArray(val)) {
    return ((val.map(((p) => isUiNode(p) ? renderUiNodeToMarkdown(p) : asText(p)))).filter(Boolean)).join("\n\n");
  }
  return asText(val);
};

const renderKvMarkdown = (props: UiProps): string => {
  const items = Array.isArray(props.items) ? (props.items as readonly Record<string, unknown>[]) : [];
  return (items.map(((item) => {
  const label = asText(item.label);
  const val = renderKvValueMarkdown(item.value);
  return label ? `#### ${label}\n\n${val}` : val;
}))).join("\n\n");
};

const renderProseItemsMarkdown = (props: UiProps): string => {
  const items = Array.isArray(props.items) ? props.items : [];
  if (items.length === 0) {
    return "";
  }
  const ordered = props.ordered === true;
  return (items.map(((item, idx: number) => {
  const prefix = ordered ? `${idx + 1}. ` : "- ";
  const body = isUiNode(item) ? renderUiNodeToMarkdown(item) : (((typeof item) === "object") && (item !== null) ? asText(((item as Record<string, unknown>)).text) : asText(item));
  return `${prefix}${body}`;
}))).join("\n");
};

export const renderUiNodeToMarkdown = (node: UiNode): string => {
  const { $ui: kind, props, children } = node;
  const inner = ((children.map(renderChildMarkdown)).filter(Boolean)).join("\n\n");
  switch (kind) {
    case "metric":
      {
        const label = asText(props.label);
        const value = asText(props.value);
        const hint = asText(props.hint);
        return `- **${label}**: ${value}${hint ? ` (${hint})` : ""}`;
      }
    case "alert":
      {
        const title = asText(props.title);
        const body = inner.replaceAll("\n", "\n> ");
        return title ? `> **${title}**: ${body}` : `> ${body}`;
      }
    case "table":
      return renderTableMarkdown(props);
    case "card":
      {
        const title = asText(props.title);
        return title ? `#### ${title}\n\n${inner}` : inner;
      }
    case "proof":
      {
        const title = asText(props.title) || "Proof certificate";
        const status = summarizeProofStatus(props.data);
        return `- **${title}**: ${status.text}`;
      }
    case "why":
      {
        const title = asText(props.title) || "Derivation";
        return `- **${title}**: \`${JSON.stringify((props.data ?? null))}\``;
      }
    case "heading":
      {
        const rawLevel = (typeof props.level) === "number" ? props.level : 3;
        const level = Math.min(4, Math.max(2, Math.trunc(rawLevel)));
        const text = inner || (asText(props.text) || asText(props.title));
        return `${("#").repeat((level + 1))} ${text}`;
      }
    case "code":
      {
        const text = asText(props.code) || inner;
        return `\`\`\`\n${text}\n\`\`\``;
      }
    case "link":
      {
        const label = asText(props.label) || inner;
        return `[${label}](${asSafeUrl(props.href)})`;
      }
    case "prose":
      {
        const title = asText(props.title);
        const lead = asText(props.lead);
        const rawText = props.text;
        const bodyText = Array.isArray(rawText) ? (rawText.map(asText)).join("\n\n") : asText(rawText);
        const itemsMd = renderProseItemsMarkdown(props);
        const parts = ([(title ? `### ${title}` : ""), lead, bodyText, itemsMd, inner]).filter(Boolean);
        return parts.join("\n\n");
      }
    case "playground":
      {
        const src = asText(props.source) || inner;
        const res = asText(props.result);
        return res ? `\`\`\`json\n${src}\n\`\`\`\n\nResult:\n\`\`\`\n${res}\n\`\`\`` : `\`\`\`json\n${src}\n\`\`\``;
      }
    case "kv":
      return renderKvMarkdown(props);
    default:
      return inner;
  }
};
