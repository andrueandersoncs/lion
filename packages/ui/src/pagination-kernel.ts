// Generated from specs/ui/pagination-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure pagination math and compact ellipsis slot-windowing kernel for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computePaginationMaxSlots agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampPageSize always returns a value within [5, 100] for every integer input (proved: true, proof/valid?: true)
 * - [prove] clampPage always returns a page within [1, max(1, totalPages)] for every integer input (proved: true, proof/valid?: true)
 * - [prove] computeTotalPages returns 1 for non-positive inputs and exact ceiling >= 1 across representative totals and canonical page sizes (proved: true, proof/valid?: true)
 * - [prove] computePageRangeStart and computePageRangeEnd return valid non-empty inclusive bounds within [1, total] for any non-empty page (proved: true, proof/valid?: true)
 * - [prove] computePaginationWindowMode never inserts ellipses when totalPages <= 7 with siblingCount 1 and always partitions larger ranges (proved: true, proof/valid?: true)
 * - [prove] buildPaginationSlots emits exact fixed slot counts and always includes page 1, current page, and last page (proved: true, proof/valid?: true)
 * - [prove] shouldShowPaginationControls hides redundant controls on small single-page tables and shows them whenever multiple pages exist (proved: true, proof/valid?: true)
 */

export type PaginationSlot = number | "ellipsis-start" | "ellipsis-end";

export type PaginationWindowMode = "all" | "right-ellipsis" | "left-ellipsis" | "both-ellipsis";

/** Clamps a requested page size into [5, 100], defaulting non-positive inputs to 20. */
export const clampPageSize = (raw: number): number => {
  if (raw <= 0) {
    return 20;
  }
  if (raw < 5) {
    return 5;
  }
  if (raw > 100) {
    return 100;
  }
  return Math.floor(raw);
};

/** Computes total page count >= 1 from total item count and page size. */
export const computeTotalPages = (total: number, pageSize: number): number => {
  if (total <= 0) {
    return 1;
  }
  if (pageSize <= 0) {
    return 1;
  }
  return Math.floor(((((((total + pageSize) as unknown as number) - 1) as unknown as number) / pageSize) as unknown as number));
};

/** Clamps a 1-based page number into [1, max(1, totalPages)]. */
export const clampPage = (raw: number, totalPages: number): number => {
  if (totalPages < 1) {
    return 1;
  }
  if (raw < 1) {
    return 1;
  }
  if (raw > totalPages) {
    return Math.floor(totalPages);
  }
  return Math.floor(raw);
};

/** Returns the 1-based start item index on the given page, or 0 when total <= 0. */
export const computePageRangeStart = (total: number, page: number, pageSize: number): number =>
  total <= 0 ? 0 : (((((page - 1) as unknown as number) * pageSize) as unknown as number) + 1);

/** Returns the 1-based inclusive end item index on the given page, or 0 when total <= 0. */
export const computePageRangeEnd = (total: number, page: number, pageSize: number): number => {
  if (total <= 0) {
    return 0;
  }
  if (((page * pageSize) as unknown as number) > total) {
    return total;
  }
  return page * pageSize;
};

/** Returns true iff pagination navigation or page-size switching is meaningful (more than one page or total exceeds the smallest size option). */
export const shouldShowPaginationControls = (total: number, totalPages: number, minPageSizeOption: number): boolean =>
  (totalPages > 1) || (total > minPageSizeOption);

/** Returns the exact fixed maximum slot budget (2 * siblingCount + 5) for compact ellipsis pagination. */
export const computePaginationMaxSlots = (siblingCount: number): number =>
  siblingCount < 0 ? 5 : (((2 * Math.floor(siblingCount)) as unknown as number) + 5);

/** Determines which compact ellipsis pattern to render so total slot count stays constant at min(totalPages, 2*s + 5) with zero single-page ellipses. */
export const computePaginationWindowMode = (currentPage: number, totalPages: number, siblingCount: number): PaginationWindowMode => {
  if (totalPages <= (computePaginationMaxSlots(siblingCount) as unknown as number)) {
    return (("all") as unknown as PaginationWindowMode);
  }
  if ((((currentPage - siblingCount) as unknown as number) <= 3) && (((currentPage + siblingCount) as unknown as number) < ((totalPages - 2) as unknown as number))) {
    return (("right-ellipsis") as unknown as PaginationWindowMode);
  }
  if ((((currentPage - siblingCount) as unknown as number) > 3) && (((currentPage + siblingCount) as unknown as number) >= ((totalPages - 2) as unknown as number))) {
    return (("left-ellipsis") as unknown as PaginationWindowMode);
  }
  if ((((currentPage - siblingCount) as unknown as number) > 3) && (((currentPage + siblingCount) as unknown as number) < ((totalPages - 2) as unknown as number))) {
    return (("both-ellipsis") as unknown as PaginationWindowMode);
  }
  return (("all") as unknown as PaginationWindowMode);
};

/** Tail-recursively appends integer page numbers [cur..endPage] onto acc. */
const appendPageRange = (__init_cur: number, endPage: number, __init_acc: readonly PaginationSlot[]): readonly PaginationSlot[] => {
  let cur = __init_cur;
  let acc = __init_acc;
  while (true) {
    if (cur > endPage) {
      return acc;
    }
    [cur, acc] = [cur + 1, [...(acc), cur]];
  }
};

/** Builds the ordered compact page-number and ellipsis slots for a pagination bar, always containing page 1, currentPage, and totalPages with fixed max width 2*siblingCount + 5. */
export const buildPaginationSlots = (rawPage: number, rawTotalPages: number, rawSiblingCount = 1): readonly PaginationSlot[] => {
  const totalPages = rawTotalPages < 1 ? 1 : Math.floor(rawTotalPages);
  const page = clampPage(rawPage, totalPages);
  const sib = rawSiblingCount < 0 ? 0 : Math.floor(rawSiblingCount);
  const mode = computePaginationWindowMode(page, totalPages, sib);
  if (mode === "all") {
    return appendPageRange(1, totalPages, ([] as unknown as readonly PaginationSlot[]));
  }
  if (mode === "right-ellipsis") {
    return (([...((appendPageRange(1, (3 + ((2 * sib) as unknown as number)), ([] as unknown as readonly PaginationSlot[])) as unknown as readonly unknown[])), "ellipsis-end", totalPages]) as unknown as readonly PaginationSlot[]);
  }
  if (mode === "left-ellipsis") {
    return appendPageRange((totalPages - ((2 + ((2 * sib) as unknown as number)) as unknown as number)), totalPages, ([1, "ellipsis-start"] as unknown as readonly PaginationSlot[]));
  }
  return (([...((appendPageRange((page - sib), (page + sib), ([1, "ellipsis-start"] as unknown as readonly PaginationSlot[])) as unknown as readonly unknown[])), "ellipsis-end", totalPages]) as unknown as readonly PaginationSlot[]);
};
