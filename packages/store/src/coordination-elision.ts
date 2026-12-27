/**
 * Workstream W9: CALM Coordination Elision, RAMP-Fast Read-Atomic Visibility &
 * Anvil Crash-Recovery Liveness (`L-03`, `T-06`, `P-06`, `S-02`..`S-04`).
 */
import { type DatalogRule, type ZSet, zAdd, zZero } from "@lionlang/core";

type Mut<T> = { -readonly [K in keyof T]: T[K] };
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const okInt = (v: number, min: number, name: string): number => {
  if (!Number.isSafeInteger(v) || v < min) {
    throw new RangeError(`${name} >= ${min}, got ${v}`);
  }
  return v;
};

/* 1. Per-Stratum CALM Coordination Elision & Causal Epoch-Sealed Lattices */
export type StratumMode = "coordFree" | "barrierSealed";
export interface StratumInfo {
  readonly hasAggregation: boolean;
  readonly hasNegation: boolean;
  readonly hasRetraction: boolean;
}
export interface ClassifiedRuleStratum {
  readonly hasNegation: boolean;
  readonly hasRetraction: boolean;
  readonly id: number;
  readonly mode: StratumMode;
  readonly relations: readonly string[];
  readonly rules: readonly DatalogRule[];
  readonly stratifiable: boolean;
  readonly stratum: number;
}
export interface SealedDelta {
  readonly delta: ZSet<string>;
  readonly epoch: number;
  readonly writer: string;
}
export interface EpochLattice {
  readonly envelopes: ReadonlyMap<string, SealedDelta>;
  readonly watermark: number;
}
export type StratumEvalResult =
  | {
      readonly mode: StratumMode;
      readonly output: ZSet<string>;
      readonly status: "ready";
      readonly targetEpoch: number;
    }
  | {
      readonly currentWatermark: number;
      readonly mode: "barrierSealed";
      readonly requiredWatermark: number;
      readonly status: "blocked";
    };

export const classifyStratum = (i: StratumInfo): StratumMode =>
  i.hasNegation || i.hasAggregation || i.hasRetraction
    ? "barrierSealed"
    : "coordFree";
export const classifyRuleStrata = (
  rules: readonly DatalogRule[]
): readonly ClassifiedRuleStratum[] => {
  const byRel = new Map<string, DatalogRule[]>();
  const lvl = new Map<string, number>();
  const neg = new Set<string>();
  const ret = new Set<string>();
  const unstrat = new Set<string>();
  const sealed = (r: string): boolean =>
    neg.has(r) || ret.has(r) || unstrat.has(r);
  const put = (set: Set<string>, k: string): boolean => {
    if (set.has(k)) {
      return false;
    }
    set.add(k);
    return true;
  };
  for (const [i, r] of rules.entries()) {
    const rel = r.head?.rel ?? `__constraint:${i}:${r.id}`;
    byRel.set(rel, [...(byRel.get(rel) ?? []), r]);
    if (r.body.some((g) => g.tag === "neg")) {
      neg.add(rel);
    }
    if (
      !r.head ||
      r.egdEq ||
      Boolean(r.existsVars?.length) ||
      r.body.some((g) => g.tag === "filter" || g.tag === "compute")
    ) {
      ret.add(rel);
    }
  }
  const rels = [...byRel.keys()].sort(cmp);
  for (let pass = 0; pass < 2 * rels.length; pass += 1) {
    let changed = false;
    for (const rel of rels) {
      for (const g of (byRel.get(rel) ?? []).flatMap((r) => r.body)) {
        if (g.tag === "pos" || g.tag === "neg") {
          const [dep, cur] = [g.goal.rel, lvl.get(rel) ?? 0];
          const next = (lvl.get(dep) ?? 0) + (g.tag === "neg" ? 1 : 0);
          if (next > cur && pass < rels.length) {
            lvl.set(rel, next);
            changed = true;
          } else if (next > cur || unstrat.has(dep)) {
            changed = put(unstrat, rel) || changed;
          }
          if (sealed(dep)) {
            changed = put(ret, rel) || changed;
          }
        }
      }
    }
    if (!changed && pass !== rels.length - 1) {
      break;
    }
  }
  const stratRels = rels.filter((r) => !unstrat.has(r));
  const unstratRels = rels.filter((r) => unstrat.has(r));
  const keyOf = (r: string): number =>
    (lvl.get(r) ?? 0) * 2 + (sealed(r) ? 1 : 0);
  const out: ClassifiedRuleStratum[] = [...new Set(stratRels.map(keyOf))]
    .sort((a, b) => a - b)
    .map((k, id) => {
      const rs = stratRels.filter((r) => keyOf(r) === k);
      return {
        hasNegation: rs.some((r) => neg.has(r)),
        hasRetraction: rs.some((r) => ret.has(r)),
        id,
        mode: k % 2 === 1 ? "barrierSealed" : "coordFree",
        relations: rs,
        rules: rs.flatMap((r) => byRel.get(r) ?? []),
        stratifiable: true,
        stratum: Math.floor(k / 2),
      };
    });
  if (unstratRels.length > 0) {
    const maxStratLvl = stratRels.reduce(
      (m, r) => Math.max(m, lvl.get(r) ?? 0),
      -1
    );
    out.push({
      hasNegation: unstratRels.some((r) => neg.has(r)),
      hasRetraction: true,
      id: out.length,
      mode: "barrierSealed",
      relations: unstratRels,
      rules: unstratRels.flatMap((r) => byRel.get(r) ?? []),
      stratifiable: false,
      stratum: maxStratLvl + 1,
    });
  }
  return out;
};
const wmOf = (l: EpochLattice): number => okInt(l.watermark, 0, "watermark");
const vals = (l: EpochLattice): SealedDelta[] => [...l.envelopes.values()];
const normEnv = (sd: SealedDelta): readonly [string, SealedDelta] => {
  const epoch = okInt(sd.epoch, 0, "SealedDelta.epoch");
  if (typeof sd.writer !== "string") {
    throw new TypeError("writer must be string");
  }
  const es = [...sd.delta]
    .filter(([, w]) => w !== 0n)
    .sort(([a], [b]) => cmp(a, b));
  return [
    JSON.stringify([epoch, sd.writer, es.map(([k, w]) => [k, w.toString()])]),
    { delta: new Map(es), epoch, writer: sd.writer },
  ];
};
export const canonicalEnvelopeId = (sd: SealedDelta): string => normEnv(sd)[0];
const dedup = (xs: Iterable<SealedDelta>): Map<string, SealedDelta> =>
  new Map([...xs].map(normEnv));
const makeLat = (xs: Iterable<SealedDelta>, wm: number): EpochLattice => ({
  envelopes: new Map([...dedup(xs)].sort(([a], [b]) => cmp(a, b))),
  watermark: okInt(wm, 0, "watermark"),
});
export const createEpochLattice = (wm = 0): EpochLattice => makeLat([], wm);
export const deliverEnvelopes = (l: EpochLattice, xs: readonly SealedDelta[]) =>
  makeLat([...vals(l), ...xs], wmOf(l));
export function insertEnvelope(l: EpochLattice, sd: SealedDelta): EpochLattice {
  return deliverEnvelopes(l, [sd]);
}
export const joinEpochLattices = (a: EpochLattice, b: EpochLattice) =>
  makeLat([...vals(a), ...vals(b)], Math.max(wmOf(a), wmOf(b)));
export function advanceWatermark(l: EpochLattice, wm: number): EpochLattice {
  const [cur, next] = [wmOf(l), okInt(wm, 0, "newWatermark")];
  if (next < cur) {
    throw new RangeError(`Watermark regression: ${next} < ${cur}`);
  }
  return next === cur ? l : makeLat(vals(l), next);
}
export const epochLatticeEq = (a: EpochLattice, b: EpochLattice): boolean =>
  wmOf(a) === wmOf(b) &&
  JSON.stringify([...dedup(vals(a)).keys()].sort(cmp)) ===
    JSON.stringify([...dedup(vals(b)).keys()].sort(cmp));
const sumEnvs = (l: EpochLattice, maxE?: number): ZSet<string> =>
  [...dedup(vals(l)).values()]
    .filter((sd) => maxE === undefined || sd.epoch <= maxE)
    .reduce<ZSet<string>>((acc, sd) => zAdd(acc, sd.delta), zZero());
export const materializeAll = (l: EpochLattice): ZSet<string> => sumEnvs(l);
export function materializeUpToEpoch(l: EpochLattice, e: number): ZSet<string> {
  return sumEnvs(l, okInt(e, 0, "maxEpoch"));
}
export function evalStratumAt(
  mode: StratumMode,
  lat: EpochLattice,
  targetEpoch: number,
  fn: (z: ZSet<string>) => ZSet<string> = (z) => z
): StratumEvalResult {
  const [wm, e] = [wmOf(lat), okInt(targetEpoch, 0, "targetEpoch")];
  if (mode !== "coordFree" && mode !== "barrierSealed") {
    throw new Error(`Invalid StratumMode: ${String(mode)}`);
  }
  return mode === "barrierSealed" && wm < e
    ? { currentWatermark: wm, mode, requiredWatermark: e, status: "blocked" }
    : {
        mode,
        output: fn(sumEnvs(lat, mode === "coordFree" ? undefined : e)),
        status: "ready",
        targetEpoch: e,
      };
}

/* 2. RAMP-Fast Read-Atomic Multi-Partition / Multi-Branch Store */
export interface RampVersion {
  readonly md: readonly string[];
  readonly ts: number;
  readonly value: string;
}
export interface RampPartition {
  readonly latest: RampVersion;
  readonly versions: ReadonlyMap<number, RampVersion>;
}
export interface RampStore {
  readonly partitions: ReadonlyMap<string, RampPartition>;
}
export interface RampTx {
  readonly ts: number;
  readonly writes: ReadonlyMap<string, string>;
}
export interface RampReadResult {
  readonly round2Keys: readonly string[];
  readonly rounds: 1 | 2;
  readonly values: ReadonlyMap<string, RampVersion>;
}
export const RAMP_GENESIS_VERSION: RampVersion = Object.freeze({
  md: Object.freeze([]),
  ts: 0,
  value: "",
});
const GEN = RAMP_GENESIS_VERSION;
export const createRampStore = (): RampStore => ({ partitions: new Map() });
const verOf = (s: RampStore, k: string, t: number): RampVersion | undefined =>
  s.partitions.get(k)?.versions.get(t);
const mdStr = (v: RampVersion): string => JSON.stringify(v.md);
export function isRampWellFormed(s: RampStore): boolean {
  const mdByTs = new Map<number, string>([[0, "[]"]]);
  for (const { latest: l, versions: vs } of s.partitions.values()) {
    if (!Number.isSafeInteger(l.ts) || l.ts < 0) {
      return false;
    }
    const st = vs.get(l.ts);
    if (st?.ts !== l.ts || st.value !== l.value || mdStr(st) !== mdStr(l)) {
      return false;
    }
    if (l.md.some((sib) => !verOf(s, sib, l.ts))) {
      return false;
    }
    for (const [t, v] of vs) {
      if (!Number.isSafeInteger(t) || t < 0) {
        return false;
      }
      const md = mdStr(v);
      if (v.ts !== t || (mdByTs.has(t) && mdByTs.get(t) !== md)) {
        return false;
      }
      mdByTs.set(t, md);
    }
  }
  return true;
}
export function rampPrepare(s: RampStore, tx: RampTx): RampStore {
  const ts = okInt(tx.ts, 1, "RampTx.ts");
  if (tx.writes.size === 0) {
    throw new RangeError("RampTx.writes empty");
  }
  if ([...s.partitions.values()].some((p) => p.versions.has(ts))) {
    throw new Error(`RAMP ts=${ts} already used`);
  }
  const md = Object.freeze([...tx.writes.keys()].sort(cmp));
  const next = new Map(s.partitions);
  for (const [k, value] of tx.writes) {
    const prev = s.partitions.get(k);
    const versions = new Map(prev?.versions ?? [[0, GEN]]).set(
      ts,
      Object.freeze({ md, ts, value })
    );
    next.set(k, { latest: prev?.latest ?? GEN, versions });
  }
  return { partitions: next };
}
export function rampCommitKey(s: RampStore, k: string, ts: number): RampStore {
  okInt(ts, 1, "ts");
  const p = s.partitions.get(k);
  const prep = p?.versions.get(ts);
  if (
    !p ||
    prep?.ts !== ts ||
    prep.md.some((x) => verOf(s, x, ts)?.ts !== ts)
  ) {
    throw new Error(`Unprepared RAMP "${k}"@${ts}`);
  }
  if (ts <= p.latest.ts) {
    return s;
  }
  const partitions = new Map(s.partitions);
  partitions.set(k, { latest: prep, versions: p.versions });
  return { partitions };
}
export function rampCommitAll(s: RampStore, ts: number): RampStore {
  okInt(ts, 1, "ts");
  const ks = [...s.partitions]
    .flatMap(([k, p]) => (p.versions.has(ts) ? [k] : []))
    .sort(cmp);
  if (ks.length === 0) {
    throw new Error(`No prepared RAMP tx@${ts}`);
  }
  return ks.reduce((acc, k) => rampCommitKey(acc, k, ts), s);
}
export const naiveRead = (s: RampStore, ks: readonly string[]) =>
  new Map([...new Set(ks)].map((k) => [k, s.partitions.get(k)?.latest ?? GEN]));
export function rampRead(s: RampStore, ks: readonly string[]): RampReadResult {
  const r1 = naiveRead(s, ks);
  const vl = new Map<string, number>();
  for (const v of r1.values()) {
    for (const d of v.md) {
      vl.set(d, Math.max(vl.get(d) ?? 0, v.ts));
    }
  }
  const values = new Map(r1);
  const round2Keys: string[] = [];
  for (const [k, v1] of r1) {
    const t = vl.get(k) ?? 0;
    if (v1.ts < t) {
      const v2 = verOf(s, k, t);
      if (v2?.ts !== t) {
        throw new Error(`Missing prepared "${k}"@${t}`);
      }
      round2Keys.push(k);
      values.set(k, v2);
    }
  }
  return { round2Keys, rounds: round2Keys.length > 0 ? 2 : 1, values };
}

/* 3. Anvil-Style Crash-Recovery Controller & Liveness Simulator */
export interface RecState {
  readonly crashed: boolean;
  readonly desired: number;
  readonly durable: number;
}
export type RecoveryAction = "crash" | "restart" | "reconcile" | "stutter";
export interface RecoveryTraceReport {
  readonly desiredConstant: boolean;
  readonly durableMonotone: boolean;
  readonly permanentlyRecoveredFrom?: number;
  readonly recovered: boolean;
  readonly recoveredAt?: number;
  readonly safetyPreserved: boolean;
  readonly validRun: boolean;
  readonly violation?: string;
}
export interface RecoverySimulationResult {
  readonly durableMonotone: boolean;
  readonly recoveredAt?: number;
  readonly safetyPreserved: boolean;
  readonly trace: readonly RecState[];
}
const isValidRec = (s: RecState): boolean =>
  typeof s.crashed === "boolean" &&
  [s.desired, s.durable].every((n) => Number.isSafeInteger(n) && n >= 0) &&
  s.durable <= s.desired;
const okRec = (s: RecState): RecState => {
  if (!isValidRec(s)) {
    throw new RangeError(`Invalid RecState: ${s.durable}/${s.desired}`);
  }
  return s;
};
export const crashAction = (s: RecState): RecState | undefined =>
  okRec(s).crashed ? undefined : { ...s, crashed: true };
export const restartAction = (s: RecState): RecState | undefined =>
  okRec(s).crashed ? { ...s, crashed: false } : undefined;
export function reconcileAction(s: RecState, n = 1): RecState | undefined {
  okInt(n, 1, "step");
  return okRec(s).crashed || s.durable >= s.desired
    ? undefined
    : { ...s, durable: Math.min(s.desired, s.durable + n) };
}
export const stutterAction = (s: RecState): RecState => ({ ...okRec(s) });
const ACTIONS = {
  crash: crashAction,
  reconcile: reconcileAction,
  restart: restartAction,
  stutter: stutterAction,
} as const;
export function stepRecovery(s: RecState, a: RecoveryAction, n = 1): RecState {
  okInt(n, 1, "step");
  if (!Object.hasOwn(ACTIONS, a)) {
    throw new Error(`Invalid action: ${String(a)}`);
  }
  return ACTIONS[a](okRec(s), n) ?? { ...s };
}
const isRecStep = (s: RecState, t: RecState): boolean =>
  t.desired === s.desired &&
  (t.durable === s.durable ||
    (!(s.crashed || t.crashed) &&
      t.durable > s.durable &&
      t.durable <= s.desired));
export function checkRecoveryTrace(tr: readonly RecState[]) {
  const ok = tr.length > 0;
  const r: Mut<RecoveryTraceReport> = {
    desiredConstant: ok,
    durableMonotone: ok,
    recovered: false,
    safetyPreserved: ok,
    validRun: ok,
  };
  if (!ok) {
    r.violation = "empty trace";
    return r as RecoveryTraceReport;
  }
  let recoveredAt: number | undefined;
  let perm: number | undefined;
  for (const [i, s] of tr.entries()) {
    const prev = i > 0 ? tr[i - 1] : undefined;
    if (!isValidRec(s)) {
      r.safetyPreserved = false;
      r.validRun = false;
      perm = undefined;
      r.violation ??= `invalid state@${i}`;
    } else if (s.durable === s.desired && !s.crashed) {
      recoveredAt ??= i;
      perm ??= i;
    } else {
      perm = undefined;
    }
    if (prev && !isRecStep(prev, s)) {
      r.validRun = false;
      r.desiredConstant &&= s.desired === prev.desired;
      r.durableMonotone &&= s.durable >= prev.durable;
      r.violation ??= `illegal step@${i}`;
    }
  }
  if (r.validRun) {
    if (recoveredAt !== undefined) {
      r.recovered = true;
      r.recoveredAt = recoveredAt;
    }
    if (perm !== undefined) {
      r.permanentlyRecoveredFrom = perm;
    }
  }
  return r as RecoveryTraceReport;
}
export const simulateRecovery = (
  init: RecState,
  sched: readonly RecoveryAction[],
  step = 1
): RecoverySimulationResult => {
  okInt(step, 1, "reconcileStep");
  const trace: RecState[] = [stutterAction(init)];
  for (const a of sched) {
    trace.push(stepRecovery(trace.at(-1) ?? init, a, step));
  }
  const r = checkRecoveryTrace(trace);
  return {
    durableMonotone: r.durableMonotone,
    ...(r.recoveredAt === undefined ? {} : { recoveredAt: r.recoveredAt }),
    safetyPreserved: r.safetyPreserved,
    trace,
  };
};
