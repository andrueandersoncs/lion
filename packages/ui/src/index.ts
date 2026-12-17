/**
 * `@lionlang/ui`: Pure JSON UI bindings and stateful/streaming sessions for Lion.
 */

export { makeUiBindings, makeUiKernelBindings } from "./bindings.ts";
export {
  buildDuckBoxTableUiNode,
  buildMonotonicProgressUiNode,
  buildQueryStatsTreeUiNode,
  buildSummarizeUiNode,
  createMonotonicProgressTracker,
  type DuckBoxColumn,
  type DuckBoxRenderOptions,
  type DuckBoxRenderResult,
  type DuckBoxTableInput,
  type MonotonicProgressTracker,
  type ProfilerTreeNodeView,
  type ProfilerTreeSummary,
  type ProgressBarState,
  renderDuckBoxTable,
  renderMonotonicProgressBar,
  type SummarizeColumnProfile,
} from "./duckbox.ts";
export {
  buildPaginationSlots,
  clampPage,
  clampPageSize,
  computePageRangeEnd,
  computePageRangeStart,
  computePaginationMaxSlots,
  computePaginationWindowMode,
  computeTotalPages,
  type PaginationSlot,
  type PaginationWindowMode,
  shouldShowPaginationControls,
} from "./pagination-kernel.ts";
export {
  createUiSession,
  type UiSession,
  type UiSessionOptions,
  type UiSessionVerifyMode,
} from "./session.ts";
