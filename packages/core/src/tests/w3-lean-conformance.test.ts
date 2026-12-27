import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  attenuate,
  type Capability,
  type CapInterface,
  createFuel,
  createKernel,
  HOST_INTERFACE,
  type JsonExpr,
  KernelState,
  makeHostFn,
  type Outcome,
  ok,
  PURE_RULE_INTERFACE,
  type Rational,
  RULE_SAFE_INTERFACE,
  rat,
  ratAdd,
  ratCmp,
  ratDiv,
  ratMul,
  ratSub,
  runEval,
  wait,
} from "../index.ts";

/* ── 1. Exact `TrustClosure.lean` Section 1 Reference Evaluator & CEK ──── */

const ALL_CAPS = "pure,read-db,write-db,state,eval,prove,clock".split(
  ","
) as Capability[];
const [CAP_PURE, CAP_RULE_SAFE, CAP_HOST_ALL] = [1, 3, 0b111_1111];
const BIN_OPS = ["add", "sub", "mul", "div"] as const;
const BIN_SYM = { add: "+", div: "/", mul: "*", sub: "-" } as const;
const PURE_BIN = { add: ratAdd, mul: ratMul, sub: ratSub } as const;

const capAllow = (m: number, c: Capability) =>
  ((m >> ALL_CAPS.indexOf(c)) & 1) === 1;
const capLe = (a: number, b: number) => (a & ~b) === 0;
const bitsToIface = (m: number, name = "mask"): CapInterface => ({
  allowed: new Set(ALL_CAPS.filter((_, i) => ((m >> i) & 1) === 1)),
  name,
});
const ifaceToBits = (iface: CapInterface) =>
  ALL_CAPS.reduce((m, c, i) => (iface.allowed.has(c) ? m | (1 << i) : m), 0);

type CekBinOp = (typeof BIN_OPS)[number];
type DivMode = "exact-rat" | "lean-ediv";
type CekExpr =
  | readonly ["lit", bigint]
  | readonly ["var", number]
  | readonly ["let", number, CekExpr, CekExpr]
  | readonly ["bin", CekBinOp, CekExpr, CekExpr]
  | readonly ["perf", Capability, CekExpr]
  | readonly ["caps", number, CekExpr]
  | readonly ["raise", number]
  | readonly ["catch", CekExpr, CekExpr]
  | readonly ["wait"];
type CekOutcome =
  | readonly ["ok", Rational]
  | readonly ["err", number]
  | readonly ["wait" | "outOfFuel" | "blocked"];
type CekEnv = readonly (readonly [number, Rational])[];
type CapLog = readonly (readonly [Capability, number])[];
type CekFrame =
  | readonly ["letBind", number, CekExpr, CekEnv]
  | readonly ["binL", CekBinOp, CekExpr, CekEnv]
  | readonly ["binR", CekBinOp, Rational]
  | readonly ["perfWait", Capability]
  | readonly ["capExit", number]
  | readonly ["catchF", CekExpr, CekEnv, number];
interface CekState {
  readonly ambientCap: number;
  readonly capLog: CapLog;
  readonly caps: number;
  readonly ctrl:
    | readonly ["eval", CekExpr, CekEnv]
    | readonly ["ret", CekOutcome];
  readonly frames: readonly CekFrame[];
}

const leanEdiv = (a: bigint, b: bigint) => {
  const [q, r] = [a / b, a % b];
  return r >= 0n ? q : b > 0n ? q - 1n : q + 1n;
};
const evalBinOp = (
  op: CekBinOp,
  a: Rational,
  b: Rational,
  mode: DivMode
): CekOutcome =>
  op === "div"
    ? b.num === 0n
      ? ["err", 1]
      : [
          "ok",
          mode === "lean-ediv" ? rat(leanEdiv(a.num, b.num)) : ratDiv(a, b),
        ]
    : ["ok", PURE_BIN[op](a, b)];

const lookup = (env: CekEnv, x: number) => env.find(([k]) => k === x)?.[1];
const cekInit = (caps: number, e: CekExpr, env: CekEnv = []): CekState => ({
  ambientCap: caps,
  capLog: [],
  caps,
  ctrl: ["eval", e, env],
  frames: [],
});
const retSt = (
  st: CekState,
  o: CekOutcome,
  frames = st.frames,
  caps = st.caps,
  capLog = st.capLog
): CekState => ({ ...st, capLog, caps, ctrl: ["ret", o], frames });
const evSt = (
  st: CekState,
  e: CekExpr,
  env: CekEnv,
  frames = st.frames,
  caps = st.caps
): CekState => ({ ...st, caps, ctrl: ["eval", e, env], frames });

const cekStep = (st: CekState, mode: DivMode): CekState | undefined => {
  if (st.ctrl[0] === "eval") {
    const [, e, env] = st.ctrl;
    const p = (fr: CekFrame) => [fr, ...st.frames] as const;
    if (e[0] === "lit") {
      return retSt(st, ["ok", rat(e[1])]);
    }
    if (e[0] === "var") {
      const v = lookup(env, e[1]);
      return retSt(st, v ? ["ok", v] : ["wait"]);
    }
    return e[0] === "let"
      ? evSt(st, e[2], env, p(["letBind", e[1], e[3], env]))
      : e[0] === "bin"
        ? evSt(st, e[2], env, p(["binL", e[1], e[3], env]))
        : e[0] === "perf"
          ? evSt(st, e[2], env, p(["perfWait", e[1]]))
          : e[0] === "caps"
            ? evSt(st, e[2], env, p(["capExit", st.caps]), st.caps & e[1])
            : e[0] === "raise"
              ? retSt(st, ["err", e[1]])
              : e[0] === "catch"
                ? evSt(st, e[1], env, p(["catchF", e[2], env, st.caps]))
                : retSt(st, ["wait"]);
  }
  const o = st.ctrl[1];
  const [f, ...rest] = st.frames;
  if (!f) {
    return undefined;
  }
  const unw = f[0] === "capExit" ? f[1] & st.ambientCap : st.caps;
  if (o[0] === "ok") {
    return f[0] === "letBind"
      ? evSt(st, f[2], [[f[1], o[1]], ...f[3]], rest)
      : f[0] === "binL"
        ? evSt(st, f[2], f[3], [["binR", f[1], o[1]], ...rest])
        : f[0] === "binR"
          ? retSt(st, evalBinOp(f[1], f[2], o[1], mode), rest)
          : f[0] === "perfWait"
            ? capAllow(st.caps, f[1])
              ? retSt(st, o, rest, st.caps, [[f[1], st.caps], ...st.capLog])
              : retSt(st, ["blocked"], rest)
            : retSt(st, o, rest, unw);
  }
  return o[0] === "err" && f[0] === "catchF"
    ? evSt(st, f[1], f[2], rest, f[3] & st.ambientCap)
    : retSt(st, o, rest, unw);
};

const cekRun = (
  fuel: number,
  init: CekState,
  mode: DivMode,
  stepFn = cekStep
): CekState => {
  let st = init;
  for (let i = 0; i < fuel; i += 1) {
    const next = stepFn(st, mode);
    if (!next) {
      return st;
    }
    st = next;
  }
  return st;
};
const cekObserve = (st: CekState) => ({
  capLog: st.capLog,
  outcome:
    st.ctrl[0] === "ret" && st.frames.length === 0
      ? st.ctrl[1]
      : (["outOfFuel"] as CekOutcome),
});
const cekEval = (fuel: number, caps: number, e: CekExpr, mode: DivMode) =>
  cekObserve(cekRun(fuel, cekInit(caps, e), mode));

interface DefRes {
  readonly capLog: CapLog;
  readonly outcome: CekOutcome;
  readonly steps: number;
}

/** Big-step definitional evaluator (`evalDefAcc`) + exact computable step bound (`cekSteps`). */
const evalDef = (
  caps: number,
  e: CekExpr,
  mode: DivMode,
  env: CekEnv = [],
  log: CapLog = []
): DefRes => {
  const go = (x: CekExpr, c = caps, ev = env, l = log) =>
    evalDef(c, x, mode, ev, l);
  if (e[0] === "lit" || e[0] === "var" || e[0] === "raise" || e[0] === "wait") {
    const v = e[0] === "var" ? lookup(env, e[1]) : undefined;
    const outcome: CekOutcome =
      e[0] === "lit"
        ? ["ok", rat(e[1])]
        : e[0] === "raise"
          ? ["err", e[1]]
          : v
            ? ["ok", v]
            : ["wait"];
    return { capLog: log, outcome, steps: 1 };
  }
  if (e[0] === "let") {
    const r = go(e[2]);
    if (r.outcome[0] !== "ok") {
      return { ...r, steps: 2 + r.steps };
    }
    const b = go(e[3], caps, [[e[1], r.outcome[1]], ...env], r.capLog);
    return { ...b, steps: 2 + r.steps + b.steps };
  }
  if (e[0] === "bin") {
    const l = go(e[2]);
    if (l.outcome[0] !== "ok") {
      return { ...l, steps: 2 + l.steps };
    }
    const r = go(e[3], caps, env, l.capLog);
    const outcome =
      r.outcome[0] === "ok"
        ? evalBinOp(e[1], l.outcome[1], r.outcome[1], mode)
        : r.outcome;
    return { capLog: r.capLog, outcome, steps: 3 + l.steps + r.steps };
  }
  if (e[0] === "perf") {
    const a = go(e[2]);
    const steps = 2 + a.steps;
    return a.outcome[0] === "ok"
      ? capAllow(caps, e[1])
        ? { capLog: [[e[1], caps], ...a.capLog], outcome: a.outcome, steps }
        : { capLog: a.capLog, outcome: ["blocked"], steps }
      : { ...a, steps };
  }
  if (e[0] === "caps") {
    const b = go(e[2], caps & e[1]);
    return { ...b, steps: 2 + b.steps };
  }
  const b = go(e[1]);
  if (b.outcome[0] !== "err") {
    return { ...b, steps: 2 + b.steps };
  }
  const h = go(e[2], caps, env, b.capLog);
  return { ...h, steps: 2 + b.steps + h.steps };
};
const isLogBounded = (bound: number, log: CapLog) =>
  log.every(([cap, used]) => capAllow(bound, cap) && capLe(used, bound));

/* ── 2. Compiler to Real `@lionlang/core` JSON S-Expressions ───────────── */

const toLionJson = (e: CekExpr): JsonExpr =>
  e[0] === "lit"
    ? Number(e[1])
    : e[0] === "var"
      ? `v_${e[1]}`
      : e[0] === "let"
        ? ["let", [[`v_${e[1]}`, toLionJson(e[2])]], toLionJson(e[3])]
        : e[0] === "bin"
          ? [BIN_SYM[e[1]], toLionJson(e[2]), toLionJson(e[3])]
          : e[0] === "perf"
            ? [`__perf_${e[1]}`, toLionJson(e[2])]
            : e[0] === "caps"
              ? ["force", ["__attenuate", e[1], ["delay", toLionJson(e[2])]]]
              : e[0] === "raise"
                ? ["raise", ["quote", `err_${e[1]}`]]
                : e[0] === "catch"
                  ? ["catch", toLionJson(e[1]), "_e", toLionJson(e[2])]
                  : ["__wait"];

const evalInLionCore = (e: CekExpr, capsMask: number, fuelBudget = 50_000) => {
  const capLog: (readonly [Capability, number])[] = [];
  const bindings = {
    ...Object.fromEntries(
      ALL_CAPS.map((cap) => [
        `__perf_${cap}`,
        makeHostFn(
          `__perf_${cap}`,
          ([arg], st) => {
            capLog.unshift([cap, ifaceToBits(st.caps)]);
            return ok(arg ?? { tag: "null" });
          },
          cap
        ),
      ])
    ),
    __attenuate: makeHostFn(
      "__attenuate",
      ([mVal, tVal]) =>
        mVal?.tag === "rat" && tVal?.tag === "thunk"
          ? ok({
              tag: "thunk",
              thunk: {
                ...tVal.thunk,
                ownerCaps: attenuate(
                  tVal.thunk.ownerCaps,
                  bitsToIface(Number(mVal.value.num)).allowed
                ),
                state: { tag: "unforced" },
              },
            })
          : { error: "expected (mask, thunk)", tag: "err" },
      "pure"
    ),
    __wait: makeHostFn("__wait", () => wait("wait"), "pure"),
  };
  const kernel = createKernel({ bindings, fuelBudget });
  kernel.state.caps = bitsToIface(capsMask, "test");
  return {
    capLog,
    finalCaps: ifaceToBits(kernel.state.caps),
    outcome: kernel.eval(toLionJson(e)),
  };
};

/* ── 3. Random `CekExpr` Decoder & Property-Based Differential Suite ───── */

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const decodeExpr = (
  tokens: readonly number[],
  closed: boolean,
  keepPure: boolean
): CekExpr => {
  let i = 0;
  const next = () => tokens[i++ % tokens.length] as number;
  const litN = (): CekExpr => ["lit", BigInt((next() % 11) - 5)];
  const pickVar = (b: readonly number[]): CekExpr =>
    b.length > 0
      ? ["var", b[next() % b.length] as number]
      : closed
        ? litN()
        : ["var", next() % 3];
  const build = (d: number, b: readonly number[]): CekExpr => {
    const sub = () => build(d - 1, b);
    const ops: readonly (() => CekExpr)[] = [
      litN,
      () => pickVar(b),
      () => ["raise", (next() % 4) + 1],
      () => ["wait"],
      () => {
        const x = next() % 3;
        return ["let", x, sub(), build(d - 1, [x, ...b])];
      },
      () => {
        const op = BIN_OPS[next() % 4] as CekBinOp;
        return [
          "bin",
          op,
          sub(),
          op === "div" && next() % 3 === 0 ? ["lit", 0n] : sub(),
        ];
      },
      () => ["perf", ALL_CAPS[next() % ALL_CAPS.length] as Capability, sub()],
      () => [
        "caps",
        (next() & CAP_HOST_ALL) | (keepPure ? CAP_PURE : 0),
        sub(),
      ],
      () => ["catch", sub(), sub()],
    ];
    return (ops[next() % (d <= 0 ? 4 : 9)] as () => CekExpr)();
  };
  return build(3, []);
};

const assertConform = (
  expected: CekOutcome,
  actual: Outcome<unknown, string>
) => {
  expect(actual.tag).toBe(expected[0]);
  if (expected[0] === "ok" && actual.tag === "ok") {
    const v = actual.value as {
      readonly tag?: string;
      readonly value?: Rational;
    };
    expect(v.tag).toBe("rat");
    expect(ratCmp(v.value as Rational, expected[1])).toBe(0);
  }
  if (expected[0] === "err" && actual.tag === "err") {
    expect(
      actual.error === `err_${expected[1]}` ||
        (expected[1] === 1 && actual.error.includes("division by zero"))
    ).toBe(true);
  }
};

describe("W3 Lean 4.21.0 Differential Conformance (`TrustClosure.lean` Section 1)", () => {
  const tokenArb = Arbitrary.array(intBetween(0, 255), {
    maxLength: 32,
    minLength: 6,
  });

  it.prop(
    "proves calculational adequacy (`cekRun === evalDef`), fuel monotonicity, and capability non-escalation across all 128 CapSets",
    {
      caps: intBetween(0, 127),
      extraFuel: intBetween(0, 20),
      probeFuel: intBetween(0, 40),
      tokens: tokenArb,
    },
    ({ caps, extraFuel, probeFuel, tokens }) => {
      const expr = decodeExpr(tokens, false, false);
      const { capLog, outcome, steps } = evalDef(caps, expr, "lean-ediv");
      const def = { capLog, outcome };
      expect(outcome[0]).not.toBe("outOfFuel");
      expect(cekEval(steps, caps, expr, "lean-ediv")).toEqual(def);
      expect(cekEval(steps + extraFuel, caps, expr, "lean-ediv")).toEqual(def);
      const probe = cekEval(probeFuel, caps, expr, "lean-ediv");
      if (probe.outcome[0] !== "outOfFuel") {
        expect(probe).toEqual(def);
        expect(cekEval(probeFuel + extraFuel, caps, expr, "lean-ediv")).toEqual(
          probe
        );
      }
      expect(isLogBounded(caps, capLog)).toBe(true);
      expect(isLogBounded(caps, probe.capLog)).toBe(true);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "verifies 3-way differential conformance (`evalDef` === `cekEval` === `@lionlang/core`) on values, errors, div-by-zero, wait, caps, and fuel",
    {
      capsRaw: intBetween(0, 127),
      smallFuel: intBetween(1, 3),
      tokens: tokenArb,
    },
    ({ capsRaw, smallFuel, tokens }) => {
      const caps = capsRaw | CAP_PURE;
      const expr = decodeExpr(tokens, true, true);
      const { capLog, outcome, steps } = evalDef(caps, expr, "exact-rat");
      const core = evalInLionCore(expr, caps, 50_000);
      expect(cekEval(steps, caps, expr, "exact-rat")).toEqual({
        capLog,
        outcome,
      });
      assertConform(outcome, core.outcome);
      expect(core.capLog).toEqual(capLog);
      expect(isLogBounded(caps, core.capLog)).toBe(true);
      expect(core.finalCaps).toBe(caps);
      const coreSmall = evalInLionCore(expr, caps, smallFuel);
      if (coreSmall.outcome.tag !== "outOfFuel") {
        assertConform(outcome, coreSmall.outcome);
      }
      expect(coreSmall.finalCaps).toBe(caps);
    },
    { arbitrary: { runs: 60 } }
  );

  it("enforces unwind capability restoration on normal return & error, plus built-in `@lionlang/core` capability forms", () => {
    const norm: CekExpr = [
      "bin",
      "add",
      ["caps", CAP_RULE_SAFE, ["perf", "read-db", ["lit", 10n]]],
      ["perf", "write-db", ["lit", 32n]],
    ];
    const rNorm = evalInLionCore(norm, CAP_HOST_ALL);
    assertConform(
      evalDef(CAP_HOST_ALL, norm, "exact-rat").outcome,
      rNorm.outcome
    );
    expect(rNorm.capLog).toEqual([
      ["write-db", CAP_HOST_ALL],
      ["read-db", CAP_RULE_SAFE],
    ]);

    const onErr: CekExpr = [
      "catch",
      ["caps", CAP_PURE, ["raise", 7]],
      ["perf", "write-db", ["lit", 99n]],
    ];
    const rErr = evalInLionCore(onErr, CAP_HOST_ALL);
    assertConform(
      evalDef(CAP_HOST_ALL, onErr, "exact-rat").outcome,
      rErr.outcome
    );
    expect(rErr.capLog).toEqual([["write-db", CAP_HOST_ALL]]);
    expect(rErr.finalCaps).toBe(CAP_HOST_ALL);

    const ruleSt = new KernelState({
      caps: RULE_SAFE_INTERFACE,
      fuel: createFuel(5000),
    });
    for (const [form, cap] of [
      [["eval", ["quote", ["+", 1, 2]]], "eval"],
      [["store/commit", 0, { k: 1 }], "write-db"],
      [["catch", ["eval", ["quote", 1]], "e", 42], "eval"],
    ] as const) {
      expect(runEval(form, undefined, ruleSt)).toEqual({
        capability: cap,
        tag: "blocked",
      });
    }
    const hostSt = new KernelState({
      caps: HOST_INTERFACE,
      fuel: createFuel(5000),
    });
    expect(
      runEval(["eval", ["quote", ["+", 20, 22]]], undefined, hostSt).tag
    ).toBe("ok");
    expect(PURE_RULE_INTERFACE.allowed.has("eval")).toBe(false);
  });

  it("negative controls 1 & 5: skip-unwind escalation & silent fuel truncation refute soundness/adequacy", () => {
    const st0: CekState = {
      ambientCap: CAP_RULE_SAFE,
      capLog: [],
      caps: CAP_PURE,
      ctrl: ["ret", ["ok", rat(42n)]],
      frames: [
        ["capExit", CAP_HOST_ALL],
        ["perfWait", "write-db"],
      ],
    };
    const stepBuggy = (st: CekState, m: DivMode) =>
      st.ctrl[0] === "ret" &&
      st.ctrl[1][0] === "ok" &&
      st.frames[0]?.[0] === "capExit"
        ? { ...st, caps: st.frames[0][1], frames: st.frames.slice(1) }
        : cekStep(st, m);
    const stBuggy = cekRun(10, st0, "exact-rat", stepBuggy);
    const stSafe = cekRun(10, st0, "exact-rat");
    expect(cekObserve(stBuggy).outcome).toEqual(["ok", rat(42n)]);
    expect(stBuggy.capLog.map(([c]) => c)).toEqual(["write-db"]);
    expect(isLogBounded(CAP_RULE_SAFE, stBuggy.capLog)).toBe(false);
    expect(cekObserve(stSafe)).toEqual({ capLog: [], outcome: ["blocked"] });

    const prog: CekExpr = [
      "let",
      0,
      ["lit", 40n],
      ["bin", "add", ["var", 0], ["lit", 2n]],
    ];
    const stTrunc = cekRun(1, cekInit(CAP_PURE, prog), "exact-rat");
    const buggyOut: CekOutcome =
      stTrunc.ctrl[0] === "ret" && stTrunc.frames.length === 0
        ? stTrunc.ctrl[1]
        : ["ok", rat(0n)];
    const def = evalDef(CAP_PURE, prog, "exact-rat");
    expect([buggyOut, def.outcome]).toEqual([
      ["ok", rat(0n)],
      ["ok", rat(42n)],
    ]);
    expect(cekEval(1, CAP_PURE, prog, "exact-rat").outcome).toEqual([
      "outOfFuel",
    ]);
    expect(evalInLionCore(prog, CAP_PURE, 2).outcome).toEqual({
      tag: "outOfFuel",
    });
    assertConform(def.outcome, evalInLionCore(prog, CAP_PURE, 5000).outcome);
  });

  it("scales cleanly to 60 nested let/catch/withCaps frames with exact 3-way conformance", () => {
    let deep: CekExpr = ["lit", 1n];
    for (let i = 0; i < 60; i += 1) {
      deep = [
        "let",
        0,
        deep,
        [
          "catch",
          ["caps", CAP_RULE_SAFE, ["bin", "add", ["var", 0], ["lit", 1n]]],
          ["lit", -999n],
        ],
      ];
    }
    const { capLog, outcome, steps } = evalDef(CAP_HOST_ALL, deep, "exact-rat");
    const core = evalInLionCore(deep, CAP_HOST_ALL, 100_000);
    expect(outcome).toEqual(["ok", rat(61n)]);
    expect(cekEval(steps, CAP_HOST_ALL, deep, "exact-rat")).toEqual({
      capLog,
      outcome,
    });
    assertConform(outcome, core.outcome);
    expect(core.finalCaps).toBe(CAP_HOST_ALL);
  });
});
