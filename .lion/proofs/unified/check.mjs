// UNIFY.C. A first command relates start, public response and hidden
// successor. A second command either returns successfully or is blocked.
import { deepStrictEqual as equal } from "node:assert/strict";

const bits = [0, 1];
const policies = bits.flatMap((a) => bits.map((b) => [a, b]));

// A successful return is true. An array is a command with the possible
// continuations as children. In particular [] denotes a blocked command.
const may = (node) => node === true || node.some(may);
const must = (node) => node === true || (node.length > 0 && node.every(must));

function tree(first, enabled, choose, start) {
  return first
    .filter(([w]) => w === start)
    .map(([, o, v]) => (enabled(v, choose(o, v)) ? [true] : []));
}

function probes() {
  const reveal = bits.map((w) => [w, w, w]);
  const noise = bits.flatMap((w) => bits.map((o) => [w, o, w]));
  // null is an additional, permanently blocked successor for this probe.
  const branch = bits.flatMap((w) => [w, 1 - w, null].map((v) => [w, w, v]));
  const probesFor = (choices, test) =>
    [reveal, noise, branch].map((first) =>
      choices.some((choose) =>
        bits.every((w) => test(tree(first, (v, a) => v === a, choose, w)))
      )
    );
  const visible = policies.map((f) => (o) => f[o]);
  return {
    fixed: probesFor(
      bits.map((a) => () => a),
      must
    ),
    report: probesFor(visible, must),
    hidden: probesFor(
      policies.flatMap((f) =>
        bits.map((other) => (_, v) => (v === null ? other : f[v]))
      ),
      must
    ),
    possible: probesFor(visible, may),
  };
}

// Independent forward enumeration from the masks. Each selected first
// transition contributes a leaf. A start with no transition contributes
// a blocked leaf of its own. Successful leaves keep the initial state.
function leaves(steps, actions, f) {
  const success = [];
  const blocked = [];
  for (const w of bits) {
    const row = (steps >> (4 * w)) & 15;
    if (!row) {
      blocked.push(w);
    }
    for (let i = 0; i < 4; i++) {
      if ((row & (1 << i)) === 0) {
        continue;
      }
      const available = (actions >> (2 * (i % 2))) & 3;
      const command = f[Math.floor(i / 2)];
      (available & (1 << command) ? success : blocked).push(w);
    }
  }
  return { success, blocked };
}

function sweep() {
  let binaryPolicies = 0;
  let mayErrors = 0;
  let mustErrors = 0;
  const counts = { guaranteed: 0, mixed: 0, missingSuccess: 0 };
  const triples = bits.flatMap((w) =>
    bits.flatMap((o) => bits.map((v) => [w, o, v]))
  );
  for (let steps = 0; steps < 2 ** triples.length; steps++) {
    const first = triples.filter((_, i) => steps & (1 << i));
    for (let actions = 0; actions < 2 ** 4; actions++) {
      const enabled = (v, a) => actions & (1 << (2 * v + a));
      for (const f of policies) {
        binaryPolicies++;
        const trees = bits.map((w) => tree(first, enabled, (o) => f[o], w));
        const { success, blocked } = leaves(steps, actions, f);
        const possible = new Set(success).size === bits.length;
        const guaranteed = blocked.length === 0;
        mayErrors += Number(trees.every(may) !== possible);
        mustErrors += Number(trees.every(must) !== guaranteed);
        // Check per start too, even when the other start is already fatal.
        for (const w of bits) {
          equal(may(trees[w]), success.includes(w));
          equal(must(trees[w]), !blocked.includes(w));
        }
        if (guaranteed) {
          counts.guaranteed++;
        } else if (possible) {
          counts.mixed++;
        } else {
          counts.missingSuccess++;
        }
      }
    }
  }
  equal(binaryPolicies, 2 ** 8 * 2 ** 4 * 4);
  equal(
    counts.guaranteed + counts.mixed + counts.missingSuccess,
    binaryPolicies
  );
  return {
    results: {
      binaryPolicies,
      mayErrors,
      mustErrors,
      mixedExists: counts.mixed > 0,
    },
    counts,
  };
}

export function check() {
  const table = probes();
  const answers = Object.fromEntries(
    Object.entries(table).map(([name, row]) => [name, row.map(Number).join("")])
  );
  const signatures = new Set(Object.values(answers)).size;
  const { results, counts } = sweep();
  return { results: { signatures, ...answers, ...results }, counts, table };
}
