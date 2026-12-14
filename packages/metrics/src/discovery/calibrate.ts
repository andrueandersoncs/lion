import cases from "../../suites/decision-discovery.json";
import type { DecisionRecord } from "../decision-schema.ts";
import { decisionSites } from "./collect.ts";

/** Cases are labeled independently. A different detector firing at the wrong site gets no credit. */
export const calibrateDiscovery = () => {
  let positives = 0;
  let negatives = 0;
  let hits = 0;
  let falseAlarms = 0;
  const errors: { row: string[]; actual: ReturnType<typeof decisionSites> }[] =
    [];
  for (const row of cases) {
    const [path, text, kind, expression] = row;
    if (
      !(
        path &&
        text &&
        (row.length === 2 || (row.length === 4 && kind && expression))
      )
    ) {
      throw new Error("Invalid discovery case");
    }
    const actual = decisionSites({ path, text });
    if (kind) {
      positives++;
      if (actual.some((s) => s.kind === kind && s.expression === expression)) {
        hits++;
      }
    } else {
      negatives++;
      if (actual.length) {
        falseAlarms++;
      }
    }
    if (
      actual.length !== (kind ? 1 : 0) ||
      actual.some((s) => s.kind !== kind || s.expression !== expression)
    ) {
      errors.push({ row, actual });
    }
  }
  if (!(positives && negatives)) {
    throw new Error("Missing discovery controls");
  }
  return {
    positives,
    hits,
    recall: hits / positives,
    negatives,
    falseAlarms,
    falsePositiveRate: falseAlarms / negatives,
    errors,
  };
};

// Mask every active anchor at once. Count recovery only against previously unique links.
// An unrecognized source construct can never enter this denominator.
export const checkWithheld = (
  statuses: readonly Record<string, unknown>[],
  withheld: readonly Record<string, unknown>[],
  records: readonly Pick<DecisionRecord, "status" | "anchors" | "id">[]
) => {
  const key = (s: Record<string, unknown>) =>
    JSON.stringify([s.file, s.kind, s.expression]);
  const gaps = new Set(
    withheld.filter((s) => s.state === "unmatched").map(key)
  );
  const linked = statuses.filter((s) => s.state === "linked");
  if (
    !statuses.length ||
    withheld.length !== statuses.length ||
    gaps.size !== statuses.length ||
    statuses.some((s) => !gaps.has(key(s)))
  ) {
    throw new Error(
      "Candidate inventory changed or retained links after withholding"
    );
  }
  const active = records.filter((r) => r.status === "active");
  const observed = new Set(
    withheld.map((s) => JSON.stringify([s.file, s.expression]))
  );
  const reached = active.filter((r) =>
    r.anchors.some((a) => observed.has(JSON.stringify([a.file, a.snippet])))
  );
  return {
    activeRecords: active.length,
    recordsWithExactSite: reached.length,
    withoutExactSite: active
      .filter((r) => !reached.includes(r))
      .map((r) => r.id),
    linked: linked.length,
    recovered: linked.filter((s) => gaps.has(key(s))).length,
  };
};

// Cross-check the Lion join against source positions and active ledger entries.
// Unmatched and ambiguous sites are valid results. Misclassifying one is a failure.
export const verifyDiscovery = (
  statuses: readonly Record<string, unknown>[],
  sites: readonly Record<string, unknown>[],
  records: readonly Pick<DecisionRecord, "id" | "status" | "anchors">[],
  controls: ReturnType<typeof calibrateDiscovery>
) => {
  if (
    controls.errors.length ||
    controls.hits !== controls.positives ||
    controls.falseAlarms
  ) {
    throw new Error(
      `Decision discovery controls failed: ${JSON.stringify(controls.errors.map((e) => e.row[0]))}`
    );
  }
  const owners = new Map<string, Set<string>>();
  for (const r of records) {
    if (r.status !== "active") {
      continue;
    }
    for (const a of r.anchors) {
      const key = JSON.stringify([a.file, a.snippet]);
      const ids = owners.get(key) ?? new Set<string>();
      ids.add(r.id);
      owners.set(key, ids);
    }
  }
  const key = (row: Record<string, unknown>) =>
    JSON.stringify([row.file, row.kind, row.expression]);
  const pending = Map.groupBy(sites, key);
  if (!pending.size || pending.size !== statuses.length) {
    throw new Error("Incomplete discovery classification");
  }
  for (const row of statuses) {
    const positions = pending.get(key(row));
    if (!positions) {
      throw new Error("Unknown or duplicate decision group");
    }
    pending.delete(key(row));
    const count =
      owners.get(JSON.stringify([row.file, row.expression]))?.size ?? 0;
    const expected =
      count === 0
        ? "unmatched"
        : count === 1 && positions.length === 1
          ? "linked"
          : "ambiguous";
    if (row.state !== expected) {
      throw new Error(
        `Incorrect decision classification in ${row.file} at ${positions[0]?.position}`
      );
    }
  }
};
