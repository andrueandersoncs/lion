import { execFileSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const mask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }));

// Run all three clients once using the original Bun adapters. The properties
// vary masks over this cache, independently of the future-equivalence solver.
const cubes = new Map();
beforeAll(() => {
  const rows = JSON.parse(
    execFileSync("bun", [".lion/research/choices/ports.mjs"], {
      encoding: "utf8",
    })
  );
  for (const row of rows) {
    for (const key of ["common", "native", "observation", "candidate"]) {
      expect(row[key]).toHaveLength(2 ** row.labels.length);
    }
    cubes.set(row.name, row);
  }
  expect(rows).toHaveLength(6);
  expect(cubes.size).toBe(rows.length);
}, 60_000);

it.prop(
  "EU hides both North American edits, the manifest recovers the split and the summary only the extra unit",
  { mask },
  ({ mask: m }) => {
    const { common, native } = cubes.get("ontology");
    const local = m & 8;
    expect(common[m & ~2]).toEqual(common[local]);
    const visible = m | 2;
    expect(common[visible].detail).not.toEqual(common[visible ^ 1].detail);
    expect(common[visible].summary).toEqual(common[visible ^ 1].summary);
    expect(common[visible].summary).not.toEqual(common[visible ^ 4].summary);
    expect(native[visible].after.units).toBe(
      230 + Number(!!(m & 4)) + Number(!!local)
    );
    expect(native[visible].after.naiveBudget).toBe(6300 + 900 * (m & 1));
  },
  options
);

it.prop(
  "global left-label exchange preserves bisimulation and reverses both sides of every distinguishing trace",
  { mask },
  ({ mask: m }) => {
    const i = m & 7;
    const { common, candidate } = cubes.get("bisim");
    const a = candidate[i].anyDepth,
      b = candidate[7 ^ i].anyDepth;
    expect(common[i]).toEqual(common[7 ^ i]);
    if (i === 0 || i === 7) {
      expect(a.verdict).toBe("same");
    } else {
      const one = Boolean(i & 1) !== Boolean(i & 2);
      expect(a.path).toEqual(one ? ["left"] : ["right", "left"]);
      expect(a.left).not.toBe(a.right);
      expect(b).toEqual({ ...a, left: a.right, right: a.left });
    }
  },
  options
);

it.prop(
  "shortcut and feedback change different questions and the forwarded dependency remains redundant",
  { mask },
  ({ mask: m }) => {
    const { common } = cubes.get("engineering");
    const r = common[m & 7];
    expect(r).toEqual(common[m & 3]);
    expect(r.impact.verdict).toBe(m & 2 ? "different" : "same");
    expect(r.dependency.verdict).toBe(m & 1 ? "different" : "same");
    expect(r.sufficient).toBe((m & 3) === 1 ? "no" : "yes");
  },
  options
);

it.prop(
  "a skip breaks the entry guarantee while the full pair certificate and reachable states survive",
  { mask },
  ({ mask: m }) => {
    const i = m & 7;
    const { native, common, candidate } = cubes.get("consensus");
    const { perEntry, perPair } = common[i];
    const depth = 1 + (i >> 1);
    const size = ((depth + 1) * (depth + 2)) / 2 + (i & 1);
    expect(perEntry.verdict).toBe(i & 1 ? "no" : "yes");
    expect(perPair).toMatchObject({ verdict: "yes", states: size });
    expect(native[i].pairs.result.edges).toHaveLength(perPair.transitions);
    expect(candidate[i].witness).toHaveLength(size);
    if (i & 1) {
      expect(perEntry).toEqual({
        verdict: "no",
        from: 0,
        to: 2,
        action: "crash_skip",
      });
    }
  },
  options
);

it.prop(
  "denials and wrong reports block every occurrence of the affected grant without changing the hypothetical",
  { mask },
  ({ mask: m }) => {
    const okA = !(m & 8),
      okB = !(m & 3);
    const leaf = (ok, answer) =>
      ok ? { blocked: false, world: null, answer } : { blocked: true };
    const leaves = [leaf(okA, "A"), leaf(okB, "B")];
    if (m & 4) {
      leaves.push(leaf(okB, "B"));
    }
    expect(cubes.get("grant").common[m]).toEqual({
      each: true,
      common: [],
      after: [null, "B"],
      leaves,
      may: okA || okB,
      must: okA && okB,
    });
  },
  options
);

it.prop(
  "losing every edge into either outer label precludes matching, and no matching can cross the two halves",
  { mask },
  ({ mask: m }) => {
    const { feasible, status } = cubes.get("museum").common[m];
    expect(feasible).toBe((m & 3) !== 3 && (m & 12) !== 12);
    const remaining = [1, 2, 4, 8].filter((bit) => !(m & bit)).length;
    expect(status).toHaveLength(5 + remaining);
    expect(status[4 - (m & 1) - ((m >> 1) & 1)]).toBe("impossible");
    if (!feasible) {
      expect(status.every((v) => v === "impossible")).toBe(true);
    }
  },
  options
);
