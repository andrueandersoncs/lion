import { execFileSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { inventory } from "../implicit/inventory.mjs";
import { revision } from "../parity/build.mjs";
import { retired } from "../seed/boot.mjs";
import { account, ledger, output, spec } from "./ledger.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };

beforeAll(() => {
  // Independent first-parent log, without path filters or pair generation.
  const raw = execFileSync(
    "git",
    [
      "--no-replace-objects",
      "log",
      "--first-parent",
      "--reverse",
      "--diff-merges=first-parent",
      "--no-renames",
      "--name-only",
      "--format=>>%H %P",
      revision,
    ],
    { encoding: "utf8", env: cleanGitEnv(), maxBuffer: 32 * 1024 * 1024 }
  );
  const log = raw
    .split(/^>>/m)
    .slice(1)
    .map((part) => {
      const [head, ...paths] = part.split("\n").filter(Boolean);
      const [id, parent, ...other] = head.split(" ");
      return { id, parent, merge: other.length > 0, paths };
    });
  const actual = ledger();
  const scope = new Set(
    Object.keys(Object.assign({}, ...Object.values(inventory())))
  );
  const focus = new Set([spec, output, ...retired]);
  const window = log.slice(log.findIndex((r) => r.paths.includes(spec)));
  const transitions = window.slice(1);
  const changes = window
    .map(({ id, parent, paths }) => ({
      id,
      parent,
      paths: paths.filter((p) => focus.has(p)).sort(),
    }))
    .filter((r) => r.paths.length > 0);
  expect(actual.firstParents).toBe(log.length);
  expect(actual.changes).toEqual(changes);
  for (const [result, rows] of [
    [actual.all, transitions],
    [actual.merges, transitions.filter((r) => r.merge)],
    [
      actual.joint,
      transitions.filter(
        (r) =>
          r.paths.includes(spec) && r.paths.some((p) => retired.includes(p))
      ),
    ],
  ]) {
    const touches = rows.flatMap((r) => r.paths).filter((p) => scope.has(p));
    expect(result.commits).toBe(rows.length);
    expect(result.touches).toBe(touches.length);
    expect(result.removed).toBe(
      touches.filter((p) => retired.includes(p)).length
    );
  }
  expect([
    actual.all.touches,
    actual.all.removed,
    actual.joint.removed,
  ]).toEqual([1234, 33, 21]);
  expect(actual.paired).toBe(24);
});

const authored = new Set([spec, ...retired, "packages/core/src/other.ts"]);
const generated = new Set([output, "packages/core/src/derived.ts"]);
const paths = [...authored, ...generated, "packages/core/src/old.ts"];
const sample = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 }))
);
const snapshots = Arbitrary.array(sample, { maxLength: 12 });
function series(words) {
  const states = words.map((word) =>
    paths.map((_, i) => (word >> (2 * i)) & 3)
  );
  const rows = states.slice(1).map((state, i) => {
    const diff = new Map();
    for (const [j, path] of paths.entries()) {
      if (state[j] !== states[i][j]) {
        diff.set(path, {
          before: states[i][j] || null,
          after: state[j] || null,
        });
      }
    }
    return { id: i + 1, parent: i, merge: i % 2 === 0, diff };
  });
  return { states, rows };
}

it.prop(
  "first-parent incidence is pathwise variation, with all repeated values, empty transitions, excluded paths and merges retained",
  { snapshots },
  ({ snapshots }) => {
    // Old path moves to a surviving path after creation, then back. Restore
    // the specification and change only an output before arbitrary edits.
    const { states, rows } = series([
      0,
      16_385,
      258,
      16_385,
      17_409,
      ...snapshots,
    ]);
    const result = account(authored, generated, rows);
    const counts = paths.map(
      (_, i) =>
        states.slice(2).filter((current, j) => current[i] !== states[j + 1][i])
          .length
    );
    const sum = (a, b) => a + b;
    expect(result.all.touches).toBe(counts.slice(0, 5).reduce(sum, 0));
    expect(result.all.removed).toBe(counts.slice(1, 4).reduce(sum, 0));
    expect(result.scope[spec]).toBe(counts[0]);
    expect(result.diagnostics.generated).toBe(counts[5] + counts[6]);
    expect(result.diagnostics.outside).toBe(counts[7]);
    expect(result.diagnostics.exactMoveEndpoints).toBeGreaterThanOrEqual(2);
    expect(result.diagnostics.restoredFocus).toBeGreaterThanOrEqual(1);
    expect(result.diagnostics.generatedOnly).toBeGreaterThanOrEqual(1);
    const joint = states
      .slice(2)
      .filter(
        (s, i) =>
          s[0] !== states[i + 1][0] &&
          s.slice(1, 4).join() !== states[i + 1].slice(1, 4).join()
      );
    expect(result.joint.commits).toBe(joint.length);
    expect(result.joint.removed).toBeLessThanOrEqual(result.all.removed);
    expect(result.all.fraction).toBe(result.all.removed / result.all.touches);
    expect(() =>
      account(new Set([...authored, output]), generated, rows)
    ).toThrow();
    expect(() => account(authored, generated, rows.slice(1))).toThrow();
  },
  options
);
