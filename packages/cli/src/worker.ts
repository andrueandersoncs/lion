/**
 * Browser Web Worker entrypoint for Lion (`dist/worker.js`, printed by `lion worker`).
 * Holds a single `@lionlang/core` `DatalogEngine`, loads saved snapshots (`load`),
 * and evaluates canonical 5-in-1 JSON S-expression programs (`run`) with zero runtime
 * dependencies outside `@lionlang/core` and `@lionlang/ui/worker-rpc`.
 */

import {
  createKernel,
  DatalogEngine,
  decodeWire,
  encodeWire,
  isDataVal,
  isPlainObject,
  type JsonExpr,
  KernelState,
  loadDatabase,
  type Outcome,
  type RuntimeVal,
  runEval,
} from "@lionlang/core";
import {
  classifyWorkerRpcKind,
  describeWorkerError,
  formatLionJson,
} from "@lionlang/ui/worker-rpc";

/** What a page asks: to load a saved database, or to run a program on it. */
export type Request =
  | { readonly id: number; readonly type: "load"; readonly snapshot: unknown }
  | { readonly id: number; readonly type: "run"; readonly program: unknown };

/** The answer to one request: its value as JSON, or why it failed. */
export type Response =
  | {
      readonly id: number;
      readonly ok: true;
      readonly json: string;
      readonly ms: number;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
      readonly ms?: number;
    };

/** The worker's global scope, as much of it as this file uses. */
declare const self: {
  addEventListener(
    type: "message",
    listener: (event: { readonly data: Request }) => void
  ): void;
  postMessage(message: Response): void;
};

let database = new DatalogEngine();

const liftExpr = (raw: unknown): JsonExpr => {
  if (
    raw === null ||
    typeof raw === "boolean" ||
    typeof raw === "number" ||
    typeof raw === "string"
  ) {
    return raw;
  }
  if (typeof raw === "bigint") {
    return ["rat", raw.toString()];
  }
  if (Array.isArray(raw)) {
    if (raw[0] === "quote" && raw.length === 2) {
      return ["quote", encodeWire(decodeWire(raw[1])) as JsonExpr];
    }
    return raw.map(liftExpr);
  }
  if (isPlainObject(raw)) {
    const keys = Object.keys(raw);
    if (keys.length === 1 && "$rat" in raw && typeof raw.$rat === "string") {
      return ["rat", raw.$rat];
    }
    if (keys.length === 1 && "$hole" in raw && typeof raw.$hole === "string") {
      return ["hole", raw.$hole];
    }
    if (
      (keys.length === 1 && ("$unknown" in raw || "$bel" in raw)) ||
      (keys.length === 2 && "$adt" in raw && Array.isArray(raw.args))
    ) {
      return ["quote", encodeWire(decodeWire(raw)) as JsonExpr];
    }
    if (keys.length === 1 && "$escaped" in raw && isPlainObject(raw.$escaped)) {
      const inner: Record<string, JsonExpr> = {};
      for (const [k, v] of Object.entries(raw.$escaped)) {
        if (v !== undefined) {
          inner[k] = liftExpr(v);
        }
      }
      return inner;
    }
    const out: Record<string, JsonExpr> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined) {
        out[k] = liftExpr(v);
      }
    }
    return out;
  }
  throw new TypeError(`Unsupported Lion expression value: ${typeof raw}`);
};

const encodeResult = (v: RuntimeVal): unknown => {
  if (isDataVal(v)) {
    return encodeWire(v);
  }
  if ("name" in v && typeof v.name === "string") {
    return { $runtime: v.tag, name: v.name };
  }
  return { $runtime: v.tag };
};

const describeOutcome = (
  outcome: Exclude<Outcome<unknown, string>, { readonly tag: "ok" }>
): string => {
  switch (outcome.tag) {
    case "err":
      return outcome.error;
    case "outOfFuel":
      return "Evaluation step/fuel budget exhausted.";
    case "blocked":
      return `Capability "${outcome.capability}" is blocked.`;
    case "wait":
      return `Evaluation deferred (${outcome.reason}).`;
    default: {
      const _exhaustive: never = outcome;
      return String(_exhaustive);
    }
  }
};

const handle = (request: Request): Response => {
  const started = performance.now();
  const kind = classifyWorkerRpcKind(request.type, false);
  try {
    if (request.type === "load") {
      const loaded = loadDatabase(liftExpr(request.snapshot));
      const ms = performance.now() - started;
      if (loaded.tag !== "ok") {
        return {
          error: describeOutcome(loaded),
          id: request.id,
          ms,
          ok: false,
        };
      }
      database = loaded.value;
      return { id: request.id, json: "null", ms, ok: true };
    }
    if (kind === "run") {
      const kernel = createKernel();
      const state = new KernelState({ db: database, fuel: kernel.state.fuel });
      const outcome = runEval(liftExpr(request.program), kernel.env, state);
      const ms = performance.now() - started;
      if (outcome.tag !== "ok") {
        return {
          error: describeOutcome(outcome),
          id: request.id,
          ms,
          ok: false,
        };
      }
      return {
        id: request.id,
        json: formatLionJson(encodeResult(outcome.value)),
        ms,
        ok: true,
      };
    }
    return {
      error: `Unsupported worker request kind: ${kind}`,
      id: request.id,
      ms: performance.now() - started,
      ok: false,
    };
  } catch (error) {
    return {
      error: describeWorkerError(error),
      id: request.id,
      ms: performance.now() - started,
      ok: false,
    };
  }
};

self.addEventListener("message", (event) => {
  self.postMessage(handle(event.data));
});
