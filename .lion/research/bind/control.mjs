// Same input, same success continuation. Distinguish handler effects,
// success and the absence of a return from the producer.
import invariant from "node:assert/strict";

const literal = (missing, request, reply, continuation) => {
  const x = request();
  if (x === missing) {
    return reply();
  }
  return continuation(x);
};
const implicit = (absent, handle) => (request, k) => {
  const x = request();
  return absent(x) ? handle(x) : k(x);
};
function observe(run, input, exit) {
  const log = [];
  const action = () => {
    log.push("request");
    if (input === "error") {
      throw new Error("failure");
    }
    return input;
  };
  const receive = (value) => {
    log.push("resume");
    return { value };
  };
  const handler = () => {
    log.push(exit);
    return exit === "empty" ? [] : null;
  };
  try {
    return { result: run(action, handler, receive), log };
  } catch (e) {
    return { error: e.message, log };
  }
}
export function control() {
  const rows = [];
  for (const sentinel of [null, undefined]) {
    const explicit = (...args) => literal(sentinel, ...args);
    const automatic = (request, handler, k) =>
      implicit((x) => x === sentinel, handler)(request, k);
    const stored = [];
    for (const exit of ["empty", "missing", "audit"]) {
      for (const input of [null, undefined, 0, false, "error"]) {
        const result = observe(explicit, input, exit);
        invariant.deepEqual(observe(automatic, input, exit), result);
        if (input === sentinel) {
          stored.push(result);
        }
        if (input === "error") {
          invariant.deepEqual(result, { error: "failure", log: ["request"] });
        }
      }
    }
    invariant.deepEqual(stored[0].result, []);
    invariant.equal(stored[1].result, null);
    invariant.equal(stored[1].result, stored[2].result);
    invariant.notDeepEqual(stored[1].log, stored[2].log);
    rows.push(stored);
  }
  return rows;
}
