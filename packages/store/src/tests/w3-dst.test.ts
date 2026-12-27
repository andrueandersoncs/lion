import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  crash,
  createSimCluster,
  delay,
  drop,
  type FaultAction,
  type FaultSchedule,
  isDroppedOrPartitioned,
  lcgNext,
  makeNumericGossipStep,
  partition,
  recover,
  type SimCluster,
  type SimHostContext,
  type SimMessage,
  type SimSafetyMonitor,
  simRun,
  simRunWithHost,
  simStep,
  validateSimCluster,
} from "../dst-harness.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const alwaysSafe: SimSafetyMonitor<number, number> = () => ({ ok: true });

const makeFaultScheduleFromBits =
  (nodeCount: number, bits: readonly number[]): FaultSchedule =>
  (tick: number): readonly FaultAction[] => {
    if (bits.length === 0) {
      return [];
    }
    const code = bits[tick % bits.length] as number;
    const [src, dst, kind] = [
      code % nodeCount,
      (code + 1) % nodeCount,
      code % 5,
    ];
    return kind === 0
      ? [drop(src, dst)]
      : kind === 1
        ? [delay(src, dst, (code % 3) + 1)]
        : kind === 2
          ? [partition(src, dst)]
          : kind === 3
            ? [crash(src)]
            : [recover(src)];
  };

describe("W3 DST Harness (`TrustClosure.lean` Section 2)", () => {
  it.prop(
    "guarantees bit-identical replay determinism, host independence, trace length, clock advance, and init immutability",
    {
      faultBits: Arbitrary.array(intBetween(0, 60), {
        maxLength: 8,
        minLength: 0,
      }),
      hostNsA: intBetween(1, 100_000),
      hostNsB: intBetween(100_001, 200_000),
      nodeCount: intBetween(1, 6),
      nonceA: intBetween(0, 500),
      nonceB: intBetween(501, 1000),
      seedInt: intBetween(0, 100_000),
      steps: intBetween(0, 16),
    },
    ({
      faultBits,
      hostNsA,
      hostNsB,
      nodeCount,
      nonceA,
      nonceB,
      seedInt,
      steps,
    }) => {
      const init = createSimCluster({
        initialLocalState: (id) => id * 3,
        nodeCount,
        queue: [
          {
            deliverAt: 0,
            dst: 0,
            payload: 5,
            src: nodeCount - 1,
          },
        ],
        seed: BigInt(seedInt),
      });
      const initSnapshot = structuredClone(init);
      const faults = makeFaultScheduleFromBits(nodeCount, faultBits);
      const localStep = makeNumericGossipStep((t, id) =>
        id === 0 ? (t % 3) + 1 : undefined
      );

      const hA: SimHostContext = {
        hostOrderNonce: nonceA,
        wallClockNs: hostNsA,
      };
      const hB: SimHostContext = {
        hostOrderNonce: nonceB,
        wallClockNs: hostNsB,
      };

      const r1 = simRun(init, steps, faults, localStep, alwaysSafe);
      const r2 = simRun(init, steps, faults, localStep, alwaysSafe);
      const rHostA = simRunWithHost(
        hA,
        init,
        steps,
        faults,
        localStep,
        alwaysSafe
      );
      const rHostB = simRunWithHost(
        hB,
        init,
        steps,
        faults,
        localStep,
        alwaysSafe
      );

      expect(r1).toEqual(r2);
      expect(rHostA).toEqual(rHostB);
      expect(rHostA).toEqual(r1);
      expect(r1.trace.length).toBe(steps);
      expect(r1.finalCluster.clock).toBe(init.clock + steps);
      expect(init).toEqual(initSnapshot);
      expect(() => validateSimCluster(r1.finalCluster)).not.toThrow();
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "satisfies k1 + k2 prefix / resume consistency including safety violations (`simTrace_prefix_consistent`)",
    {
      faultBits: Arbitrary.array(intBetween(0, 40), {
        maxLength: 6,
        minLength: 1,
      }),
      k1: intBetween(0, 10),
      k2: intBetween(0, 10),
      limit: intBetween(5, 40),
      nodeCount: intBetween(2, 5),
      seedInt: intBetween(0, 50_000),
    },
    ({ faultBits, k1, k2, limit, nodeCount, seedInt }) => {
      const init = createSimCluster({
        initialLocalState: () => 0,
        nodeCount,
        seed: BigInt(seedInt),
      });
      const faults = makeFaultScheduleFromBits(nodeCount, faultBits);
      const localStep = makeNumericGossipStep((t) => (t % 2) + 1);
      const monitor: SimSafetyMonitor<number, number> = (cl) => {
        const sum = cl.nodes.reduce((acc, n) => acc + n.localState, 0);
        return sum <= limit
          ? { ok: true }
          : { ok: false, reason: `sum ${sum} > ${limit}` };
      };

      const full = simRun(init, k1 + k2, faults, localStep, monitor);
      const part1 = simRun(init, k1, faults, localStep, monitor);
      const part2 = simRun(part1.finalCluster, k2, faults, localStep, monitor);

      expect(full.finalCluster).toEqual(part2.finalCluster);
      expect(full.trace).toEqual([...part1.trace, ...part2.trace]);
      expect(full.violation).toEqual(part1.violation ?? part2.violation);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "enforces symmetric partition isolation on bounded clusters (`simFault_partition_isolates`)",
    {
      nodeCountA: intBetween(1, 5),
      nodeCountB: intBetween(1, 5),
      payloadA: intBetween(10, 200),
      payloadB: intBetween(201, 500),
      seedA: intBetween(0, 10_000),
      seedB: intBetween(10_001, 20_000),
      steps: intBetween(0, 12),
    },
    ({ nodeCountA, nodeCountB, payloadA, payloadB, seedA, seedB, steps }) => {
      // Target node 0 partitioned via (0, src) in fsA and reversed (src, 0) in fsB.
      const fsA: FaultSchedule = () =>
        Array.from({ length: nodeCountA }, (_, src) => partition(0, src));
      const fsB: FaultSchedule = () =>
        Array.from({ length: nodeCountB }, (_, src) => partition(src, 0));

      for (let src = 0; src < nodeCountA; src += 1) {
        expect(isDroppedOrPartitioned(fsA(0), src, 0)).toBe(true);
        expect(isDroppedOrPartitioned(fsA(0), 0, src)).toBe(true);
      }

      const cA = createSimCluster({
        initialLocalState: (id) => (id === 0 ? 7 : id * 10),
        nodeCount: nodeCountA,
        queue: [
          { deliverAt: 0, dst: 0, payload: payloadA, src: nodeCountA - 1 },
        ],
        seed: BigInt(seedA),
      });
      const cB = createSimCluster({
        initialLocalState: (id) => (id === 0 ? 7 : id * 99),
        nodeCount: nodeCountB,
        queue: [
          { deliverAt: 0, dst: 0, payload: payloadB, src: nodeCountB - 1 },
        ],
        seed: BigInt(seedB),
      });

      const stepA = makeNumericGossipStep((t, id) =>
        id === 0 ? t + 1 : undefined
      );
      const stepB = makeNumericGossipStep((t, id) => (id === 0 ? t + 1 : 50));

      const rA = simRun(cA, steps, fsA, stepA, alwaysSafe);
      const rB = simRun(cB, steps, fsB, stepB, alwaysSafe);

      expect(rA.finalCluster.nodes[0]).toEqual(rB.finalCluster.nodes[0]);
      expect(rA.finalCluster.nodes[0]?.deliveredCount).toBe(0);
      expect(() => validateSimCluster(rA.finalCluster)).not.toThrow();
      expect(() => validateSimCluster(rB.finalCluster)).not.toThrow();
    },
    { arbitrary: { runs: 40 } }
  );

  it("matches exact `simFault_partition_isolates_nonvacuous` witness from TrustClosure.lean", () => {
    const fsAsym: FaultSchedule = () => [0, 1, 2].map((s) => partition(0, s));
    const fsSym: FaultSchedule = () => [0, 1, 2].map((s) => partition(s, 0));
    const cA = createSimCluster({
      initialLocalState: () => 0,
      nodeCount: 3,
      queue: [
        { deliverAt: 0, dst: 0, payload: 100, src: 1 },
        { deliverAt: 1, dst: 0, payload: 200, src: 2 },
      ],
      seed: 42n,
    });
    const cB = createSimCluster({
      initialLocalState: () => 0,
      nodeCount: 3,
      queue: [{ deliverAt: 0, dst: 0, payload: 777, src: 2 }],
      seed: 9999n,
    });
    const stepA = makeNumericGossipStep((t, m) =>
      m === 0 ? t + 1 : undefined
    );
    const stepB = makeNumericGossipStep((t, m) => (m === 0 ? t + 1 : 50));
    const rAsym = simRun(cA, 3, fsAsym, stepA, alwaysSafe);
    expect(rAsym.finalCluster.nodes[0]).toEqual({
      crashed: false,
      deliveredCount: 0,
      localState: 6,
    });
    expect(
      simRun(cB, 3, fsSym, stepB, alwaysSafe).finalCluster.nodes[0]
    ).toEqual(rAsym.finalCluster.nodes[0]);
    expect(
      simRun(cA, 1, () => [], stepA, alwaysSafe).finalCluster.nodes[0]
    ).toEqual({
      crashed: false,
      deliveredCount: 1,
      localState: 101,
    });
  });

  it.prop(
    "defers delayed messages (`deliverAt = clock + delay`) and enforces crash/recover lifecycle",
    {
      delayTicks: intBetween(1, 6),
      payload: intBetween(1, 100),
      seedInt: intBetween(0, 10_000),
    },
    ({ delayTicks, payload, seedInt }) => {
      const noGossip = ({
        delivered,
        localState,
      }: {
        readonly delivered: readonly SimMessage<number>[];
        readonly localState: number;
      }) => ({
        localState: delivered.reduce((acc, m) => acc + m.payload, localState),
      });

      const init = createSimCluster({
        initialLocalState: () => 0,
        nodeCount: 2,
        queue: [{ deliverAt: 0, dst: 1, payload, src: 0 }],
        seed: BigInt(seedInt),
      });

      const delayOnce: FaultSchedule = (t) =>
        t === 0 ? [delay(0, 1, delayTicks)] : [];

      const after0 = simStep(init, delayOnce, noGossip, alwaysSafe);
      expect(after0.event.delivered).toEqual([]);
      expect(after0.cluster.queue).toEqual([
        { deliverAt: delayTicks, dst: 1, payload, src: 0 },
      ]);

      const full = simRun(
        init,
        delayTicks + 1,
        delayOnce,
        noGossip,
        alwaysSafe
      );
      expect(full.finalCluster.nodes[1]?.deliveredCount).toBe(1);
      expect(full.finalCluster.nodes[1]?.localState).toBe(payload);
      for (let t = 0; t < delayTicks; t += 1) {
        expect(full.trace[t]?.delivered).toEqual([]);
      }
      expect(full.trace[delayTicks]?.delivered.length).toBe(1);

      // Crash drops message at tick 0 (and takes precedence over simultaneous recover),
      // then recover at tick 1 lets a tick-2 message deliver cleanly.
      const crashInit = createSimCluster({
        initialLocalState: () => 0,
        nodeCount: 2,
        queue: [
          { deliverAt: 0, dst: 1, payload, src: 0 },
          { deliverAt: 2, dst: 1, payload: payload + 1, src: 0 },
        ],
        seed: BigInt(seedInt),
      });
      const crashSched: FaultSchedule = (t) =>
        t === 0 ? [crash(1), recover(1)] : t === 1 ? [recover(1)] : [];
      const crashRun = simRun(crashInit, 3, crashSched, noGossip, alwaysSafe);
      expect(crashRun.finalCluster.nodes[1]).toEqual({
        crashed: false,
        deliveredCount: 1,
        localState: payload + 1,
      });
    },
    { arbitrary: { runs: 35 } }
  );

  it.prop(
    "detects and deterministically replays safety violations, separating buggy impl from safe spec",
    {
      badPayload: intBetween(51, 200),
      seedInt: intBetween(0, 10_000),
    },
    ({ badPayload, seedInt }) => {
      const monitor: SimSafetyMonitor<number, number> = (cl) => {
        const n0 = cl.nodes[0]?.localState ?? 0;
        return n0 <= 50
          ? { ok: true }
          : { ok: false, reason: `node0 overflow: ${n0}` };
      };
      const init = createSimCluster({
        initialLocalState: () => 0,
        nodeCount: 2,
        queue: [{ deliverAt: 1, dst: 0, payload: badPayload, src: 1 }],
        seed: BigInt(seedInt),
      });
      const step = makeNumericGossipStep();

      // Safe spec drops the poison message; buggy impl lets it deliver.
      const fsSpec: FaultSchedule = (t) => (t === 1 ? [drop(1, 0)] : []);
      const fsImpl: FaultSchedule = () => [];

      const specRes = simRun(init, 3, fsSpec, step, monitor);
      const implRes1 = simRun(init, 3, fsImpl, step, monitor);
      const implRes2 = simRun(init, 3, fsImpl, step, monitor);

      expect(specRes.violation).toBeUndefined();
      expect(specRes.trace.every((e) => e.invOk)).toBe(true);

      expect(implRes1.violation?.tick).toBe(1);
      expect(implRes1.violation?.reason).toMatch(/^node0 overflow: /);
      expect(implRes1.finalCluster.nodes[0]?.localState).toBeGreaterThanOrEqual(
        badPayload
      );
      expect(implRes1.trace[1]?.invOk).toBe(false);
      expect(implRes1).toEqual(implRes2);
      expect(implRes1.trace).not.toEqual(specRes.trace);
    },
    { arbitrary: { runs: 30 } }
  );

  it("scales cleanly across 12 nodes and 150 ticks with mixed faults and preserves QueueSendersValid", () => {
    const nodeCount = 12;
    const init = createSimCluster({
      initialLocalState: (id) => id,
      nodeCount,
      queue: [
        { deliverAt: 0, dst: 1, payload: 3, src: 0 },
        { deliverAt: 5, dst: 11, payload: 9, src: 7 },
      ],
      seed: 123_456_789n,
    });
    const faults = makeFaultScheduleFromBits(
      nodeCount,
      [0, 1, 2, 3, 4, 7, 11, 13, 17, 23]
    );
    const localStep = makeNumericGossipStep((t, id) =>
      t % 7 === id % 7 ? 1 : undefined
    );

    const full = simRun(init, 150, faults, localStep, alwaysSafe);
    const firstHalf = simRun(init, 75, faults, localStep, alwaysSafe);
    const secondHalf = simRun(
      firstHalf.finalCluster,
      75,
      faults,
      localStep,
      alwaysSafe
    );

    expect(full.trace.length).toBe(150);
    expect(full.finalCluster.clock).toBe(150);
    expect(full.finalCluster).toEqual(secondHalf.finalCluster);
    expect(full.trace).toEqual([...firstHalf.trace, ...secondHalf.trace]);
    expect(() => validateSimCluster(full.finalCluster)).not.toThrow();
  });

  it("negative control 2: unseeded host wall-clock breaks replay while simRunWithHost stays bit-identical", () => {
    const init = createSimCluster({
      initialLocalState: () => 0,
      nodeCount: 3,
      seed: 42n,
    });
    const emptyFaults: FaultSchedule = () => [];
    const step = makeNumericGossipStep();

    const buggyRunWithWallClock = (host: SimHostContext, steps: number) => {
      let cur = init;
      const samples: number[] = [];
      for (let i = 0; i < steps; i += 1) {
        // BUG: mixes host wallClockNs into cluster seed!
        const res = simStep(
          { ...cur, seed: cur.seed + BigInt(host.wallClockNs) },
          emptyFaults,
          step,
          alwaysSafe
        );
        cur = res.cluster;
        samples.push(res.event.prngSample);
      }
      return samples;
    };

    const hA: SimHostContext = { hostOrderNonce: 0, wallClockNs: 1000 };
    const hB: SimHostContext = { hostOrderNonce: 0, wallClockNs: 1001 };

    expect(buggyRunWithWallClock(hA, 3)).not.toEqual(
      buggyRunWithWallClock(hB, 3)
    );
    expect(simRunWithHost(hA, init, 3, emptyFaults, step, alwaysSafe)).toEqual(
      simRunWithHost(hB, init, 3, emptyFaults, step, alwaysSafe)
    );
  });

  it("adversarial negative controls: fails closed on invalid clusters, causality (deliverAt <= clock), overflow, unknown faults, and inbox mutation", () => {
    expect(() => lcgNext(-1n)).toThrow(RangeError);
    for (const badCount of [0, -2, 1.5]) {
      expect(() =>
        createSimCluster({
          initialLocalState: () => 0,
          nodeCount: badCount,
          seed: 1n,
        })
      ).toThrow(RangeError);
    }
    for (const [src, dst] of [
      [2, 0],
      [-1, 0],
      [0, 5],
    ] as const) {
      expect(() =>
        createSimCluster({
          initialLocalState: () => 0,
          nodeCount: 2,
          queue: [{ deliverAt: 0, dst, payload: 1, src }],
          seed: 1n,
        })
      ).toThrow(RangeError);
    }

    const valid = createSimCluster({
      clock: 5,
      initialLocalState: () => 0,
      nodeCount: 2,
      queue: [{ deliverAt: 5, dst: 1, payload: 10, src: 0 }],
      seed: 1n,
    });
    const noOp = ({ localState }: { readonly localState: number }) => ({
      localState,
    });

    expect(() => simRun(valid, -1, () => [], noOp, alwaysSafe)).toThrow(
      RangeError
    );
    expect(() =>
      simRun(valid, 1, () => [delay(0, 1, -1)], noOp, alwaysSafe)
    ).toThrow(RangeError);
    // Unknown / null fault rejected explicitly
    for (const badFault of [{ tag: "bogus" }, null]) {
      expect(() =>
        simStep(
          valid,
          () => [badFault as unknown as FaultAction],
          noOp,
          alwaysSafe
        )
      ).toThrow(RangeError);
    }

    // Outbound dst out of bounds & Blocker 4 logical-clock causality (deliverAt <= clock)
    for (const badOut of [
      { deliverAt: 6, dst: 99, payload: 1 },
      { deliverAt: 4, dst: 1, payload: 1 },
      { deliverAt: 5, dst: 1, payload: 1 },
    ]) {
      expect(() =>
        simStep(
          valid,
          () => [],
          ({ localState }) => ({ localState, outbound: [badOut] }),
          alwaysSafe
        )
      ).toThrow(RangeError);
    }
    const okStep = simStep(
      valid,
      () => [],
      ({ localState, nodeId }) => ({
        localState,
        ...(nodeId === 0
          ? { outbound: [{ deliverAt: 6, dst: 1, payload: 7 }] }
          : {}),
      }),
      alwaysSafe
    );
    expect(okStep.cluster.queue).toEqual([
      { deliverAt: 6, dst: 1, payload: 7, src: 0 },
    ]);

    // Clock, delay, additive delay, and deliveredCount overflow fail closed
    const maxN = Number.MAX_SAFE_INTEGER;
    expect(() =>
      simStep({ ...valid, clock: maxN }, () => [], noOp, alwaysSafe)
    ).toThrow(RangeError);
    expect(() =>
      simStep(valid, () => [delay(0, 1, maxN)], noOp, alwaysSafe)
    ).toThrow(RangeError);
    expect(() =>
      simStep(
        valid,
        () => [delay(0, 1, maxN), delay(0, 1, 1)],
        noOp,
        alwaysSafe
      )
    ).toThrow(RangeError);
    const maxDeliv: SimCluster<number, number> = {
      ...valid,
      nodes: [
        { crashed: false, deliveredCount: 0, localState: 0 },
        { crashed: false, deliveredCount: maxN, localState: 0 },
      ],
    };
    expect(() => simStep(maxDeliv, () => [], noOp, alwaysSafe)).toThrow(
      RangeError
    );

    // Hostile localStepFn mutating delivered array or message cannot corrupt deliveredCount or trace
    const hostileStep = simStep(
      valid,
      () => [],
      ({ delivered, localState }) => {
        if (delivered[0]) {
          (delivered[0] as { payload: number }).payload = -999;
        }
        (delivered as SimMessage<number>[]).length = 0;
        return { localState };
      },
      alwaysSafe
    );
    expect(hostileStep.cluster.nodes[1]?.deliveredCount).toBe(1);
    expect(hostileStep.event.delivered[0]?.payload).toBe(10);
    expect(() =>
      validateSimCluster({
        clock: 0,
        nodeCount: 3,
        nodes: [{ crashed: false, deliveredCount: 0, localState: 0 }],
        queue: [],
        seed: 1n,
      })
    ).toThrow(RangeError);
  });
});
