/**
 * JSON S-expression proof bridges for `prove` kinds `"euf"`, `"smt"`, and `"combine"`.
 * Every proved/unsat result is verified through `verifyProof` in `proof-kernel.ts`
 * before registering a certificate handle in `KernelState`.
 */
import { err, type Outcome, ok } from "./effect.ts";
import { CongruenceEngine, type FTerm, ftApp, ftConst } from "./euf-chase.ts";
import type { KernelState } from "./eval-context.ts";
import {
  type Clause,
  type LinIneq,
  type Lit,
  type ProofCert,
  type ProofClaim,
  type TheoryAtom,
  verifyProof,
} from "./proof-kernel.ts";
import type { rat } from "./rational.ts";
import {
  makeEqAtom,
  makeIntLinAtom,
  sharedVarTerm,
  solveSmt,
} from "./solvers.ts";
import {
  BEL_U,
  objGet,
  type Val,
  vArr,
  vBel,
  vBool,
  vObj,
  vRat,
  vStr,
} from "./value.ts";

/** Parses a canonical `FTerm` from a Lion `Val`: `{ fn, args }`, `{ var }`, `{ const }`, or data constant. */
const parseFTermVal = (v: Val): Outcome<FTerm, string> => {
  if (v.tag === "obj") {
    const fnName = objGet(v, "fn");
    const argsVal = objGet(v, "args");
    if (fnName !== undefined) {
      if (fnName.tag !== "str" || argsVal?.tag !== "arr") {
        return err("EUF term { fn, args } requires string fn and array args");
      }
      const args: FTerm[] = [];
      for (const a of argsVal.items) {
        const parsed = parseFTermVal(a);
        if (parsed.tag !== "ok") {
          return parsed;
        }
        args.push(parsed.value);
      }
      return ok(ftApp(fnName.value, args));
    }
    const varName = objGet(v, "var");
    if (varName !== undefined) {
      if (varName.tag !== "str") {
        return err("EUF term { var } requires string variable name");
      }
      return ok(sharedVarTerm(varName.value));
    }
    const constVal = objGet(v, "const");
    if (constVal !== undefined) {
      return ok(ftConst(constVal));
    }
  }
  return ok(ftConst(v));
};

const parseEqPairs = (
  v: Val | undefined
): Outcome<(readonly [FTerm, FTerm])[], string> => {
  if (v?.tag !== "arr") {
    return err("prove euf: expected eqs array [[lhs, rhs], ...]");
  }
  const eqs: (readonly [FTerm, FTerm])[] = [];
  for (const item of v.items) {
    if (item.tag !== "arr" || item.items.length !== 2) {
      return err(
        "prove euf: each equality must be a 2-element array [lhs, rhs]"
      );
    }
    const l = parseFTermVal(item.items[0] as Val);
    if (l.tag !== "ok") {
      return l;
    }
    const r = parseFTermVal(item.items[1] as Val);
    if (r.tag !== "ok") {
      return r;
    }
    eqs.push([l.value, r.value]);
  }
  return ok(eqs);
};

export const evalProveEuf = (
  spec: Val,
  state: KernelState
): Outcome<Val, string> => {
  const eqsRes = parseEqPairs(objGet(spec, "eqs"));
  if (eqsRes.tag !== "ok") {
    return eqsRes;
  }
  const eqs = eqsRes.value;
  const cong = new CongruenceEngine();
  for (const [l, r] of eqs) {
    cong.assertEq(l, r);
  }
  const targetVal = objGet(spec, "target");
  if (targetVal !== undefined) {
    if (targetVal.tag !== "arr" || targetVal.items.length !== 2) {
      return err("prove euf: target must be [lhs, rhs]");
    }
    const lhsRes = parseFTermVal(targetVal.items[0] as Val);
    if (lhsRes.tag !== "ok") {
      return lhsRes;
    }
    const rhsRes = parseFTermVal(targetVal.items[1] as Val);
    if (rhsRes.tag !== "ok") {
      return rhsRes;
    }
    const cert = cong.explain(lhsRes.value, rhsRes.value);
    if (cert === undefined) {
      return ok(
        vObj([
          ["status", vStr("unproved")],
          ["truth", vBel(BEL_U)],
        ])
      );
    }
    const pCert: ProofCert = { tag: "cong", cert };
    const claim: ProofClaim = {
      tag: "eufEq",
      eqs,
      lhs: lhsRes.value,
      rhs: rhsRes.value,
    };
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
  const conflict = cong.findRigidConflict();
  if (conflict === undefined) {
    return ok(
      vObj([
        ["status", vStr("sat")],
        ["truth", vBel(BEL_U)],
      ])
    );
  }
  const pCert: ProofCert = {
    tag: "congConflict",
    cert: conflict.cert,
    c1: conflict.c1,
    c2: conflict.c2,
  };
  const claim: ProofClaim = { tag: "eufUnsat", eqs };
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
};

const parseLinIneqObj = (v: Val): Outcome<LinIneq, string> => {
  const cVal = objGet(v, "coeffs");
  const rVal = objGet(v, "rhs");
  const sVal = objGet(v, "strict");
  if (cVal?.tag !== "arr" || rVal?.tag !== "rat") {
    return err("lin atom requires rational array coeffs and rational rhs");
  }
  const coeffs: ReturnType<typeof rat>[] = [];
  for (const cv of cVal.items) {
    if (cv.tag !== "rat") {
      return err("coefficient must be rational");
    }
    coeffs.push(cv.value);
  }
  if (sVal !== undefined && sVal.tag !== "bool") {
    return err("lin atom strict field must be boolean");
  }
  return ok({
    coeffs,
    rhs: rVal.value,
    ...(sVal?.tag === "bool" && sVal.value ? { strict: true } : {}),
  });
};

export const evalProveSmt = (
  spec: Val,
  state: KernelState
): Outcome<Val, string> => {
  const domVal = objGet(spec, "domain");
  const domain =
    domVal === undefined
      ? "int"
      : domVal.tag === "str" &&
          (domVal.value === "real" || domVal.value === "int")
        ? domVal.value
        : undefined;
  if (domain === undefined) {
    return err('prove smt: domain must be "real" or "int"');
  }
  const cnfVal = objGet(spec, "cnf");
  if (cnfVal?.tag !== "arr") {
    return err("prove smt: expected cnf clauses array");
  }
  const CANON_POS_INT_RE = /^[1-9]\d*$/;
  const userToDense = new Map<number, number>();
  const denseToUser = new Map<number, number>();
  const internVar = (userVar: number): number => {
    const existing = userToDense.get(userVar);
    if (existing !== undefined) {
      return existing;
    }
    const dense = userToDense.size + 1;
    userToDense.set(userVar, dense);
    denseToUser.set(dense, userVar);
    return dense;
  };
  const cnf: Clause[] = [];
  for (const clVal of cnfVal.items) {
    if (clVal.tag !== "arr") {
      return err(
        "prove smt: each clause must be an array of nonzero integer literals"
      );
    }
    const cl: Lit[] = [];
    for (const lVal of clVal.items) {
      if (
        lVal.tag !== "rat" ||
        lVal.value.den !== 1n ||
        lVal.value.num === 0n
      ) {
        return err("prove smt: literal must be a nonzero integer");
      }
      const n = Number(lVal.value.num);
      if (!Number.isSafeInteger(n)) {
        return err("prove smt: literal out of safe integer range");
      }
      cl.push({ v: internVar(Math.abs(n)), pos: n > 0 });
    }
    cnf.push(cl);
  }
  const atomsVal = objGet(spec, "atoms");
  if (atomsVal?.tag !== "obj") {
    return err(
      "prove smt: expected atoms object mapping variable ID -> theory atom"
    );
  }
  const atoms = new Map<number, TheoryAtom>();
  for (const [k, av] of atomsVal.fields) {
    const id = Number(k);
    if (
      !(CANON_POS_INT_RE.test(k) && Number.isSafeInteger(id)) ||
      id < 1 ||
      av.tag !== "obj"
    ) {
      return err(`prove smt: invalid atom entry "${k}"`);
    }
    const denseId = internVar(id);
    const tag = objGet(av, "tag");
    if (tag?.tag === "str" && tag.value === "lin") {
      const ineq = parseLinIneqObj(av);
      if (ineq.tag !== "ok") {
        return ineq;
      }
      atoms.set(
        denseId,
        makeIntLinAtom(ineq.value.coeffs, ineq.value.rhs, ineq.value.strict)
      );
    } else if (tag?.tag === "str" && tag.value === "eq") {
      const lVal = objGet(av, "lhs");
      const rVal = objGet(av, "rhs");
      if (lVal === undefined || rVal === undefined) {
        return err("prove smt: eq atom requires lhs and rhs");
      }
      const l = parseFTermVal(lVal);
      if (l.tag !== "ok") {
        return l;
      }
      const r = parseFTermVal(rVal);
      if (r.tag !== "ok") {
        return r;
      }
      atoms.set(denseId, makeEqAtom(l.value, r.value));
    } else {
      return err(`prove smt: atom "${k}" tag must be "lin" or "eq"`);
    }
  }
  const sharedVal = objGet(spec, "sharedVars");
  const sharedVars = new Map<string, number>();
  if (sharedVal !== undefined) {
    if (sharedVal.tag !== "obj") {
      return err(
        "prove smt: sharedVars must be object { varName: coordIndex }"
      );
    }
    for (const [vn, idxVal] of sharedVal.fields) {
      if (
        idxVal.tag !== "rat" ||
        idxVal.value.den !== 1n ||
        idxVal.value.num < 0n ||
        idxVal.value.num > 65_536n
      ) {
        return err(
          `prove smt: sharedVars["${vn}"] must be integer in [0, 65536]`
        );
      }
      sharedVars.set(vn, Number(idxVal.value.num));
    }
  }
  const res = solveSmt({
    atoms,
    cnf,
    domain,
    ...(sharedVars.size > 0 ? { sharedVars } : {}),
  });
  if (res.status === "sat") {
    const modelEntries: [string, Val][] = [];
    for (const [denseId, val] of res.boolModel.entries()) {
      const origId = denseToUser.get(denseId);
      if (origId !== undefined) {
        modelEntries.push([String(origId), vBool(val)]);
      }
    }
    return ok(
      vObj([
        ["status", vStr("sat")],
        ["truth", vBel(BEL_U)],
        ["boolModel", vObj(modelEntries)],
        ["arithModel", vArr(res.arithModel.map(vRat))],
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
      ["status", vStr("unsat")],
      ["truth", vBel(verdict.truth)],
      ["certId", vStr(certId)],
    ])
  );
};

export const evalProveCombine = (
  spec: Val,
  state: KernelState
): Outcome<Val, string> => {
  const opVal = objGet(spec, "op");
  if (
    opVal?.tag !== "str" ||
    (opVal.value !== "and" && opVal.value !== "cases")
  ) {
    return err('prove combine: op must be "and" or "cases"');
  }
  const leftIdVal = objGet(spec, opVal.value === "and" ? "left" : "onFalse");
  const rightIdVal = objGet(spec, opVal.value === "and" ? "right" : "onTrue");
  if (leftIdVal?.tag !== "str" || rightIdVal?.tag !== "str") {
    return err(
      opVal.value === "and"
        ? "prove combine and: requires string certificate handles left and right"
        : "prove combine cases: requires string certificate handles onFalse and onTrue"
    );
  }
  const leftCert = state.certs.get(leftIdVal.value);
  const leftClaim = state.claims.get(leftIdVal.value);
  const rightCert = state.certs.get(rightIdVal.value);
  const rightClaim = state.claims.get(rightIdVal.value);
  if (
    leftCert === undefined ||
    leftClaim === undefined ||
    rightCert === undefined ||
    rightClaim === undefined
  ) {
    return ok(
      vObj([
        ["status", vStr("unproved")],
        ["truth", vBel(BEL_U)],
        ["reason", vStr("Unknown certificate handle in combine")],
      ])
    );
  }
  const lv = state.certDbVersions.get(leftIdVal.value);
  const rv = state.certDbVersions.get(rightIdVal.value);
  if (
    (lv !== undefined && lv !== state.db.version) ||
    (rv !== undefined && rv !== state.db.version)
  ) {
    return ok(
      vObj([
        ["status", vStr("unproved")],
        ["truth", vBel(BEL_U)],
        ["reason", vStr("Stale WFS certificate handle cannot be combined")],
      ])
    );
  }
  const pCert: ProofCert =
    opVal.value === "and"
      ? { tag: "combineAnd", left: leftCert, right: rightCert }
      : { tag: "combineCases", onFalse: leftCert, onTrue: rightCert };
  const claim: ProofClaim =
    opVal.value === "and"
      ? { tag: "conj", left: leftClaim, right: rightClaim }
      : { tag: "cases", onFalse: leftClaim, onTrue: rightClaim };
  const verdict = verifyProof(pCert, claim);
  if (!verdict.ok) {
    return ok(
      vObj([
        ["status", vStr("unproved")],
        ["truth", vBel(verdict.truth)],
      ])
    );
  }
  const dbVer =
    lv !== undefined || rv !== undefined ? state.db.version : undefined;
  const certId = state.registerCert(pCert, claim, dbVer);
  return ok(
    vObj([
      ["status", vStr("proved")],
      ["truth", vBel(verdict.truth)],
      ["certId", vStr(certId)],
    ])
  );
};
