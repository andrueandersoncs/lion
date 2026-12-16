// GF.MODE. No generator inputs or decisions are used by the reference.
import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
import { Effect } from "effect";
import ts from "typescript";
import { verifyFiniteStateCheckCertificate as production } from "../../../packages/core/src/logic/bmc.ts";
import { isNonNegativeInt } from "../../../packages/core/src/logic/query-options-kernel.ts";
import { valueKey } from "../../../packages/core/src/logic/terms.ts";

const named = (s, name) =>
  ts.isVariableStatement(s) &&
  s.declarationList.declarations[0].name.getText() === name;

export function extract(text) {
  const file = ts.createSourceFile(
    "bmc.ts",
    text,
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(file.parseDiagnostics.length, 0);
  const one = (name) => {
    const matches = file.statements.filter((s) => named(s, name));
    invariant.equal(matches.length, 1, name);
    return matches[0];
  };
  const start = one("isBoolMask");
  const last = one("proveDatalogInductiveInvariant");
  const call = last.declarationList.declarations[0].initializer.body;
  invariant.equal(call.expression.getText(), "Effect.gen");
  const body = call.arguments[0].body.statements;
  const [count, result] = body.slice(-2);
  invariant.ok(named(count, "stateCount") && ts.isReturnStatement(result));
  // Also expose the exact successful projection in isolation. This supplies
  // certificates for the failing graphs that the real producer never emits.
  const script =
    text.slice(start.getStart(), last.end) +
    `\nconst project = (indexed,invMask,propMask) => {
      ${text.slice(count.getStart(), result.end)}
    };`;
  const { outputText, diagnostics } = ts.transpileModule(script, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.CommonJS,
    },
  });
  invariant.equal(diagnostics.length, 0);
  // Only the database reads are supplied by the harness. Run the real
  // indexing, mask evaluation, empty-start check, search and result path.
  const host = {
    Effect,
    isNonNegativeInt,
    valueKey,
    readInitialStates: (_, initial) => Effect.succeed(initial),
    makeStateMatcher: (_, mask) =>
      Effect.succeed((s) => Effect.succeed(mask[s.index])),
    loadDatalogTransitionGraph: (_, _init, step) => Effect.succeed(step),
  };
  const load =
    runInThisContext(`(function(exports, ${Object.keys(host).join(",")}) {
    ${outputText}
    return { search: checkIndexedInvariantMasks, replay: exports.verifyFiniteStateCheckCertificate,
      project, prove: proveDatalogInductiveInvariant };
  })`);
  return load({}, ...Object.values(host));
}

const indices = (n) => Array.from({ length: n }, (_, i) => i);
const masks = (n) =>
  indices(2 ** n).map((bits) =>
    indices(n).map((i) => Boolean(bits & (1 << i)))
  );
function* orders(items) {
  for (const mask of masks(items.length)) {
    const subset = items.filter((_, i) => mask[i]);
    yield subset;
    if (subset.length > 1) {
      yield subset.toReversed();
    }
  }
}
function* small() {
  for (const n of [1, 2]) {
    const ids = indices(n);
    const states = ids.map((index) => ({ index }));
    const pairs = ids.flatMap((u) => ids.map((v) => [u, v]));
    for (const edges of orders(pairs)) {
      for (const initIndices of orders(ids)) {
        for (const inv of masks(n)) {
          for (const prop of [undefined, ...masks(n)]) {
            yield [{ states, initIndices, edges }, inv, prop];
          }
        }
      }
    }
  }
}

// Materialize all violations in phase order. An edge violates preservation
// precisely when the characteristic function decreases along it.
function relation({ states, initIndices, edges }, inv, prop, reversed) {
  const score = inv.map(Number);
  const bad = {
    initiation: initIndices.filter((i) => !score[i]).map((i) => states[i]),
    consecution: edges
      .filter(([i, j]) =>
        reversed ? score[i] < score[j] : score[i] > score[j]
      )
      .map(([i, j]) => ({ from: states[i], to: states[j] })),
    safety: states.filter(({ index: i }) => prop && score[i] > Number(prop[i])),
  };
  const phase = Object.keys(bad).find((p) => bad[p].length > 0);
  const failure = phase
    ? { k: 1, proved: false, phase, counterexample: bad[phase][0] }
    : undefined;
  const accepts = {
    initiation: initIndices.length > 0 && !bad.initiation.length,
    consecution: inv.includes(true) && !bad.consecution.length,
    safety: inv.includes(true) && !bad.safety.length,
  };
  return { failure, accepts };
}

function expectedProof({ states, initIndices, edges }, invMask, propMask) {
  const item = (phase, data) => ({
    phase,
    kind: "finite-state-check",
    stateCount: states.length,
    invMask,
    ...data,
  });
  const hasProperty = propMask !== undefined;
  return {
    k: 1,
    proved: true,
    proof: {
      kind: "inductive-invariant",
      claim: {
        k: 1,
        vars: [],
        hasActionProperty: false,
        hasDeadlock: false,
        hasProperty,
      },
      initiation: item("initiation", { initIndices }),
      consecution: item("consecution", { edges }),
      ...(hasProperty ? { safety: item("safety", { propMask }) } : {}),
    },
  };
}

function produce(api, { states, initIndices, edges }, invariant, property) {
  return Effect.runSync(
    api.prove(
      {},
      {
        init: initIndices.map((i) => states[i]),
        invariant,
        property,
        step: {
          states,
          edges: edges.map(([i, j]) => ({ from: states[i], to: states[j] })),
        },
      }
    )
  );
}

export function check(api, graph, inv, prop, reversed) {
  const { failure, accepts } = relation(graph, inv, prop, reversed);
  const found = api.search(graph, inv, prop);
  invariant.deepEqual(found, failure);
  if (failure?.phase === "consecution") {
    invariant.equal(found.counterexample.from, failure.counterexample.from);
    invariant.equal(found.counterexample.to, failure.counterexample.to);
  } else if (failure) {
    invariant.equal(found.counterexample, failure.counterexample);
  }
  const projected = api.project(graph, inv, prop);
  invariant.deepEqual(projected, expectedProof(graph, inv, prop));
  const checks = [];
  for (const phase of ["initiation", "consecution", "safety"]) {
    const piece = projected.proof[phase];
    if (piece) {
      const ok = api.replay(piece);
      invariant.equal(ok, accepts[phase], phase);
      if (!reversed) {
        invariant.equal(ok, production(piece), phase);
      }
      checks.push(ok);
    }
  }
  const result = produce(api, graph, inv, prop);
  const empty = graph.initIndices.length === 0;
  const vacuous = { k: 1, phase: "initiation", proved: false, vacuous: true };
  invariant.deepEqual(result, empty ? vacuous : (failure ?? projected));
  invariant.equal(result.proved, checks.every(Boolean));
  if (!empty) {
    invariant.equal(found === undefined, result.proved);
  }
  return { found, result, checks };
}

function damaged(api, graph) {
  const { initiation, consecution, safety } = api.project(
    graph,
    [true, true, true],
    [true, true, true]
  ).proof;
  const invalid = [
    { ...initiation, initIndices: [] },
    { ...initiation, initIndices: [3] },
    { ...initiation, phase: "other" },
    { ...initiation, invMask: [] },
    { ...consecution, edges: undefined },
    { ...consecution, edges: [[0]] },
    { ...consecution, edges: [[1, 3]] },
    { ...consecution, edges: [[0.5, 1]] },
    { ...consecution, edges: [[-1, 1]] },
    { ...consecution, edges: [[0, 1, 2]] },
    { ...safety, propMask: [true, 1, true] },
    { ...safety, propMask: undefined },
    { ...safety, propMask: [true] },
  ];
  for (const part of [initiation, consecution, safety]) {
    invariant.equal(api.replay(part), true);
    invalid.push(
      { ...part, vacuous: true },
      { ...part, stateCount: 0 },
      { ...part, stateCount: 3.5 },
      { ...part, invMask: [false, false, false] }
    );
  }
  for (const part of invalid) {
    invariant.equal(api.replay(part), false);
    invariant.equal(production(part), false);
  }
  // Extra fields outside the phase's observation are ignored.
  invariant.equal(api.replay({ ...consecution, propMask: [] }), true);
  return invalid.length;
}

function projectionControl(text, graph) {
  const replaced = text.replace("edges: indexed.edges,", "edges: [],");
  invariant.notEqual(replaced, text);
  const wrong = extract(replaced);
  const all = [true, true, true];
  const result = produce(wrong, graph, all);
  invariant.equal(result.proved, true);
  invariant.equal(wrong.replay(result.proof.consecution), true);
  invariant.deepEqual(result.proof.consecution.edges, []);
  invariant.throws(() => check(wrong, graph, all, undefined, false), {
    code: "ERR_ASSERTION",
  });
  return true;
}

export function oracle(text, mutant) {
  const original = extract(text);
  const reverse = extract(mutant);
  const counts = {
    small: 0,
    three: 0,
    nonempty: 0,
    domain: 0,
    proofs: 0,
    checks: 0,
    changedVerdicts: 0,
  };
  const examples = {};
  function compare(graph, inv, prop) {
    const a = check(original, graph, inv, prop, false);
    const b = check(reverse, graph, inv, prop, true);
    counts.checks += a.checks.length + b.checks.length;
    if (a.result.proved) {
      counts.proofs++;
    }
    const { states, edges, initIndices } = graph;
    const total = states.every((s) => edges.some(([u]) => s.index === u));
    if (initIndices.length > 0) {
      counts.nonempty++;
      if (initIndices.every((i) => inv[i]) && total) {
        counts.domain++;
      }
    } else if (
      !(a.found || a.checks.every(Boolean)) &&
      inv.includes(true) &&
      total
    ) {
      examples.emptyStart ??= {
        graph,
        inv,
        searchPasses: true,
        replay: a.checks,
        actual: a.result,
      };
    }
    if (a.result.proved !== b.result.proved) {
      counts.changedVerdicts++;
      invariant.notEqual(a.checks[1], b.checks[1]);
      if (total && !examples.mutation) {
        invariant.throws(() => check(reverse, graph, inv, prop, false), {
          code: "ERR_ASSERTION",
        });
        examples.mutation = {
          graph,
          inv,
          prop: prop ?? null,
          original: a.result.proved,
          reversed: b.result.proved,
          originalReplay: a.checks[1],
          reversedReplay: b.checks[1],
        };
      }
    }
    return a.found;
  }
  for (const args of small()) {
    compare(...args);
    counts.small++;
  }
  invariant.equal(counts.small, 2724);
  const graph = {
    states: indices(3).map((index) => ({ index })),
    initIndices: [0],
    edges: [
      [0, 1],
      [0, 1],
      [0, 2],
      [1, 1],
      [2, 2],
    ],
  };
  const selected = [
    graph,
    { ...graph, edges: graph.edges.toReversed() },
    { ...graph, initIndices: [2, 1] },
    { ...graph, initIndices: [1, 2] },
  ];
  const order = selected.map((g) =>
    compare(g, [true, false, false], [false, false, false])
  );
  invariant.deepEqual(
    order.map((r) => r.counterexample),
    [
      { from: graph.states[0], to: graph.states[1] },
      { from: graph.states[0], to: graph.states[2] },
      graph.states[2],
      graph.states[1],
    ]
  );
  examples.order = order;
  counts.three = selected.length;
  counts.damaged = damaged(original, graph);
  invariant.ok(counts.domain && examples.emptyStart && examples.mutation);
  return {
    phases: 3,
    counts,
    examples,
    observedOrder: true,
    agreementOnDomain: true,
    damagedEvidenceRejected: counts.damaged > 0,
    sharedMutationDetected: counts.changedVerdicts > 0,
    unconditionalAgreement: examples.emptyStart.replay.every(Boolean),
    projectionMutationDetected: projectionControl(text, graph),
  };
}
