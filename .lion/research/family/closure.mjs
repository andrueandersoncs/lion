// GF.FAMILY. One algebra of sets of worlds. Within a layer, rules read
// the same immutable premises. The order chooses a first proof only.
// Equality of representations must imply pointwise equality and vice versa.
const same = (a, b) => a.every((x, i) => x === b[i]);
export function derive(rules, base, d, observe) {
  const n = base.length;
  function closure(against) {
    let prev = base;
    const layers = [];
    for (let step = 0; step <= n; step++) {
      const result = prev.slice(),
        added = [];
      for (const [h, ...body] of rules) {
        let fresh = d.not(result[h]);
        for (const lit of body) {
          if (fresh === d.zero) {
            break;
          }
          fresh = d.and(fresh, lit < 0 ? d.not(against[~lit]) : prev[lit]);
        }
        if (observe) {
          added.push(fresh);
        }
        if (fresh !== d.zero) {
          result[h] = d.or(result[h], fresh);
        }
      }
      if (same(prev, result)) {
        return { result, layers };
      }
      if (observe) {
        layers.push(added);
      }
      prev = result;
    }
    throw new Error("No positive fixed point");
  }
  let lo = base.map(() => d.zero),
    hi = base.map(() => d.one);
  for (let i = 0; i <= 2 * n; i++) {
    const a = closure(hi),
      b = closure(lo);
    observe?.(a.layers, b.layers);
    if (same(lo, a.result) && same(hi, b.result)) {
      return { lo, hi, a, b };
    }
    lo = a.result;
    hi = b.result;
  }
  throw new Error("No alternating fixed point");
}
