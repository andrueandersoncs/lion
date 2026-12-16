// Measure and execute the same sources. Slices leave the original studies intact.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { accepts } from "../forest/check.mjs";
import { forest, replay } from "../forest/language.mjs";
import { enumerate } from "../forest/oracle.mjs";
import slack from "../forest/slack.json";
import { typescript } from "../match/census.mjs";
import { answer as signed } from "../signed/language.mjs";
import { optimal, scalar } from "../signed/oracle.mjs";
import { valid } from "../strategy/check.mjs";
import { games } from "../strategy/oracle.mjs";
import { instantiate } from "./observe.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
function part(text, start, stop) {
  const i = start ? text.indexOf(start) : 0;
  const j = stop ? text.indexOf(stop, i + 1) : text.length;
  invariant.ok(i >= 0 && j > i, `${start} … ${stop}`);
  return text.slice(i, j);
}
const files = (...paths) => Object.fromEntries(paths.map((p) => [p, read(p)]));
const core = files("form.mjs", "rank.mjs", "check.mjs");
const shared = files(
  "../strategy/game.mjs",
  "../strategy/check.mjs",
  "../forest/check.mjs"
);
const old = part(read("../signed/language.mjs"), "", "if (import.meta.main)");
const original = read("../forest/language.mjs");
const view = read("observe.mjs");
const imports =
  'import {solve} from "./rank.mjs"; import {check} from "./check.mjs";\n';
const splice = (source, start, end, replacement) =>
  source.replace(part(source, start, end), replacement);

// Retain signed replay, trace and both closures. Only the game needs a
// rank, with zero input columns and no negative rules. Omit explanation
// selection on both sides. The original executable is measured as well.
const prior = splice(
  old,
  "      function why",
  "      function changes",
  `
      function why(world, atom) {
        const sign = truth(world, atom);
        const layer = a.layers.findIndex(row =>
          row.some((bits, r) => rules[r][0] === atom && has(bits, world)));
        return { sign, rank: layer + 1 };
      }
`
)
  .replace("value.why(w, atom)", "value.truth(w, atom)")
  .replaceAll("reasons", "signs");

const helper = part(old, "", "const lane");
const preamble = part(old, "  const { atoms: n", "  const every");
const validateRequest =
  part(old, "  const { worlds, atom, sign }", "  const edits") +
  part(
    old,
    "        requireInput(\n          Array.isArray(worlds)",
    "        const target"
  );
const projections =
  part(view, "export function price", "// These indices") +
  part(view, "export function instantiate", "export function answer");
// Charge the world loop, validation, all local checks and external bindings.
const ranked = `${helper}${imports}${projections}
export function answer(basis, request, offered) {
${preamble}${validateRequest}
  const programs = Array.from({length:count}, (_,i) => instantiate(basis,i));
  const tables = offered === undefined ? programs.map(solve) : offered;
  requireInput(Array.isArray(tables) && tables.length === count &&
    programs.every((p,i) => check(p, tables[i])));
  const signs = worlds.map(w => {
    const [p,q] = tables[w][atom];
    return p <= n ? 1 : q <= n ? -1 : 0;
  });
  const edits = changes(tables,worlds,sign === 1 ? atom : -1-atom);
  return {evidence:{basis: structuredClone(basis), tables}, request:structuredClone(request), signs, edits};
}
export function replay(basis, request, claim) {
  try {
    const tables = claim.evidence.tables;
    return Array.isArray(tables) && equal(answer(basis, request, tables), claim);
  } catch {
    return false;
  }
}
`;

// From 'const admits' onward including bounded expansion, mixed radix
// decoding, public certificate and traces, both use the original program.
const front = part(
  original,
  "import { validate }",
  "  const rules = atoms.flatMap"
);
const back = part(original, "  const admits").replace(
  "function replay(",
  "function outcomes("
);
const before = part(
  original,
  "  const rules = atoms.flatMap",
  "  const admits"
);
const after = `
  const program = atoms.map(({rules}) => rules.map(([,ps]) => ps.map(([,j]) => j)));
  const evidence = solve(program);
  requireInput(check(program, evidence));
  const ranks = evidence.map(([p]) => p <= atoms.length ? p-1 : null);
`;
const priorGame = front + before + back;
const nextGame =
  front + after + back.replace("evidence: value.evidence", "evidence");

// Secondary comparison at a single clause boundary. No world columns, game
// translation or selector. Signed verdicts match. Only the wholly positive
// fragment has the same proof height in both semantics.
const shape = "const positive = program.flat(2).every(x => x >= 0);";
const previousClauses = `import { valid as wellFormed } from "./form.mjs";
${part(prior, "", "export function interpret")}
function evaluate(program) {
  requireInput(wellFormed(program));
  const n = program.length, count = 1, every = 1n;
  const valid = i => index(i,n);
  const rules = program.flatMap((choices,i) => choices.map(body => [i,...body]));
  const base = new Array(n).fill(0n);
${part(prior, "  function closure", "      function changes").replace("structuredClone(basis)", "structuredClone(program)")}
      ${shape}
      return {evidence, result:program.map((_,i) => {
        const {sign,rank} = why(0,i);
        return [sign, positive && sign === 1 ? rank : null];
      })};
${part(prior, "    }\n    lo = a.result", "export function answer")}
export {evaluate};
export function verify(program, evidence) {
  try {return equal(evaluate(program).evidence,evidence);} catch {return false;}
}
`;
const nextClauses = `${imports}
export function evaluate(program) {
  const evidence = solve(program), n = program.length;
  ${shape}
  return {evidence, result:evidence.map(([p,q]) =>
    [p <= n ? 1 : q <= n ? -1 : 0, positive && p <= n ? p : null])};
}
export {check as verify};
`;

function load(source) {
  const text = source.replaceAll(
    /from "(\.[^"]*)"/g,
    (_, p) => `from "${new URL(p, import.meta.url).href}"`
  );
  return import(
    `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`
  );
}
export const [earlier, current, left, right] = await Promise.all(
  [prior + priorGame, ranked + nextGame, previousClauses, nextClauses].map(load)
);

function size(sources) {
  const { raw, total } = typescript(sources);
  return { nodes: raw.nodes, sites: total, bytes: raw.bytes };
}
const single = (source) => size({ "unit.mjs": source });
function compare(a, b) {
  const previous = size(a),
    next = size(b);
  return {
    previous,
    next,
    smaller: next.sites < previous.sites && next.nodes < previous.nodes,
  };
}

const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
export function indexed(game, indices) {
  const a = earlier.forest(game),
    b = current.forest(game),
    ref = forest(game);
  for (const [api, family] of [
    [earlier, a],
    [current, b],
  ]) {
    invariant.ok(valid(game, family.certificate));
    for (const key of ["certificate", "depth", "count", "nodes"]) {
      invariant.deepEqual(family[key], ref[key]);
    }
    invariant.throws(() => family.at(family.count), RangeError);
    for (const i of indices) {
      const tree = family.at(i);
      invariant.deepEqual(tree, ref.at(i));
      invariant.deepEqual(api.outcomes(game, tree), replay(game, tree));
      invariant.ok(accepts(game, family.certificate, tree));
      invariant.ok(
        !accepts(game, family.certificate, [game.commands.length, tree[1]])
      );
    }
  }
  return {
    depth: b.depth,
    count: String(b.count),
    nodes: b.nodes,
    indices: indices.map(String),
    evidence: [bytes(a.evidence), bytes(b.evidence)],
    certificate: bytes(b.certificate),
  };
}

export function query(basis, request) {
  const expected = signed(basis, request);
  const results = [];
  for (const api of [earlier, current]) {
    const row = api.answer(basis, request);
    invariant.deepEqual(
      row.signs,
      expected.reasons.map((x) => x.sign)
    );
    invariant.deepEqual(row.edits, expected.edits);
    invariant.ok(api.replay(basis, request, JSON.parse(JSON.stringify(row))));
    invariant.ok(!api.replay(basis, request, { ...row, signs: [] }));
    invariant.ok(
      !api.replay(basis, request, { ...row, edits: [...row.edits, -1] })
    );
    invariant.ok(!api.replay(basis, request, { ...row, evidence: {} }));
    invariant.ok(!api.replay(basis, { ...request, sign: -request.sign }, row));
    results.push(bytes(row.evidence));
  }
  return {
    signs: expected.reasons.map((x) => x.sign),
    edits: expected.edits,
    evidence: results,
  };
}

export function prices() {
  const matched = compare(
    { ...shared, "previous.mjs": prior + priorGame },
    { ...shared, ...core, "next.mjs": ranked + nextGame }
  );
  const clauses = compare(
    { ...files("form.mjs"), "positive.mjs": previousClauses },
    { ...core, "positive.mjs": nextClauses }
  );
  const parts = {
    modules: Object.fromEntries(
      Object.entries({ ...shared, ...core }).map(([name, text]) => [
        name,
        single(text),
      ])
    ),
    strategyAndTreeChecks: size(shared),
    rankCore: size(core),
    previousSigned: single(prior),
    nextSigned: single(ranked),
    previousIndexed: single(priorGame),
    nextIndexed: single(nextGame),
    previousFull: size({
      ...shared,
      ...files("../signed/language.mjs", "../forest/language.mjs"),
    }),
    unmatched: { rankView: single(view), direct: single(read("games.mjs")) },
  };
  const common = parts.strategyAndTreeChecks;
  const oldParts = [common, parts.previousSigned, parts.previousIndexed];
  const newParts = [
    common,
    parts.rankCore,
    parts.nextSigned,
    parts.nextIndexed,
  ];
  for (const [items, total] of [
    [oldParts, matched.previous],
    [newParts, matched.next],
  ]) {
    for (const key of ["nodes", "sites", "bytes"]) {
      // Two projected sections share a source file and its end token.
      const sum = items.reduce((n, c) => n + c[key], 0);
      invariant.equal(total[key], sum - (key === "nodes" ? 2 : 0));
    }
  }
  const depth = 8;
  const huge = {
    states: depth + 1,
    initial: [0],
    answers: [[depth], [depth]],
    commands: [
      Array.from({ length: depth }, (_, i) => [
        [i, 1, i + 1],
        [i, 0, i + 1],
      ]).flat(),
    ],
  };
  const n = 1n << 256n;
  const deep = indexed(huge, [0n, 1n, n / 2n, n - 1n]);
  invariant.equal(deep.count, String(n));
  const delays = indexed(slack, [0n, 1n]);
  const none = indexed(
    { states: 1, initial: [0], answers: [], commands: [[[0, 0, 0]]] },
    []
  );
  const signedCases = [1, 2, 4, 8, 10, 12].map((k) => {
    const inputs = Array.from({ length: k }, (_, i) => i);
    return {
      inputs: k,
      ...query(
        { atoms: k + 1, inputs, rules: inputs.map((i) => [k, i]) },
        { atom: k, sign: -1, worlds: [0, 1] }
      ),
    };
  });
  const loops = [
    [[[0]]],
    [[[-1]]],
    [[[1, -1]], [[]]],
    [[[1, 2]], [[]], [[]]],
  ].map((p) => {
    const a = left.evaluate(p),
      b = right.evaluate(p);
    invariant.deepEqual(a.result, b.result);
    invariant.ok(left.verify(p, a.evidence) && right.verify(p, b.evidence));
    return {
      program: p,
      result: a.result,
      evidence: [bytes(a.evidence), bytes(b.evidence)],
    };
  });
  return {
    smaller: matched.smaller,
    matched,
    clauses,
    parts,
    deep,
    delays,
    none,
    signedCases,
    loops,
  };
}
// Replay the measured code directly, separately from the count and cost
// examples. Independent history expansion includes all delayed branches.
export function crosscheck() {
  const clauses = [0, 1].flatMap((i) => [0, 1, -1, -2].map((j) => [i, j]));
  const ids = [0, 1, 2, 3];
  let programs = 0,
    edits = 0;
  for (let subset = 0; subset < 256; subset++) {
    const basis = {
      atoms: 2,
      inputs: [0, 1],
      rules: clauses.filter((_, i) => subset & (1 << i)),
    };
    const signs = ids.map((w) => scalar(basis, w));
    for (const w of ids) {
      const p = instantiate(basis, w);
      const a = left.evaluate(p),
        b = right.evaluate(p);
      invariant.ok(left.verify(p, a.evidence) && right.verify(p, b.evidence));
      invariant.deepEqual(a.result, b.result);
      invariant.deepEqual(
        a.result.map(([s]) => s),
        signs[w]
      );
      programs++;
    }
    for (let mask = 1; mask < 16; mask++) {
      const worlds = ids.filter((w) => mask & (1 << w));
      for (const atom of [0, 1]) {
        for (const sign of [1, -1]) {
          const row = query(basis, { worlds, atom, sign });
          invariant.deepEqual(
            row.signs,
            worlds.map((w) => signs[w][atom])
          );
          invariant.deepEqual(row.edits, optimal(basis, worlds, atom, sign));
          edits++;
        }
      }
    }
  }
  const sum = createHash("sha256");
  let tested = 0,
    trees = 0;
  for (const game of games()) {
    const expected = enumerate(game);
    for (const api of [earlier, current]) {
      const answer = api.forest(game);
      invariant.equal(answer.depth, expected.depth);
      invariant.equal(answer.count, BigInt(expected.trees.length));
      invariant.ok(valid(game, answer.certificate));
      for (const [i, t] of expected.trees.entries()) {
        invariant.deepEqual(answer.at(BigInt(i)), t);
        invariant.ok(accepts(game, answer.certificate, t));
      }
    }
    sum.update(JSON.stringify([game, expected]));
    tested++;
    trees += expected.trees.length;
  }
  return { programs, edits, tested, trees, digest: sum.digest("hex") };
}

if (import.meta.main) {
  console.log(
    JSON.stringify(process.argv[2] === "--crosscheck" ? crosscheck() : prices())
  );
}
