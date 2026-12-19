/**
 * Predicate transformer VC generator and effect refinement / PT-equivalence
 * verifier (`verifyEffectWp`, `checkEffectRefinement`) corresponding 1:1 to
 * `.lion/proofs/kernel-v2/EffectWP.lean`.
 */
import {
  dischargeVcs,
  type HoleObligation,
  modelToRecord,
  type NormExpr,
  negateSym,
  normExpr,
  type SymIneq,
  subNorm,
  substNorm,
  symToWpIneq,
  toSymIneqs,
  type VcItem,
  varExpr,
  type WpDomain,
  type WpExpr,
  type WpIneq,
  type WpMode,
  type WpRefineResult,
  type WpRefineSpec,
  type WpSpec,
  type WpStmt,
  type WpVerifyResult,
  ZERO_NORM,
} from "./effect-wp-ir.ts";
import {
  checkHolePostSat,
  isIntegralNorm,
  makeEnv,
  makeProgEnv,
  preparePre,
  pushEqVcs,
  pushIneqVcs,
  validateWpScope,
} from "./effect-wp-scope.ts";

export type {
  HoleObligation,
  WpCmpOp,
  WpDomain,
  WpExpr,
  WpIneq,
  WpMode,
  WpRefineResult,
  WpRefineSpec,
  WpSpec,
  WpStmt,
  WpVerifyResult,
} from "./effect-wp-ir.ts";
export { evalWpIneq, fillWpHole, runEffectFuel } from "./effect-wp-runtime.ts";

interface LeafResult {
  readonly assumptions: readonly SymIneq[];
  readonly error?: string;
  readonly kind: "ok" | "err" | "wait" | "outOfFuel" | "blocked";
  readonly result?: NormExpr;
  readonly state: ReadonlyMap<string, NormExpr>;
}

interface CollectCtx {
  readonly domain: WpDomain;
  readonly entryLocals: ReadonlyMap<string, NormExpr>;
  readonly freshPrefix: string;
  readonly holeObligations: HoleObligation[];
  readonly initState: ReadonlyMap<string, NormExpr>;
  readonly inputVar?: string;
  invalidReason?: string | undefined;
  readonly mode: WpMode;
  nextFresh: number;
  readonly ranking?: WpExpr;
  readonly recPost: readonly WpIneq[];
  readonly recPre: readonly WpIneq[];
  sawRecCall: boolean;
  readonly stateVars: readonly string[];
  readonly vcs: VcItem[];
}

const EMPTY_LOCALS: ReadonlyMap<string, NormExpr> = new Map();

const requireIntegral = (
  ctx: CollectCtx,
  expr: NormExpr,
  site: string
): void => {
  if (
    ctx.domain === "int" &&
    ctx.invalidReason === undefined &&
    !isIntegralNorm(expr)
  ) {
    ctx.invalidReason = `domain "int" requires integer-preserving linear expression in ${site}`;
  }
};

const collectLeaves = (
  stmt: WpStmt,
  state: ReadonlyMap<string, NormExpr>,
  locals: ReadonlyMap<string, NormExpr>,
  assumptions: readonly SymIneq[],
  ctx: CollectCtx
): LeafResult[] => {
  const env = makeProgEnv(state, locals);
  switch (stmt.tag) {
    case "ret": {
      const retVal = substNorm(normExpr(stmt.expr), env);
      requireIntegral(ctx, retVal, "ret");
      return [
        {
          kind: "ok",
          result: retVal,
          state,
          assumptions,
        },
      ];
    }
    case "let":
      return collectLeaves(
        stmt.body,
        state,
        new Map([...locals, [stmt.name, substNorm(normExpr(stmt.expr), env)]]),
        assumptions,
        ctx
      );
    case "get":
      return collectLeaves(
        stmt.body,
        state,
        new Map([
          ...locals,
          [stmt.bind, state.get(stmt.stateVar) ?? varExpr(stmt.stateVar)],
        ]),
        assumptions,
        ctx
      );
    case "put": {
      const nextVal = substNorm(normExpr(stmt.expr), env);
      requireIntegral(ctx, nextVal, `put(${stmt.stateVar})`);
      return collectLeaves(
        stmt.body,
        new Map([...state, [stmt.stateVar, nextVal]]),
        locals,
        assumptions,
        ctx
      );
    }
    case "assuming": {
      const editVal = substNorm(normExpr(stmt.expr), env);
      requireIntegral(ctx, editVal, `assuming(${stmt.stateVar})`);
      const edited = new Map([...state, [stmt.stateVar, editVal]]);
      const out: LeafResult[] = [];
      for (const leaf of collectLeaves(
        stmt.body,
        edited,
        locals,
        assumptions,
        ctx
      )) {
        if (leaf.kind === "ok") {
          out.push(
            ...collectLeaves(
              stmt.cont,
              state,
              new Map([...locals, [stmt.bind, leaf.result as NormExpr]]),
              leaf.assumptions,
              ctx
            )
          );
        } else {
          out.push({ ...leaf, state });
        }
      }
      return out;
    }
    case "seq": {
      const out: LeafResult[] = [];
      for (const leaf of collectLeaves(
        stmt.first,
        state,
        locals,
        assumptions,
        ctx
      )) {
        if (leaf.kind === "ok") {
          out.push(
            ...collectLeaves(
              stmt.cont,
              leaf.state,
              new Map([...locals, [stmt.bind, leaf.result as NormExpr]]),
              leaf.assumptions,
              ctx
            )
          );
        } else {
          out.push(leaf);
        }
      }
      return out;
    }
    case "if": {
      const pos = toSymIneqs(stmt.cond, env);
      const out = collectLeaves(
        stmt.thenBranch,
        state,
        locals,
        [...assumptions, ...pos],
        ctx
      );
      for (const p of pos) {
        out.push(
          ...collectLeaves(
            stmt.elseBranch,
            state,
            locals,
            [...assumptions, negateSym(p)],
            ctx
          )
        );
      }
      return out;
    }
    case "raise":
      return [{ kind: "err", error: stmt.error, state, assumptions }];
    case "steer":
      return [{ kind: stmt.kind, state, assumptions }];
    case "catch": {
      const out: LeafResult[] = [];
      for (const leaf of collectLeaves(
        stmt.body,
        state,
        locals,
        assumptions,
        ctx
      )) {
        if (leaf.kind === "err") {
          out.push(
            ...collectLeaves(
              stmt.handler,
              leaf.state,
              locals,
              leaf.assumptions,
              ctx
            )
          );
        } else {
          out.push(leaf);
        }
      }
      return out;
    }
    case "recCall": {
      ctx.sawRecCall = true;
      const argVal = substNorm(normExpr(stmt.arg), env);
      requireIntegral(ctx, argVal, "recCall.arg");
      const recLocs = new Map<string, NormExpr>();
      if (ctx.inputVar !== undefined) {
        recLocs.set(ctx.inputVar, argVal);
      }
      const callEnv = makeEnv(state, recLocs, state);
      pushIneqVcs(ctx.vcs, "recCall:pre", ctx.recPre, callEnv, assumptions);
      if (ctx.ranking !== undefined) {
        const curEnv = makeEnv(ctx.initState, ctx.entryLocals, ctx.initState);
        const curR = substNorm(normExpr(ctx.ranking), curEnv);
        const nxtR = substNorm(normExpr(ctx.ranking), callEnv);
        requireIntegral(ctx, curR, "ranking");
        requireIntegral(ctx, nxtR, "ranking");
        ctx.vcs.push(
          {
            label: "recCall:rank-nonneg-cur",
            assumptions,
            goal: { expr: subNorm(ZERO_NORM, curR), strict: false },
          },
          {
            label: "recCall:rank-nonneg-next",
            assumptions,
            goal: { expr: subNorm(ZERO_NORM, nxtR), strict: false },
          },
          {
            label: "recCall:rank-decrease",
            assumptions,
            goal: { expr: subNorm(nxtR, curR), strict: true },
          }
        );
      }
      const id = ctx.nextFresh++;
      const freshVar = varExpr(`${ctx.freshPrefix}_r_${id}_ret`);
      const postSt = new Map(state);
      for (const sv of ctx.stateVars) {
        postSt.set(sv, varExpr(`${ctx.freshPrefix}_r_${id}_st_${sv}`));
      }
      const postEnv = makeEnv(postSt, recLocs, state, freshVar);
      return collectLeaves(
        stmt.body,
        postSt,
        new Map([...locals, [stmt.bind, freshVar]]),
        [...assumptions, ...ctx.recPost.flatMap((p) => toSymIneqs(p, postEnv))],
        ctx
      );
    }
    case "specHole": {
      pushIneqVcs(
        ctx.vcs,
        `specHole(${stmt.id}):pre`,
        stmt.pre,
        makeEnv(state, EMPTY_LOCALS, state),
        assumptions
      );
      ctx.holeObligations.push({
        id: stmt.id,
        ...(stmt.modifies === undefined ? {} : { modifies: stmt.modifies }),
        forwardAssumptions: assumptions.map(symToWpIneq),
        requiredPre: stmt.pre,
        promisedPost: stmt.post,
      });
      const id = ctx.nextFresh++;
      const freshVar = varExpr(`${ctx.freshPrefix}_h_${id}_ret`);
      const postSt = new Map(state);
      for (const sv of stmt.modifies ?? []) {
        postSt.set(sv, varExpr(`${ctx.freshPrefix}_h_${id}_st_${sv}`));
      }
      const postEnv = makeEnv(postSt, EMPTY_LOCALS, state, freshVar);
      const holePost = stmt.post.flatMap((p) => toSymIneqs(p, postEnv));
      ctx.invalidReason ??= checkHolePostSat(
        stmt.id,
        assumptions,
        holePost,
        ctx.domain
      );
      return collectLeaves(
        stmt.body,
        postSt,
        new Map([...locals, [stmt.bind, freshVar]]),
        [...assumptions, ...holePost],
        ctx
      );
    }
    default: {
      const _exhaustive: never = stmt;
      return _exhaustive;
    }
  }
};

/** Verifies an effectful, recursive, or mixed-hole program via WP + `verifyProof`. */
export const verifyEffectWp = (spec: WpSpec): WpVerifyResult => {
  const mode: WpMode = spec.mode ?? "must";
  const scope = validateWpScope({
    domain: spec.domain,
    mode,
    stateVars: spec.stateVars,
    pre: spec.pre,
    post: spec.post,
    stmts: [spec.program],
    ...(spec.inputVar === undefined ? {} : { inputVar: spec.inputVar }),
    ...(spec.ranking === undefined ? {} : { ranking: spec.ranking }),
  });
  if (scope.error !== undefined) {
    return { status: "unknown", reason: scope.error };
  }
  const { initState, locals, preAssumptions, nonVac } = preparePre(
    spec.stateVars,
    spec.pre,
    spec.domain,
    spec.inputVar
  );
  if (nonVac.res.status === "unsat") {
    return {
      status: "vacuous",
      reason:
        "Precondition is unsatisfiable (vacuous specifications are rejected)",
    };
  }
  if (nonVac.res.status === "unknown") {
    return {
      status: "unknown",
      reason: `Precondition satisfiability check unknown: ${nonVac.res.reason}`,
    };
  }
  const witness = modelToRecord(nonVac.vars, nonVac.res.model);
  const ctx: CollectCtx = {
    domain: spec.domain,
    entryLocals: locals,
    freshPrefix: scope.freshPrefix,
    mode,
    initState,
    stateVars: spec.stateVars,
    ...(spec.inputVar === undefined ? {} : { inputVar: spec.inputVar }),
    ...(spec.ranking === undefined ? {} : { ranking: spec.ranking }),
    recPre: spec.pre,
    recPost: spec.post,
    vcs: [],
    holeObligations: [],
    nextFresh: 0,
    sawRecCall: false,
  };
  const leaves = collectLeaves(
    spec.program,
    initState,
    locals,
    preAssumptions,
    ctx
  );
  if (ctx.invalidReason !== undefined) {
    return { status: "unknown", reason: ctx.invalidReason };
  }
  if (ctx.sawRecCall && mode === "must" && spec.ranking === undefined) {
    return {
      status: "unknown",
      reason:
        'Total ("must") verification of recursive programs requires an integer `ranking` measure (or mode "partial")',
    };
  }
  if (ctx.sawRecCall && spec.ranking !== undefined && spec.domain !== "int") {
    return {
      status: "unknown",
      reason: 'Well-founded ranking termination requires domain "int"',
    };
  }
  for (let li = 0; li < leaves.length; li += 1) {
    const leaf = leaves[li] as LeafResult;
    if (leaf.kind === "ok") {
      pushIneqVcs(
        ctx.vcs,
        `leaf[${li}]:post`,
        spec.post,
        makeEnv(leaf.state, locals, initState, leaf.result),
        leaf.assumptions
      );
    } else if (!(mode === "partial" && leaf.kind === "outOfFuel")) {
      ctx.vcs.push({
        label: `leaf[${li}]:forbidden-${leaf.kind}`,
        assumptions: leaf.assumptions,
        goal: "false",
      });
    }
  }
  const discharged = dischargeVcs(ctx.vcs, spec.domain);
  if (discharged.status !== "ok") {
    return discharged;
  }
  if (ctx.holeObligations.length > 0) {
    return {
      status: "incomplete",
      isExecutable: false,
      mode,
      vcCount: ctx.vcs.length,
      holeObligations: ctx.holeObligations,
    };
  }
  return {
    status: "proved",
    isExecutable: true,
    mode,
    vcCount: ctx.vcs.length,
    cert: discharged.cert,
    claim: discharged.claim,
    witness,
  };
};

/** Proves refinement (`progA ⊑ progB`) or PT-equivalence (`progA ≃ progB`). */
export const checkEffectRefinement = (spec: WpRefineSpec): WpRefineResult => {
  const mode: WpMode = spec.mode ?? "must";
  const equivalence = spec.equivalence ?? true;
  const scope = validateWpScope({
    domain: spec.domain,
    mode,
    stateVars: spec.stateVars,
    pre: spec.pre,
    stmts: [spec.progA, spec.progB],
  });
  if (scope.error !== undefined) {
    return { status: "unknown", reason: scope.error };
  }
  const { initState, locals, preAssumptions, nonVac } = preparePre(
    spec.stateVars,
    spec.pre,
    spec.domain
  );
  if (nonVac.res.status === "unsat") {
    return {
      status: "vacuous",
      reason: "Refinement precondition is unsatisfiable",
    };
  }
  if (nonVac.res.status === "unknown") {
    return {
      status: "unknown",
      reason: `Precondition check unknown: ${nonVac.res.reason}`,
    };
  }
  const witness = modelToRecord(nonVac.vars, nonVac.res.model);
  const mkCtx = (): CollectCtx => ({
    domain: spec.domain,
    entryLocals: locals,
    freshPrefix: scope.freshPrefix,
    mode,
    initState,
    stateVars: spec.stateVars,
    recPre: [],
    recPost: [],
    vcs: [],
    holeObligations: [],
    nextFresh: 0,
    sawRecCall: false,
  });
  const ctxA = mkCtx();
  const ctxB = mkCtx();
  const leavesA = collectLeaves(
    spec.progA,
    initState,
    locals,
    preAssumptions,
    ctxA
  );
  const leavesB = collectLeaves(
    spec.progB,
    initState,
    locals,
    preAssumptions,
    ctxB
  );
  if (ctxA.invalidReason !== undefined || ctxB.invalidReason !== undefined) {
    return {
      status: "unknown",
      reason: (ctxA.invalidReason ?? ctxB.invalidReason) as string,
    };
  }
  if (
    ctxA.holeObligations.length > 0 ||
    ctxB.holeObligations.length > 0 ||
    ctxA.sawRecCall ||
    ctxB.sawRecCall
  ) {
    return {
      status: "unknown",
      reason: "Program equivalence requires hole-free, non-recursive programs",
    };
  }
  const vcs: VcItem[] = [];
  for (let i = 0; i < leavesA.length; i += 1) {
    const la = leavesA[i] as LeafResult;
    for (let j = 0; j < leavesB.length; j += 1) {
      const lb = leavesB[j] as LeafResult;
      const joint = [...la.assumptions, ...lb.assumptions];
      if (la.kind !== lb.kind) {
        if (!(!equivalence && mode === "partial" && lb.kind === "outOfFuel")) {
          vcs.push({
            label: `pair[${i},${j}]:outcome-${la.kind}-vs-${lb.kind}`,
            assumptions: joint,
            goal: "false",
          });
        }
        continue;
      }
      if (la.kind === "err" && la.error !== lb.error) {
        vcs.push({
          label: `pair[${i},${j}]:err-${la.error ?? ""}-vs-${lb.error ?? ""}`,
          assumptions: joint,
          goal: "false",
        });
        continue;
      }
      if (la.kind === "ok") {
        pushEqVcs(
          vcs,
          `pair[${i},${j}]:result`,
          la.result as NormExpr,
          lb.result as NormExpr,
          joint
        );
      }
      for (const v of spec.stateVars) {
        pushEqVcs(
          vcs,
          `pair[${i},${j}]:state(${v})`,
          la.state.get(v) ?? varExpr(`${v}@0`),
          lb.state.get(v) ?? varExpr(`${v}@0`),
          joint
        );
      }
    }
  }
  const discharged = dischargeVcs(vcs, spec.domain);
  if (discharged.status !== "ok") {
    return discharged;
  }
  return {
    status: "proved",
    equivalence,
    vcCount: vcs.length,
    cert: discharged.cert,
    claim: discharged.claim,
    witness,
  };
};
