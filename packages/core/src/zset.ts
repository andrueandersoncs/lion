/**
 * Exact BigInt-weighted Z-set abelian group, DBSP discrete-time stream algebra,
 * O(|delta|) distinct-positive delta, proof-guided DRed over-deletion, and CALM
 * 3-way merge algebra corresponding to `CalmZSet.lean` and `IncrementalWfs.lean`.
 */

export type ZSet<K extends string = string> = ReadonlyMap<K, bigint>;

const addEntry = <K>(m: Map<K, bigint>, k: K, w: bigint): void => {
  const next = (m.get(k) ?? 0n) + w;
  if (next === 0n) {
    m.delete(k);
  } else {
    m.set(k, next);
  }
};

export const zZero = <K extends string = string>(): ZSet<K> => new Map();
export const zSingle = <K extends string = string>(
  key: K,
  weight: bigint
): ZSet<K> => (weight === 0n ? new Map() : new Map([[key, weight]]));
export const zWeight = <K extends string>(z: ZSet<K>, key: K): bigint =>
  z.get(key) ?? 0n;
export const zNeg = <K extends string>(a: ZSet<K>): ZSet<K> => zScale(-1n, a);
export const zSub = <K extends string>(a: ZSet<K>, b: ZSet<K>): ZSet<K> =>
  zAdd(a, zNeg(b));
export const zIsPos = <K extends string>(z: ZSet<K>): boolean =>
  [...z.values()].every((w) => w >= 0n);
export const zLe = <K extends string>(a: ZSet<K>, b: ZSet<K>): boolean =>
  [...a].every(([k, w]) => w <= (b.get(k) ?? 0n)) &&
  [...b].every(([k, w]) => (a.get(k) ?? 0n) <= w);
export const zEq = <K extends string>(a: ZSet<K>, b: ZSet<K>): boolean =>
  a.size === b.size && [...a].every(([k, w]) => b.get(k) === w);
export const zTotal = <K extends string>(z: ZSet<K>): bigint =>
  [...z.values()].reduce((acc, w) => acc + w, 0n);
export const zFilter = <K extends string>(
  z: ZSet<K>,
  pred: (key: K) => boolean
): ZSet<K> => new Map([...z].filter(([k, w]) => w !== 0n && pred(k)));

export const zFromEntries = <K extends string = string>(
  entries: Iterable<readonly [K, bigint]>
): ZSet<K> => {
  const m = new Map<K, bigint>();
  for (const [k, w] of entries) {
    addEntry(m, k, w);
  }
  return m;
};

export const zAdd = <K extends string>(a: ZSet<K>, b: ZSet<K>): ZSet<K> => {
  const out = new Map<K, bigint>(a);
  for (const [k, bw] of b) {
    addEntry(out, k, bw);
  }
  return out;
};

export const zScale = <K extends string>(c: bigint, a: ZSet<K>): ZSet<K> => {
  const out = new Map<K, bigint>();
  if (c !== 0n) {
    for (const [k, w] of a) {
      addEntry(out, k, c * w);
    }
  }
  return out;
};

export const zMap = <A extends string, B extends string>(
  z: ZSet<A>,
  fn: (key: A) => B
): ZSet<B> => {
  const out = new Map<B, bigint>();
  for (const [k, w] of z) {
    addEntry(out, fn(k), w);
  }
  return out;
};

/** Exact Z-set relational product / join (satisfies DBSP bilinear incremental law). */
export const zJoin = <A extends string, B extends string>(
  a: ZSet<A>,
  b: ZSet<B>,
  pairKey: (x: A, y: B) => string = (x, y) => `${x}\u0000${y}`
): ZSet<string> => {
  const out = new Map<string, bigint>();
  for (const [ka, wa] of a) {
    for (const [kb, wb] of b) {
      addEntry(out, pairKey(ka, kb), wa * wb);
    }
  }
  return out;
};

/** Incremental DBSP bilinear join delta: Δ(a ⋈ b) = Δa ⋈ b + a ⋈ Δb + Δa ⋈ Δb. */
export const zJoinDelta = <A extends string, B extends string>(
  a: ZSet<A>,
  da: ZSet<A>,
  b: ZSet<B>,
  db: ZSet<B>,
  pairKey?: (x: A, y: B) => string
): ZSet<string> =>
  zAdd(
    zAdd(zJoin(da, b, pairKey), zJoin(a, db, pairKey)),
    zJoin(da, db, pairKey)
  );

/** Exact 3-way CALM Z-set merge: base + (left - base) + (right - base). */
export const zMerge3 = <K extends string>(
  base: ZSet<K>,
  left: ZSet<K>,
  right: ZSet<K>
): ZSet<K> => zAdd(base, zAdd(zSub(left, base), zSub(right, base)));

/** Distinct positive support projection (set semantics over positive weights). */
export const zDistinctPos = <K extends string>(z: ZSet<K>): ZSet<K> =>
  new Map([...z].filter(([, w]) => w > 0n).map(([k]) => [k, 1n]));

/** O(|delta|) incremental DBSP `distinct^Δ(prev, delta)` matching `zDistinctDelta_exact`. */
export const zDistinctDelta = <K extends string>(
  prev: ZSet<K>,
  delta: ZSet<K>
): ZSet<K> => {
  const out = new Map<K, bigint>();
  for (const [k, dw] of delta) {
    const pw = prev.get(k) ?? 0n;
    const nw = pw + dw;
    if (pw <= 0n && nw > 0n) {
      out.set(k, 1n);
    } else if (pw > 0n && nw <= 0n) {
      out.set(k, -1n);
    }
  }
  return out;
};

/** DBSP discrete-time stream delay `z⁻¹`, integration `I`, and differentiation `D`. */
export const zDelayStream = <K extends string>(
  stream: readonly ZSet<K>[]
): readonly ZSet<K>[] =>
  stream.map((_, i) =>
    i === 0 ? zZero<K>() : zAdd(zZero<K>(), stream[i - 1] as ZSet<K>)
  );
export const zIntegrateStream = <K extends string>(
  stream: readonly ZSet<K>[]
): readonly ZSet<K>[] => {
  let acc: ZSet<K> = zZero<K>();
  return stream.map((s) => (acc = zAdd(acc, s)));
};
export const zDifferentiateStream = <K extends string>(
  stream: readonly ZSet<K>[]
): readonly ZSet<K>[] =>
  stream.map((s, i) =>
    i === 0 ? zAdd(zZero<K>(), s) : zSub(s, stream[i - 1] as ZSet<K>)
  );

/** Exact DBSP incremental bilinear join stream `da[t] ⋈ I(db)[t] + z⁻¹(I(da))[t] ⋈ db[t]`. */
export const zJoinDeltaStream = <A extends string, B extends string>(
  da: readonly ZSet<A>[],
  db: readonly ZSet<B>[],
  pairKey?: (x: A, y: B) => string
): readonly ZSet<string>[] => {
  let [accA, accB]: [ZSet<A>, ZSet<B>] = [zZero(), zZero()];
  return Array.from({ length: Math.max(da.length, db.length) }, (_, t) => {
    const [curDa, curDb] = [da[t] ?? zZero<A>(), db[t] ?? zZero<B>()];
    accB = zAdd(accB, curDb);
    const out = zAdd(zJoin(curDa, accB, pairKey), zJoin(accA, curDb, pairKey));
    accA = zAdd(accA, curDa);
    return out;
  });
};

/** Proof-guided DRed over-deletion: transitively marks deleted keys and dependent derived keys. */
export const zDredOverDelete = (
  deletedBaseKeys: ReadonlySet<string>,
  proofPosKeys: ReadonlyMap<string, readonly string[]>
): Set<string> => {
  const overDel = new Set<string>(deletedBaseKeys);
  if (overDel.size === 0) {
    return overDel;
  }
  const depToHeads = new Map<string, string[]>();
  for (const [head, posKeys] of proofPosKeys) {
    for (const pk of posKeys) {
      const list = depToHeads.get(pk) ?? [];
      list.push(head);
      depToHeads.set(pk, list);
    }
  }
  const queue = [...overDel];
  for (const k of queue) {
    for (const h of depToHeads.get(k) ?? []) {
      if (!overDel.has(h)) {
        overDel.add(h);
        queue.push(h);
      }
    }
  }
  return overDel;
};
