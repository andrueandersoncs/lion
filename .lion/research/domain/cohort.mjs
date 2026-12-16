import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { createSession } from "@lionlang/core";
import { checksProof } from "../../../packages/core/src/logic/certificate.ts";
import { cases, uniform } from "./cases.mjs";
import { generated } from "./generated.mjs";
import {
  changes,
  contexts,
  minimum,
  names,
  replay,
  wire,
} from "./language.mjs";
import { read, requirements } from "./read.mjs";

function trial(cert, needs) {
  const variables = names(cert),
    check = replay(cert);
  invariant.deepEqual(read(cert), needs);
  let calls = 0;
  const inferred = minimum(variables, (s) => {
    ++calls;
    return check(s);
  });
  invariant.deepEqual(inferred, needs);
  invariant.equal(calls, 1 + (needs === null ? 0 : variables.length));
  let masks = 0,
    passes = 0,
    losses = 0;
  for (const ctx of contexts(variables)) {
    const yes = check(ctx);
    invariant.equal(yes, needs?.every((x) => ctx.includes(x)) ?? false);
    const { missing, withdrawals } = changes(inferred, ctx);
    const revoke = ctx.filter((x) => yes && !check(ctx.filter((k) => k !== x)));
    invariant.deepEqual(withdrawals, revoke);
    losses += revoke.length;
    if (missing !== null) {
      const extended = [...ctx, ...missing];
      invariant.ok(check(extended));
      for (const k of missing) {
        invariant.ok(!check(extended.filter((x) => x !== k)));
      }
    }
    masks++;
    passes += Number(yes);
  }
  return { calls, masks, passes, losses, ...wire(cert) };
}
function sum(rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map((key) => [
      key,
      rows.reduce((n, r) => n + r[key], 0),
    ])
  );
}
function sameMaps(cert, root = cert.sorts) {
  return (
    isDeepStrictEqual(cert.sorts, root) &&
    (cert.kind !== "split" ||
      (sameMaps(cert.low, root) && sameMaps(cert.high, root)))
  );
}

export function cohort() {
  const rows = cases();
  const atlas = Object.fromEntries(rows.map(({ cert, id }) => [id, cert]));
  const examples = rows.map(({ cert, needs }) => trial(cert, needs));
  const left = replay(atlas.byX),
    right = replay(atlas.byY);
  const either = (xs) => left(xs) || right(xs);
  const mistaken = minimum(["x", "y"], either);
  invariant.deepEqual(mistaken, []);
  invariant.ok(!either(mistaken) && either(["x"]) && either(["y"]));
  const overstrict = rows
    .filter(
      ({ cert }) =>
        checksProof(cert) &&
        checksProof(uniform(cert, cert.sorts)) &&
        !sameMaps(cert)
    )
    .map((r) => r.id);
  const certificates = generated();
  const solver = certificates.map((c) => trial(c, read(c)));
  const splits = certificates.filter((c) => c.kind === "split");
  const uses = Object.fromEntries(
    rows.map(({ cert, id }) => [id, requirements(cert)])
  );
  return {
    fixed: sum(examples),
    emitted: sum(solver),
    count: certificates.length,
    splits: splits.length,
    nested: wire(atlas.nestedValid),
    overstrict,
    uses,
    choice: { mistaken, actual: [...contexts(["x", "y"])].filter(either) },
  };
}

// Distinguish permissive local replay, replacing local declarations with
// stronger ones, intersection down every ancestor and a root-only shortcut.
export function controls() {
  const source = cases(),
    roots = Object.fromEntries(source.map((r) => [r.id, r.cert]));
  const weaken = structuredClone(roots.nestedValid);
  weaken.low.low.sorts.y = "real";
  const intermediate = structuredClone(roots.nestedValid);
  intermediate.low.sorts.y = "real";
  const omitted = structuredClone(roots.signs);
  omitted.sorts = { x: omitted.sorts.x };
  const malformed = structuredClone(roots.extra);
  malformed.low.sorts.y = "natural";
  const swapped = structuredClone(roots.extra);
  [swapped.low, swapped.high] = [swapped.high, swapped.low];
  const variants = {
    weaken,
    intermediate,
    omittedRoot: omitted,
    malformed,
    swapped,
  };
  const extra = Object.entries(variants).map(([id, cert]) => ({ id, cert }));
  const emitted = generated().map((cert, i) => ({ id: `solver-${i}`, cert }));
  const result = [...source, ...extra, ...emitted].map(({ id, cert }) => {
    const now = checksProof(cert);
    invariant.equal(
      now,
      createSession().evalSync(["proof/valid?", ["quote", cert]])
    );
    const common = checksProof(uniform(cert, cert.sorts));
    return { id, cert, now, common, expected: now && common };
  });
  invariant.deepEqual(
    result.filter((r) => r.now !== r.expected).map((r) => r.id),
    ["signs", "innerSplit", "grandchild", "omittedRoot"]
  );
  invariant.deepEqual(
    result.filter((r) => !r.now && r.common).map((r) => r.id),
    ["weaken", "malformed"]
  );
  invariant.ok(result.some((r) => r.id === "intermediate" && r.expected));
  invariant.ok(result.slice(-emitted.length).every((r) => r.expected));
  return result;
}
if (import.meta.main) {
  console.log(
    JSON.stringify({ matrix: cohort(), controls: controls().length })
  );
}
