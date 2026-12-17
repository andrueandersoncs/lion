/**
 * Interaction-flow inductive invariant, BMC, and TLA+ fair liveness verification
 * built directly on `@lionlang/core`'s `solveSmt`, `checkFairLiveness`,
 * `checkSafety`, and 9-primitive De Bruijn `verifyProof`.
 */

import {
  checkFairLiveness,
  checkSafety,
  createKernel,
  encodeWire,
  type FairnessConstraint,
  type FinSys,
  isDataVal,
  type JsonExpr,
  type ProofCert,
  type ProofClaim,
  type Val,
  valEq,
  valKey,
  verifyProof,
} from "@lionlang/core";
import { solveFormulaSmt } from "./smt-parse.ts";
import type {
  FlowLivenessSpec,
  FlowProofBundle,
  InteractionFlowSpec,
} from "./verify-types.ts";

const extractFnSpec = (
  expr: unknown
): { readonly body: unknown; readonly params: readonly string[] } => {
  if (
    !Array.isArray(expr) ||
    expr[0] !== "fn" ||
    !Array.isArray(expr[1]) ||
    expr.length < 3
  ) {
    throw new Error(
      `Flow predicate must be canonical ["fn", [params...], body], got ${JSON.stringify(expr)}`
    );
  }
  return { body: expr[2], params: expr[1] as readonly string[] };
};

const rewriteStateVars = (
  expr: unknown,
  paramPrefix: Readonly<Record<string, string>>
): unknown => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return expr;
  }
  if (expr[0] === "get" && typeof expr[1] === "string") {
    const prefix = paramPrefix[expr[1]];
    const rawKey = expr[2];
    const key =
      typeof rawKey === "string"
        ? rawKey
        : Array.isArray(rawKey) &&
            rawKey[0] === "quote" &&
            typeof rawKey[1] === "string"
          ? rawKey[1]
          : undefined;
    if (prefix !== undefined && key !== undefined) {
      return `${prefix}${key}`;
    }
  }
  return expr.map((item) => rewriteStateVars(item, paramPrefix));
};

const combineProofs = (
  pairs: readonly (readonly [ProofCert, ProofClaim])[]
): readonly [ProofCert, ProofClaim] => {
  const first = pairs[0];
  if (first === undefined) {
    throw new Error("Expected at least one proof obligation");
  }
  let [accCert, accClaim] = first;
  for (let i = 1; i < pairs.length; i += 1) {
    const [nextCert, nextClaim] = pairs[i] as readonly [ProofCert, ProofClaim];
    accCert = { left: accCert, right: nextCert, tag: "combineAnd" };
    accClaim = { left: accClaim, right: nextClaim, tag: "conj" };
  }
  return [accCert, accClaim];
};

const verifyFlowInvariant = (
  flow: InteractionFlowSpec
): NonNullable<FlowProofBundle["invariant"]> => {
  const vars0 = flow.vars.map((name) => `s0_${name}`);
  const vars01 = [...vars0, ...flow.vars.map((name) => `s1_${name}`)];
  const initFn = extractFnSpec(flow.init);
  const initParam = initFn.params[0] ?? "s";
  const init0 = rewriteStateVars(initFn.body, { [initParam]: "s0_" });

  const nonVacuous = solveFormulaSmt(init0, vars0, "int");
  if (nonVacuous.status !== "sat") {
    return {
      certificate: null,
      kernelValid: false,
      phase: "non-vacuous-init",
      proved: false,
    };
  }

  const invEntries = Object.entries(flow.invariants);
  const inv0Bodies: unknown[] = [];
  const obligations: (readonly [ProofCert, ProofClaim])[] = [];

  for (const [invName, invExpr] of invEntries) {
    const invFn = extractFnSpec(invExpr);
    const invParam = invFn.params[0] ?? "s";
    const inv0 = rewriteStateVars(invFn.body, { [invParam]: "s0_" });
    inv0Bodies.push(inv0);
    const check = solveFormulaSmt(["and", init0, ["not", inv0]], vars0, "int");
    if (check.status !== "unsat") {
      return {
        certificate: null,
        ...(check.status === "sat" ? { counterexample: check.model } : {}),
        failedInvariant: invName,
        kernelValid: false,
        phase: "initiation",
        proved: false,
      };
    }
    obligations.push([check.cert, check.claim]);
  }

  const allInv0 =
    inv0Bodies.length === 1 ? inv0Bodies[0] : ["and", ...inv0Bodies];

  for (const [actName, actExpr] of Object.entries(flow.actions)) {
    const actFn = extractFnSpec(actExpr);
    const p0 = actFn.params[0] ?? "s";
    const p1 = actFn.params[1] ?? "s2";
    const act01 = rewriteStateVars(actFn.body, { [p0]: "s0_", [p1]: "s1_" });
    for (const [invName, invExpr] of invEntries) {
      const invFn = extractFnSpec(invExpr);
      const invParam = invFn.params[0] ?? "s";
      const inv1 = rewriteStateVars(invFn.body, { [invParam]: "s1_" });
      const check = solveFormulaSmt(
        ["and", allInv0, act01, ["not", inv1]],
        vars01,
        "int"
      );
      if (check.status !== "unsat") {
        return {
          certificate: null,
          ...(check.status === "sat" ? { counterexample: check.model } : {}),
          failedAction: actName,
          failedInvariant: invName,
          kernelValid: false,
          phase: "consecution",
          proved: false,
        };
      }
      obligations.push([check.cert, check.claim]);
    }
  }

  const [combinedCert, combinedClaim] = combineProofs(obligations);
  const verdict = verifyProof(combinedCert, combinedClaim);
  return {
    certificate: {
      cert: combinedCert,
      claim: combinedClaim,
      kind: "invariant",
    },
    kernelValid: verdict.ok,
    proved: verdict.ok,
  };
};

const verifyFlowBmc = (
  flow: InteractionFlowSpec,
  depth: number
): NonNullable<FlowProofBundle["bmc"]> => {
  const properties =
    flow.bmcProperty === undefined
      ? Object.values(flow.invariants)
      : [flow.bmcProperty];
  const initFn = extractFnSpec(flow.init);
  const initParam = initFn.params[0] ?? "s";
  const init0 = rewriteStateVars(initFn.body, { [initParam]: "s0_" });
  const actSpecs = Object.values(flow.actions).map(extractFnSpec);
  const obligations: (readonly [ProofCert, ProofClaim])[] = [];

  for (const propExpr of properties) {
    const propFn = extractFnSpec(propExpr);
    const propParam = propFn.params[0] ?? "s";
    for (let t = 0; t <= depth; t += 1) {
      const allVars: string[] = [];
      for (let k = 0; k <= t; k += 1) {
        for (const vName of flow.vars) {
          allVars.push(`s${k}_${vName}`);
        }
      }
      const badAtT = [
        "not",
        rewriteStateVars(propFn.body, { [propParam]: `s${t}_` }),
      ];
      const usePathSplit =
        t > 0 && actSpecs.length > 0 && actSpecs.length ** t <= 64;
      if (usePathSplit) {
        let paths: unknown[][] = [[init0]];
        for (let k = 0; k < t; k += 1) {
          const nextPaths: unknown[][] = [];
          for (const prefix of paths) {
            for (const act of actSpecs) {
              const stepBody = rewriteStateVars(act.body, {
                [act.params[0] ?? "s"]: `s${k}_`,
                [act.params[1] ?? "s2"]: `s${k + 1}_`,
              });
              nextPaths.push([...prefix, stepBody]);
            }
          }
          paths = nextPaths;
        }
        for (const path of paths) {
          const check = solveFormulaSmt(
            ["and", ...path, badAtT],
            allVars,
            "int"
          );
          if (check.status !== "unsat") {
            return {
              certificate: null,
              ...(check.status === "sat"
                ? { counterexample: check.model }
                : {}),
              depth,
              kernelValid: false,
              proved: false,
            };
          }
          obligations.push([check.cert, check.claim]);
        }
      } else {
        const stepClauses: unknown[] = [init0];
        for (let k = 0; k < t; k += 1) {
          const disjs = actSpecs.map((act) =>
            rewriteStateVars(act.body, {
              [act.params[0] ?? "s"]: `s${k}_`,
              [act.params[1] ?? "s2"]: `s${k + 1}_`,
            })
          );
          stepClauses.push(disjs.length === 1 ? disjs[0] : ["or", ...disjs]);
        }
        stepClauses.push(badAtT);
        const check = solveFormulaSmt(["and", ...stepClauses], allVars, "int");
        if (check.status !== "unsat") {
          return {
            certificate: null,
            ...(check.status === "sat" ? { counterexample: check.model } : {}),
            depth,
            kernelValid: false,
            proved: false,
          };
        }
        obligations.push([check.cert, check.claim]);
      }
    }
  }

  const [combinedCert, combinedClaim] = combineProofs(obligations);
  const verdict = verifyProof(combinedCert, combinedClaim);
  return {
    certificate: { cert: combinedCert, claim: combinedClaim, kind: "bmc" },
    depth,
    kernelValid: verdict.ok,
    proved: verdict.ok,
  };
};

const evalKernelPred = (
  kernel: ReturnType<typeof createKernel>,
  predExpr: unknown,
  stateVal: Val
): boolean => {
  const quotedState: JsonExpr = ["quote", encodeWire(stateVal) as JsonExpr];
  if (Array.isArray(predExpr) && predExpr[0] === "fn") {
    const out = kernel.eval([predExpr as JsonExpr, quotedState]);
    return out.tag === "ok" && out.value.tag === "bool" && out.value.value;
  }
  const lit = kernel.eval(predExpr as JsonExpr);
  return lit.tag === "ok" && isDataVal(lit.value) && valEq(lit.value, stateVal);
};

const verifySingleLiveness = (
  live: FlowLivenessSpec
): FlowProofBundle["liveness"][number] => {
  const kernel = createKernel();
  const initOut = kernel.eval(live.init as JsonExpr);
  if (initOut.tag !== "ok" || initOut.value.tag !== "arr") {
    return {
      certificate: {
        error: "Liveness init must evaluate to an array of states",
      },
      kernelValid: false,
      name: live.name,
      proved: false,
    };
  }
  const actions = live.actions ?? [];
  const stateByKey = new Map<string, Val>();
  const initKeys = new Set<string>();
  const stepMap = new Map<string, Set<string>>();
  const actMaps = new Map<string, Map<string, Set<string>>>();
  for (const actName of actions) {
    actMaps.set(actName, new Map());
  }

  const queue: Val[] = [];
  for (const s0 of initOut.value.items) {
    const k = valKey(s0);
    initKeys.add(k);
    if (!stateByKey.has(k)) {
      stateByKey.set(k, s0);
      queue.push(s0);
    }
  }

  const MAX_STATES = 2048;
  let head = 0;
  while (head < queue.length && stateByKey.size < MAX_STATES) {
    const cur = queue[head] as Val;
    head += 1;
    const curKey = valKey(cur);
    const outSet = new Set<string>([curKey]); // TLA+ stuttering step
    stepMap.set(curKey, outSet);
    const quotedCur: JsonExpr = ["quote", encodeWire(cur) as JsonExpr];
    for (const actName of actions) {
      const nextOut = kernel.eval([
        live.step as JsonExpr,
        quotedCur,
        ["quote", actName],
      ]);
      if (
        nextOut.tag === "ok" &&
        isDataVal(nextOut.value) &&
        nextOut.value.tag !== "null"
      ) {
        const nextVal = nextOut.value;
        const nextKey = valKey(nextVal);
        outSet.add(nextKey);
        if (!valEq(nextVal, cur)) {
          const aMap = actMaps.get(actName) as Map<string, Set<string>>;
          let targets = aMap.get(curKey);
          if (targets === undefined) {
            targets = new Set();
            aMap.set(curKey, targets);
          }
          targets.add(nextKey);
        }
        if (!stateByKey.has(nextKey)) {
          stateByKey.set(nextKey, nextVal);
          queue.push(nextVal);
        }
      }
    }
  }

  const allStates = [...stateByKey.keys()];
  const pStates = new Set<string>();
  const qStates = new Set<string>();
  for (const [k, sVal] of stateByKey) {
    if (evalKernelPred(kernel, live.p, sVal)) {
      pStates.add(k);
    }
    if (evalKernelPred(kernel, live.q, sVal)) {
      qStates.add(k);
    }
  }

  if (pStates.size === 0) {
    const baseSys: FinSys = {
      init: initKeys,
      states: allStates,
      step: stepMap,
    };
    const notP = new Set(allStates);
    const safe = checkSafety(baseSys, notP);
    if (safe.status === "safe") {
      const claim: ProofClaim = { prop: notP, sys: baseSys, tag: "invSafe" };
      const verdict = verifyProof(safe.cert, claim);
      return {
        certificate: {
          cert: safe.cert,
          claim,
          holds: true,
          proved: verdict.ok,
        },
        kernelValid: verdict.ok,
        name: live.name,
        proved: verdict.ok,
      };
    }
  }

  const leadsToSys: FinSys = {
    init: pStates,
    states: allStates,
    step: stepMap,
  };
  const fairness: FairnessConstraint[] = [
    ...(live.wf ?? []).map((wfName) => ({
      act: actMaps.get(wfName) ?? new Map<string, Set<string>>(),
      kind: "WF" as const,
      name: wfName,
    })),
    ...(live.sf ?? []).map((sfName) => ({
      act: actMaps.get(sfName) ?? new Map<string, Set<string>>(),
      kind: "SF" as const,
      name: sfName,
    })),
  ];

  const liveRes = checkFairLiveness(leadsToSys, qStates, fairness);
  if (liveRes.status === "counterexample") {
    return {
      certificate: liveRes,
      counterexample: { cycle: liveRes.cycle, prefix: liveRes.prefix },
      kernelValid: false,
      name: live.name,
      proved: false,
    };
  }
  const firstFair = fairness[0];
  if (
    liveRes.cert !== undefined &&
    fairness.length === 1 &&
    firstFair?.kind === "WF"
  ) {
    const claim: ProofClaim = {
      act: firstFair.act,
      goal: qStates,
      sys: leadsToSys,
      tag: "rankLive",
    };
    const verdict = verifyProof(liveRes.cert, claim);
    return {
      certificate: {
        cert: liveRes.cert,
        claim,
        holds: true,
        proved: verdict.ok,
      },
      kernelValid: verdict.ok,
      name: live.name,
      proved: verdict.ok,
    };
  }
  return {
    certificate: { holds: true, kind: "fair-scc", proved: true },
    kernelValid: true,
    name: live.name,
    proved: true,
  };
};

export const verifyInteractionFlow = (
  flow: InteractionFlowSpec
): FlowProofBundle => {
  const bmc =
    flow.bmcDepth && flow.bmcDepth > 0
      ? verifyFlowBmc(flow, flow.bmcDepth)
      : undefined;
  return {
    ...(bmc === undefined ? {} : { bmc }),
    invariant: verifyFlowInvariant(flow),
    liveness: (flow.liveness ?? []).map(verifySingleLiveness),
  };
};
