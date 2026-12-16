/**
 * Layer 5b: JSON S-expression bridges to TLA+ Temporal Checker (`check-system`),
 * Active Disambiguation (`disambiguate`), and re-exported `prove`/`verify`.
 */
import { err, type Outcome, ok } from "./effect.ts";
import type { KernelState } from "./eval-context.ts";
import type { FinSys } from "./proof-kernel.ts";
import { rat } from "./rational.ts";
import {
  checkFairLiveness,
  checkRefinement,
  checkSafety,
  checkSymmetrySafety,
  type FairnessConstraint,
  findDistinguishingProbe,
  type Hypothesis,
  type Observation,
} from "./temporal.ts";
import {
  BEL_T,
  objGet,
  V_TRUE,
  type Val,
  vArr,
  vBel,
  vBool,
  vObj,
  vRat,
  vStr,
} from "./value.ts";

export { evalProve, evalVerify } from "./eval-prove.ts";

const parseStrList = (v: Val | undefined): Outcome<string[], string> => {
  if (v?.tag !== "arr") {
    return err("expected array of strings");
  }
  const out: string[] = [];
  for (const item of v.items) {
    if (item.tag !== "str") {
      return err("expected string element");
    }
    out.push(item.value);
  }
  return ok(out);
};

const parseStepMap = (
  v: Val | undefined
): Outcome<Map<string, Set<string>>, string> => {
  if (v?.tag !== "obj") {
    return err("expected transition object { state: [nextStates...] }");
  }
  const map = new Map<string, Set<string>>();
  for (const [k, targetsVal] of v.fields) {
    const list = parseStrList(targetsVal);
    if (list.tag !== "ok") {
      return list;
    }
    map.set(k, new Set(list.value));
  }
  return ok(map);
};

const parseFinSys = (v: Val | undefined): Outcome<FinSys, string> => {
  if (v?.tag !== "obj") {
    return err("expected system object { states, init, step }");
  }
  const states = parseStrList(objGet(v, "states"));
  const init = parseStrList(objGet(v, "init"));
  const step = parseStepMap(objGet(v, "step"));
  if (states.tag !== "ok") {
    return states;
  }
  if (init.tag !== "ok") {
    return init;
  }
  if (step.tag !== "ok") {
    return step;
  }
  return ok({
    states: states.value,
    init: new Set(init.value),
    step: step.value,
  });
};

/** Executes `["check-system", specObj]` — safety, WF/SF liveness, refinement, or safety-only symmetry. */
export const evalCheckSystem = (
  spec: Val,
  state: KernelState
): Outcome<Val, string> => {
  if (spec.tag !== "obj") {
    return err("check-system: expected specification object");
  }
  const kind = objGet(spec, "kind");
  if (kind?.tag !== "str") {
    return err("check-system: missing string field `kind`");
  }
  switch (kind.value) {
    case "safety": {
      const sys = parseFinSys(objGet(spec, "sys"));
      const prop = parseStrList(objGet(spec, "prop"));
      if (sys.tag !== "ok") {
        return sys;
      }
      if (prop.tag !== "ok") {
        return prop;
      }
      const propSet = new Set(prop.value);
      const res = checkSafety(sys.value, propSet);
      if (res.status === "safe") {
        const certId = state.registerCert(res.cert, {
          tag: "invSafe",
          sys: sys.value,
          prop: propSet,
        });
        return ok(
          vObj([
            ["status", vStr("safe")],
            ["truth", vBel(BEL_T)],
            ["certId", vStr(certId)],
          ])
        );
      }
      return ok(
        vObj([
          ["status", vStr("counterexample")],
          ["kind", vStr(res.kind)],
          ["trace", vArr(res.trace.map(vStr))],
        ])
      );
    }
    case "liveness": {
      const sys = parseFinSys(objGet(spec, "sys"));
      const goal = parseStrList(objGet(spec, "goal"));
      const fairVal = objGet(spec, "fairness");
      if (sys.tag !== "ok") {
        return sys;
      }
      if (goal.tag !== "ok") {
        return goal;
      }
      const fairness: FairnessConstraint[] = [];
      if (fairVal !== undefined) {
        if (fairVal.tag !== "arr") {
          return err("check-system liveness: fairness must be an array");
        }
        for (const f of fairVal.items) {
          if (f.tag !== "obj") {
            return err("fairness item must be object { name, kind, act }");
          }
          const fn = objGet(f, "name");
          const fk = objGet(f, "kind");
          const fa = parseStepMap(objGet(f, "act"));
          if (
            fn?.tag !== "str" ||
            fk?.tag !== "str" ||
            (fk.value !== "WF" && fk.value !== "SF")
          ) {
            return err("fairness requires name and kind WF|SF");
          }
          if (fa.tag !== "ok") {
            return fa;
          }
          fairness.push({ name: fn.value, kind: fk.value, act: fa.value });
        }
      }
      const goalSet = new Set(goal.value);
      const res = checkFairLiveness(sys.value, goalSet, fairness);
      if (res.status === "live") {
        const certId =
          res.cert !== undefined && fairness[0] !== undefined
            ? state.registerCert(res.cert, {
                tag: "rankLive",
                sys: sys.value,
                goal: goalSet,
                act: fairness[0].act,
              })
            : undefined;
        return ok(
          vObj([
            ["status", vStr("live")],
            ["truth", vBel(BEL_T)],
            ["verifiedRanking", vBool(res.verifiedRanking)],
            ...(certId === undefined
              ? []
              : ([["certId", vStr(certId)]] as const)),
          ])
        );
      }
      return ok(
        vObj([
          ["status", vStr("counterexample")],
          ["kind", vStr(res.kind)],
          ["prefix", vArr(res.prefix.map(vStr))],
          ["cycle", vArr(res.cycle.map(vStr))],
        ])
      );
    }
    case "refinement": {
      const conc = parseFinSys(objGet(spec, "conc"));
      const abs = parseFinSys(objGet(spec, "abs"));
      const mapObj = objGet(spec, "map");
      if (conc.tag !== "ok") {
        return conc;
      }
      if (abs.tag !== "ok") {
        return abs;
      }
      if (mapObj?.tag !== "obj") {
        return err(
          "check-system refinement: map must be object { concState: absState }"
        );
      }
      const refMap = new Map<string, string>();
      for (const [k, mv] of mapObj.fields) {
        if (mv.tag !== "str") {
          return err("refinement map values must be strings");
        }
        refMap.set(k, mv.value);
      }
      const res = checkRefinement(conc.value, abs.value, refMap);
      if (res.status === "refines") {
        const certId = state.registerCert(res.cert, {
          tag: "refines",
          conc: conc.value,
          abs: abs.value,
        });
        return ok(
          vObj([
            ["status", vStr("refines")],
            ["truth", vBel(BEL_T)],
            ["certId", vStr(certId)],
          ])
        );
      }
      return ok(
        vObj([
          ["status", vStr("failed")],
          ["reason", vStr(res.reason)],
        ])
      );
    }
    case "symmetry": {
      const sys = parseFinSys(objGet(spec, "sys"));
      const canonObj = objGet(spec, "canon");
      const modeVal = objGet(spec, "mode");
      if (sys.tag !== "ok") {
        return sys;
      }
      if (canonObj?.tag !== "obj" || modeVal?.tag !== "str") {
        return err(
          "check-system symmetry: requires { sys, canon, mode: 'safety'|'liveness' }"
        );
      }
      const canonMap = new Map<string, string>();
      for (const [k, cv] of canonObj.fields) {
        if (cv.tag === "str") {
          canonMap.set(k, cv.value);
        }
      }
      const canon = (s: string) => canonMap.get(s) ?? s;
      if (modeVal.value !== "safety" && modeVal.value !== "liveness") {
        return err(
          `check-system symmetry: mode must be "safety" or "liveness", got "${modeVal.value}"`
        );
      }
      if (modeVal.value === "liveness") {
        const res = checkSymmetrySafety(sys.value, canon, {
          kind: "liveness",
          goal: new Set(),
        });
        return ok(
          vObj([
            ["status", vStr(res.status)],
            ["reason", vStr(res.status === "rejected" ? res.reason : "")],
          ])
        );
      }
      const prop = parseStrList(objGet(spec, "prop"));
      if (prop.tag !== "ok") {
        return prop;
      }
      const propSet = new Set(prop.value);
      const res = checkSymmetrySafety(sys.value, canon, {
        kind: "safety",
        prop: propSet,
      });
      if (res.status === "safe") {
        const certId = state.registerCert(res.cert, {
          tag: "invSafe",
          sys: sys.value,
          prop: propSet,
        });
        return ok(
          vObj([
            ["status", vStr("safe")],
            ["truth", vBel(BEL_T)],
            ["quotientSize", vRat(rat(BigInt(res.quotientSize)))],
            ["certId", vStr(certId)],
          ])
        );
      }
      return ok(
        vObj([
          ["status", vStr(res.status)],
          ...(res.status === "rejected"
            ? ([["reason", vStr(res.reason)]] as const)
            : []),
        ])
      );
    }
    default:
      return err(`check-system: unsupported kind "${kind.value}"`);
  }
};

/** Executes `["disambiguate", specObj]` — Decision #10 active disambiguation probe selection. */
export const evalDisambiguate = (spec: Val): Outcome<Val, string> => {
  if (spec.tag !== "obj") {
    return err("disambiguate: expected { hypotheses, probes, observations }");
  }
  const hVal = objGet(spec, "hypotheses");
  const pVal = parseStrList(objGet(spec, "probes"));
  const oVal = objGet(spec, "observations");
  if (hVal?.tag !== "obj" || pVal.tag !== "ok") {
    return err(
      "disambiguate: requires hypotheses object and probes string array"
    );
  }
  const hyps: Hypothesis<string, string>[] = [];
  for (const [id, table] of hVal.fields) {
    if (table.tag !== "obj") {
      return err(
        `disambiguate: hypothesis "${id}" must be an object mapping probe -> outcome`
      );
    }
    for (const pr of pVal.value) {
      const pv = objGet(table, pr);
      if (pv?.tag !== "str") {
        return err(
          `disambiguate: hypothesis "${id}" missing string prediction for probe "${pr}"`
        );
      }
    }
    hyps.push({
      id,
      predict: (probe) => {
        const v = objGet(table, probe);
        return v?.tag === "str" ? v.value : "";
      },
    });
  }
  const obs: Observation<string, string>[] = [];
  if (oVal !== undefined) {
    if (oVal.tag !== "arr") {
      return err("disambiguate: observations must be an array");
    }
    for (const item of oVal.items) {
      if (item.tag !== "obj") {
        return err("disambiguate: each observation must be { probe, outcome }");
      }
      const pr = objGet(item, "probe");
      const oc = objGet(item, "outcome");
      if (pr?.tag !== "str" || oc?.tag !== "str") {
        return err(
          "disambiguate: observation requires string probe and outcome"
        );
      }
      for (const [id, table] of hVal.fields) {
        if (table.tag !== "obj" || objGet(table, pr.value)?.tag !== "str") {
          return err(
            `disambiguate: hypothesis "${id}" missing string prediction for observed probe "${pr.value}"`
          );
        }
      }
      obs.push({ probe: pr.value, outcome: oc.value });
    }
  }
  const res = findDistinguishingProbe(hyps, pVal.value, obs);
  switch (res.status) {
    case "inconsistent":
      return ok(vObj([["status", vStr("inconsistent")]]));
    case "resolved":
      return ok(
        vObj([
          ["status", vStr("resolved")],
          ["winner", vStr(res.winner.id)],
        ])
      );
    case "probe":
      return ok(
        vObj([
          ["status", vStr("probe")],
          ["probe", vStr(res.probe)],
          ["worstCaseRemaining", vRat(rat(BigInt(res.worstCaseRemaining)))],
          ["ok", V_TRUE],
        ])
      );
    case "indistinguishable":
      return ok(
        vObj([
          ["status", vStr("indistinguishable")],
          ["remaining", vArr(res.remaining.map((h) => vStr(h.id)))],
        ])
      );
    default: {
      const _exhaustive: never = res;
      return _exhaustive;
    }
  }
};
