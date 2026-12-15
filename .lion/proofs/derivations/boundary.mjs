// Compute conditions for the current selection of one known positive proof.
// No comparison with the assignments that actually select it is available here.
// A bit set represents a subset of the finite optional input facts.
import { ok, strictEqual } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { key } from "./capture.mjs";

export const contains = (a, b) => (a & b) === b;
function minimal(masks) {
  const distinct = [...new Set(masks)].sort((a, b) => a - b);
  return distinct.filter(
    (m) => !distinct.some((n) => n !== m && contains(m, n))
  );
}
export function boundaries({ atoms, apps }, groups, { optional, fixed }) {
  const n = optional.length,
    bases = n + fixed.length;
  ok(n < 31);
  const ids = new Map(atoms.map((a, i) => [key(a), i]));
  const group = atoms.map((a) => groups[a[0]] ?? a[0]);
  const local = (h, j) => group[h] === group[j];
  const rules = atoms.map((_, h) =>
    apps.flatMap((a, i) => (a.head === h ? [i] : []))
  );
  // In this experiment every head is derived and every base is given.
  ok(apps.every((a) => a.head >= bases));
  const memo = new Map();
  // A least derivation need not repeat an atom along any path. Allow up to
  // the number of atoms when entering a different recursive component.
  const full = atoms.length;
  function enables(i, limit) {
    if (limit < 0) {
      return [];
    }
    const { head, body } = apps[i];
    let result = [0];
    for (const j of body) {
      const part = support(j, local(head, j) ? limit - 1 : full);
      result = minimal(result.flatMap((x) => part.map((y) => x | y)));
    }
    return result;
  }
  function support(j, limit) {
    if (limit < 0) {
      return [];
    }
    if (j < bases) {
      return [j < n ? 2 ** j : 0];
    }
    const id = key([j, limit]);
    if (!memo.has(id)) {
      memo.set(id, minimal(rules[j].flatMap((i) => enables(i, limit))));
    }
    return memo.get(id);
  }
  return (tree) => {
    let required = 0;
    const all = [],
      root = [],
      priority = [];
    function visit(node) {
      const j = ids.get(key(node.fact));
      ok(j !== undefined);
      if (node.given) {
        ok(j < bases);
        if (j < n) {
          required |= 2 ** j;
        }
        return 0;
      }
      const body = node.because.map((p) => ids.get(key(p.fact)));
      const match = rules[j].filter(
        (i) => same(apps[i].body, body) && same(apps[i].source, node.rule)
      );
      strictEqual(match.length, 1);
      const chosen = match[0];
      let level = 0;
      for (const [k, child] of node.because.entries()) {
        const depth = visit(child);
        if (local(j, body[k])) {
          level = Math.max(level, depth + 1);
        }
      }
      for (const i of rules[j]) {
        if (i === chosen) {
          continue;
        }
        const beat = enables(i, i < chosen ? level : level - 1);
        all.push(...beat);
        if (node === tree) {
          root.push(...beat);
        }
        if (i < chosen) {
          priority.push(...enables(i, full));
        }
      }
      return level;
    }
    visit(tree);
    const remaining = (sets) => minimal(sets.map((m) => m & ~required));
    const forbidden = remaining(all);
    ok(!forbidden.includes(0));
    return {
      required,
      forbidden,
      root: remaining(root),
      priority: remaining(priority),
    };
  };
}
