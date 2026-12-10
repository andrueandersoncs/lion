/**
 * One-command append-only SHA-256 ratchet snapshot writer and history/notes/ retirement decision flow for policy/ratchet-baseline.json and policy/invariant-floor.json.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  collectLiveBaselineScopes,
  collectLivePolicyCeilingsAndRules,
  computeBaselineKeysSha256,
  computeFloorEntriesSha256,
  INVARIANT_FLOOR_FILE,
  type InvariantFloorLedger,
  type InvariantFloorSnapshot,
  RATCHET_BASELINE_FILE,
  type ShrinkOnlyBaselineEntry,
  type ShrinkOnlyBaselineLedger,
  sortUniqueStrings,
  verifyInvariantFloorLedger,
  verifyShrinkOnlyBaselineLedger,
} from "./ratchet-baseline-engine.ts";
import { RATCHET_LEDGER_VERSION } from "./ratchet-floor-kernel.ts";

export interface RatchetSnapshotResult {
  readonly baselinePath: string;
  readonly ceilingCount: number;
  readonly floorPath: string;
  readonly ok: boolean;
  readonly policyRuleCount: number;
  readonly violations: readonly string[];
}

export interface RetireFloorDecisionResult {
  readonly floorPath: string;
  readonly notePath: string;
  readonly snapshotId: string;
  readonly targetId: string;
}

const todayIsoDate = (): string => new Date().toISOString().slice(0, 10);

/** Normalizes a retirement topic or target ID into a canonical kebab-case history note slug. */
export const slugifyTopic = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);

/** Constructs an initial SHA-256 verified shrink-only baseline ledger from live repository scopes. */
export const buildInitialBaselineLedger = (
  repoRoot: string,
  recordedAt: string | undefined
): ShrinkOnlyBaselineLedger => {
  const stamp = recordedAt ?? todayIsoDate();
  const liveScopes = collectLiveBaselineScopes(repoRoot);
  const entries = [] as ShrinkOnlyBaselineEntry[];
  for (const scope of sortUniqueStrings(Object.keys(liveScopes))) {
    const keys = sortUniqueStrings(liveScopes[scope] ?? []);
    entries.push({
      id: `${"baseline-"}${stamp}${"-"}${scope}`,
      keys,
      kind: "snapshot",
      recordedAt: stamp,
      scope,
      sha256: computeBaselineKeysSha256(scope, keys),
    });
  }
  return {
    description:
      "Append-only SHA-256 verified shrink-only baseline ledger intersected oldest-first. Never overwrite prior entries or retract without a verified history/notes/ decision citing every widened key.",
    entries,
    version: RATCHET_LEDGER_VERSION,
  };
};

/** Constructs an initial SHA-256 verified invariant-floor ledger locking in all 62+ mutable policy ceilings/floors and verified policy/invariants/*.json rules. */
export const buildInitialInvariantFloorLedger = (
  repoRoot: string,
  recordedAt: string | undefined
): InvariantFloorLedger => {
  const stamp = recordedAt ?? todayIsoDate();
  const entries = collectLivePolicyCeilingsAndRules(repoRoot);
  return {
    description:
      "Append-only SHA-256 verified invariant-floor ledger preventing silent ceiling widening or verified policy rule deletion without a target-preserving rename or cited history/notes/ decision.",
    snapshots: [
      {
        entries,
        id: `${"floor-"}${stamp}${"-initial"}`,
        kind: "snapshot",
        recordedAt: stamp,
        sha256: computeFloorEntriesSha256(entries),
      },
    ],
    version: RATCHET_LEDGER_VERSION,
  };
};

/** Initializes or appends tighter SHA-256 snapshots to policy/ratchet-baseline.json and policy/invariant-floor.json, failing closed without writing if any widening or demotion would occur. */
export const writeOrAppendRatchetSnapshots = (
  repoRoot: string,
  recordedAt: string | undefined
): RatchetSnapshotResult => {
  const stamp = recordedAt ?? todayIsoDate();
  const baseAbs = join(repoRoot, RATCHET_BASELINE_FILE);
  const floorAbs = join(repoRoot, INVARIANT_FLOOR_FILE);
  const liveScopes = collectLiveBaselineScopes(repoRoot);
  const liveEntries = collectLivePolicyCeilingsAndRules(repoRoot);
  let nextBase = buildInitialBaselineLedger(repoRoot, stamp);
  if (existsSync(baseAbs)) {
    const prev = JSON.parse(
      readFileSync(baseAbs, "utf8")
    ) as ShrinkOnlyBaselineLedger;
    const appended = [...prev.entries];
    const seq = prev.entries.length;
    for (const scope of sortUniqueStrings(Object.keys(liveScopes))) {
      const keys = sortUniqueStrings(liveScopes[scope] ?? []);
      appended.push({
        id: `${"baseline-"}${stamp}${"-"}${String(seq)}${"-"}${scope}`,
        keys,
        kind: "snapshot",
        recordedAt: stamp,
        scope,
        sha256: computeBaselineKeysSha256(scope, keys),
      });
    }
    nextBase = {
      description: prev.description ?? "",
      entries: appended,
      version: RATCHET_LEDGER_VERSION,
    };
  }
  let nextFloor = buildInitialInvariantFloorLedger(repoRoot, stamp);
  if (existsSync(floorAbs)) {
    const prevFloor = JSON.parse(
      readFileSync(floorAbs, "utf8")
    ) as InvariantFloorLedger;
    const snapId = `${"floor-"}${stamp}${"-s"}${String(prevFloor.snapshots.length)}`;
    const nextSnap = {
      entries: liveEntries,
      id: snapId,
      kind: "snapshot",
      recordedAt: stamp,
      sha256: computeFloorEntriesSha256(liveEntries),
    } as InvariantFloorSnapshot;
    nextFloor = {
      description: prevFloor.description ?? "",
      snapshots: [...prevFloor.snapshots, nextSnap],
      version: RATCHET_LEDGER_VERSION,
    };
  }
  const baseAudit = verifyShrinkOnlyBaselineLedger(
    nextBase,
    liveScopes,
    repoRoot
  );
  const floorAudit = verifyInvariantFloorLedger(
    nextFloor,
    liveEntries,
    repoRoot
  );
  const violations = [] as string[];
  for (const v of baseAudit.violations) {
    violations.push(`${"["}${v.kind}${"] "}${v.scope}${": "}${v.detail}`);
  }
  for (const v of floorAudit.violations) {
    violations.push(`${"["}${v.kind}${"] "}${v.id}${": "}${v.detail}`);
  }
  if (violations.length > 0) {
    return {
      baselinePath: RATCHET_BASELINE_FILE,
      ceilingCount: floorAudit.ceilingCount,
      floorPath: INVARIANT_FLOOR_FILE,
      ok: false,
      policyRuleCount: floorAudit.policyRuleCount,
      violations,
    };
  }
  mkdirSync(dirname(baseAbs), { recursive: true });
  writeFileSync(baseAbs, `${JSON.stringify(nextBase, null, 2)}${"\n"}`, "utf8");
  writeFileSync(
    floorAbs,
    `${JSON.stringify(nextFloor, null, 2)}${"\n"}`,
    "utf8"
  );
  return {
    baselinePath: RATCHET_BASELINE_FILE,
    ceilingCount: floorAudit.ceilingCount,
    floorPath: INVARIANT_FLOOR_FILE,
    ok: true,
    policyRuleCount: floorAudit.policyRuleCount,
    violations: [],
  };
};

/** One-command retirement/override flow: scaffolds a valid history/notes/<slug>.json decision explicitly citing targetId and appends a SHA-256 verified override snapshot to policy/invariant-floor.json. */
export const retireFloorEntryWithDecision = (
  repoRoot: string,
  targetId: string,
  reason: string,
  topic: string | undefined,
  recordedAt: string | undefined
): RetireFloorDecisionResult => {
  const stamp = recordedAt ?? todayIsoDate();
  const slug = slugifyTopic(topic ?? `${"retire-"}${targetId}`);
  const noteRel = `${"history/notes/"}${slug}${".json"}`;
  const noteAbs = join(repoRoot, noteRel);
  mkdirSync(dirname(noteAbs), { recursive: true });
  const noteObj = {
    alternatives: [
      {
        option: `${"Keep invariant floor entry "}${targetId}${" unchanged"}`,
        rejected: reason,
      },
    ],
    claims: [
      {
        quote: `${"retire or adjust invariant floor entry "}${targetId}${": "}${reason}`,
        says: {
          area: "record",
          because: reason,
          chose: `${"retire-"}${slug}`,
          decision: `${slug}${"-decision"}`,
          over: [`${"keep-"}${targetId}`],
        },
      },
    ],
    consequences: `${"Records an explicit, SHA-256 audited invariant-floor override for "}${targetId}${" in policy/invariant-floor.json."}`,
    context: `${"Explicit retirement/override decision for policy invariant floor entry "}${targetId}${"."}`,
    decision: `${"We explicitly retire or adjust "}${targetId}${" because: "}${reason}`,
    title: `${"Policy floor decision for "}${targetId}`,
  };
  writeFileSync(noteAbs, `${JSON.stringify(noteObj, null, 2)}${"\n"}`, "utf8");
  const floorAbs = join(repoRoot, INVARIANT_FLOOR_FILE);
  const liveEntries = collectLivePolicyCeilingsAndRules(repoRoot);
  const prevFloor = existsSync(floorAbs)
    ? (JSON.parse(readFileSync(floorAbs, "utf8")) as InvariantFloorLedger)
    : buildInitialInvariantFloorLedger(repoRoot, stamp);
  const snapshotId = `${"floor-override-"}${stamp}${"-"}${slug}`;
  const overrideSnap = {
    citedDecision: noteRel,
    entries: liveEntries,
    id: snapshotId,
    kind: "override",
    recordedAt: stamp,
    retiredOrWidenedIds: [targetId],
    sha256: computeFloorEntriesSha256(liveEntries),
  } as InvariantFloorSnapshot;
  const nextFloor = {
    description: prevFloor.description ?? "",
    snapshots: [...prevFloor.snapshots, overrideSnap],
    version: RATCHET_LEDGER_VERSION,
  };
  mkdirSync(dirname(floorAbs), { recursive: true });
  writeFileSync(
    floorAbs,
    `${JSON.stringify(nextFloor, null, 2)}${"\n"}`,
    "utf8"
  );
  return {
    floorPath: INVARIANT_FLOOR_FILE,
    notePath: noteRel,
    snapshotId,
    targetId,
  };
};
