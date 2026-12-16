// Bun resolves the production module's @/ imports via packages/core/tsconfig.json.
import invariant from "node:assert/strict";
import {
  checkIndexedLeadsTo,
  checkLivenessCertificate,
} from "../../../packages/core/src/logic/temporal.ts";

export const check = checkIndexedLeadsTo;
export const valid = checkLivenessCertificate;

// Low ternary digit first. Every case owns its input arrays and edge records.
function system(mask) {
  const states = [0, 1, 2];
  const edges = [];
  let code = mask;
  for (const from of states) {
    for (const to of states) {
      if (from === to) {
        continue;
      }
      const digit = code % 3;
      code = Math.floor(code / 3);
      if (digit) {
        edges.push({ from, action: digit === 1 ? "work" : "wait", to });
      }
    }
  }
  return { states, initial: [0], edges, pIndices: [0], qIndices: [2] };
}
export function* cases() {
  for (let mask = 0; mask < 729; mask++) {
    for (const stuttering of [false, true]) {
      for (const mode of ["none", "wf", "sf"]) {
        const options = {
          wf: mode === "wf" ? ["work"] : [],
          sf: mode === "sf" ? ["work"] : [],
          stuttering,
        };
        yield [[mask, stuttering, mode], system(mask), options];
      }
    }
  }
}

// Replay reuses Lion's search on the embedded graph. This checks acceptance
// only. Graph binding, fairness and path validity need independent checks.
if (import.meta.main) {
  const seen = new Set();
  const rows = {};
  const discrepancies = [];
  for (const [id, graph, options] of cases()) {
    seen.add(JSON.stringify([graph, options]));
    const key = `${id[1]}/${id[2]}`;
    rows[key] ??= { positive: 0, verified: 0, negative: 0 };
    const row = rows[key];
    const result = check(graph, options);
    if (result.proved) {
      row.positive++;
      if (valid(result) === true) {
        row.verified++;
      } else {
        discrepancies.push({ id, result });
      }
    } else {
      row.negative++;
    }
  }
  invariant.equal(seen.size, 4374);
  const total = { positive: 0, verified: 0, negative: 0 };
  for (const row of Object.values(rows)) {
    invariant.equal(row.positive + row.negative, 729);
    for (const key of Object.keys(total)) {
      total[key] += row[key];
    }
  }
  invariant.ok(total.positive && total.negative);
  console.log(JSON.stringify({ cases: seen.size, total, rows, discrepancies }));
  if (discrepancies.length) {
    process.exitCode = 1;
  }
}
