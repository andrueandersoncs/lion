import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { makeUiBindings } from "../bindings.ts";
import { lowerUiToVNode } from "../lower-ui.ts";
import {
  buildPaginationSlots,
  clampPage,
  clampPageSize,
  computePageRangeEnd,
  computePageRangeStart,
  computePaginationMaxSlots,
  computePaginationWindowMode,
  computeTotalPages,
  shouldShowPaginationControls,
} from "../pagination-kernel.ts";
import { renderUiToHtml } from "../ssr.ts";
import { isUiKind, UI_KINDS, type UiNode } from "../types.ts";
import {
  type DomElementVNode,
  type DomVChild,
  type DomVNode,
  isDomElementVNode,
} from "../vdom.ts";
import { verifyDomVNode } from "../vdom-verify.ts";
import { verifyUiStylesheet } from "../verify.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const UI_PKG_ROOT = join(import.meta.dirname, "../..");
const STYLES_CSS = readFileSync(join(UI_PKG_ROOT, "src/styles.css"), "utf8");

function expectElement(node: DomVNode): DomElementVNode {
  if (!isDomElementVNode(node)) {
    throw new Error("Expected lowered VNode to be an element");
  }
  return node;
}

function collectVNodes(
  node: DomVChild,
  pred: (el: DomElementVNode) => boolean,
  out: DomElementVNode[] = []
): DomElementVNode[] {
  if (!isDomElementVNode(node)) {
    return out;
  }
  if (pred(node)) {
    out.push(node);
  }
  for (const child of node.children ?? []) {
    collectVNodes(child, pred, out);
  }
  return out;
}

describe("Formally verified pagination kernel properties", () => {
  it.prop(
    "clampPageSize, computeTotalPages, clampPage, and display ranges satisfy universal bounds and exact partitioning",
    {
      rawPage: int(-20, 200),
      rawSize: int(-20, 200),
      total: int(-5, 600),
    },
    ({ rawPage, rawSize, total }) => {
      const size = clampPageSize(rawSize);
      expect(size).toBeGreaterThanOrEqual(5);
      expect(size).toBeLessThanOrEqual(100);
      if (rawSize <= 0) {
        expect(size).toBe(20);
      }

      const totalPages = computeTotalPages(total, size);
      expect(totalPages).toBeGreaterThanOrEqual(1);
      if (total <= 0) {
        expect(totalPages).toBe(1);
      } else {
        expect(totalPages * size).toBeGreaterThanOrEqual(total);
        expect((totalPages - 1) * size).toBeLessThan(total);
      }

      const page = clampPage(rawPage, totalPages);
      expect(page).toBeGreaterThanOrEqual(1);
      expect(page).toBeLessThanOrEqual(totalPages);

      const start = computePageRangeStart(total, page, size);
      const end = computePageRangeEnd(total, page, size);
      if (total <= 0) {
        expect(start).toBe(0);
        expect(end).toBe(0);
      } else {
        expect(start).toBeGreaterThanOrEqual(1);
        expect(start).toBeLessThanOrEqual(end);
        expect(end).toBeLessThanOrEqual(total);
        expect(end - start + 1).toBeGreaterThanOrEqual(1);
        expect(end - start + 1).toBeLessThanOrEqual(size);
      }
    }
  );

  it.prop(
    "buildPaginationSlots maintains fixed slot budget, strict ordering, boundary inclusion, and zero single-page ellipses",
    {
      rawPage: int(1, 80),
      siblingCount: int(0, 3),
      totalPages: int(1, 80),
    },
    ({ rawPage, siblingCount, totalPages }) => {
      const page = clampPage(rawPage, totalPages);
      const maxSlots = computePaginationMaxSlots(siblingCount);
      const slots = buildPaginationSlots(page, totalPages, siblingCount);

      // Constant width: never jitters as user navigates pages
      expect(slots.length).toBe(Math.min(totalPages, maxSlots));
      expect(slots[0]).toBe(1);
      expect(slots.at(-1)).toBe(totalPages);
      expect(slots).toContain(page);

      const mode = computePaginationWindowMode(page, totalPages, siblingCount);
      if (totalPages <= maxSlots) {
        expect(mode).toBe("all");
        expect(slots.every((s) => typeof s === "number")).toBe(true);
      }

      // Strictly increasing numbers, no adjacent ellipses, and every ellipsis hides >= 2 pages
      let prevNum = 0;
      for (let i = 0; i < slots.length; i += 1) {
        const cur = slots[i];
        if (typeof cur === "number") {
          expect(cur).toBeGreaterThan(prevNum);
          expect(cur).toBeLessThanOrEqual(totalPages);
          prevNum = cur;
        } else {
          const prev = slots[i - 1];
          const next = slots[i + 1];
          expect(typeof prev).toBe("number");
          expect(typeof next).toBe("number");
          expect((next as number) - (prev as number)).toBeGreaterThanOrEqual(3);
        }
      }
    }
  );

  it.prop(
    "shouldShowPaginationControls hides controls iff single-page and total <= minOption",
    {
      minOpt: pick([10, 20]),
      total: int(0, 80),
      totalPages: int(1, 10),
    },
    ({ minOpt, total, totalPages }) => {
      const show = shouldShowPaginationControls(total, totalPages, minOpt);
      expect(show).toBe(totalPages > 1 || total > minOpt);
    }
  );
});

describe("First-class ui/pagination lowering, ARIA, interaction dispatch, and CSS gap-token enforcement", () => {
  it.effect.prop(
    "lowers ui/pagination into valid ARIA/VDOM with direct page clicks, prev/next stepping, segmented size selection, and XSS-safe SSR",
    {
      page: int(1, 15),
      pageSize: pick([10, 20, 50, 100]),
      total: int(0, 240),
    },
    ({ page, pageSize, total }) =>
      Effect.gen(function* () {
        expect(UI_KINDS).toContain("pagination");
        expect(isUiKind("pagination")).toBe(true);

        const ui = makeUiBindings();
        const totalPages = computeTotalPages(total, pageSize);
        const clampedPage = clampPage(page, totalPages);
        const dispatched: {
          readonly action: unknown;
          readonly value: unknown;
        }[] = [];

        const node = ui["ui/pagination"]?.({
          id: "pg-prop-test",
          itemLabel: "candidates",
          onPageChange: { tableKey: "roadmap", type: "set-page" },
          onPageSizeChange: { tableKey: "roadmap", type: "set-page-size" },
          page: clampedPage,
          pageSize,
          pageSizes: [10, 20, 50, 100],
          total,
        }) as UiNode;

        const vnode = expectElement(
          lowerUiToVNode(node, {
            onAction: (action, value) => {
              dispatched.push({ action, value });
            },
          })
        );

        const vdomRes = yield* verifyDomVNode(vnode, "pagination-prop");
        expect(vdomRes.passed).toBe(true);

        const html = renderUiToHtml(node);
        expect(html).toContain('class="lion-ui-pagination');
        expect(html).toContain('data-ui-kind="pagination"');
        expect(html).not.toContain("<script>");

        const buttons = collectVNodes(vnode, (el) => el.tag === "button");
        if (totalPages > 1) {
          const activePageBtns = buttons.filter(
            (b) => b.attrs?.["aria-current"] === "page"
          );
          expect(activePageBtns).toHaveLength(1);
          expect(activePageBtns[0]?.children).toEqual([String(clampedPage)]);

          // Click a non-active page button and verify structured action dispatch
          const otherPageBtn = buttons.find(
            (b) =>
              b.className?.includes("lion-ui-pagination-page") &&
              !b.className.includes("is-active")
          );
          expect(otherPageBtn).toBeDefined();
          const targetPage = Number(otherPageBtn?.children?.[0]);
          otherPageBtn?.events?.click?.({} as Event, {} as Element);
          expect(dispatched.at(-1)).toEqual({
            action: { page: targetPage, tableKey: "roadmap", type: "set-page" },
            value: targetPage,
          });
        } else if (total <= 10) {
          // Small single-page table uses quiet footer with zero button noise
          expect(vnode.className).toContain("is-quiet");
          expect(buttons).toHaveLength(0);
        }

        // Verify page-size segmented button dispatch when shown
        const otherSizeBtn = buttons.find(
          (b) =>
            b.className?.includes("lion-ui-pagination-size-btn") &&
            !b.className.includes("is-active")
        );
        if (otherSizeBtn) {
          const targetSize = Number(otherSizeBtn.children?.[0]);
          otherSizeBtn.events?.click?.({} as Event, {} as Element);
          expect(dispatched.at(-1)).toEqual({
            action: {
              pageSize: targetSize,
              tableKey: "roadmap",
              type: "set-page-size",
            },
            value: targetSize,
          });
        }
      })
  );

  it.effect.prop(
    "verifyUiStylesheet passes on packages/ui/src/styles.css and catches deletion of any required .gap-* layout token",
    {
      missingClass: pick([".gap-xs", ".gap-sm", ".gap-md", ".gap-lg"]),
    },
    ({ missingClass }) =>
      Effect.gen(function* () {
        const cleanRes = yield* verifyUiStylesheet(STYLES_CSS);
        expect(cleanRes.passed).toBe(true);

        const escaped = missingClass.replace(".", "\\.");
        const brokenCss = STYLES_CSS.replace(
          new RegExp(`${escaped}\\s*\\{[^}]*\\}`),
          ""
        );
        const brokenRes = yield* verifyUiStylesheet(brokenCss);
        expect(brokenRes.passed).toBe(false);
        expect(
          brokenRes.violations.some(
            (v) =>
              v.rule === "css/missing-layout-gap-token" &&
              v.nodeId === missingClass
          )
        ).toBe(true);
      })
  );

  it("lowers layout justify prop and button secondary variant cleanly", () => {
    const ui = makeUiBindings();
    const rowNode = ui["ui/row"]?.({
      align: "center",
      gap: "xs",
      id: "r1",
      justify: "between",
    }) as UiNode;
    const rowVNode = expectElement(lowerUiToVNode(rowNode));
    expect(rowVNode.className).toContain("gap-xs");
    expect(rowVNode.className).toContain("align-center");
    expect(rowVNode.className).toContain("justify-between");

    const btnNode = ui["ui/button"]?.({
      id: "b1",
      label: "Secondary",
      variant: "secondary",
    }) as UiNode;
    const btnVNode = expectElement(lowerUiToVNode(btnNode));
    expect(btnVNode.className).toContain("is-secondary");
  });
});
