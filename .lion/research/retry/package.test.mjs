// Exercise the actual installed askDatabase at its batch interface. Open
// requests here are under test control, not an oracle for the Effect host.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import ts from "typescript";
import { replacement } from "./package.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const width = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 }));
const current = replacement();
const prior = readFileSync("packages/core/src/logic/database.ts", "utf8");
const retrySignal = Object.freeze({ kind: "undirected" });
function compile(source) {
  const start = source.indexOf("const solve = <");
  const end = source.indexOf(
    "/** The schema checks a goal says its answers fail",
    start
  );
  invariant.ok(start > 0 && end > start);
  const body = source.slice(start, end).replaceAll("export const ", "const ");
  const { outputText, diagnostics } = ts.transpileModule(body, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });
  invariant.deepEqual(diagnostics, []);
  const services = {
    Effect,
    UNDIRECTED: retrySignal,
    isHomeQuestion: () => false,
    isForm: () => false,
    questionPlans: (body) => [{ body }],
    answering: (db, _base, bodies) => ({ model: db, bodies }),
    reading: (db, k) => k(db.base),
    compiling: Effect.sync,
    each: (model, body, sink) => body(model, sink),
  };
  return compileFunction(
    `${outputText}\nreturn askDatabase;`,
    Object.keys(services)
  )(...Object.values(services));
}
const old = compile(prior);
const candidate = compile(current);
const altered = current.replace(
  "answers.length > 0 || state.any",
  "answers.length > 0"
);
invariant.notEqual(altered, current);
const forget = compile(altered);
const db = { base: {} };

// Ordinary arrays for realizable batches. The last two cases provide a
// synthetic length-only interface to stress loss of precision and overflow.
// No claim that a JS array can actually have these larger lengths.
function chunks(ask, sizes, wide) {
  const reads = [];
  const result = Effect.runSync(
    ask(db, (_, sink) =>
      Effect.forEach(
        sizes,
        (size, index) => {
          const batch = wide ? { length: size } : new Array(size);
          const tracked = new Proxy(batch, {
            get(target, k) {
              if (k === "length") {
                reads.push(index);
              }
              return Reflect.get(target, k);
            },
          });
          return sink(tracked);
        },
        { discard: true }
      )
    )
  );
  return { result, reads };
}
it.prop(
  "truth requires just the presence of a row but all batch lengths remain observed",
  { size: width, hits: Schema.Boolean, gaps: width },
  ({ size, hits, gaps }) => {
    for (const n of [size, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE]) {
      const sizes = [0, hits ? n : 0, hits ? n : 0, ...new Array(gaps).fill(0)];
      const expected = { result: hits, reads: sizes.map((_, i) => i) };
      expect(chunks(old, sizes, n !== size)).toEqual(expected);
      expect(chunks(candidate, sizes, n !== size)).toEqual(expected);
    }
    expect(chunks(forget, [size, 0], false).result).toBe(false);
    expect(chunks(candidate, [size, 0], false).result).toBe(true);
  },
  options
);

function nested(ask, outer, inner, fail, width) {
  const events = [];
  const run = ask(db, (model, batch) =>
    Effect.gen(function* () {
      const initial = model === db;
      events.push(initial ? "enter" : "restart");
      yield* batch(new Array(initial && fail ? width : outer ? width : 0));
      const answer = yield* ask(db, (_, inside) =>
        inside(new Array(inner ? width : 0))
      );
      events.push(answer);
      if (initial && fail) {
        return yield* Effect.fail(retrySignal);
      }
      yield* batch([]);
    })
  );
  return { answer: Effect.runSync(run), events };
}
it.prop(
  "a nested question keeps its own summary under re-entry and retry",
  {
    size: width,
    outer: Schema.Boolean,
    inner: Schema.Boolean,
    fail: Schema.Boolean,
  },
  ({ size, outer, inner, fail }) => {
    const events = fail ? ["enter", inner, "restart", inner] : ["enter", inner];
    for (const ask of [old, candidate]) {
      expect(nested(ask, outer, inner, fail, size)).toEqual({
        answer: outer,
        events,
      });
    }
  },
  options
);

it.prop(
  "a genuine failure after positive answers still escapes even if its fields resemble a retry",
  { size: width },
  ({ size }) => {
    for (const ask of [old, candidate]) {
      const lookalike = { ...retrySignal };
      const attempts = [];
      const run = ask(db, (model, batch) =>
        Effect.gen(function* () {
          attempts.push(model);
          yield* batch(new Array(size));
          return yield* Effect.fail(lookalike);
        })
      );
      expect(Effect.runSync(Effect.flip(run))).toBe(lookalike);
      expect(attempts).toEqual([db]);
    }
  },
  options
);
