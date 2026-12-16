/**
 * Exact BigInt-weighted Z-set abelian group, DBSP bilinear incremental join,
 * and CALM 3-way merge algebra corresponding to `CalmZSet.lean`.
 */

export type ZSet<K extends string = string> = ReadonlyMap<K, bigint>;

export const zZero = <K extends string = string>(): ZSet<K> =>
  new Map<K, bigint>();

export const zSingle = <K extends string = string>(
  key: K,
  weight: bigint
): ZSet<K> => {
  const m = new Map<K, bigint>();
  if (weight !== 0n) {
    m.set(key, weight);
  }
  return m;
};

export const zFromEntries = <K extends string = string>(
  entries: Iterable<readonly [K, bigint]>
): ZSet<K> => {
  const m = new Map<K, bigint>();
  for (const [k, w] of entries) {
    const next = (m.get(k) ?? 0n) + w;
    if (next === 0n) {
      m.delete(k);
    } else {
      m.set(k, next);
    }
  }
  return m;
};

export const zWeight = <K extends string>(z: ZSet<K>, key: K): bigint =>
  z.get(key) ?? 0n;

export const zAdd = <K extends string>(a: ZSet<K>, b: ZSet<K>): ZSet<K> => {
  const out = new Map<K, bigint>(a);
  for (const [k, bw] of b) {
    const next = (out.get(k) ?? 0n) + bw;
    if (next === 0n) {
      out.delete(k);
    } else {
      out.set(k, next);
    }
  }
  return out;
};

export const zNeg = <K extends string>(a: ZSet<K>): ZSet<K> => {
  const out = new Map<K, bigint>();
  for (const [k, w] of a) {
    if (w !== 0n) {
      out.set(k, -w);
    }
  }
  return out;
};

export const zSub = <K extends string>(a: ZSet<K>, b: ZSet<K>): ZSet<K> =>
  zAdd(a, zNeg(b));

export const zScale = <K extends string>(c: bigint, a: ZSet<K>): ZSet<K> => {
  if (c === 0n) {
    return zZero();
  }
  const out = new Map<K, bigint>();
  for (const [k, w] of a) {
    const prod = c * w;
    if (prod !== 0n) {
      out.set(k, prod);
    }
  }
  return out;
};

export const zIsPos = <K extends string>(z: ZSet<K>): boolean => {
  for (const w of z.values()) {
    if (w < 0n) {
      return false;
    }
  }
  return true;
};

export const zLe = <K extends string>(a: ZSet<K>, b: ZSet<K>): boolean => {
  for (const [k, aw] of a) {
    if (aw > (b.get(k) ?? 0n)) {
      return false;
    }
  }
  for (const [k, bw] of b) {
    if ((a.get(k) ?? 0n) > bw) {
      return false;
    }
  }
  return true;
};

export const zEq = <K extends string>(a: ZSet<K>, b: ZSet<K>): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  for (const [k, aw] of a) {
    if (b.get(k) !== aw) {
      return false;
    }
  }
  return true;
};

export const zTotal = <K extends string>(z: ZSet<K>): bigint => {
  let sum = 0n;
  for (const w of z.values()) {
    sum += w;
  }
  return sum;
};

export const zFilter = <K extends string>(
  z: ZSet<K>,
  pred: (key: K) => boolean
): ZSet<K> => {
  const out = new Map<K, bigint>();
  for (const [k, w] of z) {
    if (w !== 0n && pred(k)) {
      out.set(k, w);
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
    const bk = fn(k);
    const next = (out.get(bk) ?? 0n) + w;
    if (next === 0n) {
      out.delete(bk);
    } else {
      out.set(bk, next);
    }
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
      const k = pairKey(ka, kb);
      const next = (out.get(k) ?? 0n) + wa * wb;
      if (next === 0n) {
        out.delete(k);
      } else {
        out.set(k, next);
      }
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
export const zDistinctPos = <K extends string>(z: ZSet<K>): ZSet<K> => {
  const out = new Map<K, bigint>();
  for (const [k, w] of z) {
    if (w > 0n) {
      out.set(k, 1n);
    }
  }
  return out;
};
