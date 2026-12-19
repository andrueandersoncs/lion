/**
 * Congruence-aware Datalog relation schema checking (`checkRowFitsCong`,
 * `findPeerSchemaViolation`) over branded DB Skolems, compounds, and EGD peers.
 */
import {
  type CongruenceEngine,
  type FTerm,
  isRigidConstant,
} from "./euf-chase.ts";
import {
  containsHole,
  fits,
  type Schema,
  type Val,
  valEq,
  valKey,
} from "./value.ts";

const isSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  v.tag === "unknown" && valToTerm(v).tag === "skolem";

const hasSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  isSkolemVal(v, valToTerm) ||
  (v.tag === "arr" && v.items.some((x) => hasSkolemVal(x, valToTerm))) ||
  (v.tag === "obj" && v.fields.some(([, x]) => hasSkolemVal(x, valToTerm))) ||
  (v.tag === "adt" && v.args.some((x) => hasSkolemVal(x, valToTerm)));

const hasForeignUnknown = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  (v.tag === "unknown" && !isSkolemVal(v, valToTerm)) ||
  (v.tag === "arr" && v.items.some((x) => hasForeignUnknown(x, valToTerm))) ||
  (v.tag === "obj" &&
    v.fields.some(([, x]) => hasForeignUnknown(x, valToTerm))) ||
  (v.tag === "adt" && v.args.some((x) => hasForeignUnknown(x, valToTerm)));

const isCompound = (v: Val): boolean =>
  v.tag === "arr" || v.tag === "obj" || v.tag === "adt";

const unifyVals = (
  a: Val,
  b: Val,
  valToTerm: (x: Val) => FTerm,
  allowForeign: boolean
): Val | undefined => {
  const flex = (v: Val): boolean =>
    allowForeign ? v.tag === "unknown" : isSkolemVal(v, valToTerm);
  const seenA = new Map<string, Val>();
  const seenB = new Map<string, Val>();
  const go = (x: Val, y: Val): Val | undefined => {
    if (flex(x)) {
      const k = valKey(x);
      const prev = seenA.get(k);
      if (prev !== undefined && !flex(prev) && !flex(y)) {
        const m = go(prev, y);
        if (m === undefined) {
          return undefined;
        }
        seenA.set(k, m);
        return m;
      }
      if (!flex(y)) {
        seenA.set(k, y);
      }
      return y;
    }
    if (flex(y)) {
      const k = valKey(y);
      const prev = seenB.get(k);
      if (prev !== undefined && !flex(prev)) {
        const m = go(x, prev);
        if (m === undefined) {
          return undefined;
        }
        seenB.set(k, m);
        return m;
      }
      seenB.set(k, x);
      return x;
    }
    if (x.tag !== y.tag) {
      return undefined;
    }
    if (x.tag === "arr" && y.tag === "arr") {
      if (x.items.length !== y.items.length) {
        return undefined;
      }
      const items: Val[] = [];
      for (let i = 0; i < x.items.length; i += 1) {
        const m = go(x.items[i] as Val, y.items[i] as Val);
        if (m === undefined) {
          return undefined;
        }
        items.push(m);
      }
      return { tag: "arr", items };
    }
    if (x.tag === "adt" && y.tag === "adt") {
      if (x.ctor !== y.ctor || x.args.length !== y.args.length) {
        return undefined;
      }
      const args: Val[] = [];
      for (let i = 0; i < x.args.length; i += 1) {
        const m = go(x.args[i] as Val, y.args[i] as Val);
        if (m === undefined) {
          return undefined;
        }
        args.push(m);
      }
      return { tag: "adt", ctor: x.ctor, args };
    }
    if (x.tag === "obj" && y.tag === "obj") {
      if (x.fields.length !== y.fields.length) {
        return undefined;
      }
      const yMap = new Map(y.fields);
      const fields: (readonly [string, Val])[] = [];
      for (const [k, xv] of x.fields) {
        const yv = yMap.get(k);
        if (yv === undefined) {
          return undefined;
        }
        const m = go(xv, yv);
        if (m === undefined) {
          return undefined;
        }
        fields.push([k, m]);
      }
      return { tag: "obj", fields };
    }
    return valEq(x, y) ? x : undefined;
  };
  return go(a, b);
};

const expandCongVals = (
  root: Val,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm,
  strictPeers: boolean
): Val[] | undefined => {
  const expandKids = (
    v: Val,
    depth: number,
    seen: ReadonlySet<string>
  ): Val[] | undefined => {
    const mapKids = (
      xs: readonly Val[],
      build: (items: readonly Val[]) => Val
    ): Val[] | undefined => {
      let acc: Val[][] = [[]];
      for (const x of xs) {
        const opts = go(x, depth, seen);
        if (opts === undefined || acc.length * opts.length > 256) {
          return undefined;
        }
        acc = acc.flatMap((p) => opts.map((o) => [...p, o]));
      }
      return acc.map(build);
    };
    return v.tag === "arr"
      ? mapKids(v.items, (items) => ({ tag: "arr", items }))
      : v.tag === "obj"
        ? mapKids(
            v.fields.map(([, fv]) => fv),
            (vals) => ({
              tag: "obj",
              fields: v.fields.map(([k], i) => [k, vals[i] as Val] as const),
            })
          )
        : v.tag === "adt"
          ? mapKids(v.args, (args) => ({ tag: "adt", ctor: v.ctor, args }))
          : [v];
  };
  const go = (
    v: Val,
    depth: number,
    seen: ReadonlySet<string>
  ): Val[] | undefined => {
    if (isRigidConstant(v)) {
      return [v];
    }
    if (containsHole(v)) {
      return strictPeers ? undefined : [];
    }
    const foreign = v.tag === "unknown" && !isSkolemVal(v, valToTerm);
    if (foreign && !strictPeers) {
      return [v];
    }
    const vk = valKey(v);
    if (depth <= 0 || seen.has(vk)) {
      return strictPeers ? undefined : [v];
    }
    const nextSeen = new Set(seen).add(vk);
    const vt = valToTerm(v);
    const compound = isCompound(v);
    const hasForeign = hasForeignUnknown(v, valToTerm);
    const out = new Map<string, Val>(!strictPeers || foreign ? [[vk, v]] : []);
    const seenPeers = new Set<string>([vk]);
    const add = (xs: readonly Val[]): void => {
      for (const x of xs) {
        out.set(valKey(x), x);
      }
    };
    if (strictPeers || !compound || !hasForeign) {
      for (const peer of egdVals) {
        const pk = valKey(peer);
        if (seenPeers.has(pk) || !cong.areEqual(vt, valToTerm(peer))) {
          continue;
        }
        seenPeers.add(pk);
        if (containsHole(peer)) {
          if (strictPeers) {
            return undefined;
          }
          continue;
        }
        if (peer.tag === "unknown") {
          if (strictPeers && !isSkolemVal(peer, valToTerm)) {
            out.set(pk, peer);
          }
          continue;
        }
        const unified = compound
          ? unifyVals(v, peer, valToTerm, strictPeers)
          : peer;
        if (unified === undefined) {
          if (strictPeers) {
            return undefined;
          }
          continue;
        }
        if (isRigidConstant(peer)) {
          out.set(valKey(unified), unified);
        } else {
          const sub = expandKids(peer, depth - 1, nextSeen);
          if (sub === undefined) {
            return undefined;
          }
          const peerHasForeign = hasForeignUnknown(peer, valToTerm);
          for (const sv of sub) {
            const merged = compound
              ? unifyVals(v, sv, valToTerm, strictPeers)
              : sv;
            if (merged === undefined) {
              if (strictPeers) {
                return undefined;
              }
              continue;
            }
            const mk = valKey(merged);
            if (compound && strictPeers && !peerHasForeign && mk === pk) {
              continue;
            }
            out.set(mk, merged);
          }
        }
      }
    }
    if (compound) {
      const kids = expandKids(v, depth, nextSeen);
      if (kids === undefined) {
        return undefined;
      }
      add(
        strictPeers && out.size > 0 && !hasForeign
          ? kids.filter((k) => valKey(k) !== vk)
          : kids
      );
    }
    return out.size > 0 ? [...out.values()] : [v];
  };
  return go(root, 8, new Set());
};

const fitsCongLoose = (
  v: Val,
  s: Schema,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): "yes" | "no" | "overflow" => {
  if (containsHole(v)) {
    return "no";
  }
  if (fits(v, s)) {
    return "yes";
  }
  if (!hasSkolemVal(v, valToTerm)) {
    return "no";
  }
  let hasCompoundPeer = false;
  const compound = isCompound(v);
  if (
    isSkolemVal(v, valToTerm) ||
    (compound && !hasForeignUnknown(v, valToTerm))
  ) {
    const vk = valKey(v);
    const vt = valToTerm(v);
    for (const peer of egdVals) {
      if (
        valKey(peer) === vk ||
        containsHole(peer) ||
        peer.tag === "unknown" ||
        !cong.areEqual(vt, valToTerm(peer))
      ) {
        continue;
      }
      const merged = compound ? unifyVals(v, peer, valToTerm, false) : peer;
      if (merged === undefined) {
        continue;
      }
      if (fits(merged, s)) {
        return "yes";
      }
      if (!isRigidConstant(peer)) {
        hasCompoundPeer = true;
      }
    }
  }
  if (s.tag === "or") {
    const l = fitsCongLoose(v, s.left, cong, egdVals, valToTerm);
    if (l === "yes") {
      return "yes";
    }
    const r = fitsCongLoose(v, s.right, cong, egdVals, valToTerm);
    return r === "yes"
      ? "yes"
      : l === "overflow" || r === "overflow"
        ? "overflow"
        : "no";
  }
  const checkAll = (
    pairs: readonly (readonly [Val, Schema])[]
  ): "yes" | "no" | "overflow" => {
    for (const [cv, cs] of pairs) {
      const r = fitsCongLoose(cv, cs, cong, egdVals, valToTerm);
      if (r !== "yes") {
        return r;
      }
    }
    return "yes";
  };
  let structRes: "yes" | "no" | "overflow" | undefined;
  if (s.tag === "arr" && v.tag === "arr") {
    structRes = checkAll(v.items.map((item) => [item, s.elem] as const));
  } else if (s.tag === "adt" && v.tag === "adt") {
    structRes =
      v.ctor === s.ctor && v.args.length === s.args.length
        ? checkAll(v.args.map((a, i) => [a, s.args[i] as Schema] as const))
        : "no";
  } else if (s.tag === "obj" && v.tag === "obj") {
    const map = new Map(v.fields);
    const pairs: (readonly [Val, Schema])[] = [];
    let missing = false;
    for (const [k, fs] of s.fields) {
      const fv = map.get(k);
      if (fv === undefined) {
        missing = true;
        break;
      }
      pairs.push([fv, fs]);
    }
    if (missing) {
      structRes = "no";
    } else {
      for (const [k, fs] of s.optionalFields ?? []) {
        const fv = map.get(k);
        if (fv !== undefined) {
          pairs.push([fv, fs]);
        }
      }
      structRes = checkAll(pairs);
    }
  }
  if (structRes === "yes" || structRes === "overflow") {
    return structRes;
  }
  if (structRes === "no" && !hasCompoundPeer) {
    return "no";
  }
  const cands = expandCongVals(v, cong, egdVals, valToTerm, false);
  if (cands === undefined) {
    return "overflow";
  }
  return cands.some((c) => fits(c, s)) ? "yes" : "no";
};

/** Congruence-aware schema check over non-rigid values (branded Skolems, compounds, and EGD peers). */
export const checkRowFitsCong = (
  args: readonly Val[],
  cols: readonly Schema[],
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm,
  strictPeers = false
): "ok" | "cong" | "defer" | "fail" | "overflow" => {
  if (args.length !== cols.length) {
    return "fail";
  }
  let usedCong = false;
  let needsDefer = false;
  let hitOverflow = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as Val;
    const col = cols[i] as Schema;
    const canExpand = strictPeers
      ? !isRigidConstant(arg)
      : hasSkolemVal(arg, valToTerm);
    if (containsHole(arg) || !(canExpand || fits(arg, col))) {
      return "fail";
    }
    if (!canExpand) {
      continue;
    }
    const baseFits = fits(arg, col);
    if (cong.eqs.length === 0) {
      if (!baseFits && strictPeers) {
        return "fail";
      }
      needsDefer ||= !baseFits;
      continue;
    }
    if (!strictPeers && baseFits) {
      continue;
    }
    if (strictPeers) {
      const cands = expandCongVals(arg, cong, egdVals, valToTerm, true);
      if (cands === undefined || !cands.every((c) => fits(c, col))) {
        return "fail";
      }
      usedCong ||= !baseFits;
    } else {
      const r = fitsCongLoose(arg, col, cong, egdVals, valToTerm);
      if (r === "yes") {
        usedCong = true;
      } else if (r === "overflow") {
        hitOverflow = true;
      } else {
        needsDefer = true;
      }
    }
  }
  return hitOverflow
    ? "overflow"
    : needsDefer
      ? "defer"
      : usedCong
        ? "cong"
        : "ok";
};

/** Post-fixpoint check for EGD peer schema violations (including under undecided hiStep conflicts). */
export const findPeerSchemaViolation = (
  derived: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<
    string,
    { readonly rel: string; readonly args: readonly Val[] }
  >,
  schemas: ReadonlyMap<string, readonly Schema[]>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm
): string | undefined => {
  if (cong.eqs.length === 0 || schemas.size === 0) {
    return undefined;
  }
  for (const ak of derived) {
    const a = atomsByKey.get(ak);
    const cols = a ? schemas.get(a.rel) : undefined;
    if (
      a !== undefined &&
      cols !== undefined &&
      checkRowFitsCong(a.args, cols, cong, egdVals, valToTerm, true) === "fail"
    ) {
      return `Derived row does not fit schema for relation "${a.rel}" under EGD equivalence`;
    }
  }
  return undefined;
};
