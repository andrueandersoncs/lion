/**
 * Layer-B Worst-Case Optimal Multi-Way Trie / Free-Join Engine (`QueryAndSolverOpt.lean`).
 *
 * Implements variable-at-a-time Free-Join / Generic Join over canonical Lion `GroundAtom`
 * relations with:
 *  - Deduplicated multi-column prefix tries (`TrieRelation`) enforcing constant filters AND
 *    intra-atom repeated-variable equality (Lean R3 Risk 1),
 *  - Minimum-slice multi-way key intersection (`intersectAll_length_le_min`,
 *    `freeJoinCandidates_length_le_min`),
 *  - Ground / 0-variable atom validation before emitting matches,
 *  - Canonical body-slot `posKeys` reconstruction (`scatterSlots_canonical`).
 */
import {
  atomKey,
  type GroundAtom,
  type LogicArg,
  type RelGoal,
  type Val,
  valEq,
  valKey,
} from "@lionlang/core";

export interface TrieNode {
  /** Maps canonical `valKey(v)` -> `{ child, value }`. */
  readonly children: Map<
    string,
    { readonly child: TrieNode; readonly value: Val }
  >;
  /** Exact matching ground atoms at leaf depth (after all variable columns of the atom). */
  readonly leafAtoms: GroundAtom[];
}

export interface AtomTrie {
  readonly atomIndex: number;
  readonly goal: RelGoal;
  readonly root: TrieNode;
  /** Distinct variable names appearing in `goal`, ordered according to the global `varOrder`. */
  readonly varsInOrder: readonly string[];
}

export interface FreeJoinMatch {
  readonly env: ReadonlyMap<string, Val>;
  /** Canonical `atomKey` for each input goal in original `goals` order. */
  readonly posKeys: readonly string[];
}

const emptyTrieNode = (): TrieNode => ({ children: new Map(), leafAtoms: [] });

/**
 * Selects a deterministic minimum-cardinality / highest-degree variable order for Free-Join.
 * Variables participating in more atoms (and smaller relations) come first so cyclic joins
 * (e.g., triangles `R(x,y), S(y,z), T(z,x)`) intersect tightly at every level.
 */
export const selectFreeJoinVarOrder = (
  goals: readonly RelGoal[],
  atomsByRel: ReadonlyMap<string, readonly GroundAtom[]>
): readonly string[] => {
  const degree = new Map<string, number>();
  const minCard = new Map<string, number>();
  for (const g of goals) {
    const card = atomsByRel.get(g.rel)?.length ?? 0;
    const localVars = new Set<string>();
    for (const a of g.args) {
      if (a.tag === "var") {
        localVars.add(a.name);
      }
    }
    for (const v of localVars) {
      degree.set(v, (degree.get(v) ?? 0) + 1);
      const prev = minCard.get(v);
      if (prev === undefined || card < prev) {
        minCard.set(v, card);
      }
    }
  }
  return [...degree.keys()].sort((a, b) => {
    const ca = minCard.get(a) ?? 0;
    const cb = minCard.get(b) ?? 0;
    if (ca !== cb) {
      return ca - cb;
    }
    const da = degree.get(a) ?? 0;
    const db = degree.get(b) ?? 0;
    if (da !== db) {
      return db - da;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  });
};

/**
 * Builds a filtered, deduplicated multi-column trie for a single `RelGoal` aligned to
 * `varOrder`, enforcing BOTH constant arguments AND intra-atom repeated-variable equalities
 * (`R(?x, ?x)` rejects tuples where col 0 ≠ col 1 before insertion!).
 */
export const buildAtomTrie = (
  goal: RelGoal,
  atomIndex: number,
  atoms: readonly GroundAtom[],
  varOrder: readonly string[]
): AtomTrie => {
  const varPositions = new Map<string, number[]>();
  const constPositions: [number, Val][] = [];
  for (let i = 0; i < goal.args.length; i++) {
    const arg = goal.args[i] as LogicArg;
    if (arg.tag === "val") {
      constPositions.push([i, arg.value]);
    } else {
      const list = varPositions.get(arg.name) ?? [];
      list.push(i);
      varPositions.set(arg.name, list);
    }
  }
  const seenOrder = new Set<string>();
  for (const v of varOrder) {
    if (seenOrder.has(v)) {
      throw new Error(`buildAtomTrie: duplicate variable "${v}" in varOrder`);
    }
    seenOrder.add(v);
  }
  for (const v of varPositions.keys()) {
    if (!seenOrder.has(v)) {
      throw new Error(`buildAtomTrie: variable "${v}" missing from varOrder`);
    }
  }
  const varsInOrder = varOrder.filter((v) => varPositions.has(v));
  const root = emptyTrieNode();

  for (const atom of atoms) {
    if (atom.rel !== goal.rel || atom.args.length !== goal.args.length) {
      continue;
    }
    // 1. Check all constant positions
    let ok = true;
    for (const [pos, expected] of constPositions) {
      if (!valEq(atom.args[pos] as Val, expected)) {
        ok = false;
        break;
      }
    }
    if (!ok) {
      continue;
    }
    // 2. Enforce intra-atom repeated-variable equality (e.g., R(?x, ?x))
    for (const positions of varPositions.values()) {
      if (positions.length > 1) {
        const firstVal = atom.args[positions[0] as number] as Val;
        for (let k = 1; k < positions.length; k++) {
          if (!valEq(atom.args[positions[k] as number] as Val, firstVal)) {
            ok = false;
            break;
          }
        }
        if (!ok) {
          break;
        }
      }
    }
    if (!ok) {
      continue;
    }
    // 3. Insert tuple along `varsInOrder`
    let cur = root;
    for (const v of varsInOrder) {
      const pos = (varPositions.get(v) as number[])[0] as number;
      const val = atom.args[pos] as Val;
      const key = valKey(val);
      let entry = cur.children.get(key);
      if (entry === undefined) {
        entry = { child: emptyTrieNode(), value: val };
        cur.children.set(key, entry);
      }
      cur = entry.child;
    }
    if (cur.leafAtoms.length === 0) {
      cur.leafAtoms.push(atom);
    }
  }
  return { atomIndex, goal, root, varsInOrder };
};

/**
 * Evaluates a conjunctive multi-way positive join via Worst-Case Optimal Free-Join /
 * Generic Join over deduplicated per-atom tries.
 *
 * Guarantees exact equivalence to nested-loop join (`freeJoin_sound`, `freeJoin_complete`),
 * minimum-slice multi-way intersection (`freeJoinCandidates_length_le_min`), and canonical
 * `posKeys` ordering (`scatterSlots_canonical`).
 */
export const evalFreeJoin = (
  goals: readonly RelGoal[],
  atoms: readonly GroundAtom[],
  customVarOrder?: readonly string[]
): readonly FreeJoinMatch[] => {
  if (customVarOrder !== undefined) {
    const seen = new Set<string>();
    for (const v of customVarOrder) {
      if (seen.has(v)) {
        throw new Error(`evalFreeJoin: duplicate variable "${v}" in varOrder`);
      }
      seen.add(v);
    }
  }
  if (goals.length === 0) {
    return [{ env: new Map(), posKeys: [] }];
  }
  const atomsByRel = new Map<string, GroundAtom[]>();
  for (const a of atoms) {
    let list = atomsByRel.get(a.rel);
    if (list === undefined) {
      list = [];
      atomsByRel.set(a.rel, list);
    }
    list.push(a);
  }

  const varOrder =
    customVarOrder === undefined
      ? selectFreeJoinVarOrder(goals, atomsByRel)
      : customVarOrder;

  const tries = goals.map((g, idx) =>
    buildAtomTrie(g, idx, atomsByRel.get(g.rel) ?? [], varOrder)
  );

  // Immediately verify every ground (0-variable) atom has at least one matching tuple
  for (const tr of tries) {
    if (tr.varsInOrder.length === 0 && tr.root.leafAtoms.length === 0) {
      return [];
    }
  }

  // Group tries by the variable they advance at each `varOrder` depth
  const results: FreeJoinMatch[] = [];
  const cursors: TrieNode[] = tries.map((tr) => tr.root);
  const varDepths: number[] = tries.map(() => 0);
  const env = new Map<string, Val>();

  const emitLeaves = (atomIdx: number, accKeys: string[]): void => {
    if (atomIdx === tries.length) {
      results.push({ env: new Map(env), posKeys: [...accKeys] });
      return;
    }
    const leaf = (cursors[atomIdx] as TrieNode).leafAtoms;
    const seenKeys = new Set<string>();
    for (const a of leaf) {
      const k = atomKey(a.rel, a.args);
      if (seenKeys.has(k)) {
        continue;
      }
      seenKeys.add(k);
      accKeys[atomIdx] = k;
      emitLeaves(atomIdx + 1, accKeys);
    }
  };

  const recurse = (varIdx: number): void => {
    if (varIdx === varOrder.length) {
      for (let i = 0; i < tries.length; i++) {
        if ((cursors[i] as TrieNode).leafAtoms.length === 0) {
          return;
        }
      }
      emitLeaves(0, new Array<string>(tries.length));
      return;
    }
    const v = varOrder[varIdx] as string;
    const active: number[] = [];
    let smallestIdx = -1;
    let smallestSize = Number.POSITIVE_INFINITY;
    for (let i = 0; i < tries.length; i++) {
      const tr = tries[i] as AtomTrie;
      const d = varDepths[i] as number;
      if (tr.varsInOrder[d] === v) {
        active.push(i);
        const sz = (cursors[i] as TrieNode).children.size;
        if (sz === 0) {
          return;
        }
        if (sz < smallestSize) {
          smallestSize = sz;
          smallestIdx = i;
        }
      }
    }
    if (active.length === 0) {
      recurse(varIdx + 1);
      return;
    }

    // Multi-way intersection driven by the smallest trie slice (`freeJoinCandidates_length_le_min`)
    const driver = (cursors[smallestIdx] as TrieNode).children;
    for (const [key, driverEntry] of driver) {
      let inAll = true;
      for (const ai of active) {
        if (
          ai !== smallestIdx &&
          !(cursors[ai] as TrieNode).children.has(key)
        ) {
          inAll = false;
          break;
        }
      }
      if (!inAll) {
        continue;
      }
      const savedCursors: TrieNode[] = [];
      for (const ai of active) {
        const prev = cursors[ai] as TrieNode;
        savedCursors.push(prev);
        cursors[ai] = (
          prev.children.get(key) as {
            readonly child: TrieNode;
            readonly value: Val;
          }
        ).child;
        varDepths[ai] = (varDepths[ai] as number) + 1;
      }
      env.set(v, driverEntry.value);
      recurse(varIdx + 1);
      env.delete(v);
      for (let k = 0; k < active.length; k++) {
        const ai = active[k] as number;
        cursors[ai] = savedCursors[k] as TrieNode;
        varDepths[ai] = (varDepths[ai] as number) - 1;
      }
    }
  };

  recurse(0);
  return results;
};
