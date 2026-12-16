import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { check, price, solve } from "../balance/balance.mjs";
import { instantiate } from "../rank/observe.mjs";
import { compileGround } from "../signed/ground.mjs";
import { native, programs } from "../signed/native.mjs";
import { questions, request } from "./questions.mjs";

export function run(t, read, domain = []) {
  if (typeof t === "boolean") {
    return t;
  }
  const ok =
    "domain" in t
      ? domain.some((child) => run(t.body, child))
      : read(t.operand, t.upper);
  return run(ok ? t.yes : t.no, read, domain);
}

export function queries() {
  const { rows, issues, counts } = native();
  invariant.deepEqual(issues, []);
  const sum = createHash("sha256");
  let seen = 0,
    undecided = 0;
  for (const { program, expected } of programs(rows)) {
    const { basis, requested, either } = compileGround(program);
    const p = instantiate(basis, 0);
    const t = solve(p);
    invariant.ok(check(p, t));
    const a = requested < 0 ? -1 - requested : requested;
    const question = either
      ? questions.implies
      : requested < 0
        ? questions.not
        : 0;
    // Both arguments of p => p are the same atom. In the partial
    // interpretation this is p OR not p. It need not be true.
    const read = (_, upper) =>
      upper ? price(p, t[a][1]) > p.length : t[a][0] <= p.length;
    const lo = run(request(question, false), read);
    const hi = run(request(question, true), read);
    invariant.ok(!lo || hi);
    if (!lo && hi) {
      undecided++;
    }
    const found = lo ? [{}] : [];
    invariant.deepEqual(found, expected);
    sum.update(JSON.stringify([program, found]));
    seen++;
  }
  return { seen, counts, undecided, digest: sum.digest("hex") };
}
