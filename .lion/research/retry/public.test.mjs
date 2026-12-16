import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { observed, projection, recovered } from "./public.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const result = JSON.parse(
  execFileSync("bun", [join(import.meta.dirname, "public.mjs"), "--details"], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  })
);
const role = Schema.Literals([0, 1]);
const bitmask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }));

it.prop(
  "the same question keeps one row per x and a value per different pair, even when the whole binding repeats",
  {
    role,
    left: bitmask,
    right: bitmask,
  },
  ({ role: i, left, right }) => {
    const row = result.details[i].observations.ordinary[16 * left + right];
    expect([row.left, row.right]).toEqual([left, right]);
    expect(projection(row)).toBe(true);
    const { pairs, values, rows } = row.value;
    expect([...new Set(pairs.map((p) => p.x))]).toEqual(rows.map((r) => r.x));
    expect(pairs.map((p) => p.x).sort((a, b) => a - b)).toEqual(values);
    const changed = structuredClone(row);
    if (values.length > rows.length) {
      changed.value.values = [...new Set(values)];
    } else {
      changed.value.values.push(0);
    }
    expect(projection(changed)).toBe(false);
  },
  options
);

it.prop(
  "search retries throw away the first answer without erasing its effects or ignoring a late fault",
  {
    role,
    directed: Schema.Boolean,
    filtered: Schema.Boolean,
    kind: Schema.Literals(["escape", "ordinary", "fault"]),
    mode: Schema.Literals(["truth", "rows", "values", "stats"]),
  },
  ({ role: i, directed, filtered, kind, mode }) => {
    const one = (j) =>
      result.details[j].observations.retry.find(
        (r) =>
          r.directed === directed &&
          r.filtered === filtered &&
          r.kind === kind &&
          r.mode === mode
      );
    const row = one(i);
    expect(row).toEqual(one(1 - i));
    expect(recovered(row)).toBe(true);
    expect(recovered({ ...row, taps: row.taps.slice(1) })).toBe(false);
    expect(recovered({ ...row, steps: row.steps - 1 })).toBe(false);
    if (kind === "fault") {
      expect(recovered({ ...row, error: undefined, value: [] })).toBe(false);
    }
    if (directed && kind === "escape" && (filtered || mode !== "truth")) {
      const stale = structuredClone(row);
      if (mode === "truth") {
        stale.value.truth = true;
      } else if (mode === "values") {
        stale.value.unshift(12);
      } else {
        (mode === "rows" ? stale.value : stale.value.rows).unshift({
          k: 1,
          v: 2,
          z: 12,
        });
      }
      expect(recovered(stale)).toBe(false);
    }
  },
  options
);

it.prop(
  "the observer resets between the retained first effect and the repeated call, with one completed answer batch before the reset",
  {
    role,
    filtered: Schema.Boolean,
    fault: Schema.Literals([
      "missing",
      "duplicate",
      "late",
      "noSuccess",
      "forgotten",
    ]),
  },
  ({ role: i, filtered, fault }) => {
    const event = result.details[i].events.find(
      (e) => e.kind === "escape" && e.filtered === filtered && e.directed
    );
    expect(observed(event)).toBe(true);
    const changed = structuredClone(event);
    const { trace } = changed;
    const at = trace.indexOf("reset");
    if (fault === "missing") {
      trace.splice(at, 1);
    } else if (fault === "duplicate") {
      trace.splice(at, 0, "reset");
    } else if (fault === "late") {
      trace.splice(at, 1);
      trace.push("reset");
    } else if (fault === "noSuccess") {
      for (const t of trace.slice(0, at)) {
        if (t[0] === "step") {
          t[5] = 0;
        }
      }
    } else {
      trace.splice(
        trace.findIndex((t) => t[0] === "tap"),
        1
      );
    }
    expect(observed(changed)).toBe(false);
  },
  options
);

it.prop(
  "the public host sees a different return value on both source and built packages, although ordinary programs and withdrawal histories match",
  {
    mode: Schema.Literals(["published", "source"]),
    scan: Schema.Boolean,
  },
  ({ mode, scan }) => {
    const { before, after } = result.host;
    expect(before[mode].result).toBe(false);
    expect(after[mode].result).toBe(true);
    for (const { seen, result: visible } of [before[mode], after[mode]]) {
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain("answering");
      expect(seen[0].includes("attempt")).toBe(visible);
    }
    const grant = [["grant", 1]];
    for (const run of result.details) {
      const rows = run.observations.history[Number(scan)].map((t) => t.value);
      expect(rows).toEqual([
        [{}],
        grant,
        [{}],
        ...(scan ? [[]] : []),
        grant,
        [{}],
      ]);
    }
    expect(result.digests.before).toEqual(result.digests.after);
    expect(result.metrics).toEqual({
      quotient: true,
      public: true,
      real: true,
      host: false,
    });
  },
  options
);
