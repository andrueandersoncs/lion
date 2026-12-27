/** W10: Cross-Tier Choreographic EPP & Viaduct Trust-Boundary Synthesis (`Choreography.lean` 1:1). */

export const ALL_ROLES = ["browser", "server", "worker", "store"] as const;
export type Role = (typeof ALL_ROLES)[number];
const ROLE_SET: ReadonlySet<unknown> = new Set(ALL_ROLES);
const isRole = (v: unknown): v is Role => ROLE_SET.has(v);
const isObj = (v: unknown): boolean => v !== null && typeof v === "object";
const isStr = (v: unknown): v is string => typeof v === "string";

export type Chor =
  | { readonly tag: "done" }
  | {
      readonly tag: "comm";
      readonly sender: Role;
      readonly receiver: Role;
      readonly label: string;
      readonly cont: Chor;
    }
  | {
      readonly tag: "choice";
      readonly decider: Role;
      readonly receiver: Role;
      readonly label1: string;
      readonly branch1: Chor;
      readonly label2: string;
      readonly branch2: Chor;
    }
  | {
      readonly tag: "localComp";
      readonly role: Role;
      readonly op: string;
      readonly cont: Chor;
    };

interface BranchPair {
  readonly label1: string;
  readonly label2: string;
  readonly proc1: LocalProc;
  readonly proc2: LocalProc;
}
export type LocalProc =
  | { readonly tag: "pend" }
  | {
      readonly tag: "send";
      readonly to: Role;
      readonly label: string;
      readonly cont: LocalProc;
    }
  | {
      readonly tag: "recv";
      readonly from: Role;
      readonly label: string;
      readonly cont: LocalProc;
    }
  | ({ readonly tag: "select"; readonly to: Role } & BranchPair)
  | ({ readonly tag: "branch"; readonly from: Role } & BranchPair)
  | { readonly tag: "doLocal"; readonly op: string; readonly cont: LocalProc };
export type NetConfig = Readonly<Record<Role, LocalProc>>;

export const wfChor = (c: Chor): boolean => {
  if (!isObj(c)) {
    return false;
  }
  if (c.tag === "done") {
    return true;
  }
  if (c.tag === "localComp") {
    return isRole(c.role) && isStr(c.op) && wfChor(c.cont);
  }
  if (c.tag === "comm") {
    return (
      isRole(c.sender) &&
      isRole(c.receiver) &&
      c.sender !== c.receiver &&
      isStr(c.label) &&
      wfChor(c.cont)
    );
  }
  return (
    c.tag === "choice" &&
    isRole(c.decider) &&
    isRole(c.receiver) &&
    c.decider !== c.receiver &&
    isStr(c.label1) &&
    isStr(c.label2) &&
    c.label1 !== c.label2 &&
    wfChor(c.branch1) &&
    wfChor(c.branch2)
  );
};

export const localProcEq = (a: LocalProc, b: LocalProc): boolean => {
  if (!(isObj(a) && isObj(b)) || a.tag !== b.tag) {
    return false;
  }
  const eq = localProcEq;
  if (a.tag === "pend") {
    return true;
  }
  if (a.tag === "send" && b.tag === "send") {
    return a.to === b.to && a.label === b.label && eq(a.cont, b.cont);
  }
  if (a.tag === "recv" && b.tag === "recv") {
    return a.from === b.from && a.label === b.label && eq(a.cont, b.cont);
  }
  if (a.tag === "select" && b.tag === "select") {
    return (
      a.to === b.to &&
      a.label1 === b.label1 &&
      a.label2 === b.label2 &&
      eq(a.proc1, b.proc1) &&
      eq(a.proc2, b.proc2)
    );
  }
  if (a.tag === "branch" && b.tag === "branch") {
    return (
      a.from === b.from &&
      a.label1 === b.label1 &&
      a.label2 === b.label2 &&
      eq(a.proc1, b.proc1) &&
      eq(a.proc2, b.proc2)
    );
  }
  return (
    a.tag === "doLocal" &&
    b.tag === "doLocal" &&
    a.op === b.op &&
    eq(a.cont, b.cont)
  );
};
export const mergeLocal = (
  a: LocalProc,
  b: LocalProc
): LocalProc | undefined => (localProcEq(a, b) ? a : undefined);

const eppRaw = (c: Chor, r: Role): LocalProc | undefined => {
  if (c.tag === "done") {
    return { tag: "pend" };
  }
  if (c.tag === "choice") {
    const [p1, p2] = [eppRaw(c.branch1, r), eppRaw(c.branch2, r)];
    if (!(p1 && p2)) {
      return undefined;
    }
    const br = { label1: c.label1, proc1: p1, label2: c.label2, proc2: p2 };
    return r === c.decider
      ? { tag: "select", to: c.receiver, ...br }
      : r === c.receiver
        ? { tag: "branch", from: c.decider, ...br }
        : mergeLocal(p1, p2);
  }
  const cont = eppRaw(c.cont, r);
  if (!cont) {
    return undefined;
  }
  if (c.tag === "localComp") {
    return r === c.role ? { tag: "doLocal", op: c.op, cont } : cont;
  }
  return r === c.sender
    ? { tag: "send", to: c.receiver, label: c.label, cont }
    : r === c.receiver
      ? { tag: "recv", from: c.sender, label: c.label, cont }
      : cont;
};
export const epp = (c: Chor, r: Role): LocalProc | undefined =>
  isRole(r) && wfChor(c) ? eppRaw(c, r) : undefined;
export const projectNet = (c: Chor): NetConfig | undefined => {
  if (!wfChor(c)) {
    return undefined;
  }
  const [browser, server, worker, store] = ALL_ROLES.map((r) => eppRaw(c, r));
  return browser && server && worker && store
    ? { browser, server, worker, store }
    : undefined;
};

export type TraceEvent =
  | {
      readonly tag: "comm";
      readonly sender: Role;
      readonly receiver: Role;
      readonly label: string;
    }
  | {
      readonly tag: "choose";
      readonly decider: Role;
      readonly receiver: Role;
      readonly label: string;
    }
  | { readonly tag: "local"; readonly role: Role; readonly op: string };
export interface Step<S> {
  readonly event: TraceEvent;
  readonly next: S;
}
const involves = (r: Role, e: TraceEvent): boolean =>
  e.tag === "comm"
    ? r === e.sender || r === e.receiver
    : e.tag === "choose"
      ? r === e.decider || r === e.receiver
      : e.tag === "local" && r === e.role;
const evTuple = (e: TraceEvent): readonly string[] =>
  e.tag === "comm"
    ? ["c", e.sender, e.receiver, e.label]
    : e.tag === "choose"
      ? ["b", e.decider, e.receiver, e.label]
      : ["l", e.role, e.op];
const evKey = (e: TraceEvent): string => JSON.stringify(evTuple(e));
export const traceKey = (tr: readonly TraceEvent[]): string =>
  JSON.stringify(tr.map(evTuple));
export const allEnded = (n: NetConfig): boolean =>
  ALL_ROLES.every((r) => n[r].tag === "pend");

const chorStepsRaw = (c: Chor): readonly Step<Chor>[] => {
  if (c.tag === "done") {
    return [];
  }
  if (c.tag === "choice") {
    const s2 = chorStepsRaw(c.branch2);
    const delay = chorStepsRaw(c.branch1)
      .filter(
        (x) => !(involves(c.decider, x.event) || involves(c.receiver, x.event))
      )
      .flatMap((x1) =>
        s2
          .filter((x2) => evKey(x1.event) === evKey(x2.event))
          .map((x2) => ({
            event: x1.event,
            next: { ...c, branch1: x1.next, branch2: x2.next },
          }))
      );
    const e1: TraceEvent = {
      tag: "choose",
      decider: c.decider,
      receiver: c.receiver,
      label: c.label1,
    };
    const e2: TraceEvent = {
      tag: "choose",
      decider: c.decider,
      receiver: c.receiver,
      label: c.label2,
    };
    return [
      { event: e1, next: c.branch1 },
      { event: e2, next: c.branch2 },
      ...delay,
    ];
  }
  const ev: TraceEvent =
    c.tag === "localComp"
      ? { tag: "local", role: c.role, op: c.op }
      : { tag: "comm", sender: c.sender, receiver: c.receiver, label: c.label };
  const blk: readonly Role[] =
    c.tag === "localComp" ? [c.role] : [c.sender, c.receiver];
  return [
    { event: ev, next: c.cont },
    ...chorStepsRaw(c.cont)
      .filter((x) => !blk.some((r) => involves(r, x.event)))
      .map((x) => ({ event: x.event, next: { ...c, cont: x.next } })),
  ];
};
export const chorSteps = (c: Chor): readonly Step<Chor>[] =>
  wfChor(c) ? chorStepsRaw(c) : [];
export const netSteps = (n: NetConfig): readonly Step<NetConfig>[] => {
  const out: Step<NetConfig>[] = [];
  const put = (event: TraceEvent, next: NetConfig) => out.push({ event, next });
  for (const r of ALL_ROLES) {
    const p = n[r];
    if (p.tag === "doLocal") {
      put({ tag: "local", role: r, op: p.op }, { ...n, [r]: p.cont });
      continue;
    }
    if (
      !((p.tag === "send" || p.tag === "select") && isRole(p.to) && p.to !== r)
    ) {
      continue;
    }
    const q = n[p.to];
    if (
      p.tag === "send" &&
      q.tag === "recv" &&
      q.from === r &&
      q.label === p.label
    ) {
      put(
        { tag: "comm", sender: r, receiver: p.to, label: p.label },
        { ...n, [r]: p.cont, [p.to]: q.cont }
      );
    } else if (
      p.tag === "select" &&
      q.tag === "branch" &&
      q.from === r &&
      q.label1 === p.label1 &&
      q.label2 === p.label2
    ) {
      put(
        { tag: "choose", decider: r, receiver: p.to, label: p.label1 },
        { ...n, [r]: p.proc1, [p.to]: q.proc1 }
      );
      put(
        { tag: "choose", decider: r, receiver: p.to, label: p.label2 },
        { ...n, [r]: p.proc2, [p.to]: q.proc2 }
      );
    }
  }
  return out;
};
export const isDeadlocked = (n: NetConfig): boolean =>
  !allEnded(n) && netSteps(n).length === 0;

const collectTraces = <S>(
  init: S,
  steps: (s: S) => readonly Step<S>[],
  maxDepth = Number.POSITIVE_INFINITY,
  maxTraces = 50_000
): readonly (readonly TraceEvent[])[] => {
  if (Number.isNaN(maxDepth) || maxDepth < 0) {
    throw new RangeError("maxDepth must be >= 0");
  }
  const seen = new Map<string, readonly TraceEvent[]>();
  const dfs = (s: S, tr: readonly TraceEvent[]): void => {
    const k = traceKey(tr);
    if (!seen.has(k)) {
      if (seen.size >= maxTraces) {
        throw new Error(`Trace limit (${maxTraces})`);
      }
      seen.set(k, tr);
    }
    if (tr.length + 1 <= maxDepth) {
      for (const t of steps(s)) {
        dfs(t.next, [...tr, t.event]);
      }
    }
  };
  dfs(init, []);
  return [...seen.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, t]) => t);
};
export const collectChorTraces = (c: Chor, maxDepth?: number) =>
  collectTraces(c, chorSteps, maxDepth);
export const collectNetTraces = (n: NetConfig, maxDepth?: number) =>
  collectTraces(n, netSteps, maxDepth);

export type ConfLevel = "pub" | "workerScoped" | "secret";
export type IntegLevel = "untrusted" | "verified" | "authoritative";
export type TrustLevel =
  | "untrustedClient"
  | "isolatedWorker"
  | "authoritativeServer";
export interface SecLabel {
  readonly conf: ConfLevel;
  readonly integ: IntegLevel;
}
export interface CapMask {
  readonly allowedOps: ReadonlySet<string>;
  readonly canDeclassify: boolean;
  readonly canEndorse: boolean;
}
export type HostCaps = Readonly<Record<Role, CapMask>>;
export type LabelPolicy = (label: string) => SecLabel | undefined;

const CONF: readonly ConfLevel[] = ["pub", "workerScoped", "secret"];
const INTEG: readonly IntegLevel[] = ["untrusted", "verified", "authoritative"];
const tIdx = (t: TrustLevel): number =>
  t === "authoritativeServer" ? 2 : t === "isolatedWorker" ? 1 : 0;
const isSec = (v: unknown): v is SecLabel =>
  isObj(v) &&
  CONF.includes((v as SecLabel).conf) &&
  INTEG.includes((v as SecLabel).integ);
const isCapMask = (v: unknown): v is CapMask => {
  if (!isObj(v)) {
    return false;
  }
  const m = v as Partial<CapMask>;
  return (
    typeof m.canDeclassify === "boolean" &&
    typeof m.canEndorse === "boolean" &&
    isObj(m.allowedOps) &&
    typeof m.allowedOps?.has === "function"
  );
};
const isHostCaps = (v: unknown): v is HostCaps =>
  isObj(v) && ALL_ROLES.every((r) => isCapMask((v as HostCaps)[r]));
const rankLe = <T>(xs: readonly T[], a: T, b: T): boolean =>
  xs.includes(a) && xs.indexOf(a) <= xs.indexOf(b);
export const confLe = (a: ConfLevel, b: ConfLevel): boolean =>
  rankLe(CONF, a, b);
export const integLe = (a: IntegLevel, b: IntegLevel): boolean =>
  rankLe(INTEG, a, b);
export const trustOf = (r: Role): TrustLevel =>
  r === "server" || r === "store"
    ? "authoritativeServer"
    : r === "worker"
      ? "isolatedWorker"
      : "untrustedClient";
export const maxConf = (t: TrustLevel): ConfLevel => CONF[tIdx(t)] ?? "pub";
export const hostInteg = (t: TrustLevel): IntegLevel =>
  INTEG[tIdx(t)] ?? "untrusted";

export const canFlow = (
  src: Role,
  dst: Role,
  sec: SecLabel,
  caps: HostCaps
): boolean =>
  isHostCaps(caps) &&
  isRole(src) &&
  isRole(dst) &&
  isSec(sec) &&
  (confLe(sec.conf, maxConf(trustOf(dst))) || caps[src].canDeclassify) &&
  integLe(sec.integ, hostInteg(trustOf(src)));
export const checkPlacement = (
  pol: LabelPolicy,
  caps: HostCaps,
  c: Chor
): boolean => {
  if (typeof pol !== "function" || !isHostCaps(caps)) {
    return false;
  }
  const fl = (a: Role, b: Role, l: string) => {
    const s = isStr(l) ? pol(l) : undefined;
    return isSec(s) && canFlow(a, b, s, caps);
  };
  const go = (x: Chor): boolean => {
    if (!isObj(x)) {
      return false;
    }
    if (x.tag === "done") {
      return true;
    }
    if (x.tag === "comm") {
      return fl(x.sender, x.receiver, x.label) && go(x.cont);
    }
    if (x.tag === "choice") {
      return (
        fl(x.decider, x.receiver, x.label1) &&
        fl(x.decider, x.receiver, x.label2) &&
        go(x.branch1) &&
        go(x.branch2)
      );
    }
    return (
      x.tag === "localComp" &&
      isRole(x.role) &&
      isStr(x.op) &&
      caps[x.role].allowedOps.has(x.op) === true &&
      go(x.cont)
    );
  };
  return go(c);
};
const procOps = (p: LocalProc): readonly string[] =>
  p.tag === "doLocal"
    ? [p.op, ...procOps(p.cont)]
    : p.tag === "send" || p.tag === "recv"
      ? procOps(p.cont)
      : p.tag === "select" || p.tag === "branch"
        ? [...procOps(p.proc1), ...procOps(p.proc2)]
        : [];

export type PlacedExpr =
  | {
      readonly tag: "leaf";
      readonly loc: Role;
      readonly op: string;
      readonly outLabel: string;
    }
  | {
      readonly tag: "pipe";
      readonly src: PlacedExpr;
      readonly dstLoc: Role;
      readonly dstOp: string;
      readonly outLabel: string;
    };
const outRole = (e: PlacedExpr): Role => (e.tag === "leaf" ? e.loc : e.dstLoc);
const hostOk = (r: Role, op: string, s: SecLabel, caps: HostCaps): boolean =>
  isRole(r) &&
  isStr(op) &&
  caps[r].allowedOps.has(op) === true &&
  confLe(s.conf, maxConf(trustOf(r))) &&
  integLe(s.integ, hostInteg(trustOf(r)));
export const checkPlaced = (
  pol: LabelPolicy,
  caps: HostCaps,
  e: PlacedExpr
): boolean => {
  if (typeof pol !== "function" || !isHostCaps(caps)) {
    return false;
  }
  const go = (x: PlacedExpr): boolean => {
    if (!isObj(x)) {
      return false;
    }
    if (x.tag === "leaf") {
      const out = isStr(x.outLabel) ? pol(x.outLabel) : undefined;
      return isSec(out) && hostOk(x.loc, x.op, out, caps);
    }
    if (x.tag !== "pipe" || !isObj(x.src)) {
      return false;
    }
    const sLoc = outRole(x.src);
    const sSec = isStr(x.src.outLabel) ? pol(x.src.outLabel) : undefined;
    const oSec = isStr(x.outLabel) ? pol(x.outLabel) : undefined;
    return (
      isRole(sLoc) &&
      isRole(x.dstLoc) &&
      isSec(sSec) &&
      isSec(oSec) &&
      go(x.src) &&
      hostOk(x.dstLoc, x.dstOp, oSec, caps) &&
      (confLe(sSec.conf, oSec.conf) || caps[x.dstLoc].canDeclassify) &&
      (integLe(oSec.integ, sSec.integ) || caps[x.dstLoc].canEndorse) &&
      (sLoc === x.dstLoc || canFlow(sLoc, x.dstLoc, sSec, caps))
    );
  };
  return go(e);
};
export const placeToChor = (
  e: PlacedExpr,
  cont: Chor = { tag: "done" }
): Chor => {
  if (!isObj(e)) {
    return cont;
  }
  if (e.tag === "leaf") {
    return { tag: "localComp", role: e.loc, op: e.op, cont };
  }
  if (e.tag !== "pipe" || !isObj(e.src)) {
    return cont;
  }
  const s = outRole(e.src);
  const loc: Chor = { tag: "localComp", role: e.dstLoc, op: e.dstOp, cont };
  return placeToChor(
    e.src,
    s === e.dstLoc
      ? loc
      : {
          tag: "comm",
          sender: s,
          receiver: e.dstLoc,
          label: e.src.outLabel,
          cont: loc,
        }
  );
};
export type ViaductSynthesisResult =
  | {
      readonly ok: true;
      readonly chor: Chor;
      readonly net: NetConfig;
      readonly roleOps: Readonly<Record<Role, ReadonlySet<string>>>;
    }
  | { readonly ok: false; readonly reason: string };
export const synthesizeViaduct = (
  pol: LabelPolicy,
  caps: HostCaps,
  expr: PlacedExpr
): ViaductSynthesisResult => {
  if (
    typeof pol !== "function" ||
    !isHostCaps(caps) ||
    !checkPlaced(pol, caps, expr)
  ) {
    return { ok: false, reason: "placement-check-failed" };
  }
  const chor = placeToChor(expr);
  const net =
    wfChor(chor) && checkPlacement(pol, caps, chor)
      ? projectNet(chor)
      : undefined;
  if (!net || isDeadlocked(net)) {
    return {
      ok: false,
      reason: net ? "deadlocked-network" : "projection-failed",
    };
  }
  const roleOps = {
    browser: new Set(procOps(net.browser)),
    server: new Set(procOps(net.server)),
    worker: new Set(procOps(net.worker)),
    store: new Set(procOps(net.store)),
  };
  const ok = ALL_ROLES.every((r) =>
    [...roleOps[r]].every((op) => caps[r].allowedOps.has(op) === true)
  );
  return ok
    ? { ok: true, chor, net, roleOps }
    : { ok: false, reason: "capability-violation" };
};
