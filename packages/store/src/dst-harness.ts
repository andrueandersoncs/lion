/**
 * Deterministic Simulation Testing (DST) Harness (`Workstream W3: TrustClosure`).
 * Mirrors Section 2 of `.lion/proofs/kernel-v2/TrustClosure.lean` (exact BigInt LCG,
 * logical `VirtualClock`, symmetric `partition`, `QueueSendersValid`, replay & prefix laws).
 */

export type NodeId = number;
export type VirtualClock = number;

export type FaultAction =
  | { readonly dst: NodeId; readonly src: NodeId; readonly tag: "drop" }
  | {
      readonly dst: NodeId;
      readonly src: NodeId;
      readonly tag: "delay";
      readonly ticks: number;
    }
  | { readonly a: NodeId; readonly b: NodeId; readonly tag: "partition" }
  | { readonly node: NodeId; readonly tag: "crash" | "recover" };

export type FaultSchedule = (tick: VirtualClock) => readonly FaultAction[];

export interface SimMessage<P = number> {
  readonly deliverAt: VirtualClock;
  readonly dst: NodeId;
  readonly payload: P;
  readonly src: NodeId;
}

export interface SimNodeState<S = number> {
  readonly crashed: boolean;
  readonly deliveredCount: number;
  readonly localState: S;
}

export interface SimCluster<S = number, P = number> {
  readonly clock: VirtualClock;
  readonly nodeCount: number;
  readonly nodes: readonly SimNodeState<S>[];
  readonly queue: readonly SimMessage<P>[];
  readonly seed: bigint;
}

export type SimOutboundMessage<P = number> = Omit<SimMessage<P>, "src">;

export type SimLocalStepFn<S = number, P = number> = (input: {
  readonly delivered: readonly SimMessage<P>[];
  readonly localState: S;
  readonly nodeCount: number;
  readonly nodeId: NodeId;
  readonly prngSample: number;
  readonly tick: VirtualClock;
}) => {
  readonly localState: S;
  readonly outbound?: readonly SimOutboundMessage<P>[];
};

export type SimSafetyCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export type SimSafetyMonitor<S = number, P = number> = (
  cluster: SimCluster<S, P>
) => SimSafetyCheck;

export interface SimEvent<P = number> {
  readonly delivered: readonly SimMessage<P>[];
  readonly invOk: boolean;
  readonly prngSample: number;
  readonly tick: VirtualClock;
  readonly violationReason?: string;
}

export interface SimRunResult<S = number, P = number> {
  readonly finalCluster: SimCluster<S, P>;
  readonly trace: readonly SimEvent<P>[];
  readonly violation?: { readonly reason: string; readonly tick: VirtualClock };
}

export interface SimHostContext {
  readonly hostOrderNonce: number;
  readonly wallClockNs: number;
}

const reqNat = (v: number, label: string): number => {
  if (!Number.isSafeInteger(v) || v < 0) {
    throw new RangeError(`${label}: expected non-negative int, got ${v}`);
  }
  return v === 0 ? 0 : v;
};

const reqBound = (v: number, n: number, label: string): void => {
  if (!Number.isSafeInteger(v) || v < 0 || v >= n) {
    throw new RangeError(`${label}: ${v} out of [0, ${n})`);
  }
};

export const drop = (src: NodeId, dst: NodeId): FaultAction => ({
  dst: reqNat(dst, "drop.dst"),
  src: reqNat(src, "drop.src"),
  tag: "drop",
});
export const delay = (
  src: NodeId,
  dst: NodeId,
  ticks: number
): FaultAction => ({
  dst: reqNat(dst, "delay.dst"),
  src: reqNat(src, "delay.src"),
  tag: "delay",
  ticks: reqNat(ticks, "delay.ticks"),
});
export const partition = (a: NodeId, b: NodeId): FaultAction => ({
  a: reqNat(a, "partition.a"),
  b: reqNat(b, "partition.b"),
  tag: "partition",
});
export const crash = (node: NodeId): FaultAction => ({
  node: reqNat(node, "crash.node"),
  tag: "crash",
});
export const recover = (node: NodeId): FaultAction => ({
  node: reqNat(node, "recover.node"),
  tag: "recover",
});

/** Pure BigInt LCG matching `TrustClosure.prngNext`: `(s * 1103515245 + 12345) % 2^31`. */
export const lcgNext = (
  seed: bigint
): { readonly nextSeed: bigint; readonly sample: number } => {
  if (seed < 0n) {
    throw new RangeError(`lcgNext: negative seed ${seed}`);
  }
  const nextSeed = (seed * 1_103_515_245n + 12_345n) % 2_147_483_648n;
  return { nextSeed, sample: Number(nextSeed % 1024n) };
};

const validateFault = (a: FaultAction): void => {
  if (a === null || typeof a !== "object") {
    throw new RangeError("fault action must be an object");
  }
  if (a.tag === "drop" || a.tag === "delay") {
    reqNat(a.src, "fault.src");
    reqNat(a.dst, "fault.dst");
    if (a.tag === "delay") {
      reqNat(a.ticks, "delay.ticks");
    }
  } else if (a.tag === "partition") {
    reqNat(a.a, "partition.a");
    reqNat(a.b, "partition.b");
  } else if (a.tag === "crash" || a.tag === "recover") {
    reqNat(a.node, "fault.node");
  } else {
    throw new RangeError(
      `unknown fault tag: ${String((a as { readonly tag?: unknown }).tag)}`
    );
  }
};

export const isCrashedTrigger = (fs: readonly FaultAction[], n: NodeId) =>
  fs.some((a) => a.tag === "crash" && a.node === n);
export const isRecoverTrigger = (fs: readonly FaultAction[], n: NodeId) =>
  fs.some((a) => a.tag === "recover" && a.node === n);

/** Symmetric partition and directional drop predicate (`TrustClosure.isDroppedOrPartitioned`). */
export const isDroppedOrPartitioned = (
  fs: readonly FaultAction[],
  src: NodeId,
  dst: NodeId
): boolean =>
  fs.some((a) =>
    a.tag === "drop"
      ? a.src === src && a.dst === dst
      : a.tag === "partition" &&
        ((a.a === src && a.b === dst) || (a.a === dst && a.b === src))
  );

/** Additive directional delay matching `TrustClosure.delayOf`. */
export const delayOf = (
  fs: readonly FaultAction[],
  src: NodeId,
  dst: NodeId
): number =>
  fs.reduce(
    (acc, a) =>
      a.tag === "delay" && a.src === src && a.dst === dst
        ? reqNat(acc + a.ticks, "delay.total")
        : acc,
    0
  );

/** Validates `nodeCount > 0`, `QueueSendersValid` (`0 <= msg.src < nodeCount`), and cluster bounds. */
export const validateSimCluster = <S, P>(cl: SimCluster<S, P>): void => {
  if (!Number.isSafeInteger(cl.nodeCount) || cl.nodeCount <= 0) {
    throw new RangeError(`nodeCount must be > 0, got ${cl.nodeCount}`);
  }
  reqNat(cl.clock, "clock");
  if (cl.seed < 0n || cl.nodes.length !== cl.nodeCount) {
    throw new RangeError(
      `invalid cluster seed or nodes.length (${cl.nodes.length})`
    );
  }
  for (const n of cl.nodes) {
    reqNat(n.deliveredCount, "deliveredCount");
  }
  for (const m of cl.queue) {
    reqBound(m.src, cl.nodeCount, "QueueSendersValid.src");
    reqBound(m.dst, cl.nodeCount, "queue.dst");
    reqNat(m.deliverAt, "queue.deliverAt");
  }
};

export const createSimCluster = <S = number, P = number>(opts: {
  readonly clock?: VirtualClock;
  readonly initialLocalState: (nodeId: NodeId) => S;
  readonly nodeCount: number;
  readonly queue?: readonly SimMessage<P>[];
  readonly seed: bigint;
}): SimCluster<S, P> => {
  if (!Number.isSafeInteger(opts.nodeCount) || opts.nodeCount <= 0) {
    throw new RangeError(`nodeCount must be > 0, got ${opts.nodeCount}`);
  }
  const cl: SimCluster<S, P> = {
    clock: opts.clock ?? 0,
    nodeCount: opts.nodeCount,
    nodes: Array.from({ length: opts.nodeCount }, (_, i) => ({
      crashed: false,
      deliveredCount: 0,
      localState: opts.initialLocalState(i),
    })),
    queue: opts.queue ? opts.queue.map((m) => ({ ...m })) : [],
    seed: opts.seed,
  };
  validateSimCluster(cl);
  return cl;
};

/** Executes one pure deterministic simulation tick matching `TrustClosure.simStep`. */
export const simStep = <S = number, P = number>(
  cluster: SimCluster<S, P>,
  faults: FaultSchedule,
  localStepFn: SimLocalStepFn<S, P>,
  monitor: SimSafetyMonitor<S, P>
): { readonly cluster: SimCluster<S, P>; readonly event: SimEvent<P> } => {
  validateSimCluster(cluster);
  const t = cluster.clock;
  const nextClock = reqNat(t + 1, "nextClock");
  const { nextSeed, sample } = lcgNext(cluster.seed);
  const tickFaults = faults(t);
  tickFaults.forEach(validateFault);
  const afterLife = cluster.nodes.map((cur, id) => ({
    ...cur,
    crashed: isCrashedTrigger(tickFaults, id)
      ? true
      : isRecoverTrigger(tickFaults, id)
        ? false
        : cur.crashed,
  }));
  const nextQueue: SimMessage<P>[] = [];
  const deliveredAll: SimMessage<P>[] = [];
  const inbox: SimMessage<P>[][] = Array.from(
    { length: cluster.nodeCount },
    () => []
  );
  for (const m of cluster.queue) {
    if (t < m.deliverAt) {
      nextQueue.push(m);
    } else if (!isDroppedOrPartitioned(tickFaults, m.src, m.dst)) {
      const d = delayOf(tickFaults, m.src, m.dst);
      if (d > 0) {
        nextQueue.push({
          ...m,
          deliverAt: reqNat(t + d, "delayed.deliverAt"),
        });
      } else if (!(afterLife[m.dst] as SimNodeState<S>).crashed) {
        (inbox[m.dst] as SimMessage<P>[]).push(m);
        deliveredAll.push(m);
      }
    }
  }
  const nextNodes = afterLife.map((cur, nodeId): SimNodeState<S> => {
    if (cur.crashed) {
      return cur;
    }
    const delivered = inbox[nodeId] as readonly SimMessage<P>[];
    const deliveredLen = delivered.length;
    const out = localStepFn({
      delivered: delivered.map((m) => ({ ...m })),
      localState: cur.localState,
      nodeCount: cluster.nodeCount,
      nodeId,
      prngSample: sample,
      tick: t,
    });
    for (const msg of out.outbound ?? []) {
      reqBound(msg.dst, cluster.nodeCount, "outbound.dst");
      if (reqNat(msg.deliverAt, "outbound.deliverAt") <= t) {
        throw new RangeError(`outbound.deliverAt (${msg.deliverAt}) <= ${t}`);
      }
      nextQueue.push({
        deliverAt: msg.deliverAt,
        dst: msg.dst,
        payload: msg.payload,
        src: nodeId,
      });
    }
    return {
      crashed: false,
      deliveredCount: reqNat(
        cur.deliveredCount + deliveredLen,
        "deliveredCount"
      ),
      localState: out.localState,
    };
  });
  const nextCluster: SimCluster<S, P> = {
    clock: nextClock,
    nodeCount: cluster.nodeCount,
    nodes: nextNodes,
    queue: nextQueue,
    seed: nextSeed,
  };
  const check = monitor(nextCluster);
  return {
    cluster: nextCluster,
    event: {
      delivered: deliveredAll,
      invOk: check.ok,
      prngSample: sample,
      tick: t,
      ...(check.ok ? {} : { violationReason: check.reason }),
    },
  };
};

/** Runs `steps` logical ticks deterministically, returning final cluster, full trace, and first violation. */
export const simRun = <S = number, P = number>(
  init: SimCluster<S, P>,
  steps: number,
  faults: FaultSchedule,
  localStepFn: SimLocalStepFn<S, P>,
  monitor: SimSafetyMonitor<S, P>
): SimRunResult<S, P> => {
  validateSimCluster(init);
  reqNat(steps, "simRun.steps");
  let cur: SimCluster<S, P> = {
    ...init,
    nodes: init.nodes.map((n) => ({ ...n })),
    queue: init.queue.map((m) => ({ ...m })),
  };
  const trace: SimEvent<P>[] = [];
  let violation:
    | { readonly reason: string; readonly tick: VirtualClock }
    | undefined;
  for (let i = 0; i < steps; i += 1) {
    const res = simStep(cur, faults, localStepFn, monitor);
    cur = res.cluster;
    trace.push(res.event);
    if (!(violation || res.event.invOk)) {
      violation = {
        reason: res.event.violationReason ?? "safety violation",
        tick: res.event.tick,
      };
    }
  }
  return { finalCluster: cur, trace, ...(violation ? { violation } : {}) };
};

/** Host-independent wrapper (`TrustClosure.simRunWithHost`) explicitly ignoring host metadata. */
export const simRunWithHost = <S = number, P = number>(
  _host: SimHostContext,
  ...args: Parameters<typeof simRun<S, P>>
): SimRunResult<S, P> => simRun(...args);

/** Default numeric gossip step mirroring `TrustClosure.simStep`. */
export const makeNumericGossipStep =
  (
    localEvent?: (tick: VirtualClock, nodeId: NodeId) => number | undefined
  ): SimLocalStepFn<number, number> =>
  ({ delivered, localState, nodeCount, nodeId, prngSample, tick }) => {
    const nextState =
      delivered.reduce((acc, m) => acc + m.payload, localState) +
      (localEvent?.(tick, nodeId) ?? 0);
    return nodeId === prngSample % nodeCount
      ? {
          localState: nextState,
          outbound: [
            {
              deliverAt: tick + 1,
              dst: (prngSample + 1) % nodeCount,
              payload: (prngSample % 7) + 1,
            },
          ],
        }
      : { localState: nextState };
  };
