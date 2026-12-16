import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { createSession, safeStdlib } from "@lionlang/core";
import { Schema } from "effect";
import { controls, interaction, rawInteraction } from "./interaction.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const mask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }));
const present = (m, i) => Boolean(m & (1 << i));
// Each complete assignment already executes twice with fresh authority
// and twice through the public projection. Keep only inert observations.
const { rows, staleRejected, omitted } = controls();

it.prop(
  "positive withdrawal costs and ordered prefix search recover the native witness even at ties",
  { mask },
  ({ mask }) => {
    const { ids, cost, price } = rows[mask];
    const active = [present(mask, 0), true, true];
    const schedules = [];
    function visit(path, total) {
      const kept = (i) => active[i] && !path.includes(i);
      const alarm = kept(1) && (kept(0) || (present(mask, 1) && kept(2)));
      if (!alarm) {
        schedules.push({ ids: path.map(String), cost: total });
      }
      for (const i of [0, 1, 2]) {
        if (!path.includes(i)) {
          visit([...path, i], total + (i === 1 ? price : 1));
        }
      }
    }
    visit([], 0);
    const best = Math.min(...schedules.map((s) => s.cost));
    expect({ ids, cost }).toEqual(schedules.find((s) => s.cost === best));
  },
  options
);

it.prop(
  "an inserted or removed first fact changes the selected proof even when the alternative keeps the answer true",
  { mask },
  ({ mask }) => {
    const { original, changed, saved, live, replacement } = rows[mask];
    const backup = present(mask, 1) ? [1, 2] : null;
    expect(original).toEqual(present(mask, 0) ? [0, 1] : backup);
    expect(changed).toEqual(present(mask, 0) ? backup : [0, 1]);
    expect(live).toBe(Boolean(changed));
    expect(saved).toBe(Boolean(original));
    expect(replacement).toBe(false);
    expect(original).not.toEqual(changed);
    expect(saved === live).toBe(Boolean(backup));
  },
  options
);

it.prop(
  "only unrequested bits may differ within a trace, including when the same bit is read three times",
  { mask, other: mask },
  ({ mask, other }) => {
    const { reads, ...a } = rows[mask],
      { reads: second, ...b } = rows[other];
    expect(reads.filter(([i]) => i === 0)).toHaveLength(3);
    const keys = new Set(reads.map(([i]) => i));
    expect(keys.has(2)).toBe(a.saved);
    expect(keys.has(3)).toBe(a.saved && present(mask, 2));
    if ([...keys].every((i) => present(mask, i) === present(other, i))) {
      expect(second).toEqual(reads);
      expect(b).toEqual({ ...a, mask: other });
    } else {
      expect(second).not.toEqual(reads);
    }
  },
  options
);

it.prop(
  "the programs differ only by a projection of revision-dependent fields after making the real proposal",
  { index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })) },
  ({ index }) => {
    const [raw] = rawInteraction(),
      [stable] = interaction();
    const out = stable.program.at(-1);
    expect(staleRejected).toBe(rows.length);
    expect(omitted).toEqual(["revision", "basis", "digest"]);
    const drop = (expr, k) => ["object/remove", expr, ["quote", k]];
    expect(out.plan).toEqual(omitted.reduce(drop, "plan"));
    expect(out.plan).not.toEqual(
      omitted.toSpliced(index, 1).reduce(drop, "plan")
    );
    out.plan = "plan";
    expect(stable).toEqual(raw);
  },
  options
);

// A budget can expire before a read, or after the price was chosen but
// before the final proof. A single metered operation may charge many steps.
const [{ program }] = interaction();
const stops = new Map();
function partial(mask, maxSteps) {
  const key = mask + 16 * maxSteps;
  if (!stops.has(key)) {
    const reads = [];
    const read = (i) => {
      const b = present(mask, i);
      reads.push([i, b]);
      return b;
    };
    const session = createSession({
      environment: { ...safeStdlib, "read-bit": read },
    });
    invariant.throws(
      () => session.evalSync(program, { limits: { maxSteps } }),
      (e) => {
        if (
          e._tag !== "ResourceLimitError" ||
          e.limit !== "steps" ||
          e.limitValue !== maxSteps
        ) {
          return false;
        }
        stops.set(key, { reads, actual: e.actual });
        return true;
      }
    );
  }
  return stops.get(key);
}
it.prop(
  "a stopped call retains the read prefix without issuing the final request",
  { mask, maxSteps: Schema.Literals([0, 10, 25, 50]) },
  ({ mask, maxSteps }) => {
    const { reads, actual } = partial(mask, maxSteps);
    expect(actual).toBeGreaterThan(maxSteps);
    expect(reads.length).toBeLessThan(rows[mask].reads.length);
    expect(reads).toEqual(rows[mask].reads.slice(0, reads.length));
    if (maxSteps === 0) {
      expect(reads).toHaveLength(0);
    }
    if (maxSteps === 50) {
      expect(reads).toHaveLength(rows[mask].reads.length - 1);
    }
  },
  options
);
