import invariant from "node:assert/strict";
import { identify } from "./identify.mjs";
import { matrix, sha, switches } from "./worlds.mjs";

const size = (n) => n.toString(2).replaceAll("0", "").length;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const labels = (rows) => rows.map((row) => JSON.stringify(row));
function aliases(rows) {
  const seen = new Map();
  for (const [i, k] of labels(rows).entries()) {
    if (!seen.has(k)) {
      seen.set(k, []);
    }
    seen.get(k).push(i);
  }
  return [...seen.values()];
}

// A disclosure states the reference value of one source choice. Determine
// every inclusion-minimal set fixing *all* public answers at that reference.
// Derive one test clause per incompatible world, then independently enumerate
// the worlds still compatible with each candidate declaration.
export function declarations(signatures, axes) {
  const n = 2 ** axes;
  invariant.equal(signatures.length, n);
  const bits = range(axes).map((i) => 2 ** i),
    worlds = range(n);
  const bad = worlds.filter((w) => signatures[w] !== signatures[0]);
  const critical = bad.filter(
    (w) => !bad.some((v) => w !== v && (v & w) === v)
  );
  const all = worlds.filter((s) => {
    const clauses = critical.every((w) => (w & s) !== 0);
    const outcomes = new Set(
      worlds.filter((w) => (w & s) === 0).map((w) => signatures[w])
    );
    invariant.equal(clauses, outcomes.size === 1);
    return clauses;
  });
  const minimal = all.filter((s) => !all.some((t) => s !== t && (s & t) === t));
  const needed = Math.min(...minimal.map(size));
  const singles = bits.filter((b) => signatures[b] !== signatures[0]);
  const visible = bits.filter((b) =>
    worlds.some((w) => signatures[w] !== signatures[w ^ b])
  );
  return { singles, visible, critical, minimal, needed };
}
function screen(rows) {
  const classes = aliases(rows);
  const plan = identify(rows);
  const after = rows.map((row) => plan.tests.map((i) => row[i]));
  const groups = aliases(after);
  const hidden = groups.find((g) =>
    g.some((i) => JSON.stringify(rows[i]) !== JSON.stringify(rows[g[0]]))
  );
  const pair = hidden
    ? [
        hidden[0],
        hidden.find(
          (i) => JSON.stringify(rows[i]) !== JSON.stringify(rows[hidden[0]])
        ),
      ]
    : null;
  const decl = declarations(labels(rows), Math.log2(rows.length));
  return {
    classes: classes.length,
    reference: classes[0],
    plan,
    decl,
    selectedClasses: groups.length,
    pair,
  };
}
const inputHead = ({ program }) => program.at(-1)[0];
const asTerm = ({ program }) => program.at(-1)[1]?.[1] === "?v";
function verdict(reply) {
  if (typeof reply?.proved === "boolean") {
    return reply.proved;
  }
  return reply;
}
export function assess({ inputs, data, replies, programs }) {
  invariant.equal(data.length, 512);
  invariant.equal(data[0].length, inputs.length);
  const ids = range(inputs.length);
  const earlier = ids.filter((i) => !inputs[i].id);
  const held = ids.filter((i) => inputs[i].id);
  const plain = earlier.filter(
    (i) => inputHead(inputs[i]) === "query" && !asTerm(inputs[i])
  );
  const queried = earlier.filter((i) => inputHead(inputs[i]) === "query");
  const proof = earlier.filter((i) => inputHead(inputs[i]) === "proof/prove");
  const restrict = (columns) => data.map((row) => columns.map((i) => row[i]));
  const grouped = range(64).map((i) => (i >> 1) * 16 + (i & 1 ? 15 : 0));
  const sets = {
    plain: restrict(plain),
    query: restrict(queried),
    proof: restrict(proof),
    verdict: restrict(proof).map((row) => row.map((v) => verdict(replies[v]))),
    original: restrict(earlier),
    held: restrict(held),
    joint: data,
    linked: grouped.map((i) => data[i]),
  };
  const profiles = Object.fromEntries(
    Object.entries(sets).map(([key, rows]) => [key, screen(rows)])
  );
  const { original, linked, joint, plain: p, verdict: v, proof: f } = profiles;
  const classes = aliases(data);
  const hidden = classes.filter((g) => g.length > 1);
  const deltas = hidden.map(([a, b]) => a ^ b);
  const idsFor = (a, b, columns = ids) =>
    columns.filter((i) => data[a][i] !== data[b][i]);
  const example = (a, b, i) => ({
    a,
    b,
    i,
    call: inputs[i],
    first: replies[data[a][i]],
    second: replies[data[b][i]],
  });
  const none = original.reference.find((i) => !joint.reference.includes(i));
  const difference =
    none === undefined ? null : example(0, none, idsFor(0, none, held)[0]);
  const weak = v.reference.find((i) => !f.reference.includes(i));
  const reason =
    weak === undefined ? null : example(0, weak, idsFor(0, weak, proof)[0]);
  const tests = joint.plan.tests.map((i, k) =>
    example(0, joint.plan.omitted[k], i)
  );
  const signatures = labels(data);
  const visibility = switches.map((name, j) => {
    const bit = 1 << j;
    const masked = range(data.length).filter(
      (w) => w < (w ^ bit) && signatures[w] === signatures[w ^ bit]
    );
    return {
      name,
      bit,
      changes: idsFor(0, bit).length,
      masked: masked.length,
      first: masked[0] ?? null,
    };
  });
  // Every operation, not just the single-bit matches, was checked in
  // both source constructions before evaluation.
  const restricted = grouped.map((i) => signatures[i]);
  invariant.deepEqual(
    aliases(grouped.map((i) => data[i])),
    aliases(restricted)
  );
  const metrics = {
    inputs:
      inputs.length === 381 &&
      new Set(inputs.map((i) => JSON.stringify(i))).size === 352 &&
      data.every((row) => row.length === 381),
    queries: p.reference.length > 1,
    hidden: original.decl.visible.length < 9,
    single: original.decl.singles.length === original.decl.visible.length,
    masked: deltas.length > 0,
    restricted: linked.decl.needed < joint.decl.needed,
    equal:
      grouped.length === 64 &&
      signatures.length === 512 &&
      new Set(signatures).size === joint.classes,
    plans: Object.values(profiles).every(
      (x) => x.plan.depth === x.plan.oracle.tests.length
    ),
    pairs: joint.selectedClasses < joint.classes,
    reason: reason !== null,
    held: difference !== null,
    whole: false,
  };
  return {
    metrics,
    profiles,
    visibility,
    classes: {
      repeated: hidden.length,
      example: hidden[0],
      deltas: [...new Set(deltas)],
    },
    tests,
    reason,
    difference,
    programs,
    inputDigest: sha(inputs),
    dataDigest: sha({ data, replies }),
    total: inputs.length * data.length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(assess(await matrix())));
}
