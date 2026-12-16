import invariant from "node:assert/strict";

// A source span can contain several control sites. Only disjoint spans
// may be installed. For fixed prices the optimum obeys the usual weighted
// interval recurrence. Recheck fixed definition costs outside that bound.
export function cover(candidates, extra) {
  const opts = candidates.toSorted(
    (a, b) => a.end - b.end || a.start - b.start
  );
  const best = [0],
    left = [];
  for (const [i, x] of opts.entries()) {
    let l = 0,
      r = i;
    while (l < r) {
      const m = (l + r) >>> 1;
      if (opts[m].end <= x.start) {
        l = m + 1;
      } else {
        r = m;
      }
    }
    const value = best[l] + x.weight - 1 - (x.guard ? extra : 0);
    left.push(l);
    best.push(Math.max(best[i], value));
  }
  const chosen = [];
  for (let n = opts.length; n > 0; ) {
    if (best[n] === best[n - 1]) {
      n--;
    } else {
      chosen.push(opts[n - 1]);
      n = left[n - 1];
    }
  }
  return { gain: best.at(-1), sites: chosen.reverse() };
}
export function select(files, extra) {
  const groups = new Map(),
    variants = new Map(),
    shapes = new Map(),
    layouts = new Map();
  const track = (table, key, val) => {
    if (!table.has(key)) {
      table.set(key, new Set());
    }
    table.get(key).add(val);
  };
  const offered = [];
  for (const { options } of files) {
    for (const x of options) {
      const key = JSON.stringify([x.group, x.text]);
      track(shapes, x.group, JSON.stringify(x.tree));
      track(layouts, x.group, x.text);
      if (!x.usable || x.weight <= 1 + Number(x.guard) * extra) {
        continue;
      }
      if (!groups.has(key)) {
        groups.set(key, { item: x, n: 0 });
      }
      const def = groups.get(key);
      invariant.equal(x.weight, def.item.weight);
      invariant.equal(x.args.length, def.item.args.length);
      invariant.equal(x.guard, def.item.guard);
      def.n++;
      variants.set(x, def);
    }
    offered.push(options.filter((x) => variants.has(x)));
  }
  const free = files.reduce((n, f) => n + cover(f.options, extra).gain, 0);
  // Greedy pruning changes the optimum. Do not infer global optimality
  // when a rule would pay for itself under a different selection.
  const enabled = new Set(
    [...groups.values()].filter(
      ({ item: x, n }) =>
        n * (x.weight - 1 - extra * Number(x.guard)) > 1 + x.weight
    )
  );
  let kept,
    occurrences,
    iters = 0;
  for (;;) {
    iters++;
    occurrences = new Map();
    kept = offered.map((options) => {
      const { sites } = cover(
        options.filter((x) => enabled.has(variants.get(x))),
        extra
      );
      for (const x of sites) {
        const v = variants.get(x);
        occurrences.set(v, 1 + (occurrences.get(v) ?? 0));
      }
      return sites;
    });
    const before = enabled.size;
    for (const [def, n] of occurrences) {
      const x = def.item;
      if (n * (x.weight - 1 - extra * Number(x.guard)) <= 1 + x.weight) {
        enabled.delete(def);
      }
    }
    if (before === enabled.size) {
      break;
    }
  }
  const named = new Map(),
    library = {},
    programs = {};
  const families = new Set();
  let formal = 0,
    uses = 0,
    guarded = 0,
    gain = 0;
  for (const [def, n] of occurrences) {
    const x = def.item;
    const prefix = (x.guard ? "$when" : "$ask") + x.hint;
    let name = prefix,
      id = 1;
    while (Object.hasOwn(library, name)) {
      name = prefix + ++id;
    }
    named.set(def, name);
    library[name] = x.text;
    families.add(x.group);
    formal += x.args.length;
    uses += n;
    guarded += n * Number(x.guard);
    gain += n * (x.weight - 1 - extra * Number(x.guard)) - 1 - x.weight;
  }
  for (const [i, { file, source }] of files.entries()) {
    let text = "",
      start = 0;
    for (const x of kept[i]) {
      invariant.ok(x.start >= start);
      const name = named.get(variants.get(x));
      invariant.ok(name);
      text += `${source.slice(start, x.start) + name}(${x.args.join(", ")})`;
      start = x.end;
    }
    programs[file] = text + source.slice(start);
  }
  const varied = (m) => [...m.values()].filter((xs) => xs.size > 1).length;
  return {
    programs,
    library,
    plan: {
      extra,
      free,
      gain,
      iters,
      uses,
      guarded,
      formal,
      families: families.size,
      definitions: occurrences.size,
      shapes: varied(shapes),
      layouts: varied(layouts),
    },
  };
}
