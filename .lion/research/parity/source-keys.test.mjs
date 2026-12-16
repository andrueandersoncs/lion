import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { reconcile } from "./source-keys.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
it.prop(
  "a conflicting key cannot pass by keeping its last URL, and missing or substituted declarations fail",
  { seed: Schema.Int, quoted: Schema.Boolean, first: Schema.Boolean },
  ({ seed, quoted, first }) => {
    const wrap = (x) => (quoted ? ["quote", x] : x);
    const study = `s${seed}`,
      ref = `r${seed}`,
      url = `a${seed}`,
      bad = `b${seed}`;
    const key = ["source", wrap(ref), wrap(url)];
    const other = ["source", ref, bad];
    const link = ["research_basis", wrap(study), wrap(ref)];
    const check = (rows) =>
      reconcile(
        ["begin", ["fact", ["source", "oracle", "c"], ...rows]],
        new Set([study]),
        [{ study, ref, url }],
        { ref: "oracle", url: "c" }
      );
    check([link, key]);
    for (const r of [
      [link],
      [key],
      [link, other],
      [link, key, key],
      first ? [link, other, key] : [link, key, other],
    ]) {
      expect(() => check(r)).toThrow();
    }
  },
  { arbitrary: { runs } }
);
