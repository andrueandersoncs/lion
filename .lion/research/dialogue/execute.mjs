// Run as a fresh test process. The standalone service never changes the host.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { check, discover } from "./dialogue.mjs";
import { interaction, rawInteraction } from "./interaction.mjs";
import { evaluate } from "./lion.mjs";
import { chain, programs } from "./programs.mjs";

const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const sequence = (n) => Array.from({ length: n }, (_, i) => i);

function actual(run, xs) {
  const events = [];
  const result = run((i) => {
    const bit = xs.includes(i);
    events.push([i, bit]);
    return bit;
  });
  return { events, result };
}
function exercise({ id, n, program }, limits, identity) {
  const worlds = sequence(2 ** n).map((m) =>
    sequence(n).filter((i) => m & (1 << i))
  );
  const records = [];
  for (const limit of limits) {
    const caller = evaluate(program, limit);
    const run = (read) => {
      const count = identity?.();
      const result = caller(read);
      if (identity) {
        invariant.equal(identity(), count + 1);
      }
      return result;
    };
    const direct = worlds.map((xs) => actual(run, xs));
    const proof = discover(n, run);
    const index = check(n, run, proof);
    const predicted = worlds.map((xs) => index.at(xs));
    invariant.deepEqual(predicted, direct);
    invariant.equal(JSON.stringify(predicted), JSON.stringify(direct));
    const traces = new Set(direct.map((t) => JSON.stringify(t.events)));
    invariant.equal(traces.size, proof.records.length);
    const steps = direct.filter((r) => r.result.stopped).length;
    for (const { result } of direct) {
      if (result.stopped) {
        invariant.equal(result.stopped.limitValue, limit);
        invariant.equal(result.stopped.actual, limit + 1);
      }
    }
    records.push({ calls: proof.records.length, steps, hash: digest(direct) });
  }
  const [first, ...metered] = records;
  if (metered.length) {
    invariant.equal(metered[0].steps, worlds.length);
    invariant.equal(metered.at(-1).hash, first.hash);
  }
  return {
    id,
    worlds: worlds.length,
    calls: first.calls,
    hash: digest(records),
    budgets: metered.length,
    runs: metered.length * worlds.length,
    stops: metered.reduce((s, v) => s + v.steps, 0),
    min: metered.findIndex((x) => x.steps < worlds.length),
    max: metered.findIndex((x) => x.steps === 0),
  };
}
function large() {
  const n = 72,
    run = evaluate(chain(n)),
    proof = discover(n, run);
  const q = check(n, run, proof);
  invariant.equal(proof.records.length, n + 1);
  const observations = proof.records.reduce((s, x) => s + x.events.length, 0);
  const odd = (n) => n.result.returned >= 0 && n.result.returned % 2 === 1;
  const result = q.edit(
    [],
    sequence(n).map(() => 1),
    odd
  );
  invariant.deepEqual(result, {
    cost: 1,
    sets: sequence(n)
      .filter((i) => i % 2)
      .map((i) => [i])
      .sort(),
  });
  invariant.deepEqual(q.decide([], odd), { possible: true, guaranteed: false });
  invariant.deepEqual(
    q.decide(
      [
        [0, false],
        [1, true],
      ],
      odd
    ),
    { possible: true, guaranteed: true }
  );
  for (let i = 0; i < n; i++) {
    invariant.equal(q.at(sequence(n).slice(i)).result.returned, i);
  }
  invariant.equal(q.at([]).result.returned, -1);
  return {
    worlds: (1n << BigInt(n)).toString(),
    calls: proof.records.length,
    observations,
    ties: result.sets.length,
    hash: digest(proof),
  };
}

// A live proposal includes its fresh database identity. In this separate
// lab process only, supply the same simulated public UUID input to each
// compared run and check that it was consumed exactly once. A different
// supplied input must change the result. No plan leaves the test process.
function matched(source, digit) {
  const api = globalThis.crypto;
  const descriptor = Object.getOwnPropertyDescriptor(api, "randomUUID");
  let calls = 0;
  try {
    Object.defineProperty(api, "randomUUID", {
      configurable: true,
      value: () => {
        calls++;
        return `00000000-0000-4000-8000-00000000000${digit}`;
      },
    });
    const data = exercise(source, [undefined], () => calls);
    invariant.equal(calls, data.worlds + 2 * data.calls);
    return { ...data, identities: calls };
  } finally {
    if (descriptor) {
      Object.defineProperty(api, "randomUUID", descriptor);
    } else {
      invariant.ok(Reflect.deleteProperty(api, "randomUUID"));
    }
  }
}
if (import.meta.main) {
  const small = programs().map((p) =>
    exercise(p, [undefined, ...sequence(46)])
  );
  const plans = exercise(interaction()[0], [undefined]);
  const raw = rawInteraction()[0];
  const identity = matched(raw, 1);
  const changed = matched(raw, 2);
  invariant.notEqual(identity.hash, changed.hash);
  const counts = (k) => small.reduce((s, row) => s + row[k], 0);
  console.log(
    JSON.stringify({
      small,
      plans,
      identity,
      different: changed.hash,
      runs: counts("runs"),
      stops: counts("stops"),
      large: large(),
    })
  );
}
