import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { body, projectTypescript } from "./replay.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 240_000 };
const tag = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99_999 }));
it.prop(
  "only the initial documentation block is excluded, including on multiple changes",
  { n: tag, m: tag },
  ({ n, m }) => {
    const code = (banner, value, comment) =>
      `// Generated from example\n/** Header ${banner} */\nexport const k=${value};\n/** Preserve ${comment} */`;
    const ref = body(code(n, n, n));
    expect(body(code(m, n, n))).toBe(ref);
    expect(body(code(m, n + 1, n))).not.toBe(ref);
    expect(body(code(m, n, n + 1))).not.toBe(ref);
    expect(body(code(m, n, n).replace("example", "changed"))).not.toBe(ref);
    expect(body(code(m, n, n).replace("*/", ""))).not.toBe(ref);
  },
  options
);
it.prop(
  "a genuinely changed operation survives TypeScript emission",
  { n: tag },
  ({ n }) => {
    const emit = (op) =>
      `export function f(x:number){return ((x ${op} ${n}) as unknown as number)}`;
    const observation = projectTypescript(emit("+"), emit("-"));
    expect(observation.sameTypescript).toBe(false);
  },
  options
);
