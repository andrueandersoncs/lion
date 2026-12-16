import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { ground } from "./ground.mjs";
import { answer, interpret, replay } from "./language.mjs";
import { native, programs } from "./native.mjs";
import { optimal, scalar } from "./oracle.mjs";

function checkPort(rows) {
  const differences = [];
  let n = 0;
  const digest = createHash("sha256");
  for (const { program, expected } of programs(rows)) {
    const actual = ground(program);
    if (!same(actual, expected)) {
      differences.push({ program, expected, actual });
    }
    digest.update(JSON.stringify([program, expected, actual]));
    n++;
  }
  invariant.equal(n, 6144);
  return { n, differences, digest: digest.digest("hex") };
}
export function trials() {
  const { rows, counts, issues, examples, queries } = native();
  invariant.deepEqual(issues, []);
  const programs = new Map();
  const differences = [],
    incorrect = [],
    editDiff = [];
  let tests = 0,
    impossible = 0,
    tied = 0,
    noOp = 0,
    failUniform = 0,
    maxBytes = 0,
    bytes = 0,
    rounds = 0,
    peak = 0;
  const digest = createHash("sha256");
  for (const { program, world, signs, excluded } of rows) {
    if (!programs.has(program)) {
      const instance = interpret(program);
      programs.set(program, instance);
      const size = Buffer.byteLength(JSON.stringify(instance.evidence));
      bytes += size;
      maxBytes = Math.max(maxBytes, size);
      rounds += instance.evidence.trace.length;
      peak = Math.max(peak, instance.evidence.trace.length);
    }
    const x = programs.get(program);
    const actual = signs.map((_, i) => x.truth(world, i));
    const expected = scalar(program, world);
    if (!same(expected, actual)) {
      incorrect.push({ program, world, expected, actual });
    }
    if (
      !(
        same(signs, actual) &&
        same(
          excluded,
          actual.map((v) => v !== 0)
        )
      )
    ) {
      differences.push({ program, world, signs, excluded, actual });
    }
    invariant.deepEqual(
      actual,
      signs.map((_, i) => x.why(world, i).sign)
    );
    digest.update(
      JSON.stringify([program, world, actual, expected, signs, excluded])
    );
  }
  invariant.equal(programs.size, 256);
  const port = checkPort(rows);
  for (const [p, x] of programs) {
    for (let family = 1; family < 16; family++) {
      const worlds = [0, 1, 2, 3].filter((i) => family & (1 << i));
      for (const atom of [0, 1]) {
        for (const sign of [1, -1]) {
          const actual = x.changes(worlds, atom, sign),
            expected = optimal(p, worlds, atom, sign);
          if (!same(actual, expected)) {
            editDiff.push({ p, worlds, atom, sign, actual, expected });
          }
          tests++;
          impossible += Number(!actual.length);
          tied += Number(actual.length > 1);
          noOp += Number(actual[0] === 0);
          if (
            !actual.length &&
            worlds.every((w) => x.changes([w], atom, sign).length)
          ) {
            failUniform++;
          }
          digest.update(JSON.stringify([family, atom, sign, expected, actual]));
        }
      }
    }
  }
  invariant.equal(tests, 15_360);
  return {
    queries,
    port,
    counts,
    worlds: rows.length,
    examples,
    differences,
    incorrect,
    editDiff,
    tests,
    impossible,
    tied,
    noOp,
    failUniform,
    maxBytes,
    bytes,
    rounds,
    peak,
    digest: digest.digest("hex"),
  };
}

export function contrasts({
  firstSupport,
  alternative,
  order,
  reversed,
  supportedLoop,
  negativeLoop,
  positiveLoop,
}) {
  const view = ({ program, world, i }) => {
    const result = answer(program, { worlds: [world], atom: i, sign: -1 });
    return { why: result.reasons[0], edits: result.edits };
  };
  const first = view(firstSupport),
    second = view(alternative);
  invariant.deepEqual(first.why, second.why);
  invariant.deepEqual(firstSupport.why, alternative.why);
  invariant.deepEqual(first.edits, [1]);
  invariant.deepEqual(second.edits, [3]);
  invariant.equal(firstSupport.sensitivity.minCutSize, 1);
  invariant.equal(alternative.sensitivity.minCutSize, 2);
  const proofs = [order, reversed].map((x) => {
    const { why, edits } = view(x);
    const leaf = x.program.rules[why.rule][1];
    invariant.deepEqual(x.why.because, [{ fact: ["r", leaf], given: true }]);
    invariant.deepEqual(edits, [3]);
    return leaf;
  });
  invariant.deepEqual(proofs, [0, 1]);
  const signs = [positiveLoop, negativeLoop, supportedLoop].map(
    (s) => view(s).why.sign
  );
  invariant.deepEqual(signs, [-1, 0, 1]);
  const loss = view(supportedLoop).edits;
  invariant.deepEqual(loss, []);
  invariant.equal(supportedLoop.sensitivity.minCutSize, 1);
  return {
    first,
    second,
    proofs,
    signs,
    loss,
    lossOfProof: supportedLoop.sensitivity.minCutSize,
  };
}

export function controls() {
  const p = {
    atoms: 3,
    inputs: [0, 1],
    rules: [
      [2, 0],
      [2, 1],
    ],
  };
  const q = { worlds: [0], atom: 2, sign: 1 };
  const r = answer(p, q);
  invariant.deepEqual(r.edits, [1, 2]);
  const accept = (program, request, cert) =>
    replay(program, request, JSON.parse(JSON.stringify(cert)));
  invariant.ok(accept(p, q, r));
  const bad = [];
  function reject(key, program, request, cert) {
    invariant.equal(accept(program, request, cert), false, key);
    bad.push(key);
  }
  for (const [name, mutate] of Object.entries({
    missing: (x) => x.evidence.trace.pop(),
    swapped: (x) => x.evidence.trace[0][0][0].reverse(),
    omitted: (x) => x.evidence.trace[0][1][0].pop(),
    contradict: (x) => (x.evidence.lower[2] = "f"),
    extra: (x) => x.evidence.trace.push(x.evidence.trace[0]),
    tied: (x) => x.edits.pop(),
    order: (x) => x.edits.reverse(),
    nonminimal: (x) => x.edits.push(3),
    blocker: (x) => x.reasons[0].blocked.pop(),
    stale: (x) => x.evidence.basis.rules.reverse(),
    intent: (x) => (x.request.sign = -1),
    fake: (x) => (x.pending = true),
  })) {
    const x = structuredClone(r);
    mutate(x);
    reject(name, p, q, x);
  }
  reject("changed sign", p, { ...q, sign: -1 }, r);
  reject("changed worlds", p, { ...q, worlds: [1] }, r);
  reject("empty", p, { ...q, worlds: [] }, r);
  reject("changed basis", { ...p, rules: p.rules.toReversed() }, q, r);
  const both = { ...q, worlds: [3] };
  const elsewhere = answer({ ...p, rules: p.rules.toReversed() }, both);
  elsewhere.evidence.basis = p;
  reject("disguised", p, both, elsewhere);
  const wrong = answer(p, both);
  wrong.reasons[0].rule = 1;
  reject("also true", p, both, wrong);
  const cyclic = { atoms: 1, inputs: [], rules: [[0, 0]] };
  const ask = { ...q, atom: 0 };
  const circular = answer(cyclic, ask);
  circular.evidence.lower = circular.evidence.upper = ["1"];
  circular.edits = [0];
  circular.reasons = [{ sign: 1, rank: 1, rule: 0 }];
  reject("unfounded", cyclic, ask, circular);
  for (const inputs of [[-1], [3], [false], ["0"]]) {
    invariant.throws(() => interpret({ ...p, inputs }));
  }
  for (const rules of [
    [[0, -4]],
    [[0, -4_294_967_296]],
    [[0, 3]],
    [[0, null]],
    [[0, 1.1]],
    [[0, "0"]],
  ]) {
    invariant.throws(() => interpret({ ...p, rules }));
  }
  return { bad, original: r };
}
if (import.meta.main) {
  const info = trials();
  console.log(
    JSON.stringify({
      info,
      observed: contrasts(info.examples),
      checks: controls(),
    })
  );
}
