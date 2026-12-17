/**
 * Browser physics Datalog rules for `@lionlang/ui/oracle` on `@lionlang/core`'s `DatalogEngine`.
 */

import type { DatalogRule } from "@lionlang/core";
import { c, eq, numOf, pos, rule, strOf, v, when } from "./datalog-helpers.ts";

export const ORACLE_DATALOG_RULES: readonly DatalogRule[] = [
  rule(
    "browser/horizontal-overflow",
    "browser_violation",
    [
      c("browser/horizontal-overflow"),
      v("?s"),
      c("viewport"),
      c(
        "Rendered page overflows viewport horizontally (scrollWidth > viewportWidth)."
      ),
    ],
    pos("snap_meta", v("?s"), v("?_"), v("?_"), c(1), v("?_"), v("?_"))
  ),
  rule(
    "browser/element-clips-viewport",
    "browser_violation",
    [
      c("browser/element-clips-viewport"),
      v("?s"),
      v("?id"),
      c("Visible element bounding box extends past viewport right edge."),
    ],
    pos("snap_meta", v("?s"), v("?vw"), v("?_"), v("?_"), v("?_"), v("?_")),
    pos(
      "dom_node",
      v("?s"),
      v("?id"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      v("?_"),
      v("?_"),
      v("?_")
    ),
    pos("dom_box", v("?s"), v("?id"), v("?x"), v("?_"), v("?w"), v("?_")),
    when(
      ["?x", "?w", "?vw"],
      (e) => numOf(e, "?x") + numOf(e, "?w") > numOf(e, "?vw") + 1
    )
  ),
  rule(
    "browser/element-overflows-container",
    "browser_violation",
    [
      c("browser/element-overflows-container"),
      v("?s"),
      v("?id"),
      c(
        "Visible element content overflows its non-scrollable container border (scrollWidth > clientWidth or child extends past parent)."
      ),
    ],
    pos(
      "dom_node",
      v("?s"),
      v("?id"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      v("?_"),
      v("?_"),
      v("?_")
    ),
    pos("dom_box", v("?s"), v("?id"), v("?x"), v("?_"), v("?w"), v("?_")),
    pos(
      "dom_container_overflow",
      v("?s"),
      v("?id"),
      v("?scroll_w"),
      v("?client_w"),
      v("?parent_right"),
      v("?overflows")
    ),
    when(
      ["?x", "?w", "?scroll_w", "?client_w", "?parent_right", "?overflows"],
      (e) => {
        if (numOf(e, "?overflows") === 1) {
          return true;
        }
        const cw = numOf(e, "?client_w");
        const sw = numOf(e, "?scroll_w");
        if (cw > 0 && sw > cw + 1) {
          return true;
        }
        const pr = numOf(e, "?parent_right");
        return pr > 0 && numOf(e, "?x") + numOf(e, "?w") > pr + 1;
      }
    )
  ),
  rule(
    "browser/interactive-overlap",
    "browser_violation",
    [
      c("browser/interactive-overlap"),
      v("?s"),
      v("?id1"),
      c("Two visible interactive elements have overlapping bounding boxes."),
    ],
    pos(
      "dom_node",
      v("?s"),
      v("?id1"),
      v("?_"),
      v("?r1"),
      v("?_"),
      c(1),
      c(1),
      v("?_"),
      v("?_"),
      v("?d1")
    ),
    pos(
      "dom_node",
      v("?s"),
      v("?id2"),
      v("?_"),
      v("?r2"),
      v("?_"),
      c(1),
      c(1),
      v("?_"),
      v("?_"),
      v("?d2")
    ),
    eq(v("?d1"), v("?d2")),
    when(
      ["?r1", "?r2", "?id1", "?id2"],
      (e) =>
        strOf(e, "?r1") !== "dialog" &&
        strOf(e, "?r2") !== "dialog" &&
        strOf(e, "?id1") < strOf(e, "?id2")
    ),
    pos("dom_box", v("?s"), v("?id1"), v("?x1"), v("?y1"), v("?w1"), v("?h1")),
    pos("dom_box", v("?s"), v("?id2"), v("?x2"), v("?y2"), v("?w2"), v("?h2")),
    when(["?x1", "?y1", "?w1", "?h1", "?x2", "?y2", "?w2", "?h2"], (e) => {
      const x1 = numOf(e, "?x1");
      const y1 = numOf(e, "?y1");
      const w1 = numOf(e, "?w1");
      const h1 = numOf(e, "?h1");
      const x2 = numOf(e, "?x2");
      const y2 = numOf(e, "?y2");
      const w2 = numOf(e, "?w2");
      const h2 = numOf(e, "?h2");
      return x1 < x2 + w2 && x2 < x1 + w1 && y1 < y2 + h2 && y2 < y1 + h1;
    })
  ),
  rule(
    "browser/touch-target-too-small",
    "browser_violation",
    [
      c("browser/touch-target-too-small"),
      v("?s"),
      v("?id"),
      c("Rendered interactive element is smaller than minTouchTarget."),
    ],
    pos("oracle_budget", c("minTouchTarget"), v("?min")),
    pos(
      "dom_node",
      v("?s"),
      v("?id"),
      v("?_"),
      v("?r"),
      v("?_"),
      c(1),
      c(1),
      v("?_"),
      v("?_"),
      v("?_")
    ),
    pos("dom_box", v("?s"), v("?id"), v("?_"), v("?_"), v("?w"), v("?h")),
    when(["?r", "?w", "?h", "?min"], (e) => {
      const min = numOf(e, "?min");
      return (
        strOf(e, "?r") !== "dialog" &&
        (numOf(e, "?w") < min || numOf(e, "?h") < min)
      );
    })
  ),
  rule(
    "browser/occluded-interactive",
    "browser_violation",
    [
      c("browser/occluded-interactive"),
      v("?s"),
      v("?id"),
      c(
        "Visible enabled interactive element is occluded at its center point (hit-test failed)."
      ),
    ],
    pos(
      "dom_node",
      v("?s"),
      v("?id"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      c(1),
      c(0),
      c(1),
      v("?_")
    )
  ),
  rule(
    "browser/missing-accessible-name",
    "browser_violation",
    [
      c("browser/missing-accessible-name"),
      v("?s"),
      v("?id"),
      c("Rendered interactive element has no accessible name."),
    ],
    pos(
      "dom_node",
      v("?s"),
      v("?id"),
      v("?_"),
      v("?_"),
      c(""),
      c(1),
      c(1),
      v("?_"),
      v("?_"),
      v("?_")
    )
  ),
  rule(
    "browser/multiple-open-dialogs",
    "browser_violation",
    [
      c("browser/multiple-open-dialogs"),
      v("?s"),
      c("viewport"),
      c(
        "Rendered DOM has more open modal dialogs than maxSimultaneousDialogs allows."
      ),
    ],
    pos("oracle_budget", c("maxSimultaneousDialogs"), v("?max")),
    pos("snap_meta", v("?s"), v("?_"), v("?_"), v("?_"), v("?open"), v("?_")),
    when(["?open", "?max"], (e) => numOf(e, "?open") > numOf(e, "?max"))
  ),
  rule(
    "browser/dialog-focus-escape",
    "browser_violation",
    [
      c("browser/dialog-focus-escape"),
      v("?s"),
      v("?active"),
      c("Active focused element lies outside the currently open modal dialog."),
    ],
    pos(
      "snap_meta",
      v("?s"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?open"),
      v("?active")
    ),
    when(
      ["?open", "?active"],
      (e) => numOf(e, "?open") > 0 && strOf(e, "?active") !== ""
    ),
    pos(
      "dom_node",
      v("?s"),
      v("?active"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(0)
    )
  ),
  rule(
    "browser/touch-spacing-too-tight",
    "browser_violation",
    [
      c("browser/touch-spacing-too-tight"),
      v("?s"),
      v("?id1"),
      c(
        "Adjacent interactive elements have less than minInteractiveGap spacing between them."
      ),
    ],
    pos("oracle_budget", c("minInteractiveGap"), v("?gap")),
    when(["?gap"], (e) => numOf(e, "?gap") > 0),
    pos(
      "dom_node",
      v("?s"),
      v("?id1"),
      v("?_"),
      v("?r1"),
      v("?_"),
      c(1),
      c(1),
      v("?_"),
      v("?_"),
      v("?d1")
    ),
    pos(
      "dom_node",
      v("?s"),
      v("?id2"),
      v("?_"),
      v("?r2"),
      v("?_"),
      c(1),
      c(1),
      v("?_"),
      v("?_"),
      v("?d2")
    ),
    eq(v("?d1"), v("?d2")),
    when(
      ["?r1", "?r2", "?id1", "?id2"],
      (e) =>
        strOf(e, "?r1") !== "dialog" &&
        strOf(e, "?r2") !== "dialog" &&
        strOf(e, "?id1") < strOf(e, "?id2")
    ),
    pos("dom_box", v("?s"), v("?id1"), v("?x1"), v("?y1"), v("?w1"), v("?h1")),
    pos("dom_box", v("?s"), v("?id2"), v("?x2"), v("?y2"), v("?w2"), v("?h2")),
    when(
      ["?gap", "?x1", "?y1", "?w1", "?h1", "?x2", "?y2", "?w2", "?h2"],
      (e) => {
        const gap = numOf(e, "?gap");
        const x1 = numOf(e, "?x1");
        const y1 = numOf(e, "?y1");
        const w1 = numOf(e, "?w1");
        const h1 = numOf(e, "?h1");
        const x2 = numOf(e, "?x2");
        const y2 = numOf(e, "?y2");
        const w2 = numOf(e, "?w2");
        const h2 = numOf(e, "?h2");
        if (!(y1 < y2 + h2 && y2 < y1 + h1)) {
          return false;
        }
        const gapRight = x2 - (x1 + w1);
        const gapLeft = x1 - (x2 + w2);
        return (
          (gapRight >= 0 && gapRight < gap) || (gapLeft >= 0 && gapLeft < gap)
        );
      }
    )
  ),
  rule(
    "browser/control-remounted-on-input",
    "browser_violation",
    [
      c("browser/control-remounted-on-input"),
      v("?next"),
      v("?id"),
      c(
        "Interactive control was detached and remounted during interaction (breaks pointer drag and focus)."
      ),
    ],
    pos("snap_transition", v("?prev"), v("?next"), v("?target")),
    pos(
      "dom_node",
      v("?prev"),
      v("?id"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      c(1),
      c(0),
      v("?_"),
      v("?_")
    ),
    pos(
      "dom_node",
      v("?next"),
      v("?id"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      c(1),
      c(0),
      v("?_"),
      v("?_")
    ),
    pos("dom_instance", v("?prev"), v("?id"), v("?inst1")),
    pos("dom_instance", v("?next"), v("?id"), v("?inst2")),
    when(["?inst1", "?inst2", "?target", "?id"], (e) => {
      const target = strOf(e, "?target");
      return (
        numOf(e, "?inst1") !== numOf(e, "?inst2") &&
        (target === "" || target === strOf(e, "?id"))
      );
    })
  ),
  rule(
    "browser/focus-dropped-on-input",
    "browser_violation",
    [
      c("browser/focus-dropped-on-input"),
      v("?next"),
      v("?active"),
      c(
        "Focused interactive control lost keyboard focus across an in-place update without opening a dialog."
      ),
    ],
    pos("snap_transition", v("?prev"), v("?next"), v("?_")),
    pos(
      "snap_meta",
      v("?prev"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?open1"),
      v("?active")
    ),
    pos(
      "snap_meta",
      v("?next"),
      v("?_"),
      v("?_"),
      v("?_"),
      v("?open2"),
      v("?nextActive")
    ),
    when(["?active", "?nextActive", "?open1", "?open2"], (e) => {
      const active = strOf(e, "?active");
      return (
        active !== "" &&
        strOf(e, "?nextActive") !== active &&
        numOf(e, "?open2") <= numOf(e, "?open1")
      );
    }),
    pos(
      "dom_node",
      v("?prev"),
      v("?active"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      c(1),
      c(0),
      v("?_"),
      v("?_")
    ),
    pos(
      "dom_node",
      v("?next"),
      v("?active"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(1),
      c(1),
      c(0),
      v("?_"),
      v("?_")
    )
  ),
];
