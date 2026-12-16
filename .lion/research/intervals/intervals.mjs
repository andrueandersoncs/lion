import { isDeepStrictEqual as same } from "node:util";
import { groups } from "../breadth/groups.mjs";

const subset = (a, b) => a.every((i) => b.includes(i));
const sorted = (a) => a.toSorted((x, y) => x - y);
const equal = (x, y) =>
  x === null || y === null
    ? x === y
    : x.length === y.length && x.every((v, i) => v === y[i]);
export function intervals(run, question) {
  const q = groups(run, question);
  const { rows, rule, instances } = q.prove();
  const all = rows.map((_, i) => i);
  const memo = new Map(
    instances.map(({ ids, answer }) => [ids.join(), answer])
  );
  function lookup(ids) {
    const key = ids.join();
    if (!memo.has(key)) {
      memo.set(key, q.answer(ids));
    }
    return memo.get(key);
  }
  // A support and individually harmless additions delimit a constant answer.
  const cover = [{ must: [], may: [], answer: null }];
  for (const { ids, answer } of instances) {
    const may = all.filter(
      (i) => ids.includes(i) || equal(answer, lookup(sorted([...ids, i])))
    );
    cover.push({ must: ids, may, answer });
  }
  const certificate = () => structuredClone({ rows, rule, cover });
  function valid(xs) {
    if (
      !(Array.isArray(xs) && subset(xs, all)) ||
      new Set(xs).size !== xs.length
    ) {
      throw new Error("Invalid set");
    }
  }
  function ask(must = [], may = all) {
    valid(must);
    valid(may);
    const seen = new Map();
    for (const c of cover) {
      if (subset(must, may) && subset(must, c.may) && subset(c.must, may)) {
        seen.set(JSON.stringify(c.answer), c.answer);
      }
    }
    return structuredClone([...seen.values()]);
  }
  // Intersect each interval with the permitted actions and project
  // the present world onto it. Unforced free choices keep both states.
  function plan(request) {
    if (
      !same(Object.keys(request).sort(), ["add", "drop", "start", "target"])
    ) {
      throw new Error("Unsupported edit contract");
    }
    const { start, add, drop, target } = request;
    valid(start);
    for (const prices of [add, drop]) {
      if (
        !Array.isArray(prices) ||
        prices.length !== all.length ||
        all.some(
          (i) =>
            prices[i] !== null &&
            (!Number.isSafeInteger(prices[i]) || prices[i] < 0)
        )
      ) {
        throw new Error("Invalid prices");
      }
    }
    if (
      target !== null &&
      (!Array.isArray(target) ||
        target.length !== rule[1].length - 1 ||
        !target.every(Number.isSafeInteger))
    ) {
      throw new Error("Invalid target");
    }
    let cost = null;
    const best = [];
    for (const c of cover) {
      if (!equal(target, c.answer)) {
        continue;
      }
      const must = [],
        may = [];
      let price = 0;
      for (const i of all) {
        const on = start.includes(i);
        const fee = on ? drop[i] : add[i];
        const want = c.must.includes(i);
        const allow = c.may.includes(i);
        const forced = on ? !allow : want;
        if (forced) {
          if (fee === null) {
            price = null;
            break;
          }
          price += fee;
          if (!Number.isSafeInteger(price)) {
            throw new Error("Inexact price");
          }
        }
        if (want || (allow && on && fee !== 0)) {
          must.push(i);
        }
        if (allow && (want || on || fee === 0)) {
          may.push(i);
        }
      }
      if (price === null) {
        continue;
      }
      if (cost === null || price < cost) {
        cost = price;
        best.length = 0;
      }
      if (price === cost) {
        best.push({ must, may });
      }
    }
    return structuredClone({ rows, rule, request, cost, best });
  }
  return {
    certificate,
    check: (proof) => same(proof, certificate()),
    calls: memo.size,
    ask,
    explain(ids) {
      valid(ids);
      return structuredClone(
        cover.filter((c) => subset(c.must, ids) && subset(ids, c.may))
      );
    },
    plan,
    verify: (request, proposal) => same(plan(request), proposal),
  };
}
if (import.meta.main) {
  const { evalLionSync } = await import(process.argv[3] ?? "@lionlang/core");
  const source = await Bun.file(process.argv[2]).json();
  const q = intervals(evalLionSync, source);
  const plan = q.plan(source.request);
  const { start } = source.request;
  console.log(
    JSON.stringify({
      answers: q.ask().length,
      before: q.ask(start, start),
      evidence: q.explain(start),
      calls: q.calls,
      plan,
      verified: q.verify(source.request, plan),
    })
  );
}
