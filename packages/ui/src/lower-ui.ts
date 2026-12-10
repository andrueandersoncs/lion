/**
 * Pure UiNode to DomVNode lowering across all UI_KINDS for @lionlang/ui.
 */

import { lowerProof, lowerWhy } from "./lower-proof.ts";
import {
  buildPaginationSlots,
  clampPage,
  clampPageSize,
  computePageRangeEnd,
  computePageRangeStart,
  computeTotalPages,
  shouldShowPaginationControls,
} from "./pagination-kernel.ts";
import {
  keyOf,
  lowerAccordion,
  lowerCheckbox,
  lowerDialog,
  lowerForm,
  lowerGraph,
  lowerHero,
  lowerIsland,
  lowerKv,
  lowerLink,
  lowerList,
  lowerMenu,
  lowerNav,
  lowerPalette,
  lowerPopover,
  lowerSection,
  lowerSplit,
  lowerTabs,
  lowerTextarea,
  lowerToast,
  lowerTooltip,
  num,
  parseInlineProse,
  type RichLowerer,
  safeDataset,
  str,
  toneClass,
} from "./render-rich.ts";
import { isUiNode, type UiChild, type UiKind, type UiNode } from "./types.ts";
import { type DomVChild, type DomVNode, h, svgEl } from "./vdom.ts";
import { isSafeHrefProtocol } from "./vdom-kernel.ts";

export interface LowerUiOptions {
  readonly classes?: Readonly<Partial<Record<string, string>>>;
  readonly onAction?: (action: unknown, value?: unknown) => void;
  readonly onSelectClose?: (root: HTMLElement) => void;
  /** Optional hook installed by `@lionlang/ui/dom` to manage open select popups. */
  readonly onSelectToggle?: (root: HTMLElement) => void;
  readonly unstyled?: boolean;
}

interface LowerContext {
  readonly classes: Readonly<Partial<Record<string, string>>> | undefined;
  readonly onAction: ((action: unknown, value?: unknown) => void) | undefined;
  readonly onSelectClose: ((root: HTMLElement) => void) | undefined;
  readonly onSelectToggle: ((root: HTMLElement) => void) | undefined;
  readonly unstyled: boolean;
}

type NodeLowerer = (node: UiNode, ctx: LowerContext) => DomVNode;

const bool = (value: unknown, fallback = false): boolean =>
  typeof value === "boolean" ? value : fallback;

const cx = (
  ctx: LowerContext,
  slot: string,
  base: string,
  extra?: string
): string => {
  const parts: string[] = [];
  if (!ctx.unstyled && base) {
    parts.push(base);
  }
  const custom = ctx.classes?.[slot];
  if (custom) {
    parts.push(custom);
  }
  if (extra) {
    parts.push(extra);
  }
  return parts.join(" ").trim();
};

const nodeClass = (
  ctx: LowerContext,
  slot: string,
  base: string,
  node: UiNode,
  extra?: string
): string => {
  const propClass = str(node.props.className);
  const combinedExtra = [extra, propClass].filter(Boolean).join(" ");
  return cx(ctx, slot, base, combinedExtra);
};

const lowerChild = (child: UiChild, ctx: LowerContext): DomVChild =>
  isUiNode(child) ? lowerElement(child, ctx) : String(child);

const lowerChildren = (
  children: readonly UiChild[],
  ctx: LowerContext
): DomVChild[] => children.map((c) => lowerChild(c, ctx));

const normalizeOptions = (raw: unknown) => {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((opt) =>
    typeof opt === "object" && opt !== null
      ? {
          label: str((opt as Record<string, unknown>).label),
          value: str((opt as Record<string, unknown>).value),
        }
      : { label: str(opt), value: str(opt) }
  );
};

const buildInputAttrs = (
  kind: "input" | "number" | "slider",
  props: Readonly<Record<string, unknown>>,
  minVal: number
): Record<string, string | number | undefined> => {
  if (kind === "slider") {
    return {
      max: String(num(props.max, 100)),
      min: String(minVal),
      step: String(num(props.step, 1)),
    };
  }
  if (kind === "number") {
    return {
      ...(props.max === undefined ? {} : { max: String(num(props.max, 100)) }),
      ...(props.min === undefined ? {} : { min: String(num(props.min, 0)) }),
      ...(props.step === undefined ? {} : { step: String(num(props.step, 1)) }),
    };
  }
  return props.placeholder === undefined
    ? {}
    : { placeholder: str(props.placeholder) };
};

const lowerInputControl =
  (kind: "input" | "number" | "slider"): NodeLowerer =>
  (node, ctx) => {
    const key = keyOf(node);
    const action = node.props.onChange ?? node.props.action;
    const isSlider = kind === "slider";
    const isNumeric = isSlider || kind === "number";
    const minVal = num(node.props.min, 0);
    const currentNum = num(node.props.value, minVal);
    const inputValue = isSlider ? String(currentNum) : str(node.props.value);
    const inputAttrs = buildInputAttrs(kind, node.props, minVal);
    const events =
      action !== undefined && ctx.onAction
        ? {
            input: (_ev: Event, el: Element) => {
              const raw = (el as HTMLInputElement).value;
              if (!isNumeric) {
                ctx.onAction?.(action, raw);
                return;
              }
              const parsed = Number(raw);
              if (Number.isFinite(parsed)) {
                ctx.onAction?.(action, parsed);
              }
            },
          }
        : undefined;
    return h(
      "label",
      {
        className: nodeClass(ctx, "field", `lion-ui-field is-${kind}`, node),
        dataset: { uiKey: key, uiKind: kind },
        key,
      },
      h(
        "span",
        { className: "lion-ui-field-head", key: "head" },
        h("span", { className: "lion-ui-field-label" }, str(node.props.label)),
        isSlider
          ? h(
              "span",
              { className: "lion-ui-field-value" },
              `${str(node.props.prefix)}${currentNum}${str(node.props.suffix)}`
            )
          : null
      ),
      h("input", {
        attrs: inputAttrs,
        className: cx(ctx, kind, isSlider ? "lion-ui-slider" : "lion-ui-input"),
        events,
        key: "input",
        skipValueWhenFocused: !isSlider,
        type: INPUT_TYPE_BY_KIND[kind],
        value: inputValue,
      })
    );
  };

const lowerLayout =
  (kind: "stack" | "row" | "grid"): NodeLowerer =>
  (node, ctx) => {
    const key = keyOf(node);
    const gap = str(node.props.gap, "md");
    const align = str(node.props.align);
    const justify = str(node.props.justify);
    const extra = [
      `gap-${gap}`,
      align ? `align-${align}` : "",
      justify ? `justify-${justify}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return h(
      "div",
      {
        className: nodeClass(ctx, kind, `lion-ui-${kind}`, node, extra),
        dataset: { uiKey: key, uiKind: kind },
        key,
        ...(kind === "grid"
          ? {
              style: {
                "--ui-cols": String(
                  num(node.props.columns ?? node.props.cols, 2)
                ),
              },
            }
          : {}),
      },
      lowerChildren(node.children, ctx)
    );
  };

const tableColumnLabel = (col: unknown): string =>
  typeof col === "object" && col !== null && "label" in col
    ? str((col as Record<string, unknown>).label)
    : str(col);

const tableColumnKey = (col: unknown): string =>
  typeof col === "object" && col !== null && "key" in col
    ? str((col as Record<string, unknown>).key)
    : str(col);

const tableRowCells = (
  row: unknown,
  columnKeys: readonly string[]
): readonly unknown[] => {
  if (Array.isArray(row)) {
    return row;
  }
  if (typeof row === "object" && row !== null && !isUiNode(row)) {
    const rec = row as Record<string, unknown>;
    if (Array.isArray(rec.cells)) {
      return rec.cells as readonly unknown[];
    }
    return columnKeys.length > 0
      ? columnKeys.map((k) => rec[k])
      : Object.values(rec);
  }
  return [row];
};

const rowKeyValue = (
  row: unknown,
  rowKey: string,
  firstCell: unknown
): string => {
  if (
    rowKey !== "" &&
    typeof row === "object" &&
    row !== null &&
    !Array.isArray(row) &&
    rowKey in row
  ) {
    return str((row as Record<string, unknown>)[rowKey]);
  }
  return str(firstCell);
};

const lowerSimple =
  (tag: string, slot: string, baseClass: string): NodeLowerer =>
  (node, ctx) => {
    const key = keyOf(node);
    return h(
      tag,
      {
        className: nodeClass(
          ctx,
          slot,
          baseClass,
          node,
          toneClass(node.props.tone)
        ),
        dataset: { uiKey: key, uiKind: node.$ui },
        key,
      },
      lowerChildren(node.children, ctx)
    );
  };

const wrapRich =
  (fn: RichLowerer): NodeLowerer =>
  (node, ctx) =>
    fn(node, {
      classes: ctx.classes,
      lowerChild: (child) => lowerChild(child, ctx),
      onAction: ctx.onAction,
      unstyled: ctx.unstyled,
    });

const lowerElement = (node: UiNode, ctx: LowerContext): DomVNode =>
  LOWERERS[node.$ui](node, ctx);

export const lowerUiToVNode = (
  node: UiNode,
  options: LowerUiOptions = {}
): DomVNode =>
  lowerElement(node, {
    classes: options.classes,
    onAction: options.onAction,
    onSelectClose: options.onSelectClose,
    onSelectToggle: options.onSelectToggle,
    unstyled: options.unstyled ?? false,
  });

const normalizePaginationSizes = (raw: unknown): readonly number[] => {
  if (!Array.isArray(raw)) {
    return [10, 20, 50, 100];
  }
  const out = [] as number[];
  for (const item of raw) {
    const n = num(item, 0);
    if (n > 0) {
      const clamped = clampPageSize(n);
      if (!out.includes(clamped)) {
        out.push(clamped);
      }
    }
  }
  if (out.length === 0) {
    return [10, 20, 50, 100];
  }
  out.sort((a: number, b: number) => a - b);
  return out;
};

const dispatchPaginationAction = (
  ctx: LowerContext,
  baseAction: unknown,
  field: string,
  val: number
): void => {
  if (baseAction === undefined || !ctx.onAction) {
    return;
  }
  if (
    typeof baseAction === "object" &&
    baseAction !== null &&
    !Array.isArray(baseAction)
  ) {
    const payload = {
      ...(baseAction as Record<string, unknown>),
      [field]: val,
    };
    ctx.onAction?.(payload, val);
    return;
  }
  ctx.onAction?.(baseAction, val);
};

const lowerButton: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const label = str(node.props.label, node.children.length > 0 ? "" : "Action");
  const action = node.props.onClick ?? node.props.action;
  const variant =
    node.props.variant === "primary" ||
    node.props.variant === "secondary" ||
    node.props.variant === "ghost"
      ? `is-${node.props.variant}`
      : "";
  return h(
    "button",
    {
      className: nodeClass(
        ctx,
        "button",
        "lion-ui-button",
        node,
        [variant, toneClass(node.props.tone)].filter(Boolean).join(" ")
      ),
      dataset: {
        uiKey: key,
        uiKind: "button",
        ...(typeof action === "string" ? { uxAction: action } : {}),
      },
      disabled: bool(node.props.disabled),
      events:
        action !== undefined && ctx.onAction
          ? { click: () => ctx.onAction?.(action, true) }
          : undefined,
      key,
      type: "button",
    },
    node.children.length > 0 ? lowerChildren(node.children, ctx) : [label]
  );
};

const lowerToggle: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const action = node.props.onChange ?? node.props.action;
  return h(
    "label",
    {
      className: nodeClass(ctx, "toggle", "lion-ui-toggle", node),
      dataset: { uiKey: key, uiKind: "toggle" },
      key,
    },
    h("input", {
      checked: bool(node.props.checked ?? node.props.value),
      className: "lion-ui-toggle-input",
      events:
        action !== undefined && ctx.onAction
          ? {
              change: (_ev, el) =>
                ctx.onAction?.(action, (el as HTMLInputElement).checked),
            }
          : undefined,
      key: "input",
      type: "checkbox",
    }),
    h("span", { className: "lion-ui-toggle-track", key: "track" }),
    h(
      "span",
      { className: "lion-ui-toggle-label", key: "label" },
      str(node.props.label)
    )
  );
};

const lowerSelect: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const options = normalizeOptions(node.props.options);
  const currentValue = str(node.props.value);
  const currentOption = options.find((opt) => opt.value === currentValue);
  const action = node.props.onChange ?? node.props.action;
  return h(
    "div",
    {
      className: nodeClass(ctx, "field", "lion-ui-field is-select", node),
      dataset: { uiKey: key, uiKind: "select" },
      key,
    },
    h(
      "span",
      { className: "lion-ui-field-head", key: "head" },
      h("span", { className: "lion-ui-field-label" }, str(node.props.label))
    ),
    h(
      "div",
      {
        className: cx(ctx, "select", "lion-ui-select-root"),
        dataset: { selectRoot: "" },
        key: "root",
      },
      h(
        "button",
        {
          attrs: { "aria-expanded": "false", "aria-haspopup": "listbox" },
          className: cx(ctx, "selectTrigger", "lion-ui-select-trigger"),
          dataset: { selectTrigger: "" },
          events: ctx.onSelectToggle
            ? {
                click: (_ev, el) => {
                  const root = el.parentElement;
                  if (root) {
                    ctx.onSelectToggle?.(root);
                  }
                },
              }
            : undefined,
          key: "trigger",
          type: "button",
        },
        h(
          "span",
          { className: "lion-ui-select-value", dataset: { selectValue: "" } },
          currentOption?.label ?? currentValue
        ),
        svgEl(
          "svg",
          {
            "aria-hidden": "true",
            class: "lion-ui-select-chevron",
            fill: "none",
            height: 14,
            stroke: "currentColor",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-width": 2,
            viewBox: "0 0 24 24",
            width: 14,
          },
          svgEl("polyline", { points: "6 9 12 15 18 9" })
        )
      ),
      h(
        "div",
        {
          attrs: { role: "listbox" },
          className: cx(ctx, "selectMenu", "lion-ui-select-menu"),
          dataset: { selectMenu: "" },
          initialHidden: true,
          key: "menu",
        },
        options.map((opt) => {
          const selected = opt.value === currentValue;
          return h(
            "button",
            {
              attrs: { "aria-selected": String(selected), role: "option" },
              className: cx(
                ctx,
                "selectOption",
                "lion-ui-select-option",
                selected ? "is-selected" : ""
              ),
              events: {
                click: (_ev, el) => {
                  const root = el.parentElement?.parentElement;
                  if (root) {
                    ctx.onSelectClose?.(root);
                  }
                  if (action !== undefined) {
                    ctx.onAction?.(action, opt.value);
                  }
                },
              },
              key: opt.value,
              type: "button",
            },
            h("span", { className: "lion-ui-select-option-label" }, opt.label),
            h(
              "span",
              { className: "lion-ui-select-check" },
              selected ? "✓" : ""
            )
          );
        })
      )
    )
  );
};

const INPUT_TYPE_BY_KIND: Readonly<
  Record<"input" | "number" | "slider", string>
> = { input: "text", number: "number", slider: "range" };

const lowerCard: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const title = str(node.props.title);
  const subtitle = str(node.props.subtitle);
  return h(
    "section",
    {
      className: nodeClass(
        ctx,
        "card",
        "lion-ui-card",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "card" },
      key,
    },
    title || subtitle
      ? h(
          "header",
          { className: "lion-ui-card-head", key: "head" },
          title ? h("h4", { className: "lion-ui-card-title" }, title) : null,
          subtitle
            ? h("p", { className: "lion-ui-card-subtitle" }, subtitle)
            : null
        )
      : null,
    h(
      "div",
      { className: "lion-ui-card-body", key: "body" },
      lowerChildren(node.children, ctx)
    )
  );
};

const lowerMetric: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const hasDelta =
    node.props.delta !== undefined &&
    node.props.delta !== null &&
    node.props.delta !== "";
  const hasCaption =
    node.props.caption !== undefined &&
    node.props.caption !== null &&
    node.props.caption !== "";
  return h(
    "div",
    {
      className: nodeClass(
        ctx,
        "metric",
        "lion-ui-metric",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "metric" },
      key,
    },
    h("span", { className: "lion-ui-metric-label" }, str(node.props.label)),
    h("strong", { className: "lion-ui-metric-value" }, str(node.props.value)),
    hasDelta
      ? h("span", { className: "lion-ui-metric-delta" }, str(node.props.delta))
      : null,
    hasCaption
      ? h(
          "span",
          { className: "lion-ui-metric-caption" },
          str(node.props.caption)
        )
      : null
  );
};

const lowerAlert: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  return h(
    "div",
    {
      className: nodeClass(
        ctx,
        "alert",
        "lion-ui-alert",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "alert" },
      key,
    },
    node.props.title
      ? h(
          "strong",
          { className: "lion-ui-alert-title", key: "title" },
          str(node.props.title)
        )
      : null,
    node.children.length > 0
      ? h(
          "div",
          { className: "lion-ui-alert-body", key: "body" },
          lowerChildren(node.children, ctx)
        )
      : null
  );
};

const lowerProgress: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const value = num(node.props.value, 0);
  const max = Math.max(1, num(node.props.max, 100));
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return h(
    "div",
    {
      className: nodeClass(
        ctx,
        "progress",
        "lion-ui-progress",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "progress" },
      key,
    },
    h(
      "div",
      { className: "lion-ui-progress-head" },
      h("span", { className: "lion-ui-progress-label" }, str(node.props.label)),
      h(
        "span",
        { className: "lion-ui-progress-value" },
        str(node.props.display, `${Math.round(pct)}%`)
      )
    ),
    h(
      "div",
      { className: "lion-ui-progress-track" },
      h("div", {
        className: "lion-ui-progress-fill",
        style: { width: `${pct}%` },
      })
    )
  );
};

const lowerTable: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const inlineOn = node.props.inline === true;
  const columns = Array.isArray(node.props.columns) ? node.props.columns : [];
  const rows = Array.isArray(node.props.rows) ? node.props.rows : [];
  const selectAction = node.props.onSelect ?? node.props.action;
  const selectedRow = str(node.props.selected);
  const rowKey = str(node.props.rowKey, "id");
  const columnKeys = columns.map(tableColumnKey);
  return h(
    "div",
    {
      className: nodeClass(ctx, "tableWrap", "lion-ui-table-wrap", node),
      dataset: { uiKey: key, uiKind: "table" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-table-title" }, str(node.props.title))
      : null,
    h(
      "table",
      { className: cx(ctx, "table", "lion-ui-table") },
      columns.length > 0
        ? h(
            "thead",
            {},
            h(
              "tr",
              {},
              columns.map((col) => h("th", {}, tableColumnLabel(col)))
            )
          )
        : null,
      h(
        "tbody",
        {},
        rows.map((row) => {
          const cells = tableRowCells(row, columnKeys);
          const idVal = rowKeyValue(row, rowKey, cells[0]);
          const rowRec =
            typeof row === "object" &&
            row !== null &&
            !(Array.isArray(row) || isUiNode(row))
              ? (row as Record<string, unknown>)
              : undefined;
          const rowEntry = rowRec ? str(rowRec.entry) : "";
          const rowHtmlId = rowRec ? str(rowRec.id) : "";
          const rowData = {
            ...(rowRec ? safeDataset(rowRec.data) : {}),
            ...(rowEntry === "" ? {} : { entry: rowEntry }),
          };
          const hasRowData = Object.keys(rowData).length > 0;
          const classes: string[] = [];
          if (selectedRow !== "" && idVal === selectedRow) {
            classes.push("is-selected");
          }
          const clickable = selectAction !== undefined && Boolean(ctx.onAction);
          if (clickable) {
            classes.push("is-clickable");
          }
          return h(
            "tr",
            {
              attrs: rowHtmlId === "" ? undefined : { id: rowHtmlId },
              className: classes.join(" "),
              dataset: hasRowData ? rowData : undefined,
              events: clickable
                ? { click: () => ctx.onAction?.(selectAction, idVal) }
                : undefined,
              key: idVal,
            },
            cells.map((cell) =>
              h(
                "td",
                {},
                isUiNode(cell)
                  ? lowerElement(cell, ctx)
                  : inlineOn
                    ? parseInlineProse(str(cell))
                    : str(cell)
              )
            )
          );
        })
      )
    )
  );
};

const lowerHeading: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const level = Math.min(4, Math.max(1, num(node.props.level, 3)));
  const idVal =
    typeof node.props.id === "string" ? (node.props.id as string) : "";
  const inlineOn = node.props.inline === true;
  const entryVal = str(node.props.entry);
  const rawText = str(node.props.text ?? node.props.title);
  const content =
    node.children.length > 0
      ? lowerChildren(node.children, ctx)
      : inlineOn
        ? parseInlineProse(rawText)
        : [rawText];
  return h(
    `h${level}`,
    {
      attrs: idVal === "" ? undefined : { id: idVal },
      className: nodeClass(
        ctx,
        "heading",
        "lion-ui-heading",
        node,
        `level-${level}`
      ),
      dataset: {
        ...safeDataset(node.props.data),
        ...(entryVal === "" ? {} : { entry: entryVal }),
        uiKey: key,
        uiKind: "heading",
      },
      key,
    },
    content
  );
};

const lowerCode: NodeLowerer = (node, ctx) => {
  const lang = str(node.props.lang);
  const text =
    node.children.length > 0
      ? node.children.map((child) => str(child)).join("")
      : str(node.props.code);
  const highlight =
    lang === "json" || lang === "lion" ? { "data-highlight": "lion" } : {};
  return h(
    "pre",
    {
      className: nodeClass(
        ctx,
        "code",
        "lion-ui-code",
        node,
        lang === "shell" || lang === "bash" || lang === "sh" ? "terminal" : ""
      ),
      dataset: { uiKey: keyOf(node), uiKind: "code" },
      key: keyOf(node),
    },
    h("code", { attrs: highlight }, text)
  );
};

const lowerProse: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const inlineOn = node.props.inline !== false;
  const title = str(node.props.title);
  const titleId = str(node.props.titleId);
  const titleData = safeDataset(node.props.titleData);
  const hasTitleData = Object.keys(titleData).length > 0;
  const lead = str(node.props.lead);
  const headingLevel = Math.min(
    4,
    Math.max(2, num(node.props.headingLevel, 3))
  );
  const rawText = node.props.text;
  const paragraphs = Array.isArray(rawText)
    ? rawText.map((p) => str(p))
    : typeof rawText === "string"
      ? [rawText]
      : [];
  const rawItems = node.props.items;
  const listItems = Array.isArray(rawItems) ? rawItems : [];
  const ordered = node.props.ordered === true;
  const formatLine = (line: string) =>
    inlineOn ? parseInlineProse(line) : [line];
  const listNode =
    listItems.length > 0
      ? h(
          ordered ? "ol" : "ul",
          { className: "lion-ui-prose-list" },
          listItems.map((item) => {
            if (typeof item === "object" && item !== null && !isUiNode(item)) {
              const rec = item as Record<string, unknown>;
              const itemEntry = str(rec.entry);
              const itemId = str(rec.id);
              const itemData = {
                ...safeDataset(rec.data),
                ...(itemEntry === "" ? {} : { entry: itemEntry }),
              };
              const hasItemData = Object.keys(itemData).length > 0;
              return h(
                "li",
                {
                  attrs: itemId === "" ? undefined : { id: itemId },
                  dataset: hasItemData ? itemData : undefined,
                },
                formatLine(str(rec.text))
              );
            }
            return h(
              "li",
              {},
              isUiNode(item) ? lowerElement(item, ctx) : formatLine(str(item))
            );
          })
        )
      : null;
  const childNodes = node.children.map((child) =>
    isUiNode(child)
      ? lowerElement(child, ctx)
      : h("p", {}, formatLine(str(child)))
  );
  return h(
    "div",
    {
      className: nodeClass(
        ctx,
        "prose",
        "lion-ui-prose",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "prose" },
      key,
    },
    title
      ? h(
          `h${headingLevel}`,
          {
            attrs: titleId === "" ? undefined : { id: titleId },
            className: "lion-ui-prose-title",
            dataset: hasTitleData ? titleData : undefined,
          },
          formatLine(title)
        )
      : null,
    lead ? h("p", { className: "lion-ui-prose-lead" }, formatLine(lead)) : null,
    paragraphs.map((p) => h("p", {}, formatLine(p))),
    listNode,
    childNodes
  );
};

const lowerPlayground: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const name = str(node.props.name, key || "example");
  const source =
    typeof node.props.source === "string"
      ? (node.props.source as string)
      : node.props.program === undefined
        ? node.children.map((c) => str(c)).join("")
        : JSON.stringify(node.props.program, null, 2);
  const hasResult = node.props.result !== undefined;
  const resultText = str(node.props.result);
  const isError = node.props.status === "error";
  const status = isError ? "error" : "ok";
  return h(
    "div",
    {
      className: nodeClass(
        ctx,
        "playground",
        "lion-ui-playground playground",
        node
      ),
      dataset: { playground: name, uiKey: key, uiKind: "playground" },
      key,
    },
    h(
      "div",
      { className: "code-block playground-code" },
      h("pre", {}, h("code", { attrs: { "data-highlight": "" } }, source))
    ),
    hasResult
      ? h(
          "div",
          { className: "playground-output" },
          h(
            "span",
            { className: `playground-status is-${status}` },
            isError ? "error" : "result"
          ),
          h(
            "pre",
            {
              className: isError
                ? "playground-result is-error"
                : "playground-result",
            },
            h("code", {}, resultText)
          )
        )
      : null
  );
};

const lowerDivider: NodeLowerer = (node, ctx) =>
  h("hr", {
    className: nodeClass(ctx, "divider", "lion-ui-divider", node),
    dataset: { uiKind: "divider" },
    key: keyOf(node),
  });

const lowerChart: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const rows = Array.isArray(node.props.data)
    ? (node.props.data as readonly Record<string, unknown>[])
    : [];
  const maxVal = Math.max(
    1,
    ...rows.map((r) => Math.abs(num(r.max ?? r.value, 0)))
  );
  return h(
    "div",
    {
      className: nodeClass(ctx, "chart", "lion-ui-chart", node),
      dataset: { uiKey: key, uiKind: "chart" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-chart-title" }, str(node.props.title))
      : null,
    h(
      "div",
      { className: "lion-ui-chart-bars" },
      rows.map((row) => {
        const val = num(row.value, 0);
        const pct = Math.min(100, Math.max(0, (Math.abs(val) / maxVal) * 100));
        return h(
          "div",
          { className: "lion-ui-chart-row" },
          h("span", { className: "lion-ui-chart-label" }, str(row.label)),
          h(
            "div",
            { className: "lion-ui-chart-track" },
            h("div", {
              className: `lion-ui-chart-fill ${toneClass(row.tone)}`.trim(),
              style: { width: `${pct}%` },
            })
          ),
          h(
            "span",
            { className: "lion-ui-chart-value" },
            str(row.display ?? val)
          )
        );
      })
    )
  );
};

const lowerTimeline: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  return h(
    "div",
    {
      className: nodeClass(ctx, "timeline", "lion-ui-timeline", node),
      dataset: { uiKey: key, uiKind: "timeline" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-timeline-title" }, str(node.props.title))
      : null,
    h(
      "ol",
      { className: "lion-ui-timeline-list" },
      items.map((entry) =>
        h(
          "li",
          {
            className: `lion-ui-timeline-item ${toneClass(entry.tone)}`.trim(),
          },
          entry.time === undefined
            ? null
            : h(
                "time",
                { className: "lion-ui-timeline-time" },
                str(entry.time)
              ),
          h("div", { className: "lion-ui-timeline-heading" }, str(entry.title)),
          entry.detail === undefined
            ? null
            : h(
                "p",
                { className: "lion-ui-timeline-detail" },
                str(entry.detail)
              )
        )
      )
    )
  );
};

const lowerDiff: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const removed = Array.isArray(node.props.removed) ? node.props.removed : [];
  const added = Array.isArray(node.props.added) ? node.props.added : [];
  return h(
    "div",
    {
      className: nodeClass(ctx, "diff", "lion-ui-diff", node),
      dataset: { uiKey: key, uiKind: "diff" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-diff-title" }, str(node.props.title))
      : null,
    removed.map((item) =>
      h(
        "div",
        { className: "lion-ui-diff-line is-removed" },
        `- ${(typeof item) === "string" ? item : JSON.stringify(item)}`
      )
    ),
    added.map((item) =>
      h(
        "div",
        { className: "lion-ui-diff-line is-added" },
        `+ ${(typeof item) === "string" ? item : JSON.stringify(item)}`
      )
    )
  );
};

const lowerSource: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const header = [str(node.props.publisher), str(node.props.title)]
    .filter(Boolean)
    .join(" — ");
  const text = str(node.props.text);
  const quote = str(node.props.quote);
  let bodyChildren: DomVChild[];
  if (quote && text.includes(quote)) {
    const at = text.indexOf(quote);
    bodyChildren = [
      text.slice(0, at),
      h("mark", { className: "lion-ui-source-quote" }, quote),
      text.slice(at + quote.length),
    ];
  } else {
    bodyChildren = [text || quote];
  }
  return h(
    "blockquote",
    {
      className: nodeClass(ctx, "source", "lion-ui-source", node),
      dataset: { uiKey: key, uiKind: "source" },
      key,
    },
    header ? h("div", { className: "lion-ui-source-header" }, header) : null,
    h("p", { className: "lion-ui-source-body" }, bodyChildren)
  );
};

const lowerMedia: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const rawSrc = str(node.props.src).trim();
  const safeSrc =
    rawSrc.length > 0 && (rawSrc.startsWith("/") || isSafeHrefProtocol(rawSrc))
      ? rawSrc
      : "";
  const rawPoster = str(node.props.poster).trim();
  const safePoster =
    rawPoster.length > 0 &&
    (rawPoster.startsWith("/") || isSafeHrefProtocol(rawPoster))
      ? rawPoster
      : "";
  const mediaKind = str(node.props.mediaKind) === "image" ? "image" : "video";
  const caption = str(node.props.caption).trim();
  const alt = str(node.props.alt ?? caption).trim();
  const mediaEl =
    safeSrc.length === 0
      ? h(
          "div",
          { className: "lion-ui-media-empty" },
          "No verified QA media attached yet."
        )
      : mediaKind === "image"
        ? h("img", {
            attrs: {
              alt: alt.length > 0 ? alt : "QA preview",
              loading: "lazy",
              src: safeSrc,
            },
            className: "lion-ui-media-img",
          })
        : h("video", {
            attrs: {
              controls: "",
              playsinline: "",
              preload: "metadata",
              src: safeSrc,
              ...(safePoster.length > 0 ? { poster: safePoster } : {}),
            },
            className: "lion-ui-media-video",
          });
  return h(
    "figure",
    {
      className: nodeClass(ctx, "media", "lion-ui-media", node),
      dataset: { mediaKind, uiKey: key, uiKind: "media" },
      key,
    },
    mediaEl,
    caption.length > 0
      ? h("figcaption", { className: "lion-ui-media-caption" }, caption)
      : null
  );
};

const lowerPagination: NodeLowerer = (node, ctx) => {
  const key = keyOf(node);
  const rawTotal = num(node.props.total, 0);
  const total = rawTotal < 0 ? 0 : Math.floor(rawTotal);
  const size = clampPageSize(num(node.props.pageSize, 20));
  const computedTotalPages = computeTotalPages(total, size);
  const totalPages =
    node.props.totalPages === undefined
      ? computedTotalPages
      : Math.max(1, Math.floor(num(node.props.totalPages, computedTotalPages)));
  const page = clampPage(num(node.props.page, 1), totalPages);
  const siblingCount = Math.max(0, Math.floor(num(node.props.siblingCount, 1)));
  const startItem = computePageRangeStart(total, page, size);
  const endItem = computePageRangeEnd(total, page, size);
  const itemLabel = str(node.props.itemLabel).trim();
  const itemSuffix = itemLabel.length > 0 ? ` ${itemLabel}` : "";
  const rawSizes = node.props.pageSizes;
  const sizeOptions = normalizePaginationSizes(rawSizes);
  const minSizeOpt = sizeOptions.at(0) ?? 10;
  const alwaysShow = node.props.alwaysShowControls === true;
  const showControls =
    alwaysShow || shouldShowPaginationControls(total, totalPages, minSizeOpt);
  const showPageNav = alwaysShow || totalPages > 1;
  const pageAction = node.props.onPageChange ?? node.props.action;
  const sizeAction = node.props.onPageSizeChange;
  const ariaLabel = str(
    node.props.ariaLabel,
    `Pagination · Page ${page} / ${totalPages}`
  );
  const slots = buildPaginationSlots(page, totalPages, siblingCount);
  const summaryEl = h(
    "div",
    {
      className: "lion-ui-pagination-summary",
      dataset: { paginationSummary: "" },
      key: "summary",
    },
    total === 0
      ? [`0${itemSuffix.length > 0 ? itemSuffix : " items"}`]
      : totalPages === 1 && !showControls
        ? [
            h("strong", { className: "lion-ui-pagination-num" }, str(total)),
            itemSuffix.length > 0
              ? itemSuffix
              : total === 1
                ? " item"
                : " items",
          ]
        : [
            "Showing ",
            h(
              "strong",
              { className: "lion-ui-pagination-num" },
              `${startItem}–${endItem}`
            ),
            " of ",
            h("strong", { className: "lion-ui-pagination-num" }, str(total)),
            itemSuffix,
          ]
  );
  const prevTarget = page > 1 ? page - 1 : 1;
  const nextTarget = page < totalPages ? page + 1 : totalPages;
  const navEl = showPageNav
    ? h(
        "div",
        {
          attrs: { "aria-label": "Page navigation", role: "group" },
          className: "lion-ui-pagination-nav",
          key: "nav",
        },
        h(
          "button",
          {
            attrs: { "aria-label": "Previous page" },
            className: "lion-ui-pagination-btn is-step",
            disabled: page <= 1,
            events:
              pageAction !== undefined && ctx.onAction && page > 1
                ? {
                    click: () =>
                      dispatchPaginationAction(
                        ctx,
                        pageAction,
                        "page",
                        prevTarget
                      ),
                  }
                : undefined,
            key: "prev",
            type: "button",
          },
          svgEl(
            "svg",
            {
              "aria-hidden": "true",
              class: "lion-ui-pagination-icon",
              fill: "none",
              height: 14,
              stroke: "currentColor",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
              "stroke-width": 2,
              viewBox: "0 0 24 24",
              width: 14,
            },
            svgEl("polyline", { points: "15 18 9 12 15 6" })
          ),
          h("span", { className: "lion-ui-pagination-step-label" }, "Prev")
        ),
        h(
          "div",
          { className: "lion-ui-pagination-pages", key: "pages" },
          slots.map((slot) => {
            if (typeof slot === "string") {
              return h(
                "span",
                {
                  attrs: { "aria-hidden": "true" },
                  className: "lion-ui-pagination-ellipsis",
                  key: slot,
                },
                "…"
              );
            }
            const isCurrent = slot === page;
            return h(
              "button",
              {
                attrs: isCurrent
                  ? { "aria-current": "page", "aria-label": `Page ${slot}` }
                  : { "aria-label": `Page ${slot}` },
                className: isCurrent
                  ? "lion-ui-pagination-btn lion-ui-pagination-page is-active"
                  : "lion-ui-pagination-btn lion-ui-pagination-page",
                events:
                  !isCurrent && pageAction !== undefined && ctx.onAction
                    ? {
                        click: () =>
                          dispatchPaginationAction(
                            ctx,
                            pageAction,
                            "page",
                            slot
                          ),
                      }
                    : undefined,
                key: `p-${slot}`,
                type: "button",
              },
              str(slot)
            );
          })
        ),
        h(
          "button",
          {
            attrs: { "aria-label": "Next page" },
            className: "lion-ui-pagination-btn is-step",
            disabled: page >= totalPages,
            events:
              pageAction !== undefined && ctx.onAction && page < totalPages
                ? {
                    click: () =>
                      dispatchPaginationAction(
                        ctx,
                        pageAction,
                        "page",
                        nextTarget
                      ),
                  }
                : undefined,
            key: "next",
            type: "button",
          },
          h("span", { className: "lion-ui-pagination-step-label" }, "Next"),
          svgEl(
            "svg",
            {
              "aria-hidden": "true",
              class: "lion-ui-pagination-icon",
              fill: "none",
              height: 14,
              stroke: "currentColor",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
              "stroke-width": 2,
              viewBox: "0 0 24 24",
              width: 14,
            },
            svgEl("polyline", { points: "9 18 15 12 9 6" })
          )
        )
      )
    : null;
  const sizesEl =
    showControls && sizeAction !== undefined && sizeOptions.length > 0
      ? h(
          "div",
          {
            attrs: { "aria-label": "Rows per page", role: "group" },
            className: "lion-ui-pagination-size-group",
            key: "sizes",
          },
          h(
            "span",
            { className: "lion-ui-pagination-size-label", key: "lbl" },
            "Rows"
          ),
          h(
            "div",
            { className: "lion-ui-pagination-sizes", key: "track" },
            sizeOptions.map((optSize) => {
              const isSelected = optSize === size;
              return h(
                "button",
                {
                  attrs: {
                    "aria-label": `${optSize} rows per page`,
                    "aria-pressed": str(isSelected),
                  },
                  className: isSelected
                    ? "lion-ui-pagination-size-btn is-active"
                    : "lion-ui-pagination-size-btn",
                  events:
                    !isSelected && ctx.onAction
                      ? {
                          click: () =>
                            dispatchPaginationAction(
                              ctx,
                              sizeAction,
                              "pageSize",
                              optSize
                            ),
                        }
                      : undefined,
                  key: `sz-${optSize}`,
                  type: "button",
                },
                str(optSize)
              );
            })
          )
        )
      : null;
  return h(
    "nav",
    {
      attrs: { "aria-label": ariaLabel },
      className: nodeClass(
        ctx,
        "pagination",
        "lion-ui-pagination",
        node,
        showControls ? "" : "is-quiet"
      ),
      dataset: { uiKey: key, uiKind: "pagination" },
      key,
    },
    summaryEl,
    navEl,
    sizesEl
  );
};

const LOWERERS: Readonly<Record<UiKind, NodeLowerer>> = {
  accordion: wrapRich(lowerAccordion),
  alert: lowerAlert,
  badge: lowerSimple("span", "badge", "lion-ui-badge"),
  button: lowerButton,
  card: lowerCard,
  chart: lowerChart,
  checkbox: wrapRich(lowerCheckbox),
  code: lowerCode,
  dialog: wrapRich(lowerDialog),
  diff: lowerDiff,
  divider: lowerDivider,
  form: wrapRich(lowerForm),
  graph: wrapRich(lowerGraph),
  grid: lowerLayout("grid"),
  heading: lowerHeading,
  hero: wrapRich(lowerHero),
  input: lowerInputControl("input"),
  island: wrapRich(lowerIsland),
  kv: wrapRich(lowerKv),
  link: wrapRich(lowerLink),
  list: wrapRich(lowerList),
  media: lowerMedia,
  menu: wrapRich(lowerMenu),
  metric: lowerMetric,
  nav: wrapRich(lowerNav),
  number: lowerInputControl("number"),
  pagination: lowerPagination,
  palette: wrapRich(lowerPalette),
  playground: lowerPlayground,
  popover: wrapRich(lowerPopover),
  progress: lowerProgress,
  proof: (node, ctx) =>
    lowerProof(
      node,
      nodeClass(ctx, "proof", "lion-ui-proof", node),
      (tone) => cx(ctx, "badge", "lion-ui-badge", tone),
      keyOf(node)
    ),
  prose: lowerProse,
  row: lowerLayout("row"),
  section: wrapRich(lowerSection),
  select: lowerSelect,
  slider: lowerInputControl("slider"),
  source: lowerSource,
  split: wrapRich(lowerSplit),
  stack: lowerLayout("stack"),
  table: lowerTable,
  tabs: wrapRich(lowerTabs),
  text: lowerSimple("p", "text", "lion-ui-text"),
  textarea: wrapRich(lowerTextarea),
  timeline: lowerTimeline,
  toast: wrapRich(lowerToast),
  toggle: lowerToggle,
  tooltip: wrapRich(lowerTooltip),
  why: (node, ctx) =>
    lowerWhy(
      node,
      nodeClass(ctx, "why", "lion-ui-why", node),
      keyOf(node),
      lowerChildren(node.children, ctx)
    ),
};
