/**
 * JSON S-expression bridges to the Proof Engine (`prove`, `verify`).
 * Enforces recursive `containsHole` rejection, exact BigInt SAT variable mapping,
 * failed-cert non-registration, and stale-DB detection for WFS certificates.
 */
import { atomKey } from "./datalog.ts";
import { verifyWfsWorld } from "./datalog-cert.ts";
import { congAtomKey } from "./datalog-verify.ts";
import { err, type Outcome, ok } from "./effect.ts";
import { checkEffectRefinement, verifyEffectWp } from "./effect-wp.ts";
import {
  holeObligationsToVal,
  parseWpRefineVal,
  parseWpSpecVal,
  ratRecordToVal,
} from "./effect-wp-runtime.ts";
import type { KernelState } from "./eval-context.ts";
import {
  evalProveCombine,
  evalProveEuf,
  evalProveSmt,
} from "./eval-prove-smt.ts";
import {
  type Clause,
  type LinIneq,
  type Lit,
  type LogicWorld,
  type Poly,
  type ProofCert,
  type ProofClaim,
  verifyProof,
} from "./proof-kernel.ts";
import { rat } from "./rational.ts";
import { solveLIA, solveLRA, solveSOS } from "./solvers-arith.ts";
import { solveSat } from "./solvers-sat.ts";
import {
  BEL_F,
  BEL_U,
  containsHole,
  objGet,
  V_FALSE,
  V_TRUE,
  type Val,
  vArr,
  vBel,
  vBool,
  vObj,
  vRat,
  vStr,
} from "./value.ts";

/** Losslessly maps arbitrary-precision BigInt SAT literal magnitudes to dense integer IDs. */
const parseCnf = (
  v: Val | undefined
): Outcome<{ cnf: Clause[]; idToBig: Map<number, bigint> }, string> => {
  if (v?.tag !== "arr") {
    return err("prove sat: expected clauses array [[lit, ...], ...]");
  }
  const bigToId = new Map<bigint, number>();
  const idToBig = new Map<number, bigint>();
  let nextId = 1;
  const cnf: Clause[] = [];
  for (const clVal of v.items) {
    if (clVal.tag !== "arr") {
      return err(
        "prove sat: clause must be an array of nonzero integer literals"
      );
    }
    const cl: Lit[] = [];
    for (const lVal of clVal.items) {
      if (
        lVal.tag !== "rat" ||
        lVal.value.den !== 1n ||
        lVal.value.num === 0n
      ) {
        return err("prove sat: literal must be a nonzero integer");
      }
      const n = lVal.value.num;
      const mag = n < 0n ? -n : n;
      let id = bigToId.get(mag);
      if (id === undefined) {
        id = nextId++;
        bigToId.set(mag, id);
        idToBig.set(id, mag);
      }
      cl.push({ v: id, pos: n > 0n });
    }
    cnf.push(cl);
  }
  return ok({ cnf, idToBig });
};

const parseLinSys = (v: Val | undefined): Outcome<LinIneq[], string> => {
  if (v?.tag !== "arr") {
    return err(
      "prove lra/lia: expected inequalities array [{ coeffs, rhs }, ...]"
    );
  }
  const sys: LinIneq[] = [];
  for (const item of v.items) {
    if (item.tag !== "obj") {
      return err("inequality must be object { coeffs, rhs }");
    }
    const cVal = objGet(item, "coeffs");
    const rVal = objGet(item, "rhs");
    const sVal = objGet(item, "strict");
    if (cVal?.tag !== "arr" || rVal?.tag !== "rat") {
      return err("inequality requires rational array coeffs and rational rhs");
    }
    const coeffs: ReturnType<typeof rat>[] = [];
    for (const cv of cVal.items) {
      if (cv.tag !== "rat") {
        return err("coefficient must be rational");
      }
      coeffs.push(cv.value);
    }
    if (sVal !== undefined && sVal.tag !== "bool") {
      return err("inequality strict field must be boolean");
    }
    sys.push({
      coeffs,
      rhs: rVal.value,
      ...(sVal?.tag === "bool" && sVal.value ? { strict: true } : {}),
    });
  }
  return ok(sys);
};

/** Executes `["prove", specObj]` — solves, verifies through De Bruijn kernel, registers ONLY verified certs. */
export const evalProve = (
  spec: Val,
  state: KernelState
): Outcome<Val, string> => {
  if (containsHole(spec)) {
    return ok(
      vObj([
        ["status", vStr("unproved")],
        ["truth", vBel(BEL_U)],
        [
          "reason",
          vStr(
            "Proof specification contains a typed hole and cannot be certified"
          ),
        ],
      ])
    );
  }
  if (spec.tag !== "obj") {
    return err("prove: expected proof specification object");
  }
  const kind = objGet(spec, "kind");
  if (kind?.tag !== "str") {
    return err("prove: missing string field `kind`");
  }
  switch (kind.value) {
    case "wfs": {
      const rel = objGet(spec, "rel");
      const argsVal = objGet(spec, "args");
      if (rel?.tag !== "str" || argsVal?.tag !== "arr") {
        return err("prove wfs: requires { rel, args }");
      }
      const snap = state.db.evaluateWFS();
      if (snap.steering !== undefined) {
        return snap.steering;
      }
      const cert = state.db.emitWfsCert(rel.value, argsVal.items, snap);
      if (cert === undefined) {
        return ok(
          vObj([
            ["status", vStr("unproved")],
            ["truth", vBel(state.db.truthOf(rel.value, argsVal.items, snap))],
          ])
        );
      }
      const world: LogicWorld = {
        baseFacts: cert.baseFacts,
        groundRules: cert.groundRules,
        universe: cert.universe,
      };
      const activeBase = new Set<string>();
      for (const [k, w] of state.db.baseFacts) {
        if (w > 0n) {
          activeBase.add(k);
        }
      }
      if (
        !verifyWfsWorld(
          state.db.rules,
          state.db.schemas,
          activeBase,
          state.db.valToTerm,
          world,
          snap,
          { args: argsVal.items, rel: rel.value }
        )
      ) {
        return ok(
          vObj([
            ["status", vStr("unproved")],
            ["truth", vBel(BEL_U)],
          ])
        );
      }
      const rawTarget = atomKey(rel.value, argsVal.items);
      const claim: ProofClaim = {
        tag: "deriv",
        world,
        target: snap.loKeys.has(rawTarget) ? rawTarget : congAtomKey(rawTarget),
      };
      const pCert: ProofCert = { tag: "deriv", cert };
      const verdict = verifyProof(pCert, claim);
      if (!verdict.ok) {
        return ok(
          vObj([
            ["status", vStr("unproved")],
            ["truth", vBel(verdict.truth)],
          ])
        );
      }
      const certId = state.registerCert(pCert, claim, state.db.version);
      return ok(
        vObj([
          ["status", vStr("proved")],
          ["truth", vBel(verdict.truth)],
          ["certId", vStr(certId)],
        ])
      );
    }
    case "sat": {
      const parsed = parseCnf(objGet(spec, "cnf"));
      if (parsed.tag !== "ok") {
        return parsed;
      }
      let res: ReturnType<typeof solveSat>;
      try {
        res = solveSat(parsed.value.cnf);
      } catch (e) {
        return ok(
          vObj([
            ["status", vStr("unknown")],
            ["truth", vBel(BEL_U)],
            ["reason", vStr(e instanceof Error ? e.message : String(e))],
          ])
        );
      }
      if (res.status === "sat") {
        return ok(
          vObj([
            ["status", vStr("sat")],
            ["truth", vBel(BEL_U)],
            [
              "model",
              vObj(
                [...res.model.entries()].map(([k, v]) => [
                  String(parsed.value.idToBig.get(k) ?? k),
                  vBool(v),
                ])
              ),
            ],
          ])
        );
      }
      const pCert: ProofCert = { tag: "rup", steps: res.steps };
      const claim: ProofClaim = { tag: "rupUnsat", cnf: parsed.value.cnf };
      const verdict = verifyProof(pCert, claim);
      if (!verdict.ok) {
        return ok(
          vObj([
            ["status", vStr("unproved")],
            ["truth", vBel(verdict.truth)],
          ])
        );
      }
      const certId = state.registerCert(pCert, claim);
      return ok(
        vObj([
          ["status", vStr("unsat")],
          ["truth", vBel(verdict.truth)],
          ["certId", vStr(certId)],
        ])
      );
    }
    case "lra":
    case "lia": {
      const sys = parseLinSys(objGet(spec, "sys"));
      if (sys.tag !== "ok") {
        return sys;
      }
      const domain = kind.value === "lia" ? "int" : "real";
      const res = domain === "int" ? solveLIA(sys.value) : solveLRA(sys.value);
      if (res.status === "sat") {
        return ok(
          vObj([
            ["status", vStr("sat")],
            ["truth", vBel(BEL_U)],
            ["model", vArr(res.model.map(vRat))],
          ])
        );
      }
      if (res.status === "unknown") {
        return ok(
          vObj([
            ["status", vStr("unknown")],
            ["truth", vBel(BEL_U)],
            ["reason", vStr(res.reason)],
          ])
        );
      }
      const pCert: ProofCert = { tag: "farkasSplit", cert: res.cert };
      const claim: ProofClaim = { tag: "linUnsat", sys: sys.value, domain };
      const verdict = verifyProof(pCert, claim);
      if (!verdict.ok) {
        return ok(
          vObj([
            ["status", vStr("unproved")],
            ["truth", vBel(verdict.truth)],
          ])
        );
      }
      const certId = state.registerCert(pCert, claim);
      return ok(
        vObj([
          ["status", vStr("unsat")],
          ["truth", vBel(verdict.truth)],
          ["certId", vStr(certId)],
        ])
      );
    }
    case "sos": {
      const polyObj = objGet(spec, "poly");
      if (polyObj?.tag !== "obj") {
        return err("prove sos: requires { poly: { monomialKey: rational } }");
      }
      const poly = new Map<string, ReturnType<typeof rat>>();
      for (const [mk, cv] of polyObj.fields) {
        if (cv.tag !== "rat") {
          return err("prove sos: polynomial coefficient must be rational");
        }
        if (cv.value.num !== 0n) {
          poly.set(mk, cv.value);
        }
      }
      const res = solveSOS(poly as Poly);
      if (res.status !== "proved") {
        return ok(
          vObj([
            ["status", vStr("unknown")],
            ["truth", vBel(BEL_U)],
            ["reason", vStr(res.reason)],
          ])
        );
      }
      const pCert: ProofCert = { tag: "sos", terms: res.terms };
      const claim: ProofClaim = { tag: "polyNonneg", poly };
      const verdict = verifyProof(pCert, claim);
      if (!verdict.ok) {
        return ok(
          vObj([
            ["status", vStr("unproved")],
            ["truth", vBel(verdict.truth)],
          ])
        );
      }
      const certId = state.registerCert(pCert, claim);
      return ok(
        vObj([
          ["status", vStr("proved")],
          ["truth", vBel(verdict.truth)],
          ["certId", vStr(certId)],
        ])
      );
    }
    case "wp": {
      const parsed = parseWpSpecVal(spec);
      if (parsed.tag !== "ok") {
        return parsed;
      }
      const res = verifyEffectWp(parsed.value);
      if (res.status === "proved") {
        const verdict = verifyProof(res.cert, res.claim);
        if (!verdict.ok) {
          return ok(
            vObj([
              ["status", vStr("unproved")],
              ["truth", vBel(verdict.truth)],
            ])
          );
        }
        const certId = state.registerCert(res.cert, res.claim);
        return ok(
          vObj([
            ["status", vStr("proved")],
            ["truth", vBel(verdict.truth)],
            ["certId", vStr(certId)],
            ["mode", vStr(res.mode)],
            ["isExecutable", V_TRUE],
            ["vcCount", vRat(rat(BigInt(res.vcCount)))],
            ["witness", ratRecordToVal(res.witness)],
          ])
        );
      }
      if (res.status === "incomplete") {
        return ok(
          vObj([
            ["status", vStr("incomplete")],
            ["truth", vBel(BEL_U)],
            ["mode", vStr(res.mode)],
            ["isExecutable", V_FALSE],
            ["vcCount", vRat(rat(BigInt(res.vcCount)))],
            ["holes", holeObligationsToVal(res.holeObligations)],
          ])
        );
      }
      if (res.status === "counterexample") {
        return ok(
          vObj([
            ["status", vStr("counterexample")],
            ["truth", vBel(BEL_F)],
            ["failedVc", vStr(res.failedVc)],
            ["reason", vStr(res.reason)],
            ["model", ratRecordToVal(res.counterexample)],
          ])
        );
      }
      return ok(
        vObj([
          ["status", vStr(res.status)],
          ["truth", vBel(BEL_U)],
          ["reason", vStr(res.reason)],
        ])
      );
    }
    case "refine": {
      const parsed = parseWpRefineVal(spec);
      if (parsed.tag !== "ok") {
        return parsed;
      }
      const res = checkEffectRefinement(parsed.value);
      if (res.status === "proved") {
        const verdict = verifyProof(res.cert, res.claim);
        if (!verdict.ok) {
          return ok(
            vObj([
              ["status", vStr("unproved")],
              ["truth", vBel(verdict.truth)],
            ])
          );
        }
        const certId = state.registerCert(res.cert, res.claim);
        return ok(
          vObj([
            ["status", vStr("proved")],
            ["truth", vBel(verdict.truth)],
            ["certId", vStr(certId)],
            ["equivalence", vBool(res.equivalence)],
            ["vcCount", vRat(rat(BigInt(res.vcCount)))],
            ["witness", ratRecordToVal(res.witness)],
          ])
        );
      }
      if (res.status === "counterexample") {
        return ok(
          vObj([
            ["status", vStr("counterexample")],
            ["truth", vBel(BEL_F)],
            ["failedVc", vStr(res.failedVc)],
            ["reason", vStr(res.reason)],
            ["model", ratRecordToVal(res.counterexample)],
          ])
        );
      }
      return ok(
        vObj([
          ["status", vStr(res.status)],
          ["truth", vBel(BEL_U)],
          ["reason", vStr(res.reason)],
        ])
      );
    }
    case "euf":
      return evalProveEuf(spec, state);
    case "smt":
      return evalProveSmt(spec, state);
    case "combine":
      return evalProveCombine(spec, state);
    default:
      return err(`prove: unsupported kind "${kind.value}"`);
  }
};

/** Re-verifies a registered certificate handle independently; invalidates stale WFS world snapshots. */
export const evalVerify = (
  certIdVal: Val,
  state: KernelState
): Outcome<Val, string> => {
  if (containsHole(certIdVal)) {
    return ok(
      vObj([
        ["ok", V_FALSE],
        ["truth", vBel(BEL_U)],
      ])
    );
  }
  if (certIdVal.tag !== "str") {
    return err("verify: expected certificate handle string");
  }
  const cert = state.certs.get(certIdVal.value);
  const claim = state.claims.get(certIdVal.value);
  if (cert === undefined || claim === undefined) {
    return ok(
      vObj([
        ["ok", V_FALSE],
        ["truth", vBel(BEL_U)],
      ])
    );
  }
  const recordedVer = state.certDbVersions.get(certIdVal.value);
  if (recordedVer !== undefined && recordedVer !== state.db.version) {
    return ok(
      vObj([
        ["ok", V_FALSE],
        ["stale", V_TRUE],
        ["truth", vBel(BEL_U)],
        ["reason", vStr("Database mutated since WFS proof was generated")],
      ])
    );
  }
  const verdict = verifyProof(cert, claim);
  return ok(
    vObj([
      ["ok", vBool(verdict.ok)],
      ["truth", vBel(verdict.truth)],
    ])
  );
};
