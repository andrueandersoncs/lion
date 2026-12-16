// GF.DELTA. Observe outside-stratum positive rule candidates at the give sink,
// before head projection, support counting or recursive settlement. Each
// source position has its own Atom identity. Compare multisets of signed
// paths and owners, keeping intra-plan enumeration order out of the claim.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { Effect } from "effect";
import ts from "typescript";
import {
  changedEach,
  Model,
  rowsOf,
  tupleSetOf,
} from "../../../packages/core/src/logic/model.ts";
import {
  Atom,
  getOrSet,
  LogicVariable,
  memoWeak,
  valueKey,
} from "../../../packages/core/src/logic/terms.ts";
import { readingOf } from "../../../packages/core/src/logic/weights.ts";

function extract() {
  const file = new URL(
    "../../../packages/core/src/logic/weights.ts",
    import.meta.url
  );
  const source = ts.createSourceFile(
    "weights.ts",
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(source.parseDiagnostics.length, 0);
  return [
    "placesMap",
    "placesOf",
    "readOutside",
    "rowsView",
    "batchOf",
    "movedOf",
    "readerOf",
    "using",
    "withView",
    "outside",
  ]
    .map((name) => {
      const found = source.statements.filter(
        (s) =>
          ts.isVariableStatement(s) &&
          s.declarationList.declarations[0].name.getText() === name
      );
      invariant.equal(found.length, 1, name);
      return found[0].getText();
    })
    .join("\n");
}

function replace(source, before, after) {
  invariant.equal(source.split(before).length, 2);
  return source.replace(before, after);
}

const range = (n) => Array.from({ length: n }, (_, i) => i);
const rows = (edges) => {
  const rowsByName = new Map();
  // Allocate separately for each input. movedOf must recover the stored tuple
  // when the delta contains equal values in a different object.
  for (const edge of edges) {
    tupleSetOf(rowsByName, "edge").add([...edge]);
  }
  return rowsByName;
};

function ruleOf(n) {
  const edge = { name: "edge", columns: ["from", "to"] };
  const vars = range(n + 1).map((i) => new LogicVariable(`v${i}`));
  const body = range(n).map((i) => new Atom(edge, vars.slice(i, i + 2)));
  const head = new Atom({ ...edge, name: "path" }, [vars[0], vars[n]]);
  return { aggregates: [], body, head };
}

function instrument(source) {
  const { outputText, diagnostics } = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.CommonJS,
    },
  });
  invariant.equal(diagnostics.length, 0);
  const plans = {};
  const outputs = [];
  let owner;
  const host = {
    Atom,
    Effect,
    getOrSet,
    memoWeak,
    readingOf,
    rowsOf,
    tupleSetOf,
    valueKey,
    changedEach(model, body, delta, sink, reader, optimistic) {
      // Production changedEach serially runs one plan per source occurrence.
      return changedEach(
        model,
        body,
        delta,
        sink,
        (plan, at, changes, position) => {
          const order = plan.map((literal) => body.indexOf(literal));
          invariant.equal(at, 0);
          invariant.equal(order[at], position);
          invariant.deepEqual(order.toSorted(), range(body.length));
          const key = `${body.length}/${position}`;
          plans[key] ??= order;
          invariant.deepEqual(plans[key], order);
          owner = position;
          return reader(plan, at, changes, position);
        },
        optimistic
      );
    },
    give: (_, rule, by) => (answers) =>
      Effect.sync(() => {
        for (const vars of answers) {
          const vertices = range(rule.body.length + 1)
            .map((i) => vars.get(`v${i}`))
            .join("");
          outputs.push(`${by < 0 ? "-" : "+"}${vertices}@${owner}`);
        }
      }),
  };
  const load = runInThisContext(`(function(${Object.keys(host)}) {
    ${outputText}
    return {movedOf, outside};
  })`);
  const { movedOf, outside } = load(...Object.values(host));
  return {
    plans,
    run(rule, old, next) {
      outputs.length = 0;
      const model = new Model(rows(next), [rule]);
      const stratum = model.strata.get("path");
      const gained = rows(next.filter((e) => !old.includes(e)));
      const lost = rows(old.filter((e) => !next.includes(e)));
      const moved = movedOf(model, stratum, gained, lost);
      Effect.runSync(outside({ model, stratum, optimistic: false }, moved));
      invariant.equal(model.view, undefined);
      return outputs.toSorted();
    },
  };
}

// Independent enumeration over vertex strings, separate from join planning,
// tuple identity, rule readers and the production representation of changes.
function paths(n, old, next) {
  const first = [],
    last = [],
    every = [];
  for (const bits of range(2 ** (n + 1))) {
    const path = bits.toString(2).padStart(n + 1, "0");
    const uses = range(n).map((i) => path.slice(i, i + 2));
    const was = uses.every((e) => old.includes(e));
    const now = uses.every((e) => next.includes(e));
    if (was === now) {
      continue;
    }
    const occurrences = uses.flatMap((e, i) =>
      old.includes(e) === next.includes(e)
        ? []
        : [`${now ? "+" : "-"}${path}@${i}`]
    );
    first.push(occurrences[0]);
    last.push(occurrences.at(-1));
    every.push(...occurrences);
  }
  return { first: first.sort(), last: last.sort(), every: every.sort() };
}

// Optional independent algorithm receives (edge count, old edges, new edges).
// Return sorted strings like "+010@1" for an added path owned by position 1.
export function binding(check) {
  const source = extract();
  const change = (condition) =>
    instrument(replace(source, "index < delta", condition));
  const actual = instrument(source);
  const reverse = change("index > delta");
  const removed = change("false");
  const physical = change("at < changedAt");
  const copied = instrument(
    replace(source, "now.stored(tuple) ?? tuple", "tuple")
  );
  const graphs = range(16).map((mask) =>
    ["00", "01", "10", "11"].filter((_, i) => mask & (1 << i))
  );
  const result = {
    cases: 0,
    paths: 0,
    multiple: 0,
    changedOwners: 0,
    extra: 0,
    identityFailures: 0,
    plans: actual.plans,
  };
  for (const n of [2, 3]) {
    const rule = ruleOf(n);
    for (const old of graphs) {
      for (const next of graphs) {
        const { first, last, every } = paths(n, old, next);
        const observed = actual.run(rule, old, next);
        invariant.deepEqual(observed, first);
        if (check !== undefined) {
          invariant.deepEqual(check(n, old, next), observed);
        }
        invariant.deepEqual(reverse.run(rule, old, next), last);
        invariant.deepEqual(removed.run(rule, old, next), every);
        // The designated changed occurrence always runs first in this sample.
        invariant.deepEqual(physical.run(rule, old, next), every);
        const clone = copied.run(rule, old, next);
        result.identityFailures += Number(clone.join() !== first.join());
        result.changedOwners += first.filter((p, i) => p !== last[i]).length;
        result.cases++;
        result.paths += first.length;
        result.extra += every.length - first.length;
        if (first.join() !== last.join()) {
          result.multiple++;
          result.example ??= { old, next, first, last, every };
        }
      }
    }
  }
  invariant.deepEqual(result.plans["2/1"], [1, 0]);
  invariant.ok(
    result.multiple &&
      result.changedOwners &&
      result.extra &&
      result.identityFailures
  );
  return result;
}

if (import.meta.main) {
  console.log(JSON.stringify(binding(), null, 2));
}
