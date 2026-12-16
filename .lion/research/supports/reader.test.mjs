import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checker, optimizer, variants } from "../optima/compile.mjs";
import { controls } from "./controls.mjs";
import { certify } from "./reader.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new TypeError("Invalid sample");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }));
const files = variants().original;
const family = "Math.min(low.cost, high.cost + price)";
const scalar = "Math.min(visit(l), price + visit(h))";
const nested = (s, k) => "(".repeat(k) + s + ")".repeat(k);
it.prop(
  "addend order does not change price. Reordering the two visits changes the traversal",
  { a: n, b: n, c: n, swap: Schema.Boolean, reverse: Schema.Boolean },
  ({ a, b, c, swap, reverse }) => {
    const p = nested("price", a);
    const term = (x, y) => nested(reverse ? `${y} + ${x}` : `${x} + ${y}`, b);
    const best = (l, h) => `Math.min(${nested(l, c)},${h})`;
    const lo = "low.cost",
      hi = term("high.cost", p);
    const alt = {
      [optimizer]: files[optimizer].replace(
        family,
        swap ? best(hi, lo) : best(lo, hi)
      ),
      [checker]: files[checker].replace(
        scalar,
        best("visit(l)", term("visit(h)", p))
      ),
    };
    expect(certify(alt)[1].best.order).toEqual([0, 1]);
    alt[checker] = files[checker].replace(
      scalar,
      best(term("visit(h)", p), "visit(l)")
    );
    expect(() => certify(alt)).toThrow("different read sequence");
  },
  options
);
it.prop(
  "a shared incorrect price cannot pass both readings",
  { a: n, b: n, c: n, repeat: Schema.Boolean },
  ({ a, b, c, repeat }) => {
    const wrong = (l, h) =>
      nested(
        `Math.min(${nested(l, b)}, ${nested(h, c)}${repeat ? " + price + price" : ""})`,
        a
      );
    const altered = {
      [optimizer]: files[optimizer].replace(
        family,
        wrong("low.cost", "high.cost")
      ),
      [checker]: files[checker].replace(scalar, wrong("visit(l)", "visit(h)")),
    };
    expect(() => certify(altered)).toThrow(
      repeat ? "repeated charge" : "different price"
    );
  },
  options
);
const { counts } = controls();
expect(counts.ok).toBe(8);
