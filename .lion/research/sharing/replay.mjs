import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
import { direct } from "./direct.mjs";

const occurrence = /\$(\d+)/g;
const fault = Symbol("injected failure");
const typeError = Symbol("native TypeError");

function controls() {
  const select = direct("$0 || $1");
  const read = (i) => {
    if (i === 1) {
      throw fault;
    }
    return true;
  };
  invariant.equal(select(read), true);
  invariant.throws(
    () => {
      const args = [read(0), read(1)];
      select((i) => args[i]);
    },
    (e) => e === fault
  );

  const repeat = direct("$0 && $0");
  let calls = 0;
  const next = () => ++calls === 1;
  invariant.equal(repeat(next), false);
  invariant.equal(calls, 2);
  calls = 0;
  const first = next();
  invariant.equal(
    repeat(() => first),
    true
  );
  invariant.equal(calls, 1);

  // Inlining x || other under a binder named x captures the caller's x.
  const x = "caller";
  const safe = select((i) => (i === 0 ? x : "fallback"));
  const renamed = ((other) => x || other)("fallback");
  const captured = ((x) => x || x)("fallback");
  invariant.equal(safe, "caller");
  invariant.equal(renamed, safe);
  invariant.equal(captured, "fallback");
  return { eager: true, memo: true, capture: true };
}

// Compare identity and event order. Native TypeErrors are fresh objects, so
// compare their class only. Every injected abrupt completion has exact identity.
export function replay(library) {
  invariant(library && typeof library === "object" && !Array.isArray(library));
  const names = Object.keys(library).sort();
  invariant(names.length);
  const counts = {
    definitions: names.length,
    normal: 0,
    nativeTypeErrors: 0,
    injected: 0,
    reads: 0,
    hooks: 0,
    skipped: 0,
    repeated: 0,
  };
  let events, stop;
  function emit(event) {
    events.push(event);
    if (events.length === stop) {
      throw fault;
    }
  }
  function probe(k) {
    return new Proxy(
      {
        [Symbol.toPrimitive](hint) {
          emit(`${k}:${hint}`);
          return k;
        },
        [Symbol.hasInstance](x) {
          emit(`${k}:instanceof`);
          return x === this;
        },
      },
      {
        has(_, key) {
          emit(`${k}:in:${String(key)}`);
          return key === String(k);
        },
      }
    );
  }
  const values = [
    undefined,
    null,
    false,
    true,
    -0,
    Number.NaN,
    1,
    "",
    probe(1),
    probe(2),
    Symbol("key"),
  ];
  function observe(run, read, at) {
    events = [];
    stop = at;
    try {
      return { events, result: run(read) };
    } catch (e) {
      if (e === fault) {
        return { events, result: fault };
      }
      invariant.equal(e?.name, "TypeError");
      return { events, result: typeError };
    }
  }
  for (const name of names) {
    const source = library[name];
    const run = direct(source);
    // Only validated grammar reaches the VM. Keep the original grouping and
    // every occurrence, including multiple requests for the same operand.
    const raw = runInThisContext(
      `(read)=>(${source.replace(occurrence, "read($1)")})`
    );
    const size = source.match(occurrence).length;
    function compare(read, at) {
      const expected = observe(raw, read, at);
      const actual = observe(run, read, at);
      invariant.deepEqual(actual.events, expected.events, name);
      invariant.equal(actual.result, expected.result, name);
      return expected;
    }
    for (const [n, value] of values.entries()) {
      for (const read of [
        (i) => {
          emit(i);
          return value;
        },
        (i) => {
          emit(i);
          return values[(n + i + events.length) % values.length];
        },
      ]) {
        const full = compare(read);
        const requests = full.events.filter(Number.isInteger);
        counts.reads += requests.length;
        counts.hooks += full.events.length - requests.length;
        counts.skipped += Number(requests.length < size);
        counts.repeated += Number(requests.length > new Set(requests).size);
        if (full.result === typeError) {
          counts.nativeTypeErrors++;
        } else {
          counts.normal++;
        }
        for (let at = 1; at <= full.events.length; at++) {
          const failed = compare(read, at);
          invariant.equal(failed.result, fault, name);
          invariant.deepEqual(failed.events, full.events.slice(0, at), name);
          counts.injected++;
        }
      }
    }
  }
  return { ...counts, controls: controls() };
}
