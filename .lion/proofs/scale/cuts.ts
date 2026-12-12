/** Exhaust all two-bit safety, objective, certificate and submitted path
 * combinations. Construct the diagram from truth table bits, independently
 * enumerate every allowed order and check soundness AND existence of a proof. */
import { strict as ensure } from "node:assert/strict";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { checkCuts } from "../../../packages/core/src/modules/planning/check-cuts.ts";
import {
  Families,
  UnsupportedFamily,
} from "../../../packages/core/src/modules/planning/families.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";

const runtime = runtimeFor(() => safeStdlib);
const paths = [[], [0], [1], [0, 1], [1, 0], null];
const count = { worlds: 0, attempts: 0, accepted: 0, rejected: 0 };
const on = (f: number, s: number) => Boolean(f & (1 << s));
for (const costs of [
  [1, 1],
  [1, 2],
  [2, 1],
]) {
  for (let safe = 1; safe < 16; safe += 2) {
    for (let goal = 0; goal < 16; goal++) {
      let best = Number.POSITIVE_INFINITY;
      let expected: number[] | null = null;
      for (const path of paths) {
        if (path === null) {
          continue;
        }
        let state = 0;
        let price = 0;
        const allowed = path.every((i) => {
          state |= 1 << i;
          price += Number(costs[i]);
          return on(safe, state);
        });
        if (allowed && on(goal, state) && price < best) {
          best = price;
          expected = path;
        }
      }
      const d = new Families(runtime.charge);
      const diagram = (f: number) =>
        d.branch(
          0,
          d.branch(1, Number(on(f, 0)), Number(on(f, 2))),
          d.branch(1, Number(on(f, 1)), Number(on(f, 3)))
        );
      const world = {
        d,
        costs,
        safe: diagram(safe),
        goal: diagram(goal),
        bits: [0, 1],
      };
      count.worlds++;
      let some = false;
      for (let a = 0; a < 16; a++) {
        for (let b = 0; b < 16; b++) {
          const cuts = d.encode(diagram(a), diagram(b));
          for (const path of paths) {
            count.attempts++;
            let validated: ReturnType<typeof checkCuts>;
            try {
              validated = checkCuts(runtime, world, cuts, path);
            } catch (error) {
              ensure(
                error instanceof Error && !(error instanceof UnsupportedFamily)
              );
              ensure(
                /^(Invalid initial|Open |Missing optimal tie|Plan outside|Incorrect optimum|Earlier optimal|Certificate misses goal)/.test(
                  error.message
                ),
                error.message
              );
              count.rejected++;
              continue;
            }
            ensure.deepEqual(path, expected);
            ensure.equal(validated.cost, expected === null ? null : best);
            ensure(validated.coverage.valid);
            count.accepted++;
            some = true;
          }
        }
      }
      ensure(some, JSON.stringify({ safe, goal, costs }));
    }
  }
}
ensure.equal(count.worlds, 3 * 8 * 16);
ensure.equal(count.attempts, 3 * 8 * 16 * 16 * 16 * 6);
ensure.equal(count.accepted + count.rejected, count.attempts);
console.log(JSON.stringify(count));
