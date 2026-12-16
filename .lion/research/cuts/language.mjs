// A positive ground rule is a conjunction of editable facts sufficient
// for the claim. We name each fact once by its index in the price vector.
import { isDeepStrictEqual as same } from "node:util";
import { hit } from "../conflict/language.mjs";

const dense = (xs, p) =>
  Array.isArray(xs) &&
  Array.from(xs.keys()).every((i) => Object.hasOwn(xs, i) && p(xs[i]));
const sorted = (xs) => [...new Set(xs)].sort((a, b) => a - b);
const key = (xs) => xs.join(",");
const compare = (xs, ys) => {
  const a = key(xs),
    b = key(ys);
  return a < b ? -1 : a > b ? 1 : 0;
};
function problem({ prices, supports }) {
  if (
    !(
      dense(prices, (p) => Number.isSafeInteger(p) && p > 0) &&
      Number.isSafeInteger(prices.reduce((a, b) => a + b, 0))
    )
  ) {
    throw new Error("Positive safe integer prices required");
  }
  const valid = (xs) =>
    dense(xs, (i) => Number.isInteger(i) && i >= 0 && i < prices.length);
  if (!dense(supports, valid)) {
    throw new Error("Invalid fact list");
  }
  return { prices: prices.slice(), supports: supports.map(sorted) };
}
export function ask(basis, removed) {
  return (
    basis.supports.find((group) => group.every((i) => !removed.includes(i))) ??
    null
  );
}
const price = (xs, prices) => xs.reduce((a, i) => a + prices[i], 0);
const reason = (claims, facts) =>
  claims.some((g) => g.every((x) => facts.includes(x)));
const pack = (lo, choices) => ({ price: lo, cuts: choices.sort(compare) });
function minimum(constraints, prices) {
  let best = null,
    cuts = [];
  for (const xs of hit(constraints)) {
    const bill = price(xs, prices);
    if (best === null || bill < best) {
      best = bill;
      cuts = [];
    }
    if (bill === best) {
      cuts.push(xs);
    }
  }
  return pack(best, cuts);
}

// The search has only a price list and an oracle. Every failed proposal
// must return a still disjoint sufficient explanation. It excludes this
// proposal and every other withdrawal that would also spare those facts.
export function search(prices, read, budget = Number.POSITIVE_INFINITY) {
  const costs = problem({ prices, supports: [] }).prices;
  if (
    budget !== Number.POSITIVE_INFINITY &&
    !(Number.isSafeInteger(budget) && budget >= 0)
  ) {
    throw new Error("Invalid budget");
  }
  const learned = [],
    tested = new Set(),
    log = [];
  for (;;) {
    const best = minimum(learned, costs);
    const proposal = best.cuts.find((xs) => !tested.has(key(xs)));
    if (proposal === undefined) {
      return {
        status: best.price === null ? "impossible" : "optimal",
        ...best,
        learned,
        log,
      };
    }
    if (log.length === budget) {
      return { status: "unknown", log };
    }
    const reply = read(proposal.slice());
    if (reply === null) {
      tested.add(key(proposal));
      log.push([proposal, null]);
      continue;
    }
    const [support] = problem({ prices: costs, supports: [reply] }).supports;
    if (support.some((i) => proposal.includes(i)) || reason(learned, support)) {
      throw new Error("Explanation cannot separate this proposal");
    }
    learned.push(support);
    log.push([proposal, support]);
  }
}

// Verification does not call hit or use the search log. For each still
// unanswered obligation, every possible solution must take one branch.
// Positive prices justify ignoring strict extensions of a complete optimum.
export function verify(input, certificate) {
  try {
    const basis = problem(input),
      { prices, supports } = basis;
    if (!same(basis, certificate.basis)) {
      return false;
    }
    const { status, price: best, cuts, learned } = certificate;
    if (
      !(
        same(learned, problem({ prices, supports: learned }).supports) &&
        learned.every((g) => reason(supports, g))
      )
    ) {
      return false;
    }
    if (!same(cuts, problem({ prices, supports: cuts }).supports)) {
      return false;
    }
    const supplied = new Set(cuts.map(key));
    if (
      supplied.size !== cuts.length ||
      !same(cuts, cuts.slice().sort(compare))
    ) {
      return false;
    }
    if (best === null) {
      if (status !== "impossible" || cuts.length) {
        return false;
      }
    } else if (
      status !== "optimal" ||
      !cuts.length ||
      !cuts.every((xs) => price(xs, prices) === best && ask(basis, xs) === null)
    ) {
      return false;
    }
    function visit(xs, bill) {
      if (best !== null && bill > best) {
        return true;
      }
      const group = learned.find((g) => g.every((i) => !xs.includes(i)));
      if (!group) {
        return bill === best && supplied.has(key(sorted(xs)));
      }
      return group.every((i) => visit([...xs, i], bill + prices[i]));
    }
    return visit([], 0);
  } catch {
    return false;
  }
}

export function derive(input, budget, reader) {
  const basis = problem(input);
  const result = search(
    basis.prices,
    reader ?? ((xs) => ask(basis, xs)),
    budget
  );
  if (result.status === "unknown") {
    return result;
  }
  const cert = { basis, ...result };
  if (!verify(input, cert)) {
    throw new Error("Unsupported or incomplete certificate");
  }
  return cert;
}

if (import.meta.main) {
  console.log(
    JSON.stringify(
      derive(
        JSON.parse(process.argv[2]),
        Number(process.argv[3] ?? Number.POSITIVE_INFINITY)
      )
    )
  );
}
