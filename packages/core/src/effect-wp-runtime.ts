/**
 * Stepwise hole substitution (`fillWpHole`), fuel-bounded exact-Q runner
 * (`runEffectFuel`), inequality evaluator (`evalWpIneq`), and canonical wire-Val
 * codecs for `["prove", { kind: "wp" | "refine" }]`.
 */
import { blocked, err, type Outcome, ok, outOfFuel, wait } from "./effect.ts";
import type {
  HoleObligation,
  WpCmpOp,
  WpDomain,
  WpExpr,
  WpIneq,
  WpMode,
  WpRefineSpec,
  WpSpec,
  WpStmt,
} from "./effect-wp-ir.ts";
import { RAT_ZERO, type Rational, ratAdd, ratCmp, ratMul } from "./rational.ts";
import { objGet, type Val, vArr, vObj, vRat, vStr } from "./value.ts";

/** Replaces every `specHole` matching `holeId` with `impl` via `seq` binding. */
export const fillWpHole = (
  stmt: WpStmt,
  holeId: string,
  impl: WpStmt
): WpStmt => {
  switch (stmt.tag) {
    case "ret":
    case "raise":
    case "steer":
      return stmt;
    case "let":
    case "get":
    case "put":
    case "recCall":
      return { ...stmt, body: fillWpHole(stmt.body, holeId, impl) };
    case "assuming":
      return {
        ...stmt,
        body: fillWpHole(stmt.body, holeId, impl),
        cont: fillWpHole(stmt.cont, holeId, impl),
      };
    case "seq":
      return {
        ...stmt,
        first: fillWpHole(stmt.first, holeId, impl),
        cont: fillWpHole(stmt.cont, holeId, impl),
      };
    case "if":
      return {
        ...stmt,
        thenBranch: fillWpHole(stmt.thenBranch, holeId, impl),
        elseBranch: fillWpHole(stmt.elseBranch, holeId, impl),
      };
    case "catch":
      return {
        ...stmt,
        body: fillWpHole(stmt.body, holeId, impl),
        handler: fillWpHole(stmt.handler, holeId, impl),
      };
    case "specHole": {
      const nextBody = fillWpHole(stmt.body, holeId, impl);
      return stmt.id === holeId
        ? { tag: "seq", first: impl, bind: stmt.bind, cont: nextBody }
        : { ...stmt, body: nextBody };
    }
    default: {
      const _exhaustive: never = stmt;
      return _exhaustive;
    }
  }
};

const evalWpExpr = (
  e: WpExpr,
  env: ReadonlyMap<string, Rational>
): Rational => {
  let acc = e.const ?? RAT_ZERO;
  if (e.terms !== undefined) {
    for (const [k, coeff] of Object.entries(e.terms)) {
      acc = ratAdd(acc, ratMul(coeff, env.get(k) ?? RAT_ZERO));
    }
  }
  return acc;
};

/** Evaluates a linear `WpIneq` under an exact rational variable assignment. */
export const evalWpIneq = (
  ineq: WpIneq,
  env: ReadonlyMap<string, Rational>
): boolean => {
  const c = ratCmp(evalWpExpr(ineq.lhs, env), evalWpExpr(ineq.rhs, env));
  switch (ineq.op) {
    case "<=":
      return c <= 0;
    case "<":
      return c < 0;
    case ">=":
      return c >= 0;
    case ">":
      return c > 0;
    case "=":
      return c === 0;
    default: {
      const _exhaustive: never = ineq.op;
      return _exhaustive;
    }
  }
};

/** Fuel-bounded exact-Q runner mirroring `Effect.runFuel` & `EffectWP.petrol`. */
export const runEffectFuel = (
  program: WpStmt,
  initState: Readonly<Record<string, Rational>>,
  fuel: number,
  recOpts?: { readonly inputVal: Rational; readonly inputVar: string }
): {
  readonly outcome: Outcome<Rational, string>;
  readonly state: Readonly<Record<string, Rational>>;
  readonly steps: number;
} => {
  let rem = Number.isFinite(fuel) && fuel > 0 ? Math.trunc(fuel) : 0;
  let steps = 0;
  const exec = (
    stmt: WpStmt,
    st: Map<string, Rational>,
    locs: Map<string, Rational>
  ): {
    readonly out: Outcome<Rational, string>;
    readonly st: Map<string, Rational>;
  } => {
    const curEnv = new Map(st);
    for (const [k, v] of locs) {
      curEnv.set(k, v);
    }
    switch (stmt.tag) {
      case "ret":
        return { out: ok(evalWpExpr(stmt.expr, curEnv)), st };
      case "let":
        return exec(
          stmt.body,
          st,
          new Map([...locs, [stmt.name, evalWpExpr(stmt.expr, curEnv)]])
        );
      case "get":
        return exec(
          stmt.body,
          st,
          new Map([...locs, [stmt.bind, st.get(stmt.stateVar) ?? RAT_ZERO]])
        );
      case "put":
        return exec(
          stmt.body,
          new Map([...st, [stmt.stateVar, evalWpExpr(stmt.expr, curEnv)]]),
          locs
        );
      case "assuming": {
        const inner = exec(
          stmt.body,
          new Map([...st, [stmt.stateVar, evalWpExpr(stmt.expr, curEnv)]]),
          locs
        );
        return inner.out.tag === "ok"
          ? exec(
              stmt.cont,
              st,
              new Map([...locs, [stmt.bind, inner.out.value]])
            )
          : { out: inner.out, st };
      }
      case "seq": {
        const first = exec(stmt.first, st, locs);
        return first.out.tag === "ok"
          ? exec(
              stmt.cont,
              first.st,
              new Map([...locs, [stmt.bind, first.out.value]])
            )
          : first;
      }
      case "if":
        return evalWpIneq(stmt.cond, curEnv)
          ? exec(stmt.thenBranch, st, locs)
          : exec(stmt.elseBranch, st, locs);
      case "raise":
        return { out: err(stmt.error), st };
      case "steer":
        return {
          out:
            stmt.kind === "wait"
              ? wait("effect-steer")
              : stmt.kind === "outOfFuel"
                ? outOfFuel()
                : blocked("effect-steer"),
          st,
        };
      case "catch": {
        const inner = exec(stmt.body, st, locs);
        return inner.out.tag === "err"
          ? exec(stmt.handler, inner.st, locs)
          : inner;
      }
      case "recCall": {
        if (rem <= 0) {
          return { out: outOfFuel(), st };
        }
        rem -= 1;
        steps += 1;
        const recLocs = new Map<string, Rational>();
        if (recOpts !== undefined) {
          recLocs.set(recOpts.inputVar, evalWpExpr(stmt.arg, curEnv));
        }
        const recRes = exec(program, st, recLocs);
        return recRes.out.tag === "ok"
          ? exec(
              stmt.body,
              recRes.st,
              new Map([...locs, [stmt.bind, recRes.out.value]])
            )
          : recRes;
      }
      case "specHole":
        return { out: blocked(`hole:${stmt.id}`), st };
      default: {
        const _exhaustive: never = stmt;
        return _exhaustive;
      }
    }
  };
  const st0 = new Map<string, Rational>(Object.entries(initState));
  const loc0 = new Map<string, Rational>(
    recOpts === undefined ? [] : [[recOpts.inputVar, recOpts.inputVal]]
  );
  const final = exec(program, st0, loc0);
  const stateObj: Record<string, Rational> = {};
  for (const [k, v] of final.st) {
    stateObj[k] = v;
  }
  return { outcome: final.out, state: stateObj, steps };
};

const VALID_OPS = new Set<string>(["<=", "<", ">=", ">", "="]);

const parseStrArr = (
  v: Val | undefined,
  ctx: string
): Outcome<string[], string> => {
  if (v === undefined) {
    return ok([]);
  }
  if (v.tag !== "arr") {
    return err(`${ctx}: expected array of strings`);
  }
  const out: string[] = [];
  for (const item of v.items) {
    if (item.tag !== "str") {
      return err(`${ctx}: expected string element`);
    }
    out.push(item.value);
  }
  return ok(out);
};

const parseWpExprVal = (v: Val | undefined): Outcome<WpExpr, string> => {
  if (v?.tag !== "obj") {
    return err("wp expr: expected object { const?, terms? }");
  }
  const cVal = objGet(v, "const");
  if (cVal !== undefined && cVal.tag !== "rat") {
    return err("wp expr: const must be rational");
  }
  const tVal = objGet(v, "terms");
  const terms = Object.create(null) as Record<string, Rational>;
  if (tVal !== undefined) {
    if (tVal.tag !== "obj") {
      return err("wp expr: terms must be object { var: rational }");
    }
    for (const [k, rv] of tVal.fields) {
      if (
        k === "__proto__" ||
        k === "constructor" ||
        k === "prototype" ||
        k === "_unit"
      ) {
        return err(`wp expr: reserved variable name "${k}" is not allowed`);
      }
      if (rv.tag !== "rat") {
        return err(`wp expr: coefficient for "${k}" must be rational`);
      }
      terms[k] = rv.value;
    }
  }
  return ok({
    ...(cVal === undefined ? {} : { const: cVal.value }),
    ...(tVal === undefined ? {} : { terms }),
  });
};

const parseWpIneqVal = (v: Val | undefined): Outcome<WpIneq, string> => {
  if (v?.tag !== "obj") {
    return err("wp ineq: expected { lhs, op, rhs }");
  }
  const lhs = parseWpExprVal(objGet(v, "lhs"));
  const rhs = parseWpExprVal(objGet(v, "rhs"));
  const opVal = objGet(v, "op");
  if (lhs.tag !== "ok") {
    return lhs;
  }
  if (rhs.tag !== "ok") {
    return rhs;
  }
  if (opVal?.tag !== "str" || !VALID_OPS.has(opVal.value)) {
    return err('wp ineq: op must be "<=", "<", ">=", ">", or "="');
  }
  return ok({ lhs: lhs.value, op: opVal.value as WpCmpOp, rhs: rhs.value });
};

const parseWpIneqArr = (
  v: Val | undefined,
  ctx: string
): Outcome<WpIneq[], string> => {
  if (v === undefined) {
    return ok([]);
  }
  if (v.tag !== "arr") {
    return err(`${ctx}: expected inequality array`);
  }
  const out: WpIneq[] = [];
  for (const item of v.items) {
    const p = parseWpIneqVal(item);
    if (p.tag !== "ok") {
      return p;
    }
    out.push(p.value);
  }
  return ok(out);
};

const parseDomain = (
  v: Val | undefined,
  ctx: string
): Outcome<WpDomain, string> =>
  v === undefined
    ? ok("real")
    : v.tag === "str" && (v.value === "real" || v.value === "int")
      ? ok(v.value)
      : err(`${ctx}: domain must be "real" or "int"`);

const parseWpStmtVal = (v: Val | undefined): Outcome<WpStmt, string> => {
  if (v?.tag !== "obj") {
    return err("wp stmt: expected tagged statement object");
  }
  const tagVal = objGet(v, "tag");
  if (tagVal?.tag !== "str") {
    return err("wp stmt: missing string field `tag`");
  }
  const tag = tagVal.value;
  const reqStr = (f: string): string => {
    const fv = objGet(v, f);
    if (fv?.tag !== "str") {
      throw new Error(`wp stmt ${tag}: missing string field "${f}"`);
    }
    return fv.value;
  };
  const unwrap = <T>(o: Outcome<T, string>): T => {
    if (o.tag !== "ok") {
      throw new Error(o.tag === "err" ? o.error : `wp stmt ${tag}: ${o.tag}`);
    }
    return o.value;
  };
  try {
    switch (tag) {
      case "ret":
        return ok({
          tag: "ret",
          expr: unwrap(parseWpExprVal(objGet(v, "expr"))),
        });
      case "let":
        return ok({
          tag: "let",
          name: reqStr("name"),
          expr: unwrap(parseWpExprVal(objGet(v, "expr"))),
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
        });
      case "get":
        return ok({
          tag: "get",
          stateVar: reqStr("stateVar"),
          bind: reqStr("bind"),
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
        });
      case "put":
        return ok({
          tag: "put",
          stateVar: reqStr("stateVar"),
          expr: unwrap(parseWpExprVal(objGet(v, "expr"))),
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
        });
      case "assuming":
        return ok({
          tag: "assuming",
          stateVar: reqStr("stateVar"),
          expr: unwrap(parseWpExprVal(objGet(v, "expr"))),
          bind: reqStr("bind"),
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
          cont: unwrap(parseWpStmtVal(objGet(v, "cont"))),
        });
      case "seq":
        return ok({
          tag: "seq",
          first: unwrap(parseWpStmtVal(objGet(v, "first"))),
          bind: reqStr("bind"),
          cont: unwrap(parseWpStmtVal(objGet(v, "cont"))),
        });
      case "if":
        return ok({
          tag: "if",
          cond: unwrap(parseWpIneqVal(objGet(v, "cond"))),
          thenBranch: unwrap(parseWpStmtVal(objGet(v, "thenBranch"))),
          elseBranch: unwrap(parseWpStmtVal(objGet(v, "elseBranch"))),
        });
      case "raise":
        return ok({ tag: "raise", error: reqStr("error") });
      case "catch":
        return ok({
          tag: "catch",
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
          handler: unwrap(parseWpStmtVal(objGet(v, "handler"))),
        });
      case "steer": {
        const k = reqStr("kind");
        if (k !== "wait" && k !== "outOfFuel" && k !== "blocked") {
          return err(
            'wp stmt steer: kind must be "wait", "outOfFuel", or "blocked"'
          );
        }
        return ok({ tag: "steer", kind: k });
      }
      case "recCall":
        return ok({
          tag: "recCall",
          arg: unwrap(parseWpExprVal(objGet(v, "arg"))),
          bind: reqStr("bind"),
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
        });
      case "specHole": {
        const mods = unwrap(
          parseStrArr(objGet(v, "modifies"), "specHole.modifies")
        );
        return ok({
          tag: "specHole",
          id: reqStr("id"),
          bind: reqStr("bind"),
          pre: unwrap(parseWpIneqArr(objGet(v, "pre"), "specHole.pre")),
          post: unwrap(parseWpIneqArr(objGet(v, "post"), "specHole.post")),
          ...(mods.length > 0 ? { modifies: mods } : {}),
          body: unwrap(parseWpStmtVal(objGet(v, "body"))),
        });
      }
      default:
        return err(`wp stmt: unsupported tag "${tag}"`);
    }
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
};

export const parseWpSpecVal = (spec: Val): Outcome<WpSpec, string> => {
  const domain = parseDomain(objGet(spec, "domain"), "prove wp");
  const stateVars = parseStrArr(
    objGet(spec, "stateVars"),
    "prove wp.stateVars"
  );
  const pre = parseWpIneqArr(objGet(spec, "pre"), "prove wp.pre");
  const post = parseWpIneqArr(objGet(spec, "post"), "prove wp.post");
  const prog = parseWpStmtVal(objGet(spec, "program"));
  if (domain.tag !== "ok") {
    return domain;
  }
  if (stateVars.tag !== "ok") {
    return stateVars;
  }
  if (pre.tag !== "ok") {
    return pre;
  }
  if (post.tag !== "ok") {
    return post;
  }
  if (prog.tag !== "ok") {
    return prog;
  }
  const modeVal = objGet(spec, "mode");
  if (
    modeVal !== undefined &&
    (modeVal.tag !== "str" ||
      (modeVal.value !== "must" && modeVal.value !== "partial"))
  ) {
    return err('prove wp: mode must be "must" or "partial"');
  }
  const inVal = objGet(spec, "inputVar");
  if (inVal !== undefined && inVal.tag !== "str") {
    return err("prove wp: inputVar must be string");
  }
  const rankVal = objGet(spec, "ranking");
  const ranking = rankVal === undefined ? undefined : parseWpExprVal(rankVal);
  if (ranking !== undefined && ranking.tag !== "ok") {
    return ranking;
  }
  return ok({
    domain: domain.value,
    stateVars: stateVars.value,
    pre: pre.value,
    post: post.value,
    program: prog.value,
    ...(modeVal?.tag === "str" ? { mode: modeVal.value as WpMode } : {}),
    ...(inVal?.tag === "str" ? { inputVar: inVal.value } : {}),
    ...(ranking === undefined ? {} : { ranking: ranking.value }),
  });
};

export const parseWpRefineVal = (spec: Val): Outcome<WpRefineSpec, string> => {
  const domain = parseDomain(objGet(spec, "domain"), "prove refine");
  const stateVars = parseStrArr(
    objGet(spec, "stateVars"),
    "prove refine.stateVars"
  );
  const pre = parseWpIneqArr(objGet(spec, "pre"), "prove refine.pre");
  const progA = parseWpStmtVal(objGet(spec, "progA"));
  const progB = parseWpStmtVal(objGet(spec, "progB"));
  if (domain.tag !== "ok") {
    return domain;
  }
  if (stateVars.tag !== "ok") {
    return stateVars;
  }
  if (pre.tag !== "ok") {
    return pre;
  }
  if (progA.tag !== "ok") {
    return progA;
  }
  if (progB.tag !== "ok") {
    return progB;
  }
  const eqVal = objGet(spec, "equivalence");
  if (eqVal !== undefined && eqVal.tag !== "bool") {
    return err("prove refine: equivalence must be bool");
  }
  const modeVal = objGet(spec, "mode");
  if (
    modeVal !== undefined &&
    (modeVal.tag !== "str" ||
      (modeVal.value !== "must" && modeVal.value !== "partial"))
  ) {
    return err('prove refine: mode must be "must" or "partial"');
  }
  return ok({
    domain: domain.value,
    stateVars: stateVars.value,
    pre: pre.value,
    progA: progA.value,
    progB: progB.value,
    ...(eqVal?.tag === "bool" ? { equivalence: eqVal.value } : {}),
    ...(modeVal?.tag === "str" ? { mode: modeVal.value as WpMode } : {}),
  });
};

export const ratRecordToVal = (rec: Readonly<Record<string, Rational>>): Val =>
  vObj(Object.entries(rec).map(([k, r]) => [k, vRat(r)]));

const exprToVal = (e: WpExpr): Val =>
  vObj([
    ["const", vRat(e.const ?? RAT_ZERO)],
    ["terms", ratRecordToVal(e.terms ?? {})],
  ]);

const ineqToVal = (iq: WpIneq): Val =>
  vObj([
    ["lhs", exprToVal(iq.lhs)],
    ["op", vStr(iq.op)],
    ["rhs", exprToVal(iq.rhs)],
  ]);

export const holeObligationsToVal = (holes: readonly HoleObligation[]): Val =>
  vArr(
    holes.map((h) =>
      vObj([
        ["id", vStr(h.id)],
        ["modifies", vArr((h.modifies ?? []).map(vStr))],
        ["forwardAssumptions", vArr(h.forwardAssumptions.map(ineqToVal))],
        ["requiredPre", vArr(h.requiredPre.map(ineqToVal))],
        ["promisedPost", vArr(h.promisedPost.map(ineqToVal))],
      ])
    )
  );
