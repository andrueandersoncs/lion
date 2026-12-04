// Generated from specs/mock.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Typed holes (`func/hole`), test-only contract/model mock synthesizer (`func/mock`), and deterministic auto-advancing `VirtualClock` (`time/virtual-clock`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { logicError, takes } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";
import { show } from "@/logic/terms";
import { mockAllowed, virtualClockAdvance } from "@/modules/lib/mock-kernel";

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  (value !== null) && ((typeof value) === "object") && !(Array.isArray(value));

const specProp = (rec: unknown, key: string): unknown =>
  isPlainRecord(rec) ? rec[key] : undefined;

const drainTimers = (timers: Array<{ readonly at: number; readonly label: string; readonly value: unknown }>, nowMs: number): Array<{ readonly at: number; readonly label: string; readonly value: unknown }> => {
  const fired = [] as Array<{ readonly at: number; readonly label: string; readonly value: unknown }>;
  const remaining = [] as Array<{ readonly at: number; readonly label: string; readonly value: unknown }>;
  for (const item of timers) {
    item.at <= nowMs ? fired.push(item) : remaining.push(item);
  }
  timers.length = 0;
  for (const item of remaining) {
    timers.push(item);
  }
  return fired;
};

/** Fails cleanly at runtime when an unfilled typed, pending-change, or merge-conflict hole is reached. */
export const runHole = (name: unknown, expected?: unknown, meta?: unknown) => {
  const label = (typeof name) === "string" ? name : show(name);
  const expPart = expected === undefined ? "" : ` (expected ${show(expected)})`;
  const metaPart = meta === undefined ? "" : ` ${show(meta)}`;
  return logicError(`Unfilled hole "${label}"${expPart}${metaPart}.`);
};

/** Synthesizes a test-only in-memory mock from an abstract model and method contracts (`requires`, `update`, `returns`, `ensures`). Refuses instantiation outside `testMode: true`. */
export const createContractMock = (spec: unknown) => {
  if (!(isPlainRecord(spec))) {
    return logicError("func/mock expects a specification record with testMode, model, and methods.");
  }
  if (!(mockAllowed((spec.testMode === true)))) {
    return logicError("func/mock may only be instantiated in test mode (set testMode: true).");
  }
  let state = ("model" in spec ? spec.model : {  }) as unknown;
  const methods = isPlainRecord(spec.methods) ? spec.methods : ({  } as Record<string, unknown>);
  const out = {  } as Record<string, unknown>;
  out["_state"] = takes(0, (() => Effect.sync((() => state))));
  for (const entry of Object.entries(methods)) {
    {
      const mName = entry[0];
      const mSpec = entry[1];
      out[mName] = (...args: unknown[]) => Effect.gen(function* () {
  const prev = state;
  const reqFn = specProp(mSpec, "requires");
  if (reqFn !== undefined) {
    if (!((yield* call(reqFn, prev, args)))) {
      return yield* logicError(`Mock method "${mName}" requires contract failed.`);
    }
  }
  const updFn = specProp(mSpec, "update");
  if (updFn !== undefined) {
    state = yield* call(updFn, prev, args);
  }
  const retFn = specProp(mSpec, "returns");
  const res = retFn !== undefined ? (yield* call(retFn, state, args)) : state;
  const ensFn = specProp(mSpec, "ensures");
  if (ensFn !== undefined) {
    if (!((yield* call(ensFn, prev, state, res, args)))) {
      return yield* logicError(`Mock method "${mName}" ensures contract failed.`);
    }
  }
  return res;
});
    }
  }
  return Effect.succeed(out);
};

/** Creates a deterministic VirtualClock starting at startMs (default 0) that auto-advances to the nearest scheduled deadline. */
export const createVirtualClock = (startMs?: unknown) => {
  let nowMs = startMs === undefined ? 0 : Number(startMs);
  if (!(Number.isFinite(nowMs))) {
    return logicError("time/virtual-clock expects a finite starting millisecond timestamp.");
  }
  const timers = [] as Array<{ readonly at: number; readonly label: string; readonly value: unknown }>;
  return Effect.succeed({ "now": takes(0, (() => Effect.sync((() => nowMs)))), "pending": takes(0, (() => Effect.sync((() => timers.map(((t) => ({ "at": t.at, "label": t.label, "value": t.value }))))))), "schedule": takes([1, 3], ((delayMs: unknown, label?: unknown, value?: unknown) => {
  const d = Number(delayMs);
  if (!(Number.isFinite(d)) || (d < 0)) {
    return logicError("VirtualClock schedule expects a non-negative delay in ms.");
  }
  const at = nowMs + d;
  const lbl = (typeof label) === "string" ? label : "timer";
  timers.push({ at, "label": lbl, "value": value === undefined ? null : value });
  return Effect.succeed({ at, "label": lbl });
})), "advanceTo": takes(1, ((target: unknown) => {
  const tNum = Number(target);
  if (!(Number.isFinite(tNum))) {
    return logicError("VirtualClock advanceTo expects a finite timestamp.");
  }
  nowMs = virtualClockAdvance(nowMs, tNum);
  const fired = drainTimers(timers, nowMs);
  return Effect.succeed({ "now": nowMs, fired });
})), "advanceNext": takes(0, (() => {
  const firstTimer = timers[0];
  if (firstTimer === undefined) {
    return Effect.succeed({ "now": nowMs, "fired": [] });
  }
  let nearest = firstTimer.at;
  for (const item of timers) {
    if (item.at < nearest) {
      nearest = item.at;
    }
  }
  nowMs = virtualClockAdvance(nowMs, nearest);
  const fired = drainTimers(timers, nowMs);
  return Effect.succeed({ "now": nowMs, fired });
})) });
};
