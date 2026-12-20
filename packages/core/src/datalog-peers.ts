/**
 * Order-independent EGD compound-peer synthesis via iterated Tarjan SCC + intra-SCC exit-rank
 * cycle peeling, Kahn topological multi-peer expansion, and cycle-safe `hi`-only class seeds.
 */
import {
  buildCycleOracle,
  compoundHeadArgs,
  computeSccIds,
  createEgdClassIndex,
  hasUnknownVal,
  pushMap,
  substByRep,
  walkUniqueSubVals,
} from "./datalog-egd.ts";
import type { CongruenceEngine, FTerm } from "./euf-chase.ts";
import { containsHole, type Val, valEq, valKey } from "./value.ts";

export type SeedKind = "hiClass" | "hiVal" | "loClass" | "loVal";

/** Tracks prefix-scoped and persistent WFS congruence-bridge restart seeds with sticky pruning. */
export const createWfsSeedTracker = () => {
  const mk = () =>
    new Map<string, { maxIter: number; sticky?: boolean; readonly val: Val }>();
  const seeds = { hiClass: mk(), hiVal: mk(), loClass: mk(), loVal: mk() };
  const lastPrune = new Map<SeedKind, Set<string>>();
  const singlePrune = new Set<SeedKind>();
  const LO = ["loClass", "loVal"] as const;
  const add =
    (kind: SeedKind, limit: number) =>
    (vk: string, val: Val): boolean => {
      const m = seeds[kind];
      const prev = m.get(vk);
      if (prev && prev.maxIter >= limit) {
        return false;
      }
      const lp = lastPrune.get(kind);
      if (lp?.has(vk) && lp.size > 1) {
        singlePrune.add(kind);
      }
      const sticky = Boolean(prev?.sticky || (lp?.size === 1 && lp.has(vk)));
      m.set(vk, {
        maxIter:
          prev && kind.startsWith("lo") ? Number.POSITIVE_INFINITY : limit,
        ...(sticky ? { sticky } : {}),
        val,
      });
      return true;
    };
  return {
    add,
    clearLastPrune: () => lastPrune.clear(),
    promoteExpiredLo: (iter: number): boolean =>
      LO.some(
        (k) =>
          [...seeds[k]].filter(
            ([vk, ps]) => ps.maxIter <= iter && add(k, iter + 1)(vk, ps.val)
          ).length > 0
      ),
    prune: (
      kind: SeedKind,
      iter: number,
      live?: ReadonlySet<string>
    ): boolean => {
      const m = seeds[kind];
      const dead = [...m]
        .filter(([vk, ps]) => ps.maxIter > iter && !ps.sticky && !live?.has(vk))
        .map(([vk]) => vk)
        .sort();
      if (dead.length === 0) {
        return false;
      }
      const toDrop = singlePrune.has(kind) ? [dead[0] as string] : dead;
      for (const vk of toDrop) {
        const ps = m.get(vk);
        if (iter === 0) {
          m.delete(vk);
        } else if (ps) {
          ps.maxIter = iter;
        }
      }
      lastPrune.set(kind, new Set(toDrop));
      return true;
    },
    resetLo: () => {
      for (const k of LO) {
        seeds[k].clear();
        lastPrune.delete(k);
        singlePrune.delete(k);
      }
    },
    seeds,
  };
};

const MAX_NORM_NODES = 4096;
const MAX_TOTAL_NORM_NODES = 65_536;
const MAX_CLASS_NORMS = 64;
const EMPTY_SIZES: ReadonlyMap<string, number> = new Map();

interface PeerCand {
  readonly deps: readonly string[];
  readonly rep: string;
  readonly val: Val;
}

/** Iterated Tarjan SCC + intra-SCC exit-rank peel until surviving dependencies form a DAG. */
const peelCyclicCands = (rawCands: readonly PeerCand[]): PeerCand[] => {
  let cur = rawCands.filter((rc) => !rc.deps.includes(rc.rep));
  while (cur.length > 0) {
    const byRep = new Map<string, number[]>();
    for (let i = 0; i < cur.length; i++) {
      pushMap(byRep, (cur[i] as PeerCand).rep, i);
    }
    const adj = new Map<string, string[]>();
    for (const [rep, cids] of byRep) {
      adj.set(rep, [
        ...new Set(
          cids.flatMap((ci) =>
            (cur[ci] as PeerCand).deps.filter((d) => byRep.has(d))
          )
        ),
      ]);
    }
    const scc = computeSccIds(adj);
    const sccMembers = new Map<number, string[]>();
    for (const [rep, sid] of scc) {
      pushMap(sccMembers, sid, rep);
    }
    const drop = new Set<number>();
    for (const [sid, members] of sccMembers) {
      if (members.length <= 1) {
        continue;
      }
      const rank = new Map<string, number>();
      for (let lvl = 0; ; lvl++) {
        const next = members.filter(
          (rep) =>
            !rank.has(rep) &&
            (byRep.get(rep) ?? []).some((ci) =>
              (cur[ci] as PeerCand).deps.every(
                (d) =>
                  !byRep.has(d) ||
                  scc.get(d) !== sid ||
                  (rank.get(d) ?? Number.POSITIVE_INFINITY) < lvl
              )
            )
        );
        if (next.length === 0) {
          break;
        }
        for (const rep of next) {
          rank.set(rep, lvl);
        }
      }
      const upward: number[] = [];
      const horiz: number[] = [];
      let droppedUnranked = false;
      for (const rep of members) {
        const rr = rank.get(rep);
        for (const ci of byRep.get(rep) ?? []) {
          const intra = (cur[ci] as PeerCand).deps.filter(
            (d) => byRep.has(d) && scc.get(d) === sid
          );
          if (rr === undefined || intra.some((d) => !rank.has(d))) {
            drop.add(ci);
            droppedUnranked = true;
          } else if (intra.some((d) => (rank.get(d) as number) > rr)) {
            upward.push(ci);
          } else if (intra.some((d) => rank.get(d) === rr)) {
            horiz.push(ci);
          }
        }
      }
      if (!droppedUnranked) {
        for (const ci of upward.length > 0 ? upward : horiz) {
          drop.add(ci);
        }
      }
    }
    if (drop.size === 0) {
      break;
    }
    cur = cur.filter((_, i) => !drop.has(i));
  }
  return cur;
};

const EMPTY_PEERS = {
  normVals: [] as readonly Val[],
  overflow: false,
  peers: [] as readonly Val[],
  peersBySrc: new Map<string, ReadonlySet<string>>(),
  usedNormsByPeer: new Map<string, readonly Val[]>(),
};

/** Rewrites unknown-bearing compounds into ALL acyclic EGD-congruent normal forms via Kahn DAG expansion. */
export const concreteCompoundPeers = (
  vals: Iterable<Val>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm,
  extraClassSeeds?: ReadonlyMap<string, Val>,
  cyclicSeedProduced?: Set<string>,
  isCyclicVal?: (v: Val) => boolean
) => {
  const emptyRes = (overflow: boolean) => ({ ...EMPTY_PEERS, overflow });
  if (cong.eqs.length === 0) {
    return EMPTY_PEERS;
  }
  const valList = [...vals];
  for (const src of [valList, egdVals, extraClassSeeds?.values() ?? []]) {
    for (const v of src) {
      if (!containsHole(v)) {
        cong.register(valToTerm(v));
      }
    }
  }
  const cycCheck =
    isCyclicVal ?? buildCycleOracle(cong, egdVals, valToTerm).valReachesCycle;
  const idx = createEgdClassIndex(cong, egdVals, valToTerm);
  const egdReps = new Set<string>();
  const rawByRep = new Map<string, [string, Val][]>();
  for (const [rep, bucket] of idx.entries()) {
    egdReps.add(rep);
    const list = [...bucket].filter(
      ([, mv]) =>
        !containsHole(mv) &&
        mv.tag !== "unknown" &&
        !(compoundHeadArgs(mv) !== undefined && cycCheck(mv))
    );
    if (list.length > 0) {
      list.sort(([a, va], [b, vb]) => {
        const d = (hasUnknownVal(va) ? 1 : 0) - (hasUnknownVal(vb) ? 1 : 0);
        return d === 0 ? (a < b ? -1 : a > b ? 1 : 0) : d;
      });
      rawByRep.set(rep, list);
    }
  }
  const rawCands: PeerCand[] = [];
  for (const [rep, list] of rawByRep) {
    for (const [, peer] of list) {
      const depSet = new Set<string>();
      walkUniqueSubVals([peer], (sub) => {
        if (sub.tag === "unknown") {
          const d = cong.find(cong.register(valToTerm(sub)));
          if (rawByRep.has(d)) {
            depSet.add(d);
          }
        }
      });
      rawCands.push({ deps: [...depSet], rep, val: peer });
    }
  }
  const okByRep = new Map<string, PeerCand[]>();
  for (const rc of peelCyclicCands(rawCands)) {
    pushMap(okByRep, rc.rep, rc);
  }
  const dagOut = new Map<string, number>();
  const dagRev = new Map<string, string[]>();
  const p2Queue: string[] = [];
  for (const [rep, list] of okByRep) {
    const dset = new Set(
      list.flatMap((rc) => rc.deps.filter((d) => okByRep.has(d)))
    );
    dagOut.set(rep, dset.size);
    if (dset.size === 0) {
      p2Queue.push(rep);
    }
    for (const d of dset) {
      pushMap(dagRev, d, rep);
    }
  }
  const normByRep = new Map<string, readonly Val[]>();
  const maxSizeByRep = new Map<string, number>();
  const expandedSize = (
    v: Val,
    env: ReadonlyMap<string, number>,
    work: { n: number },
    frozenKeys?: ReadonlySet<string>
  ): number => {
    if (--work.n <= 0) {
      return MAX_NORM_NODES + 1;
    }
    const isFrozen = frozenKeys?.has(valKey(v)) ?? false;
    if (v.tag === "unknown") {
      return isFrozen
        ? 1
        : (env.get(cong.find(cong.register(valToTerm(v)))) ?? 1);
    }
    const ha = compoundHeadArgs(v);
    if (ha === undefined) {
      return 1;
    }
    const childEnv = isFrozen ? EMPTY_SIZES : env;
    const childFrozen = isFrozen ? undefined : frozenKeys;
    let sum = 1;
    for (const c of ha[1]) {
      sum += expandedSize(c, childEnv, work, childFrozen);
      if (sum > MAX_NORM_NODES) {
        return sum;
      }
    }
    return sum;
  };
  let totalNodes = 0;
  const expandVal = (
    v: Val,
    table: ReadonlyMap<string, readonly Val[]>,
    sizes: ReadonlyMap<string, number>,
    frozenKeys?: ReadonlySet<string>
  ) => {
    const uReps: string[] = [];
    const seenR = new Set<string>();
    const collectUnfrozen = (cur: Val): void => {
      if (frozenKeys?.has(valKey(cur))) {
        return;
      }
      if (cur.tag === "unknown") {
        const r = cong.find(cong.register(valToTerm(cur)));
        if (table.has(r) && !seenR.has(r)) {
          seenR.add(r);
          uReps.push(r);
        }
      } else {
        for (const c of compoundHeadArgs(cur)?.[1] ?? []) {
          collectUnfrozen(c);
        }
      }
    };
    collectUnfrozen(v);
    let envs: Map<string, Val>[] = uReps.length > 0 ? [new Map()] : [];
    for (const r of uReps) {
      const opts = table.get(r) as readonly Val[];
      if (envs.length * opts.length > MAX_CLASS_NORMS) {
        return undefined;
      }
      envs = envs.flatMap((e) => opts.map((o) => new Map(e).set(r, o)));
    }
    const sz = expandedSize(v, sizes, { n: MAX_NORM_NODES + 1 }, frozenKeys);
    const total = sz * Math.max(1, envs.length);
    if (sz > MAX_NORM_NODES || totalNodes + total > MAX_TOTAL_NORM_NODES) {
      return undefined;
    }
    totalNodes += total;
    return {
      envs,
      sz,
      vals:
        uReps.length === 0
          ? [v]
          : envs.map((e) => substByRep(v, e, cong, valToTerm, frozenKeys)),
    };
  };
  for (const rep of p2Queue) {
    const uniq = new Map<string, Val>();
    let maxSz = 1;
    for (const rc of okByRep.get(rep) ?? []) {
      const res = expandVal(rc.val, normByRep, maxSizeByRep);
      if (res === undefined) {
        return emptyRes(true);
      }
      maxSz = Math.max(maxSz, res.sz);
      for (const b of res.vals) {
        if (compoundHeadArgs(b) !== undefined && cycCheck(b)) {
          continue;
        }
        uniq.set(valKey(b), b);
        if (uniq.size > MAX_CLASS_NORMS) {
          return emptyRes(true);
        }
      }
    }
    if (uniq.size > 0) {
      normByRep.set(rep, [...uniq.values()]);
      maxSizeByRep.set(rep, maxSz);
    }
    for (const parent of dagRev.get(rep) ?? []) {
      const rem = (dagOut.get(parent) ?? 0) - 1;
      dagOut.set(parent, rem);
      if (rem === 0) {
        p2Queue.push(parent);
      }
    }
  }
  const setMax = (m: Map<string, number>, k: string, sz: number) =>
    m.set(k, Math.max(m.get(k) ?? 1, sz));
  const cyclicByRep = new Map<string, readonly Val[]>();
  const cyclicSizeByRep = new Map<string, number>();
  if (extraClassSeeds !== undefined) {
    const validSeeds: {
      rep: string;
      sz: number;
      v: Val;
      vDeps: ReadonlySet<string>;
    }[] = [];
    const seenSeed = new Set<string>();
    const combinedAdj = new Map<string, Set<string>>();
    const addAdj = (rep: string, vs: readonly Val[]): Set<string> => {
      const ds = combinedAdj.get(rep) ?? new Set<string>();
      const local = new Set<string>();
      walkUniqueSubVals(vs, (sub) => {
        if (sub.tag === "unknown") {
          const d = cong.find(cong.register(valToTerm(sub)));
          ds.add(d);
          local.add(d);
        }
      });
      combinedAdj.set(rep, ds);
      return local;
    };
    for (const [rep, list] of normByRep) {
      addAdj(rep, list);
    }
    for (const [vk, v] of extraClassSeeds) {
      if (containsHole(v) || v.tag === "unknown" || seenSeed.has(vk)) {
        continue;
      }
      const rep = cong.find(cong.register(valToTerm(v)));
      if (
        !egdReps.has(rep) ||
        (normByRep.get(rep) ?? []).some((p) => valKey(p) === vk)
      ) {
        continue;
      }
      const sz = expandedSize(v, EMPTY_SIZES, { n: MAX_NORM_NODES + 1 });
      if (sz > MAX_NORM_NODES || totalNodes + sz > MAX_TOTAL_NORM_NODES) {
        return emptyRes(true);
      }
      seenSeed.add(vk);
      totalNodes += sz;
      validSeeds.push({ rep, sz, v, vDeps: addAdj(rep, [v]) });
    }
    const seedScc = computeSccIds(
      new Map([...combinedAdj].map(([r, s]) => [r, [...s]]))
    );
    for (const sd of validSeeds) {
      const prevNorm = normByRep.get(sd.rep) ?? [];
      const prevCyc = cyclicByRep.get(sd.rep) ?? [];
      if (prevNorm.length + prevCyc.length + 1 > MAX_CLASS_NORMS) {
        return emptyRes(true);
      }
      const rScc = seedScc.get(sd.rep);
      const isCyclic =
        (compoundHeadArgs(sd.v) !== undefined && cycCheck(sd.v)) ||
        [...sd.vDeps].some(
          (d) => d === sd.rep || (rScc !== undefined && seedScc.get(d) === rScc)
        );
      if (isCyclic) {
        cyclicByRep.set(sd.rep, [...prevCyc, sd.v]);
        setMax(cyclicSizeByRep, sd.rep, sd.sz);
      } else {
        normByRep.set(sd.rep, [...prevNorm, sd.v]);
        setMax(maxSizeByRep, sd.rep, sd.sz);
      }
    }
    if (cyclicByRep.size > 0) {
      const cycSccs = new Set(
        [...cyclicByRep.keys()]
          .map((r) => seedScc.get(r))
          .filter((sid): sid is number => sid !== undefined)
      );
      for (const [r, list] of [...normByRep.entries()]) {
        const sid = seedScc.get(r);
        if (!(cyclicByRep.has(r) || (sid !== undefined && cycSccs.has(sid)))) {
          continue;
        }
        const move: Val[] = [];
        const keep: Val[] = [];
        for (const mv of list) {
          (compoundHeadArgs(mv) !== undefined && hasUnknownVal(mv)
            ? move
            : keep
          ).push(mv);
        }
        if (move.length > 0) {
          cyclicByRep.set(r, [...(cyclicByRep.get(r) ?? []), ...move]);
          setMax(cyclicSizeByRep, r, maxSizeByRep.get(r) ?? 1);
          if (keep.length > 0) {
            normByRep.set(r, keep);
          } else {
            normByRep.delete(r);
          }
        }
      }
    }
  }
  if (normByRep.size === 0 && cyclicByRep.size === 0) {
    return emptyRes(false);
  }
  const normMap = new Map<string, Val>();
  for (const list of [...normByRep.values(), ...cyclicByRep.values()]) {
    for (const v of list) {
      const vk = valKey(v);
      normMap.set(vk, normMap.get(vk) ?? v);
    }
  }
  const normVals = [...normMap.values()];
  const combinedByRep = new Map(normByRep);
  const combinedSizes = new Map(maxSizeByRep);
  for (const [rep, list] of cyclicByRep) {
    combinedByRep.set(rep, [...(normByRep.get(rep) ?? []), ...list]);
    setMax(combinedSizes, rep, cyclicSizeByRep.get(rep) ?? 1);
  }
  const cycFrozen =
    cyclicByRep.size > 0
      ? new Set<string>([
          ...(cyclicSeedProduced ?? []),
          ...(extraClassSeeds?.keys() ?? []),
          ...[...cyclicByRep.values()].flatMap((l) => l.map(valKey)),
        ])
      : undefined;
  const hasUnfrozenCyclic = (cur: Val): boolean => {
    if (cycFrozen?.has(valKey(cur))) {
      return false;
    }
    if (cur.tag === "unknown") {
      return cyclicByRep.has(cong.find(cong.register(valToTerm(cur))));
    }
    const ha = compoundHeadArgs(cur);
    return ha?.[1].some(hasUnfrozenCyclic) ?? false;
  };
  const peers: Val[] = [];
  const peersBySrc = new Map<string, Set<string>>();
  const usedNormsByPeer = new Map<string, readonly Val[]>();
  const newCycKeys = new Set<string>();
  const recordPeer = (srcKey: string, b: Val): string => {
    const bk = valKey(b);
    peers.push(b);
    const s = peersBySrc.get(srcKey) ?? new Set<string>();
    s.add(bk);
    peersBySrc.set(srcKey, s);
    return bk;
  };
  for (const v of valList) {
    if (!(!containsHole(v) && compoundHeadArgs(v) && hasUnknownVal(v))) {
      continue;
    }
    const vk = valKey(v);
    if (normByRep.size > 0) {
      const res = expandVal(v, normByRep, maxSizeByRep);
      if (!res) {
        return emptyRes(true);
      }
      for (let i = 0; i < res.vals.length; i++) {
        const b = res.vals[i] as Val;
        if (!valEq(b, v)) {
          const bk = recordPeer(vk, b);
          const used = [...(res.envs[i]?.values() ?? [])].filter(
            (o) => compoundHeadArgs(o) !== undefined
          );
          if (used.length > 0) {
            usedNormsByPeer.set(`${vk}\0${bk}`, used);
          }
        }
      }
      if (cycFrozen) {
        let subOverflow = false;
        walkUniqueSubVals([v], (sub) => {
          if (
            !subOverflow &&
            hasUnknownVal(sub) &&
            cycFrozen.has(valKey(sub))
          ) {
            const sRes = expandVal(sub, normByRep, maxSizeByRep);
            if (!sRes) {
              subOverflow = true;
              return;
            }
            for (const sb of sRes.vals) {
              if (!valEq(sb, sub)) {
                newCycKeys.add(valKey(sb));
              }
            }
          }
        });
        if (subOverflow) {
          return emptyRes(true);
        }
      }
    }
    if (cyclicByRep.size > 0 && cycFrozen && hasUnfrozenCyclic(v)) {
      const res = expandVal(v, combinedByRep, combinedSizes, cycFrozen);
      if (!res) {
        return emptyRes(true);
      }
      for (const b of res.vals) {
        if (!valEq(b, v)) {
          recordPeer(vk, b);
        }
      }
    }
  }
  for (const bk of newCycKeys) {
    cyclicSeedProduced?.add(bk);
  }
  return { normVals, overflow: false, peers, peersBySrc, usedNormsByPeer };
};
