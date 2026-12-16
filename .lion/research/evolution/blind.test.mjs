import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { blind } from "./blind.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const clients = new Map();
beforeAll(async () => {
  const result = await blind((op, fn) => clients.set(op, fn));
  expect(result).toMatchObject({
    blind: true,
    fixed: true,
    stale: true,
    original: { line: "cups / 4;", stage0: true, pinned: true },
    fault: {
      line: "cups * 4;",
      stage0: false,
      pinned: false,
      omit: true,
      changed: true,
    },
    spacing: { line: "cups  /  4;", stage0: false, pinned: false },
  });
  const variants = [result.original, result.fault, result.spacing];
  for (const v of variants) {
    expect(v).toMatchObject({ stable: true, agree: true, proofs: [12, 1] });
  }
  expect(new Set(variants.map((v) => v.compiler)).size).toEqual(3);
  expect(clients.size).toBe(3);
}, 120_000);

it.prop(
  "the admitted faulty client miscounts every positive load while spacing preserves filled cartons",
  {
    full: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: 1_000_000 })
    ),
  },
  ({ full }) => {
    const cups = 4 * full;
    expect(clients.get("/")(cups)).toBe(full);
    expect(clients.get(" / ")(cups)).toBe(full);
    const wrong = clients.get("*")(cups);
    expect(wrong).toBe(16 * full);
    expect(wrong === full).toBe(full === 0);
  },
  { arbitrary: { runs } }
);
