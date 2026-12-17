/**
 * Browser snapshot types, fact lowering, and `verifyBrowserSnapshots` runner
 * for `@lionlang/ui/oracle`.
 */

import { DatalogEngine } from "@lionlang/core";
import {
  addRules,
  anyCols,
  assertRawFacts,
  declareRelations,
  queryRel,
  type RawFact,
  type RelDecl,
  whyUiTree,
} from "./datalog-helpers.ts";
import { elementOverflowsContainerX } from "./oracle-physics-kernel.ts";
import { ORACLE_DATALOG_RULES } from "./oracle-rules.ts";
import type { UiUxSpec } from "./verify-types.ts";

export interface DomBox {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface BrowserNodeFact {
  readonly box: DomBox;
  readonly clientWidth?: number;
  readonly disabled: boolean;
  readonly domInstanceId?: number;
  readonly fontSize: number;
  readonly id: string;
  readonly inOpenDialog?: boolean;
  readonly interactive: boolean;
  readonly name: string;
  readonly occluded: boolean;
  readonly overflowsContainer?: boolean;
  readonly parentRight?: number;
  readonly role: string;
  readonly scrollWidth?: number;
  readonly tag: string;
  readonly visible: boolean;
  readonly zIndex: number;
}

export interface BrowserSnapshot {
  readonly activeElementId: string | null;
  readonly horizontalOverflow: boolean;
  readonly id: string;
  readonly interactionTargetId?: string;
  readonly nodes: readonly BrowserNodeFact[];
  readonly openDialogIds: readonly string[];
  readonly previousSnapshotId?: string;
  readonly viewport: {
    readonly height: number;
    readonly width: number;
  };
}

export interface BrowserViolation {
  readonly message: string;
  readonly nodeId: string;
  readonly rule: string;
  readonly snapshotId: string;
  readonly why: unknown;
}

export interface BrowserSnapshotVerification {
  readonly passed: boolean;
  readonly snapshotCount: number;
  readonly violations: readonly BrowserViolation[];
}

export const ORACLE_RELATION_DECLS: readonly RelDecl[] = [
  ["oracle_budget", anyCols(2)],
  ["snap_meta", anyCols(6)],
  ["dom_node", anyCols(10)],
  ["dom_box", anyCols(6)],
  ["dom_instance", anyCols(3)],
  ["dom_container_overflow", anyCols(6)],
  ["snap_transition", anyCols(3)],
  ["browser_violation", anyCols(4)],
];

const emitContainerOverflowFact = (
  snapId: string,
  node: BrowserNodeFact,
  facts: RawFact[]
): void => {
  if (
    node.overflowsContainer === undefined &&
    node.scrollWidth === undefined &&
    node.clientWidth === undefined &&
    node.parentRight === undefined
  ) {
    return;
  }
  const overflows =
    node.overflowsContainer ??
    elementOverflowsContainerX(node.scrollWidth ?? 0, node.clientWidth ?? 0, 1);
  facts.push([
    "dom_container_overflow",
    snapId,
    node.id,
    node.scrollWidth ?? 0,
    node.clientWidth ?? 0,
    node.parentRight ?? 0,
    overflows ? 1 : 0,
  ]);
};

const lowerSnapshotsToFacts = (
  spec: UiUxSpec,
  snapshots: readonly BrowserSnapshot[]
): readonly RawFact[] => {
  const facts: RawFact[] = [
    ["oracle_budget", "minTouchTarget", spec.tokens.minTouchTarget],
    [
      "oracle_budget",
      "maxSimultaneousDialogs",
      spec.budgets?.maxSimultaneousDialogs ?? 1,
    ],
    [
      "oracle_budget",
      "minInteractiveGap",
      spec.budgets?.minInteractiveGap ?? 0,
    ],
  ];
  for (const snap of snapshots) {
    facts.push([
      "snap_meta",
      snap.id,
      snap.viewport.width,
      snap.viewport.height,
      snap.horizontalOverflow ? 1 : 0,
      snap.openDialogIds.length,
      snap.activeElementId ?? "",
    ]);
    if (snap.previousSnapshotId !== undefined) {
      facts.push([
        "snap_transition",
        snap.previousSnapshotId,
        snap.id,
        snap.interactionTargetId ?? "",
      ]);
    }
    for (const node of snap.nodes) {
      facts.push([
        "dom_node",
        snap.id,
        node.id,
        node.tag,
        node.role,
        node.name,
        node.interactive ? 1 : 0,
        node.visible ? 1 : 0,
        node.disabled ? 1 : 0,
        node.occluded ? 1 : 0,
        node.inOpenDialog ? 1 : 0,
      ]);
      facts.push([
        "dom_box",
        snap.id,
        node.id,
        node.box.x,
        node.box.y,
        node.box.width,
        node.box.height,
      ]);
      if (node.domInstanceId !== undefined) {
        facts.push(["dom_instance", snap.id, node.id, node.domInstanceId]);
      }
      emitContainerOverflowFact(snap.id, node, facts);
    }
  }
  return facts;
};

export const verifyBrowserSnapshots = (
  spec: UiUxSpec,
  snapshots: readonly BrowserSnapshot[]
): BrowserSnapshotVerification => {
  const db = new DatalogEngine();
  declareRelations(db, ORACLE_RELATION_DECLS);
  addRules(db, ORACLE_DATALOG_RULES);
  assertRawFacts(db, lowerSnapshotsToFacts(spec, snapshots));
  const snap = db.evaluateWFS();
  const raw = queryRel(
    db,
    "browser_violation",
    ["?rule", "?snapshotId", "?nodeId", "?message"],
    snap
  );
  const violations: BrowserViolation[] = raw.map((row) => {
    const r = String(row.rule ?? "");
    const snapId = String(row.snapshotId ?? "");
    const nodeId = String(row.nodeId ?? "");
    const msg = String(row.message ?? "");
    return {
      message: msg,
      nodeId,
      rule: r,
      snapshotId: snapId,
      why: whyUiTree(db, "browser_violation", [r, snapId, nodeId, msg], snap),
    };
  });
  return {
    passed: violations.length === 0,
    snapshotCount: snapshots.length,
    violations,
  };
};
