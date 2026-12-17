/**
 * Fibered capability interfaces, 5-way outcomes with uncatchable steering
 * signals, cooperative fuel metering, and one-shot linear algebraic effect
 * handlers corresponding to `Fiber.lean` and `Effect.lean`.
 */

/* ── 1. Five-Way Outcome Algebra ───────────────────────────────────────── */

export type Outcome<V, E = string> =
  | { readonly tag: "ok"; readonly value: V }
  | { readonly tag: "err"; readonly error: E }
  | { readonly tag: "wait"; readonly reason: string }
  | { readonly tag: "outOfFuel" }
  | { readonly tag: "blocked"; readonly capability: string };

export const ok = <V, E = string>(value: V): Outcome<V, E> => ({
  tag: "ok",
  value,
});
export const err = <V = never, E = string>(error: E): Outcome<V, E> => ({
  tag: "err",
  error,
});
export const wait = <V = never, E = string>(reason: string): Outcome<V, E> => ({
  tag: "wait",
  reason,
});
export const outOfFuel = <V = never, E = string>(): Outcome<V, E> => ({
  tag: "outOfFuel",
});
export const blocked = <V = never, E = string>(
  capability: string
): Outcome<V, E> => ({
  tag: "blocked",
  capability,
});

/** Steering signals (`wait`, `outOfFuel`, `blocked`) are strictly uncatchable by `catch`. */
export const isSteering = <V, E>(o: Outcome<V, E>): boolean =>
  o.tag === "wait" || o.tag === "outOfFuel" || o.tag === "blocked";

export const bindOutcome = <A, B, E>(
  o: Outcome<A, E>,
  k: (a: A) => Outcome<B, E>
): Outcome<B, E> => (o.tag === "ok" ? k(o.value) : o);

/** Structured `catch`: handles `.err` ONLY, never swallowing steering outcomes. */
export const catchOutcome = <V, E>(
  o: Outcome<V, E>,
  handler: (e: E) => Outcome<V, E>
): Outcome<V, E> => (o.tag === "err" ? handler(o.error) : o);

/* ── 2. Fibered Capability Interfaces & Attenuation (`Fiber.lean`) ─────── */

export type Capability =
  | "pure"
  | "read-db"
  | "write-db"
  | "state"
  | "eval"
  | "prove"
  | "clock";

export interface CapInterface {
  readonly allowed: ReadonlySet<Capability>;
  readonly name: string;
}

export const HOST_INTERFACE: CapInterface = Object.freeze({
  name: "host",
  allowed: new Set<Capability>([
    "pure",
    "read-db",
    "write-db",
    "state",
    "eval",
    "prove",
    "clock",
  ]),
});

/** Pure rule/proof/replay interface strictly excluding dynamic `eval`, mutation, and `prove`. */
export const RULE_SAFE_INTERFACE: CapInterface = Object.freeze({
  name: "rule-safe",
  allowed: new Set<Capability>(["pure", "read-db"]),
});

/** Pure declarative Datalog rule filter/compute interface: strictly pure computation only. */
export const PURE_RULE_INTERFACE: CapInterface = Object.freeze({
  name: "pure-rule",
  allowed: new Set<Capability>(["pure"]),
});

export const attenuate = (
  parent: CapInterface,
  permit: ReadonlySet<Capability>,
  name?: string
): CapInterface => {
  const next = new Set<Capability>();
  for (const cap of parent.allowed) {
    if (permit.has(cap)) {
      next.add(cap);
    }
  }
  return { name: name ?? `${parent.name}|restricted`, allowed: next };
};

export const requireCap = (
  iface: CapInterface,
  cap: Capability
): Outcome<true, string> => (iface.allowed.has(cap) ? ok(true) : blocked(cap));

/* ── 3. Cooperative Fuel Meter ─────────────────────────────────────────── */

export interface FuelMeter {
  remaining: number;
}

export const createFuel = (limit: number): FuelMeter => ({
  remaining: Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 0,
});

export const tickFuel = (meter: FuelMeter): Outcome<true, string> => {
  if (meter.remaining <= 0) {
    return outOfFuel();
  }
  meter.remaining -= 1;
  return ok(true);
};

/* ── 4. One-Shot Linear Algebraic Effect Trees & Handlers ──────────────── */

export type Comp<Op, Reply, V, E = string> =
  | { readonly tag: "done"; readonly outcome: Outcome<V, E> }
  | {
      readonly tag: "perform";
      readonly op: Op;
      readonly k: (reply: Reply) => Comp<Op, Reply, V, E>;
    };

export const compPure = <Op, Reply, V, E = string>(
  v: V
): Comp<Op, Reply, V, E> => ({
  tag: "done",
  outcome: ok(v),
});

export const compDone = <Op, Reply, V, E = string>(
  outcome: Outcome<V, E>
): Comp<Op, Reply, V, E> => ({ tag: "done", outcome });

export const compPerform = <Op, Reply, E = string>(
  op: Op
): Comp<Op, Reply, Reply, E> => ({
  tag: "perform",
  op,
  k: (r) => compPure(r),
});

export const compBind = <Op, Reply, A, B, E = string>(
  m: Comp<Op, Reply, A, E>,
  f: (a: A) => Comp<Op, Reply, B, E>
): Comp<Op, Reply, B, E> => {
  if (m.tag === "done") {
    return m.outcome.tag === "ok"
      ? f(m.outcome.value)
      : { tag: "done", outcome: m.outcome };
  }
  return { tag: "perform", op: m.op, k: (r) => compBind(m.k(r), f) };
};

export const compCatch = <Op, Reply, V, E = string>(
  m: Comp<Op, Reply, V, E>,
  h: (e: E) => Comp<Op, Reply, V, E>
): Comp<Op, Reply, V, E> => {
  if (m.tag === "done") {
    return m.outcome.tag === "err" ? h(m.outcome.error) : m;
  }
  return { tag: "perform", op: m.op, k: (r) => compCatch(m.k(r), h) };
};

export type LinearStep<S, Reply, V, E = string> =
  | { readonly tag: "resume"; readonly reply: Reply; readonly state: S }
  | {
      readonly tag: "abort";
      readonly outcome: Outcome<V, E>;
      readonly state: S;
    };

export interface LinearHandler<Op, Reply, S, V, E = string> {
  readonly onOp: (op: Op, state: S) => LinearStep<S, Reply, V, E>;
  readonly onReturn?: (
    v: V,
    state: S
  ) => { readonly outcome: Outcome<V, E>; readonly state: S };
}

/**
 * Runs a computation under a one-shot linear handler with cooperative fuel.
 * Guarantees at-most-once resumption per effect step and preserves steering signals.
 */
export const runLinear = <Op, Reply, S, V, E = string>(
  comp: Comp<Op, Reply, V, E>,
  handler: LinearHandler<Op, Reply, S, V, E>,
  initState: S,
  fuel: FuelMeter = createFuel(100_000)
): {
  readonly outcome: Outcome<V, E>;
  readonly state: S;
  readonly steps: number;
} => {
  let cur = comp;
  let state = initState;
  let steps = 0;

  while (cur.tag === "perform") {
    if (tickFuel(fuel).tag === "outOfFuel") {
      return { outcome: outOfFuel(), state, steps };
    }
    steps += 1;
    const step = handler.onOp(cur.op, state);
    state = step.state;
    if (step.tag === "abort") {
      return { outcome: step.outcome, state, steps };
    }
    // Enforce one-shot linearity structurally: advance continuation exactly once.
    const nextK = cur.k;
    cur = nextK(step.reply);
  }

  if (cur.outcome.tag === "ok" && handler.onReturn) {
    const fin = handler.onReturn(cur.outcome.value, state);
    return { outcome: fin.outcome, state: fin.state, steps };
  }
  return { outcome: cur.outcome, state, steps };
};

/**
 * Creates a strictly one-shot resumption wrapper for user-level `handle` forms:
 * calling `resume` more than once returns a linear-violation error instead of
 * duplicating continuations.
 */
export const makeOneShotResume = <A, B>(
  k: (a: A) => Outcome<B, string>
): ((a: A) => Outcome<B, string>) => {
  let consumed = false;
  return (a: A): Outcome<B, string> => {
    if (consumed) {
      return err(
        "Linearity violation: one-shot continuation resumed more than once"
      );
    }
    consumed = true;
    return k(a);
  };
};

/* ── 5. Derived Thunk (`delay`/`force` with Cycle Detection & Error Non-Memo) ─ */

export type ThunkState<V, E = string> =
  | { readonly tag: "unforced"; readonly compute: () => Outcome<V, E> }
  | { readonly tag: "forcing" }
  | { readonly tag: "forced"; readonly value: V };

export interface Thunk<V, E = string> {
  state: ThunkState<V, E>;
}

export const makeThunk = <V, E = string>(
  compute: () => Outcome<V, E>
): Thunk<V, E> => ({
  state: { tag: "unforced", compute },
});

/**
 * Forces a memoized thunk:
 * - Memoizes `.ok` results (evaluated at most once).
 * - Detects re-entrant cycles (`.forcing` -> `err("Thunk cycle detected")`).
 * - Never memoizes errors or steering outcomes (reverts to `.unforced`).
 */
export const forceThunk = <V>(thunk: Thunk<V, string>): Outcome<V, string> => {
  switch (thunk.state.tag) {
    case "forced":
      return ok(thunk.state.value);
    case "forcing":
      return err("Thunk cycle detected");
    case "unforced": {
      const compute = thunk.state.compute;
      thunk.state = { tag: "forcing" };
      let res: Outcome<V, string>;
      try {
        res = compute();
      } catch (e) {
        thunk.state = { tag: "unforced", compute };
        return err(e instanceof Error ? e.message : String(e));
      }
      if (res.tag === "ok") {
        thunk.state = { tag: "forced", value: res.value };
      } else {
        thunk.state = { tag: "unforced", compute };
      }
      return res;
    }
    default: {
      const _exhaustive: never = thunk.state;
      return _exhaustive;
    }
  }
};
