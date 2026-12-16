// Ingredients 0,1,2. Bit m of a family selects the subset with mask m.
// Price +infinity means infeasible, with no winners. Ties are sets of
// supports, not alternative identifiers, order, or repeated occurrences.
import { holds, sum } from "../conflict/language.mjs";

const indices = (n) => Array.from({ length: n }, (_, i) => i);
const subsets = indices(8).map((mask) =>
  indices(3).filter((i) => mask & (1 << i))
);
const costs = indices(64).map((k) =>
  indices(3).map((i) => [0, 1, 2, Number.POSITIVE_INFINITY][(k >> (2 * i)) & 3])
);

// Numeric reference on raw alternatives. Charge every occurrence, even
// repeated inputs in the counterexamples. Minima at infinity are excluded.
export function direct(terms, prices) {
  let price = Number.POSITIVE_INFINITY,
    winners = [];
  for (const part of terms) {
    let total = 0;
    for (const item of part) {
      total += prices[item];
    }
    if (total < price) {
      price = total;
      winners = [];
    }
    if (total === price && total !== Number.POSITIVE_INFINITY) {
      winners.push(part);
    }
  }
  return { price, winners };
}

// For P(left) <= P(right), accept every minimal support of the RIGHT
// on the left. No price is read by this decision procedure.
export function separates(left, right) {
  const a = sum(left);
  return sum(right).find((edge) => !holds(a, edge));
}

// Full raw family required here. A minimal optimum can be enlarged only
// by zero-price inputs. A larger term need not actually be in the family.
export function recover(terms, prices) {
  const { winners } = direct(sum(terms), prices);
  return terms.filter((part) =>
    winners.some(
      (w) =>
        w.every((i) => part.includes(i)) &&
        part.every((i) => w.includes(i) || prices[i] === 0)
    )
  );
}

const mask = (xs) => xs.reduce((m, i) => m | (1 << i), 0);
const bits = (xs) => mask(xs.map(mask));
function tabulate(terms) {
  const reduced = sum(terms);
  const read = (parts, p) => {
    const { price, winners } = direct(parts, p);
    return { price, winners: bits(winners) };
  };
  return {
    terms,
    reduced,
    support: mask(indices(8).filter((i) => holds(reduced, subsets[i]))),
    raw: costs.map((p) => read(terms, p)),
    minimal: costs.map((p) => read(reduced, p)),
  };
}

function counterexamples() {
  const left = [[0, 0, 1]],
    right = [[0, 1, 1]];
  const nonlinear = {
    left,
    right,
    sameSupport: subsets.every(
      (xs) => holds(sum(left), xs) === holds(sum(right), xs)
    ),
    sameZero: costs.every(
      (p) => (direct(left, p).price === 0) === (direct(right, p).price === 0)
    ),
    comparisons: [
      [1, 2, 1],
      [2, 1, 1],
    ].map((p) => ({
      prices: p,
      left: direct(left, p).price,
      right: direct(right, p).price,
    })),
    duplicated: direct([[0, 0]], [1]).price,
    reduced: direct(sum([[0, 0]]), [1]).price,
  };
  const family = [[0], [0, 1]];
  const observe = (p) => ({
    prices: p,
    raw: direct(family, p),
    minimal: direct(sum(family), p),
  });
  return { nonlinear, free: observe([1, 0, 1]), paid: observe([1, 1, 1]) };
}

export function pairs() {
  const rows = indices(256).map((k) =>
    tabulate(subsets.filter((_, m) => k & (1 << m)))
  );
  const nonzero = costs.map((p) => !p.includes(0));
  const positive = costs.map((p, i) => nonzero[i] && p.every(Number.isFinite));
  const counts = {
    families: rows.length,
    antichains: new Set(rows.map((r) => bits(r.reduced))).size,
    pairs: 0,
    comparisons: 0,
    dominates: 0,
    separated: 0,
    unreachableLeft: 0,
    priceEqual: 0,
    priceEqualDifferentTies: 0,
    equalPositiveTies: 0,
    equalNonzeroTies: 0,
    equalAllTies: 0,
  };
  const cells = {
    tested: 0,
    infeasible: 0,
    tied: 0,
    positive: 0,
    positiveTied: 0,
    nonzero: 0,
    nonzeroTied: 0,
    freeLoss: 0,
  };
  let errors = 0,
    firstFailure = null;
  function check(ok, reason, a, b, v) {
    if (!ok) {
      errors++;
      firstFailure ??= { reason, a, b, v };
    }
  }
  for (const [a, x] of rows.entries()) {
    for (const [v, p] of costs.entries()) {
      cells.tested++;
      const { price, winners } = x.raw[v],
        reduced = x.minimal[v];
      const tied = (winners & (winners - 1)) !== 0;
      const lost = winners !== reduced.winners;
      cells.infeasible += Number(price === Number.POSITIVE_INFINITY);
      cells.tied += Number(tied);
      cells.positive += Number(positive[v]);
      cells.positiveTied += Number(positive[v] && tied);
      cells.nonzero += Number(nonzero[v]);
      cells.nonzeroTied += Number(nonzero[v] && tied);
      cells.freeLoss += Number(lost && !nonzero[v]);
      check(price === reduced.price, "price after reduction", a, a, v);
      check(!(nonzero[v] && lost), "lost positive winner", a, a, v);
      check(
        bits(recover(x.terms, p)) === winners,
        "recover with free extras",
        a,
        a,
        v
      );
      check(
        (winners & bits(x.reduced)) === reduced.winners,
        "wrong tie subset",
        a,
        a,
        v
      );
      const zeros = indices(3).filter((i) => p[i] === 0);
      check(
        (price === 0) === holds(x.reduced, zeros),
        "zero feasibility",
        a,
        a,
        v
      );
    }
    for (const [b, y] of rows.entries()) {
      counts.pairs++;
      let cheaper = true,
        equal = true,
        nonzeroTies = true,
        positiveTies = true,
        allTies = true;
      for (let v = 0; v < costs.length; v++) {
        counts.comparisons++;
        const l = x.raw[v],
          r = y.raw[v];
        if (l.price > r.price) {
          cheaper = false;
        }
        if (l.price !== r.price) {
          equal = false;
        }
        if (l.winners !== r.winners) {
          allTies = false;
          if (nonzero[v]) {
            nonzeroTies = false;
          }
          if (positive[v]) {
            positiveTies = false;
          }
        }
      }
      const witness = separates(x.terms, y.terms);
      check(cheaper === (witness === undefined), "numeric domination", a, b);
      check(
        cheaper === ((y.support & ~x.support) === 0),
        "all Boolean inputs",
        a,
        b
      );
      check(equal === (x.support === y.support), "equality", a, b);
      check(equal === positiveTies, "positive tied models", a, b);
      check(equal === nonzeroTies, "nonzero tied models", a, b);
      check(allTies === (a === b), "raw model identity at free prices", a, b);
      counts.dominates += Number(cheaper);
      counts.priceEqual += Number(equal);
      counts.priceEqualDifferentTies += Number(equal && !allTies);
      counts.equalPositiveTies += Number(positiveTies);
      counts.equalNonzeroTies += Number(nonzeroTies);
      counts.equalAllTies += Number(allTies);
      if (witness !== undefined) {
        // Disable everything outside the failing support, or charge one.
        const vector = (other) =>
          indices(3).map((i) => (witness.includes(i) ? 0 : other));
        const unit = vector(1),
          blocked = vector(Number.POSITIVE_INFINITY);
        check(
          direct(y.terms, unit).price === 0 &&
            direct(x.terms, unit).price > 0 &&
            direct(y.terms, blocked).price === 0 &&
            direct(x.terms, blocked).price === Number.POSITIVE_INFINITY,
          "missing separation",
          a,
          b
        );
        counts.separated++;
        counts.unreachableLeft += Number(
          direct(x.terms, unit).price === Number.POSITIVE_INFINITY
        );
      }
    }
  }
  const { nonlinear, free, paid } = counterexamples();
  const [u, v] = nonlinear.comparisons;
  return {
    metrics: {
      pairs:
        errors === 0 &&
        counts.pairs === 65_536 &&
        counts.comparisons === 4_194_304 &&
        counts.separated + counts.dominates === counts.pairs &&
        counts.separated > 0 &&
        counts.dominates > 0 &&
        cells.infeasible > 0,
      nonlinear:
        nonlinear.sameSupport &&
        nonlinear.sameZero &&
        u.left < u.right &&
        v.left > v.right &&
        nonlinear.duplicated === 2 &&
        nonlinear.reduced === 1,
      zero:
        errors === 0 &&
        cells.freeLoss > 0 &&
        counts.priceEqualDifferentTies > 0 &&
        free.raw.price === free.minimal.price &&
        free.raw.winners.length === 2 &&
        free.minimal.winners.length === 1 &&
        paid.raw.winners.length === 1 &&
        paid.minimal.winners.length === 1,
    },
    counts,
    cells,
    errors,
    firstFailure,
    nonlinear,
    free,
    paid,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(pairs()));
}
