import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { old, prepare, run, src } from "../../observations/cases.mjs";
import {
  grantClaim,
  verifyGrant,
  verifyLog,
} from "../greenfield/certificates.mjs";
import { controls, read } from "../greenfield/grant.mjs";
import { run as finite } from "../greenfield/language.mjs";
import { prepareMuseum } from "../greenfield/museum.mjs";

// Each bit changes input data. The programs, comparison and evidence policies
// stay fixed. Bit zero is the first label, including in the CLI output.
async function inputs() {
  const edges = [
    src.engineering.shortcut,
    { from: "rel_24", to: "pr_418", rel: "feedback", tone: "warn" },
    { from: "mig_job", to: "billing_svc", rel: "feeds", tone: "ok" },
  ];
  const grant = await read("grant.input.json");
  const museum = await read("museum.input.json");
  const removable = [
    [0, 0],
    [1, 0],
    [2, 3],
    [3, 3],
  ];
  const sources = ["n0", "n1", "n2"];
  return {
    engineering: [
      edges.map((e) => `add ${e.from} to ${e.to}`),
      (on) => [...src.engineering.fixture, ...edges.filter((_, i) => on[i])],
    ],
    ontology: [
      [
        "split sh3",
        "show all regions",
        "add one unit to sh3",
        "add one unit to sh4",
      ],
      ([split, all, north, europe]) => {
        const region = all ? "all" : "eu";
        const before = { ...src.ontology.fixture, region };
        const after = split
          ? src.ontology.split(before)
          : structuredClone(before);
        for (const row of after.shipments) {
          if ((north && row.id === "sh3") || (europe && row.id === "sh4")) {
            row.units++;
          }
        }
        return [before, after];
      },
    ],
    bisim: [
      sources.map((id) => `redirect ${id}.left to c0`),
      (on) => {
        const g = structuredClone(src.bisim.fixture);
        for (const edge of g.edges) {
          if (edge[1] === "left" && on[sources.indexOf(edge[0])]) {
            edge[2] = "c0";
          }
        }
        return g;
      },
    ],
    consensus: [
      ["enable crash skip", "add one to depth", "add two to depth"],
      ([fault, low, high]) => ({
        depth: 1 + Number(low) + 2 * Number(high),
        fault,
      }),
    ],
    grant: [
      ["deny B", "B reports A", "duplicate second report", "silence A"],
      ([deny, wrong, twice, silent]) => {
        const x = structuredClone(grant);
        const [a, b] = x.worlds;
        b.allow = !deny;
        if (wrong) {
          b.reports[0] = "A";
        }
        if (twice) {
          b.reports.push(b.reports[0]);
        }
        if (silent) {
          a.reports = [];
        }
        return x;
      },
    ],
    museum: [
      removable.map(([i, j]) => `remove object ${i} to label ${j}`),
      (on) =>
        prepareMuseum({
          n: museum.n,
          pairs: museum.pairs.filter(
            (p) => !removable.some((q, i) => on[i] && same(p, q))
          ),
        }),
    ],
  };
}

function original(name, x) {
  // Keep restored values and the complete certificate or counterexample, even
  // when only the verdict and counts are common to all three interpreters.
  if (name === "engineering") {
    return src.engineering.current(x);
  }
  if (name === "consensus") {
    const observe = (key) => src.consensus.current({ ...x, observe: key });
    return { c: observe("c"), pairs: observe("pairs") };
  }
  return old(name, x);
}

const compare = (left, right) =>
  same(left, right)
    ? { verdict: "same", value: left }
    : { verdict: "different", left, right };
const screen = ({ budget, units, rows }) => ({ budget, units, rows });

function nativeLog({ valid, refines, result }) {
  invariant.equal(valid, refines);
  invariant.equal(result.refines, refines);
  if (valid) {
    return {
      verdict: "yes",
      states: result.checkedStates,
      transitions: result.checkedTransitions,
      stutters: result.stutteringSteps,
    };
  }
  const { action, abstractFrom, abstractTo } = result.counterexample;
  return { verdict: "no", action, from: abstractFrom, to: abstractTo };
}

function nativeFields(name, n) {
  const { before, after } = n;
  switch (name) {
    case "engineering": {
      invariant.deepEqual(before, n.restored);
      const impact = compare(before.blast, after.blast);
      const dependency = compare(before.direct, after.direct);
      const sufficient =
        impact.verdict === "same" && dependency.verdict === "different"
          ? "no"
          : "yes";
      return { impact, dependency, sufficient };
    }
    case "ontology":
      return {
        summary: compare(screen(before), screen(after)),
        detail: compare(before.detail, after.detail),
      };
    case "bisim":
      return {
        pairs: n.pairs,
        anyDepth: n.pairs.some(([a, b]) => a === "n0" && b === "n1")
          ? "same"
          : "different",
      };
    case "consensus":
      return { perEntry: nativeLog(n.c), perPair: nativeLog(n.pairs) };
    default:
      return n;
  }
}

// The old graph query returns the relation in sorted pair order. A negative
// refinement shares the violating transition, not a common trace format.
function prototypeFields(name, v) {
  switch (name) {
    case "engineering":
      return {
        impact: v.impact,
        dependency: v.dependency,
        sufficient: v.sufficient.verdict,
      };
    case "bisim":
      return {
        pairs: v.groups
          .flatMap((g) => g.flatMap((a) => g.map((b) => [a, b])))
          .sort(),
        anyDepth: v.anyDepth.verdict,
      };
    case "consensus": {
      const extract = (r) =>
        r.verdict === "no"
          ? {
              verdict: r.verdict,
              action: r.path.at(-1),
              from: r.from,
              to: r.to,
            }
          : r;
      return { perEntry: extract(v.perEntry), perPair: extract(v.perPair) };
    }
    default:
      return v;
  }
}

function check(name, basis, n, o, c) {
  if (name === "consensus") {
    const { witness: states, ...answers } = c;
    invariant.deepEqual(answers, o);
    for (const claim of ["perEntry", "perPair"]) {
      const cert = { basis, claim, result: c[claim], states };
      invariant.equal(
        verifyLog(basis, claim, cert),
        c[claim].verdict === "yes"
      );
    }
  } else {
    invariant.deepEqual(o, c);
  }
  if (name === "grant") {
    const cert = { basis, claim: grantClaim, leaves: c.leaves };
    invariant.equal(verifyGrant(basis, grantClaim, cert), c.must);
  }
  // As in GF.PORTS, field names matter and record insertion order is outside
  // the common observation. Keep each actual order in the full client outputs.
  const common = nativeFields(name, n);
  invariant.deepEqual(prototypeFields(name, o), common);
  invariant.deepEqual(prototypeFields(name, c), common);
  return common;
}

export async function ports() {
  const clients = {
    grant: await controls("grant", ["worlds"]),
    museum: await controls("museum", ["n", "pairs"]),
  };
  const cubes = [];
  for (const [name, [labels, make]] of Object.entries(await inputs())) {
    const cube = {
      name,
      labels,
      common: [],
      native: [],
      observation: [],
      candidate: [],
    };
    const client = clients[name];
    const seen = new Set();
    for (let mask = 0; mask < 2 ** labels.length; mask++) {
      const x = make(labels.map((_, i) => Boolean(mask & (1 << i))));
      const key = JSON.stringify(x);
      invariant(!seen.has(key), `duplicate ${name} input ${mask}`);
      seen.add(key);
      const data = client ? x : prepare(name, x);
      const n = client ? client.lion(x) : await original(name, x);
      const o = client ? client.observation(x) : run(name, data);
      const c = client ? client.candidate(x) : finite(name, data);
      invariant.equal(JSON.stringify(x), key);
      cube.common.push(check(name, x, n, o, c));
      cube.native.push(n);
      cube.observation.push(o);
      cube.candidate.push(c);
    }
    invariant.deepEqual(JSON.parse(JSON.stringify(cube)), cube);
    cubes.push(cube);
  }
  return cubes;
}

if (import.meta.main) {
  console.log(JSON.stringify(await ports()));
}
