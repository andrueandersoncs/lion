/**
 * Workstream W10 Tests: Cross-Tier Choreographic EPP & Viaduct Trust-Boundary Synthesis.
 * Verifies 1:1 correspondence with `.lion/proofs/kernel-v2/Choreography.lean`:
 * - Property-based EPP bisimulation (`epp_trace_eq`), reachable deadlock-freedom,
 *   termination, placement safety, `mergeLocal`, and security lattice laws.
 * - Property-based Viaduct pipeline non-laundering, non-endorsement, explicit
 *   declassification/endorsement, and end-to-end synthesis (`viaduct_synthesis_e2e`).
 * - Realistic multi-tier concurrency & 12-stage pipeline scaling tests.
 * - All 11 Lean constructive negative controls + forged-input fail-closed checks.
 */

import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  ALL_ROLES,
  allEnded,
  type CapMask,
  type Chor,
  type ConfLevel,
  canFlow,
  checkPlaced,
  checkPlacement,
  chorSteps,
  collectChorTraces,
  collectNetTraces,
  confLe,
  epp,
  type HostCaps,
  hostInteg,
  type IntegLevel,
  integLe,
  isDeadlocked,
  type LabelPolicy,
  type LocalProc,
  localProcEq,
  maxConf,
  mergeLocal,
  type NetConfig,
  netSteps,
  type PlacedExpr,
  placeToChor,
  projectNet,
  type Role,
  type SecLabel,
  synthesizeViaduct,
  type TraceEvent,
  traceKey,
  trustOf,
  wfChor,
} from "../choreography.ts";

const FAST_RUNS = { arbitrary: { runs: 60 } };
const THOROUGH_RUNS = { arbitrary: { runs: 100 } };

const DONE: Chor = { tag: "done" };
const PEND: LocalProc = { tag: "pend" };
const comm = (
  sender: Role,
  receiver: Role,
  label: string,
  cont: Chor = DONE
): Chor => ({ tag: "comm", sender, receiver, label, cont });
const choice = (
  decider: Role,
  receiver: Role,
  label1: string,
  branch1: Chor,
  label2: string,
  branch2: Chor
): Chor => ({
  tag: "choice",
  decider,
  receiver,
  label1,
  branch1,
  label2,
  branch2,
});
const local = (role: Role, op: string, cont: Chor = DONE): Chor => ({
  tag: "localComp",
  role,
  op,
  cont,
});
const leaf = (loc: Role, op: string, outLabel: string): PlacedExpr => ({
  tag: "leaf",
  loc,
  op,
  outLabel,
});
const pipe = (
  src: PlacedExpr,
  dstLoc: Role,
  dstOp: string,
  outLabel: string
): PlacedExpr => ({ tag: "pipe", src, dstLoc, dstOp, outLabel });

const intArb = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const roleArb = Arbitrary.schema(Schema.Literals([...ALL_ROLES]));
const confArb = Arbitrary.schema(
  Schema.Literals(["pub", "workerScoped", "secret"] as const)
);
const integArb = Arbitrary.schema(
  Schema.Literals(["untrusted", "verified", "authoritative"] as const)
);
const boolArb = Arbitrary.schema(Schema.Boolean);

const FULL_LABELS: Readonly<Record<string, SecLabel>> = {
  pub_untrusted: { conf: "pub", integ: "untrusted" },
  pub_verified: { conf: "pub", integ: "verified" },
  pub_auth: { conf: "pub", integ: "authoritative" },
  worker_untrusted: { conf: "workerScoped", integ: "untrusted" },
  worker_verified: { conf: "workerScoped", integ: "verified" },
  worker_auth: { conf: "workerScoped", integ: "authoritative" },
  secret_untrusted: { conf: "secret", integ: "untrusted" },
  secret_verified: { conf: "secret", integ: "verified" },
  secret_auth: { conf: "secret", integ: "authoritative" },
};
const LABEL_NAMES = Object.keys(FULL_LABELS);
const latticePolicy: LabelPolicy = (label) => FULL_LABELS[label];
const OPS = ["uiRender", "workerEval", "dbWrite", "auditLog"] as const;

const mkCaps = (
  overrides?: Partial<Record<Role, Partial<CapMask>>>
): HostCaps => {
  const base: Record<Role, CapMask> = {
    browser: {
      allowedOps: new Set(["uiRender"]),
      canDeclassify: false,
      canEndorse: false,
    },
    worker: {
      allowedOps: new Set(["uiRender", "workerEval"]),
      canDeclassify: false,
      canEndorse: false,
    },
    server: {
      allowedOps: new Set(["uiRender", "workerEval", "dbWrite", "auditLog"]),
      canDeclassify: false,
      canEndorse: false,
    },
    store: {
      allowedOps: new Set(["dbWrite", "auditLog"]),
      canDeclassify: false,
      canEndorse: false,
    },
  };
  if (!overrides) {
    return base;
  }
  return {
    browser: { ...base.browser, ...overrides.browser },
    worker: { ...base.worker, ...overrides.worker },
    server: { ...base.server, ...overrides.server },
    store: { ...base.store, ...overrides.store },
  };
};
const STRICT_CAPS = mkCaps();

// Demo policy & caps mirroring `Controls.demoPolicy` / `demoHostCaps` in Choreography.lean
const DEMO_LABELS: Readonly<Record<string, SecLabel>> = {
  serverSecret: { conf: "secret", integ: "authoritative" },
  publicNotice: { conf: "pub", integ: "authoritative" },
  clientInput: { conf: "pub", integ: "untrusted" },
  workerData: { conf: "workerScoped", integ: "verified" },
  secretUntrusted: { conf: "secret", integ: "untrusted" },
};
const demoPolicy: LabelPolicy = (l) => DEMO_LABELS[l];
const demoCaps = mkCaps({
  server: { allowedOps: new Set(["uiRender", "workerEval", "dbWrite"]) },
  store: { allowedOps: new Set(["dbWrite"]) },
});

const exploreReachableNets = (initial: NetConfig): readonly NetConfig[] => {
  const seen = new Map<string, NetConfig>();
  const queue: NetConfig[] = [initial];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head];
    head += 1;
    if (!cur) {
      break;
    }
    const key = JSON.stringify(cur);
    if (seen.has(key)) {
      continue;
    }
    seen.set(key, cur);
    for (const step of netSteps(cur)) {
      queue.push(step.next);
    }
  }
  return [...seen.values()];
};

const collectAncestors = (e: PlacedExpr): readonly string[] =>
  e.tag === "leaf" ? [e.outLabel] : [e.outLabel, ...collectAncestors(e.src)];
const outRoleOf = (e: PlacedExpr): Role =>
  e.tag === "leaf" ? e.loc : e.dstLoc;
const sortedStepKeys = (evs: readonly TraceEvent[]): readonly string[] =>
  evs.map((e) => traceKey([e])).sort();

const assertTraceSafe = (
  policy: LabelPolicy,
  caps: HostCaps,
  traces: readonly (readonly TraceEvent[])[],
  roleOps?: Readonly<Record<Role, ReadonlySet<string>>>
): void => {
  for (const trace of traces) {
    for (const ev of trace) {
      if (ev.tag === "local") {
        expect(caps[ev.role].allowedOps.has(ev.op)).toBe(true);
        if (roleOps) {
          expect(roleOps[ev.role].has(ev.op)).toBe(true);
        }
      } else {
        const sec = policy(ev.label);
        expect(sec).toBeDefined();
        const sender = ev.tag === "comm" ? ev.sender : ev.decider;
        if (sec) {
          expect(canFlow(sender, ev.receiver, sec, caps)).toBe(true);
          if (trustOf(ev.receiver) === "untrustedClient") {
            expect(sec.conf).toBe("pub");
          }
          if (trustOf(sender) === "untrustedClient") {
            expect(sec.integ).toBe("untrusted");
          }
        }
      }
    }
  }
};

// Generators: (1) unrestricted random Chor (depth <= 4), (2) guaranteed-projectable Chor with concurrency
const stepSpecArb = Arbitrary.schema(
  Schema.Struct({
    kind: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    r1: Schema.Literals([...ALL_ROLES]),
    r2: Schema.Literals([...ALL_ROLES]),
    l1: Schema.Literals([...LABEL_NAMES]),
    l2: Schema.Literals([...LABEL_NAMES]),
    op: Schema.Literals([...OPS]),
    mergeable: Schema.Boolean,
  })
);

const randomChorArb = Arbitrary.map(
  Arbitrary.array(stepSpecArb, { minLength: 1, maxLength: 4 }),
  (specs): Chor => {
    const go = (i: number, d: number): Chor => {
      const s = specs[i];
      if (!s || d >= 4 || s.kind === 0) {
        return DONE;
      }
      if (s.kind === 1) {
        return comm(s.r1, s.r2, s.l1, go(i + 1, d + 1));
      }
      if (s.kind === 2) {
        return local(s.r1, s.op, go(i + 1, d + 1));
      }
      const tail = go(i + 1, d + 1);
      if (s.mergeable) {
        return choice(
          s.r1,
          s.r2,
          s.l1,
          local(s.r1, s.op, tail),
          s.l2,
          local(s.r2, s.op, tail)
        );
      }
      return choice(s.r1, s.r2, s.l1, tail, s.l2, go(i + 2, d + 1));
    };
    return go(0, 0);
  }
);

// Guaranteed well-formed & projectable depth <= 4 choreography generator (exercises delayComm/Choice/Local)
const projectableChorArb = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.schema(
      Schema.Struct({
        kind: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
        i1: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
        delta: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
        l1: Schema.Literals([...LABEL_NAMES]),
        op1: Schema.Literals([...OPS]),
        op2: Schema.Literals([...OPS]),
      })
    ),
    { minLength: 1, maxLength: 4 }
  ),
  (specs): Chor => {
    const go = (i: number): Chor => {
      const s = specs[i];
      if (!s) {
        return DONE;
      }
      const r1 = ALL_ROLES[s.i1] ?? "browser";
      const r2 = ALL_ROLES[(s.i1 + s.delta) % 4] ?? "server";
      const tail = go(i + 1);
      if (s.kind === 0) {
        return local(r1, s.op1, tail);
      }
      if (s.kind === 1) {
        return comm(r1, r2, s.l1, tail);
      }
      // Always distinct roles & distinct labels; uninvolved roles project identically to `tail`!
      return choice(
        r1,
        r2,
        `${s.l1}_a`,
        local(r1, s.op1, tail),
        `${s.l1}_b`,
        local(r2, s.op2, tail)
      );
    };
    return go(0);
  }
);

const procStepArb = Arbitrary.schema(
  Schema.Struct({
    kind: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
    role: Schema.Literals([...ALL_ROLES]),
    l1: Schema.Literals([...LABEL_NAMES]),
    l2: Schema.Literals([...LABEL_NAMES]),
    op: Schema.Literals([...OPS]),
  })
);
const localProcArb = Arbitrary.map(
  Arbitrary.array(procStepArb, { minLength: 1, maxLength: 4 }),
  (steps): LocalProc => {
    const go = (i: number): LocalProc => {
      const s = steps[i];
      if (!s || i >= 3 || s.kind === 0) {
        return PEND;
      }
      if (s.kind === 1) {
        return { tag: "send", to: s.role, label: s.l1, cont: go(i + 1) };
      }
      if (s.kind === 2) {
        return { tag: "recv", from: s.role, label: s.l1, cont: go(i + 1) };
      }
      if (s.kind === 3) {
        return {
          tag: "select",
          to: s.role,
          label1: s.l1,
          proc1: go(i + 1),
          label2: s.l2,
          proc2: go(i + 2),
        };
      }
      if (s.kind === 4) {
        return {
          tag: "branch",
          from: s.role,
          label1: s.l1,
          proc1: go(i + 1),
          label2: s.l2,
          proc2: go(i + 2),
        };
      }
      return { tag: "doLocal", op: s.op, cont: go(i + 1) };
    };
    return go(0);
  }
);

// Generator for PlacedExpr pipelines: mixes realistic valid-op stages & unrestricted stages
const ROLE_ALLOWED_OPS: Readonly<Record<Role, readonly string[]>> = {
  browser: ["uiRender"],
  worker: ["uiRender", "workerEval"],
  server: ["uiRender", "workerEval", "dbWrite", "auditLog"],
  store: ["dbWrite", "auditLog"],
};
const placedExprArb = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.schema(
      Schema.Struct({
        loc: Schema.Literals([...ALL_ROLES]),
        opIdx: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
        useAllowedOp: Schema.Boolean,
        outLabel: Schema.Literals([...LABEL_NAMES]),
        keepPrevLabel: Schema.Boolean,
      })
    ),
    { minLength: 1, maxLength: 5 }
  ),
  (stages): PlacedExpr => {
    const pickOp = (r: Role, idx: number, allowed: boolean): string => {
      const pool = allowed ? ROLE_ALLOWED_OPS[r] : OPS;
      return pool[idx % pool.length] ?? "uiRender";
    };
    const s0 = stages[0];
    const loc0 = s0?.loc ?? "browser";
    let expr = leaf(
      loc0,
      pickOp(loc0, s0?.opIdx ?? 0, s0?.useAllowedOp ?? true),
      s0?.outLabel ?? "pub_untrusted"
    );
    for (let i = 1; i < stages.length; i += 1) {
      const s = stages[i];
      if (!s) {
        continue;
      }
      const lbl = s.keepPrevLabel ? expr.outLabel : s.outLabel;
      expr = pipe(expr, s.loc, pickOp(s.loc, s.opIdx, s.useAllowedOp), lbl);
    }
    return expr;
  }
);

const validViaductPipelineArb = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.schema(
      Schema.Struct({
        tier: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
        serverOrStore: Schema.Boolean,
        opIdx: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
        raiseConf: Schema.Boolean,
        lowerInteg: Schema.Boolean,
      })
    ),
    { minLength: 2, maxLength: 6 }
  ),
  (stages): PlacedExpr => {
    const labelOf = (c: number, i: number): string => {
      const cPrefix = c === 0 ? "pub" : c === 1 ? "worker" : "secret";
      const iSuffix = i === 0 ? "untrusted" : i === 1 ? "verified" : "auth";
      return `${cPrefix}_${iSuffix}`;
    };
    const roleFor = (minTier: number, serverOrStore: boolean): Role =>
      minTier <= 0
        ? "browser"
        : minTier === 1
          ? "worker"
          : serverOrStore
            ? "server"
            : "store";
    const pickOp = (r: Role, idx: number): string => {
      const pool = ROLE_ALLOWED_OPS[r];
      return pool[idx % pool.length] ?? "uiRender";
    };

    const s0 = stages[0];
    const t0 = s0?.tier ?? 0;
    const loc0 = roleFor(t0, s0?.serverOrStore ?? true);
    let curConf = s0?.raiseConf ? t0 : 0;
    let curInteg = s0?.lowerInteg ? 0 : t0;
    let expr = leaf(
      loc0,
      pickOp(loc0, s0?.opIdx ?? 0),
      labelOf(curConf, curInteg)
    );

    for (let i = 1; i < stages.length; i += 1) {
      const s = stages[i];
      if (!s) {
        continue;
      }
      // Destination tier must have clearance >= curConf
      const dstTier = Math.max(curConf, s.tier);
      const dstLoc = roleFor(dstTier, s.serverOrStore);
      // Confidentiality can only stay equal or increase up to dstTier
      if (s.raiseConf && curConf < dstTier) {
        curConf = dstTier;
      }
      // Integrity can only stay equal or decrease (and <= dstTier, already true since dstTier >= curConf)
      const maxInteg = Math.min(curInteg, dstTier);
      curInteg = s.lowerInteg && maxInteg > 0 ? maxInteg - 1 : maxInteg;
      expr = pipe(
        expr,
        dstLoc,
        pickOp(dstLoc, s.opIdx),
        labelOf(curConf, curInteg)
      );
    }
    return expr;
  }
);

const checkEppBisimulation = (chor: Chor, policy: LabelPolicy): void => {
  const wf = wfChor(chor);
  const net = projectNet(chor);
  if (!wf) {
    expect(net).toBeUndefined();
    for (const r of ALL_ROLES) {
      expect(epp(chor, r)).toBeUndefined();
    }
    expect(chorSteps(chor)).toEqual([]);
    return;
  }
  if (!net) {
    expect(ALL_ROLES.some((r) => epp(chor, r) === undefined)).toBe(true);
    return;
  }
  for (const r of ALL_ROLES) {
    const p = epp(chor, r);
    expect(p !== undefined && localProcEq(p, net[r])).toBe(true);
  }
  expect(sortedStepKeys(netSteps(net).map((s) => s.event))).toEqual(
    sortedStepKeys(chorSteps(chor).map((s) => s.event))
  );
  const netTraces = collectNetTraces(net);
  expect(netTraces).toEqual(collectChorTraces(chor));

  const reachable = exploreReachableNets(net);
  for (const state of reachable) {
    expect(isDeadlocked(state)).toBe(false);
  }
  expect(reachable.some((state) => allEnded(state))).toBe(true);

  if (checkPlacement(policy, STRICT_CAPS, chor)) {
    assertTraceSafe(policy, STRICT_CAPS, netTraces);
  }
};

describe("W10: Choreographic EPP, Strong Bisimulation & Lattice Laws", () => {
  it.prop(
    "unrestricted random choreographies fail closed on ill-formed/unmergeable inputs and satisfy epp_trace_eq when projectable",
    { chor: randomChorArb },
    ({ chor }) => checkEppBisimulation(chor, latticePolicy),
    THOROUGH_RUNS
  );

  it.prop(
    "guaranteed-projectable concurrent choreographies (depth <= 4) ALWAYS satisfy epp_trace_eq and zero deadlocks",
    { chor: projectableChorArb },
    ({ chor }) => {
      const suffixedPolicy: LabelPolicy = (l) =>
        latticePolicy(l.replace(/_[ab]$/, ""));
      expect(wfChor(chor)).toBe(true);
      expect(projectNet(chor)).toBeDefined();
      checkEppBisimulation(chor, suffixedPolicy);
    },
    THOROUGH_RUNS
  );

  it.prop(
    "mergeLocal is idempotent, commutative, and succeeds iff localProcEq holds",
    { p1: localProcArb, p2: localProcArb },
    ({ p1, p2 }) => {
      const self = mergeLocal(p1, p1);
      expect(self !== undefined && localProcEq(self, p1)).toBe(true);
      const m12 = mergeLocal(p1, p2);
      const m21 = mergeLocal(p2, p1);
      const eq = localProcEq(p1, p2);
      expect(m12 !== undefined).toBe(eq);
      expect(m21 !== undefined).toBe(eq);
      if (m12 && m21) {
        expect(localProcEq(m12, m21)).toBe(true);
      }
    },
    FAST_RUNS
  );

  it.prop(
    "confidentiality/integrity lattices are partial orders and trustOf maps tiers accurately",
    {
      c1: confArb,
      c2: confArb,
      c3: confArb,
      i1: integArb,
      i2: integArb,
      i3: integArb,
      role: roleArb,
    },
    ({ c1, c2, c3, i1, i2, i3, role }) => {
      expect(confLe(c1, c1)).toBe(true);
      if (confLe(c1, c2) && confLe(c2, c3)) {
        expect(confLe(c1, c3)).toBe(true);
      }
      if (confLe(c1, c2) && confLe(c2, c1)) {
        expect(c1).toBe(c2);
      }
      expect(integLe(i1, i1)).toBe(true);
      if (integLe(i1, i2) && integLe(i2, i3)) {
        expect(integLe(i1, i3)).toBe(true);
      }
      if (integLe(i1, i2) && integLe(i2, i1)) {
        expect(i1).toBe(i2);
      }
      const trust = trustOf(role);
      const expected =
        role === "browser"
          ? (["untrustedClient", "pub", "untrusted"] as const)
          : role === "worker"
            ? (["isolatedWorker", "workerScoped", "verified"] as const)
            : (["authoritativeServer", "secret", "authoritative"] as const);
      expect([trust, maxConf(trust), hostInteg(trust)]).toEqual([...expected]);
    },
    FAST_RUNS
  );
});

const assertViaductE2e = (expr: PlacedExpr): void => {
  const res = synthesizeViaduct(latticePolicy, STRICT_CAPS, expr);
  expect(res.ok).toBe(true);
  if (!res.ok) {
    return;
  }
  const outRole = outRoleOf(expr);
  const outSec = latticePolicy(expr.outLabel);
  expect(outSec).toBeDefined();
  for (const ancLbl of collectAncestors(expr)) {
    const ancSec = latticePolicy(ancLbl);
    expect(ancSec).toBeDefined();
    if (ancSec && outSec) {
      expect(confLe(ancSec.conf, outSec.conf)).toBe(true);
      expect(confLe(ancSec.conf, maxConf(trustOf(outRole)))).toBe(true);
      expect(integLe(outSec.integ, ancSec.integ)).toBe(true);
      if (outRole === "browser") {
        expect(ancSec.conf).toBe("pub");
      }
    }
  }
  expect(wfChor(res.chor)).toBe(true);
  expect(checkPlacement(latticePolicy, STRICT_CAPS, res.chor)).toBe(true);
  const netTraces = collectNetTraces(res.net);
  expect(netTraces).toEqual(collectChorTraces(res.chor));

  const reachable = exploreReachableNets(res.net);
  for (const state of reachable) {
    expect(isDeadlocked(state)).toBe(false);
  }
  expect(reachable.some((state) => allEnded(state))).toBe(true);
  assertTraceSafe(latticePolicy, STRICT_CAPS, netTraces, res.roleOps);
};

describe("W10: Viaduct Trust-Boundary Non-Laundering & Synthesis", () => {
  it.prop(
    "unrestricted random Viaduct pipelines fail closed on violations and synthesize trace-equivalent networks when valid",
    { expr: placedExprArb },
    ({ expr }) => {
      const checked = checkPlaced(latticePolicy, STRICT_CAPS, expr);
      if (!checked) {
        expect(synthesizeViaduct(latticePolicy, STRICT_CAPS, expr).ok).toBe(
          false
        );
        return;
      }
      assertViaductE2e(expr);
    },
    THOROUGH_RUNS
  );

  it.prop(
    "multi-stage monotonic Viaduct pipelines (length 2..6) ALWAYS pass checkPlaced, block laundering/endorsement, and synthesize cleanly",
    { expr: validViaductPipelineArb },
    ({ expr }) => {
      expect(checkPlaced(latticePolicy, STRICT_CAPS, expr)).toBe(true);
      assertViaductE2e(expr);
    },
    THOROUGH_RUNS
  );

  it.prop(
    "explicit canDeclassify and canEndorse gate downgrading and endorsement precisely",
    {
      canDeclassify: boolArb,
      canEndorse: boolArb,
      labelIdx: intArb(0, LABEL_NAMES.length - 1),
    },
    ({ canDeclassify, canEndorse, labelIdx }) => {
      const caps = mkCaps({ server: { canDeclassify, canEndorse } });
      const declass = pipe(
        pipe(
          leaf("server", "dbWrite", "secret_auth"),
          "server",
          "auditLog",
          "pub_auth"
        ),
        "browser",
        "uiRender",
        "pub_untrusted"
      );
      expect(checkPlaced(latticePolicy, caps, declass)).toBe(canDeclassify);
      expect(synthesizeViaduct(latticePolicy, caps, declass).ok).toBe(
        canDeclassify
      );

      const endorse = pipe(
        leaf("browser", "uiRender", "pub_untrusted"),
        "server",
        "dbWrite",
        "pub_auth"
      );
      expect(checkPlaced(latticePolicy, caps, endorse)).toBe(canEndorse);
      expect(synthesizeViaduct(latticePolicy, caps, endorse).ok).toBe(
        canEndorse
      );

      const lbl = LABEL_NAMES[labelIdx] ?? "secret_auth";
      const sec = latticePolicy(lbl);
      if (sec && sec.conf !== "pub") {
        const workerLeak = pipe(
          leaf("worker", "workerEval", lbl),
          "browser",
          "uiRender",
          "pub_untrusted"
        );
        expect(checkPlaced(latticePolicy, caps, workerLeak)).toBe(false);
      }
    },
    FAST_RUNS
  );
});

describe("W10: Realistic Multi-Tier Concurrency & Scaling", () => {
  it("verifies exact diamond-interleaving trace equivalence for concurrent 4-role choice + comm + localComp", () => {
    const indep = comm(
      "worker",
      "store",
      "worker_verified",
      local("store", "dbWrite")
    );
    const chor = choice(
      "browser",
      "server",
      "pub_untrusted",
      local("server", "dbWrite", indep),
      "pub_untrusted_alt",
      local("server", "auditLog", indep)
    );
    const pol: LabelPolicy = (l) =>
      l === "pub_untrusted_alt"
        ? { conf: "pub", integ: "untrusted" }
        : latticePolicy(l);

    expect(wfChor(chor)).toBe(true);
    expect(checkPlacement(pol, STRICT_CAPS, chor)).toBe(true);
    const net = projectNet(chor);
    expect(net).toBeDefined();
    if (!net) {
      return;
    }

    const headEvents = chorSteps(chor).map((s) => s.event);
    expect(
      headEvents.some(
        (e) =>
          e.tag === "comm" && e.sender === "worker" && e.receiver === "store"
      )
    ).toBe(true);
    expect(headEvents.some((e) => e.tag === "choose")).toBe(true);

    const netTraces = collectNetTraces(net);
    expect(netTraces).toEqual(collectChorTraces(chor));
    expect(netTraces.length).toBeGreaterThan(10);
    const reachable = exploreReachableNets(net);
    expect(reachable.every((s) => !isDeadlocked(s))).toBe(true);
    expect(reachable.some((s) => allEnded(s))).toBe(true);
  });

  it("synthesizes a 12-stage cross-tier Viaduct pipeline with exact linear trace parity", () => {
    const stages: readonly (readonly [Role, string, string])[] = [
      ["browser", "uiRender", "pub_untrusted"],
      ["worker", "workerEval", "pub_untrusted"],
      ["worker", "uiRender", "pub_untrusted"],
      ["server", "auditLog", "pub_untrusted"],
      ["server", "dbWrite", "pub_untrusted"],
      ["store", "dbWrite", "pub_untrusted"],
      ["store", "auditLog", "pub_untrusted"],
      ["server", "auditLog", "pub_untrusted"],
      ["worker", "workerEval", "pub_untrusted"],
      ["browser", "uiRender", "pub_untrusted"],
      ["server", "dbWrite", "worker_untrusted"],
      ["store", "dbWrite", "secret_untrusted"],
    ];
    let expr = leaf("browser", "uiRender", "pub_untrusted");
    for (let i = 1; i < stages.length; i += 1) {
      const s = stages[i];
      if (s) {
        expr = pipe(expr, s[0], s[1], s[2]);
      }
    }
    const res = synthesizeViaduct(latticePolicy, STRICT_CAPS, expr);
    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }
    const netTraces = collectNetTraces(res.net);
    expect(netTraces).toEqual(collectChorTraces(res.chor));
    // 12 localComp + 8 cross-tier comm = 20 sequential events => 21 prefix traces
    expect(netTraces.length).toBe(21);
    expect(res.roleOps.browser).toEqual(new Set(["uiRender"]));
    expect(res.roleOps.worker).toEqual(new Set(["workerEval", "uiRender"]));
    expect(res.roleOps.server).toEqual(new Set(["auditLog", "dbWrite"]));
    expect(res.roleOps.store).toEqual(new Set(["dbWrite", "auditLog"]));
  });

  it("handles depth-60 localProcEq, mergeLocal, epp, and projectNet in linear time without OOM", () => {
    const buildDeepChain = (
      depth: number,
      leafOp: string
    ): { readonly chor: Chor; readonly workerProc: LocalProc } => {
      let chor: Chor = local("worker", leafOp, DONE);
      let workerProc: LocalProc = { tag: "doLocal", op: leafOp, cont: PEND };
      for (let i = depth - 1; i >= 0; i -= 1) {
        const lbl = `m_${i}`;
        if (i % 2 === 0) {
          chor = comm("worker", "store", lbl, chor);
          workerProc = {
            tag: "send",
            to: "store",
            label: lbl,
            cont: workerProc,
          };
        } else {
          chor = comm("store", "worker", lbl, chor);
          workerProc = {
            tag: "recv",
            from: "store",
            label: lbl,
            cont: workerProc,
          };
        }
      }
      return { chor, workerProc };
    };

    const a = buildDeepChain(60, "workerEval");
    const b = buildDeepChain(60, "workerEval");
    const diffLeaf = buildDeepChain(60, "uiRender");

    const start = performance.now();
    expect(localProcEq(a.workerProc, b.workerProc)).toBe(true);
    expect(localProcEq(a.workerProc, diffLeaf.workerProc)).toBe(false);
    const merged = mergeLocal(a.workerProc, b.workerProc);
    expect(merged !== undefined && localProcEq(merged, a.workerProc)).toBe(
      true
    );
    expect(mergeLocal(a.workerProc, diffLeaf.workerProc)).toBeUndefined();

    // Choice over depth-60 uninvolved worker/store chains exercises deep mergeLocal inside epp/projectNet
    const mergeable60 = choice(
      "browser",
      "server",
      "opt1",
      a.chor,
      "opt2",
      b.chor
    );
    const unmergeable60 = choice(
      "browser",
      "server",
      "opt1",
      a.chor,
      "opt2",
      diffLeaf.chor
    );
    const workerProj = epp(mergeable60, "worker");
    expect(
      workerProj !== undefined && localProcEq(workerProj, a.workerProc)
    ).toBe(true);
    expect(projectNet(mergeable60)).toBeDefined();
    expect(epp(unmergeable60, "worker")).toBeUndefined();
    expect(projectNet(unmergeable60)).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(250);
  });
});

describe("W10: All 11 Lean Negative Controls & Adversarial Fail-Closed Guards", () => {
  it("Controls 1-3 & 7: cyclic deadlock, unmergeable choice, self-send, and duplicate choice labels", () => {
    // Control 1: cyclic hand-written recv/send endpoints deadlock
    const deadlockNet: NetConfig = {
      browser: {
        tag: "recv",
        from: "server",
        label: "1",
        cont: { tag: "send", to: "server", label: "2", cont: PEND },
      },
      server: {
        tag: "recv",
        from: "browser",
        label: "2",
        cont: { tag: "send", to: "browser", label: "1", cont: PEND },
      },
      worker: PEND,
      store: PEND,
    };
    expect(isDeadlocked(deadlockNet)).toBe(true);

    // Control 2: unmergeable choice on uninvolved worker rejected
    const unmergeable = choice(
      "browser",
      "server",
      "1",
      comm("worker", "store", "10"),
      "2",
      comm("store", "worker", "20")
    );
    expect(wfChor(unmergeable)).toBe(true);
    expect(epp(unmergeable, "worker")).toBeUndefined();
    expect(projectNet(unmergeable)).toBeUndefined();

    // Control 3: self-send choreography rejected & self-send endpoint deadlocks
    const selfSend = comm("server", "server", "1");
    expect(wfChor(selfSend)).toBe(false);
    expect(projectNet(selfSend)).toBeUndefined();
    expect(
      isDeadlocked({
        browser: PEND,
        server: { tag: "send", to: "server", label: "1", cont: PEND },
        worker: PEND,
        store: PEND,
      })
    ).toBe(true);

    // Control 7: duplicate choice labels rejected
    const dupChoice = choice("browser", "server", "7", DONE, "7", DONE);
    expect(wfChor(dupChoice)).toBe(false);
    expect(projectNet(dupChoice)).toBeUndefined();
  });

  it("Controls 4-6: confidentiality leak, privilege escalation, and integrity forgery rejected", () => {
    // Control 4: secret leak server -> browser rejected; server -> store & pub -> browser pass
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        comm("server", "browser", "serverSecret")
      )
    ).toBe(false);
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        comm("server", "store", "serverSecret")
      )
    ).toBe(true);
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        comm("server", "browser", "publicNotice")
      )
    ).toBe(true);

    // Control 5: dbWrite on browser rejected; dbWrite on server passes
    expect(
      checkPlacement(demoPolicy, demoCaps, local("browser", "dbWrite"))
    ).toBe(false);
    expect(
      checkPlacement(demoPolicy, demoCaps, local("server", "dbWrite"))
    ).toBe(true);

    // Control 6: browser forging authoritative label rejected; untrusted clientInput passes
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        comm("browser", "server", "publicNotice")
      )
    ).toBe(false);
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        comm("browser", "server", "clientInput")
      )
    ).toBe(true);
  });

  it("Controls 8-11: same-tier/cross-tier laundering, untrusted secret leaves, and implicit endorsement rejected", () => {
    // Control 8: same-tier laundering (server secret -> server pub -> browser)
    const sameTier = pipe(
      pipe(
        leaf("server", "dbWrite", "serverSecret"),
        "server",
        "uiRender",
        "publicNotice"
      ),
      "browser",
      "uiRender",
      "clientInput"
    );
    expect(checkPlaced(demoPolicy, demoCaps, sameTier)).toBe(false);
    expect(synthesizeViaduct(demoPolicy, demoCaps, sameTier).ok).toBe(false);

    // Control 9: cross-tier laundering (server workerScoped -> worker pub -> browser)
    const crossTier = pipe(
      pipe(
        leaf("server", "dbWrite", "workerData"),
        "worker",
        "workerEval",
        "clientInput"
      ),
      "browser",
      "uiRender",
      "clientInput"
    );
    expect(checkPlaced(demoPolicy, demoCaps, crossTier)).toBe(false);
    expect(synthesizeViaduct(demoPolicy, demoCaps, crossTier).ok).toBe(false);

    // Control 10: untrusted secret leaf (BOTH secret/authoritative AND secret/untrusted)
    const secretAuthLeaf = leaf("browser", "uiRender", "serverSecret");
    const secretUntrustedLeaf = leaf("browser", "uiRender", "secretUntrusted");
    expect(checkPlaced(demoPolicy, demoCaps, secretAuthLeaf)).toBe(false);
    expect(synthesizeViaduct(demoPolicy, demoCaps, secretAuthLeaf).ok).toBe(
      false
    );
    expect(checkPlaced(demoPolicy, demoCaps, secretUntrustedLeaf)).toBe(false);
    expect(
      synthesizeViaduct(demoPolicy, demoCaps, secretUntrustedLeaf).ok
    ).toBe(false);

    // Control 11: implicit endorsement (browser untrusted -> server authoritative without canEndorse)
    const implicitEndorse = pipe(
      leaf("browser", "uiRender", "clientInput"),
      "server",
      "dbWrite",
      "publicNotice"
    );
    expect(checkPlaced(demoPolicy, demoCaps, implicitEndorse)).toBe(false);
    expect(synthesizeViaduct(demoPolicy, demoCaps, implicitEndorse).ok).toBe(
      false
    );
  });

  it("Positive Lean witnesses pass while unknown labels, forged roles, and invalid bounds fail closed", () => {
    const demoPipeline = pipe(
      pipe(
        leaf("browser", "uiRender", "clientInput"),
        "server",
        "dbWrite",
        "clientInput"
      ),
      "browser",
      "uiRender",
      "clientInput"
    );
    const demoSecretStore = pipe(
      leaf("server", "dbWrite", "serverSecret"),
      "store",
      "dbWrite",
      "serverSecret"
    );
    expect(checkPlaced(demoPolicy, demoCaps, demoPipeline)).toBe(true);
    expect(wfChor(placeToChor(demoPipeline))).toBe(true);
    expect(synthesizeViaduct(demoPolicy, demoCaps, demoPipeline).ok).toBe(true);
    expect(synthesizeViaduct(demoPolicy, demoCaps, demoSecretStore).ok).toBe(
      true
    );

    // Unknown policy label & forged runtime role/label fail closed
    const unknownLbl = leaf("server", "dbWrite", "unregistered_label");
    expect(checkPlaced(demoPolicy, demoCaps, unknownLbl)).toBe(false);
    expect(synthesizeViaduct(demoPolicy, demoCaps, unknownLbl).ok).toBe(false);

    const forgedRole = "admin" as Role;
    expect(trustOf(forgedRole)).toBe("untrustedClient");
    expect(wfChor(comm(forgedRole, "server", "clientInput"))).toBe(false);
    expect(
      canFlow(
        forgedRole,
        "server",
        { conf: "pub", integ: "untrusted" },
        demoCaps
      )
    ).toBe(false);
    expect(
      canFlow(
        "server",
        "browser",
        { conf: "topsecret" as ConfLevel, integ: "untrusted" },
        demoCaps
      )
    ).toBe(false);
    expect(confLe("topsecret" as ConfLevel, "secret")).toBe(false);
    expect(integLe("forged" as IntegLevel, "authoritative")).toBe(false);
    expect(() => collectChorTraces(DONE, -1)).toThrow(RangeError);
  });

  it("Blocker 2 regressions: null SecLabel, null/corrupted HostCaps, and non-boolean flags fail closed without throwing", () => {
    const nullPol: LabelPolicy = () => null as unknown as SecLabel;
    const nullSec = null as unknown as SecLabel;
    const nullServerCaps: HostCaps = {
      ...demoCaps,
      server: null as unknown as CapMask,
    };
    const nullCaps = null as unknown as HostCaps;
    const forgedBoolCaps: HostCaps = {
      ...demoCaps,
      server: {
        allowedOps: new Set(["dbWrite"]),
        canDeclassify: "yes" as unknown as boolean,
        canEndorse: 1 as unknown as boolean,
      },
    };
    const nullOpsCaps: HostCaps = {
      ...demoCaps,
      server: {
        allowedOps: null as unknown as ReadonlySet<string>,
        canDeclassify: false,
        canEndorse: false,
      },
    };

    // null SecLabel never throws and always fails closed
    expect(canFlow("server", "browser", nullSec, demoCaps)).toBe(false);
    expect(
      checkPlacement(nullPol, demoCaps, comm("server", "store", "serverSecret"))
    ).toBe(false);
    expect(
      checkPlaced(nullPol, demoCaps, leaf("server", "dbWrite", "serverSecret"))
    ).toBe(false);
    expect(
      checkPlaced(
        nullPol,
        demoCaps,
        pipe(
          leaf("server", "dbWrite", "serverSecret"),
          "store",
          "dbWrite",
          "serverSecret"
        )
      )
    ).toBe(false);
    expect(
      synthesizeViaduct(
        nullPol,
        demoCaps,
        leaf("server", "dbWrite", "serverSecret")
      ).ok
    ).toBe(false);

    // null HostCaps entry / null HostCaps / non-boolean flags / null allowedOps all fail closed (never fail open!)
    expect(
      canFlow(
        "server",
        "browser",
        { conf: "pub", integ: "untrusted" },
        nullServerCaps
      )
    ).toBe(false);
    expect(
      canFlow(
        "server",
        "browser",
        { conf: "secret", integ: "authoritative" },
        nullServerCaps
      )
    ).toBe(false);
    expect(
      canFlow(
        "server",
        "browser",
        { conf: "pub", integ: "untrusted" },
        nullCaps
      )
    ).toBe(false);
    expect(
      checkPlacement(
        demoPolicy,
        nullServerCaps,
        comm("server", "store", "serverSecret")
      )
    ).toBe(false);
    expect(
      checkPlacement(demoPolicy, nullServerCaps, local("server", "dbWrite"))
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        nullServerCaps,
        leaf("server", "dbWrite", "serverSecret")
      )
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        nullServerCaps,
        pipe(
          leaf("browser", "uiRender", "clientInput"),
          "server",
          "dbWrite",
          "clientInput"
        )
      )
    ).toBe(false);
    expect(
      synthesizeViaduct(
        demoPolicy,
        nullServerCaps,
        leaf("browser", "uiRender", "clientInput")
      ).ok
    ).toBe(false);

    // Non-boolean truthy canDeclassify/canEndorse or null allowedOps must fail closed
    expect(
      canFlow(
        "server",
        "browser",
        { conf: "secret", integ: "authoritative" },
        forgedBoolCaps
      )
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        forgedBoolCaps,
        pipe(
          leaf("browser", "uiRender", "clientInput"),
          "server",
          "dbWrite",
          "publicNotice"
        )
      )
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        nullOpsCaps,
        leaf("server", "dbWrite", "serverSecret")
      )
    ).toBe(false);
    expect(
      checkPlaced(demoPolicy, demoCaps, null as unknown as PlacedExpr)
    ).toBe(false);
    expect(localProcEq(null as unknown as LocalProc, PEND)).toBe(false);

    // R2 regressions: upfront isHostCaps & typeof pol === "function", partial null roles, non-boolean allowedOps.has, placeToChor(src: null)
    const nullPolicyFn = null as unknown as LabelPolicy;
    const nullBrowserCaps: HostCaps = {
      ...demoCaps,
      browser: null as unknown as CapMask,
    };
    const truthyHasCaps: HostCaps = {
      ...demoCaps,
      server: {
        allowedOps: {
          has: () => "yes" as unknown as boolean,
        } as unknown as ReadonlySet<string>,
        canDeclassify: false,
        canEndorse: false,
      },
    };

    expect(checkPlacement(demoPolicy, nullCaps, DONE)).toBe(false);
    expect(checkPlacement(demoPolicy, nullBrowserCaps, DONE)).toBe(false);
    expect(
      canFlow(
        "server",
        "browser",
        { conf: "pub", integ: "authoritative" },
        nullBrowserCaps
      )
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        nullServerCaps,
        leaf("browser", "uiRender", "clientInput")
      )
    ).toBe(false);

    expect(checkPlacement(nullPolicyFn, demoCaps, DONE)).toBe(false);
    expect(
      checkPlacement(
        nullPolicyFn,
        demoCaps,
        comm("server", "store", "serverSecret")
      )
    ).toBe(false);
    expect(
      checkPlaced(
        nullPolicyFn,
        demoCaps,
        leaf("browser", "uiRender", "clientInput")
      )
    ).toBe(false);
    expect(
      synthesizeViaduct(
        nullPolicyFn,
        demoCaps,
        leaf("browser", "uiRender", "clientInput")
      ).ok
    ).toBe(false);

    expect(
      checkPlacement(demoPolicy, truthyHasCaps, local("server", "dbWrite"))
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        truthyHasCaps,
        leaf("server", "dbWrite", "serverSecret")
      )
    ).toBe(false);

    expect(
      placeToChor({
        tag: "pipe",
        src: null as unknown as PlacedExpr,
        dstLoc: "server",
        dstOp: "dbWrite",
        outLabel: "publicNotice",
      })
    ).toEqual(DONE);
    expect(placeToChor(null as unknown as PlacedExpr)).toEqual(DONE);
  });

  it("Risks 1-3 regressions: fractional maxDepth, non-string wfChor fields, choice label2 violations, empty op, and mismatched select/branch", () => {
    // Risk 1: fractional maxDepth = 1.5 returns traces of length <= 1 (never 2); 0.5 returns only []
    const chain3 = comm(
      "browser",
      "server",
      "clientInput",
      comm("server", "store", "serverSecret", local("store", "dbWrite"))
    );
    const net3 = projectNet(chain3);
    expect(net3).toBeDefined();
    const chorFrac = collectChorTraces(chain3, 1.5);
    expect(chorFrac.every((tr) => tr.length <= 1)).toBe(true);
    expect(chorFrac.length).toBe(2);
    if (net3) {
      const netFrac = collectNetTraces(net3, 1.5);
      expect(netFrac).toEqual(chorFrac);
      expect(netFrac.every((tr) => tr.length <= 1)).toBe(true);
      expect(collectNetTraces(net3, 0.5)).toEqual([[]]);
    }
    expect(collectChorTraces(chain3, 0.5)).toEqual([[]]);

    // Risk 2: wfChor rejects non-string label/label1/label2/op and null Chor
    expect(wfChor(null as unknown as Chor)).toBe(false);
    expect(wfChor(comm("server", "browser", 123 as unknown as string))).toBe(
      false
    );
    expect(wfChor(local("server", null as unknown as string))).toBe(false);
    expect(
      wfChor(
        choice("browser", "server", 1 as unknown as string, DONE, "2", DONE)
      )
    ).toBe(false);
    expect(
      wfChor(
        choice(
          "browser",
          "server",
          "1",
          DONE,
          undefined as unknown as string,
          DONE
        )
      )
    ).toBe(false);

    // Risk 3a: choice label2 secret leak, integrity forgery, and missing label rejected
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        choice("server", "browser", "publicNotice", DONE, "serverSecret", DONE)
      )
    ).toBe(false);
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        choice("browser", "server", "clientInput", DONE, "publicNotice", DONE)
      )
    ).toBe(false);
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        choice("server", "browser", "publicNotice", DONE, "missing_lbl", DONE)
      )
    ).toBe(false);
    expect(
      checkPlacement(
        demoPolicy,
        demoCaps,
        choice("server", "browser", "publicNotice", DONE, "clientInput", DONE)
      )
    ).toBe(true);

    // Risk 3b: empty op "" rejected across checkPlacement, checkPlaced, and synthesizeViaduct
    expect(checkPlacement(demoPolicy, demoCaps, local("server", ""))).toBe(
      false
    );
    expect(
      checkPlaced(demoPolicy, demoCaps, leaf("server", "", "publicNotice"))
    ).toBe(false);
    expect(
      checkPlaced(
        demoPolicy,
        demoCaps,
        pipe(
          leaf("server", "dbWrite", "publicNotice"),
          "server",
          "",
          "publicNotice"
        )
      )
    ).toBe(false);
    expect(
      synthesizeViaduct(
        demoPolicy,
        demoCaps,
        leaf("server", "", "publicNotice")
      ).ok
    ).toBe(false);

    // Risk 3c: netSteps on swapped, half-matching, wrong-peer, and non-matching select/branch
    const sel: LocalProc = {
      tag: "select",
      to: "server",
      label1: "a",
      proc1: PEND,
      label2: "b",
      proc2: PEND,
    };
    const swappedNet: NetConfig = {
      browser: sel,
      server: {
        tag: "branch",
        from: "browser",
        label1: "b",
        proc1: PEND,
        label2: "a",
        proc2: PEND,
      },
      worker: PEND,
      store: PEND,
    };
    const halfMatchNet: NetConfig = {
      browser: sel,
      server: {
        tag: "branch",
        from: "browser",
        label1: "a",
        proc1: PEND,
        label2: "c",
        proc2: PEND,
      },
      worker: PEND,
      store: PEND,
    };
    const wrongPeerNet: NetConfig = {
      browser: sel,
      server: {
        tag: "branch",
        from: "worker",
        label1: "a",
        proc1: PEND,
        label2: "b",
        proc2: PEND,
      },
      worker: PEND,
      store: PEND,
    };
    const nonMatchNet: NetConfig = {
      browser: sel,
      server: { tag: "recv", from: "browser", label: "a", cont: PEND },
      worker: PEND,
      store: PEND,
    };
    const exactMatchNet: NetConfig = {
      browser: sel,
      server: {
        tag: "branch",
        from: "browser",
        label1: "a",
        proc1: PEND,
        label2: "b",
        proc2: PEND,
      },
      worker: PEND,
      store: PEND,
    };

    expect(netSteps(swappedNet)).toEqual([]);
    expect(isDeadlocked(swappedNet)).toBe(true);
    expect(netSteps(halfMatchNet)).toEqual([]);
    expect(isDeadlocked(halfMatchNet)).toBe(true);
    expect(netSteps(wrongPeerNet)).toEqual([]);
    expect(isDeadlocked(wrongPeerNet)).toBe(true);
    expect(netSteps(nonMatchNet)).toEqual([]);
    expect(isDeadlocked(nonMatchNet)).toBe(true);
    expect(netSteps(exactMatchNet).length).toBe(2);
    expect(isDeadlocked(exactMatchNet)).toBe(false);
  });
});
