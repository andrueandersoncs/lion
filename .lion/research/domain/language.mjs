// Questions about a fixed tree. Work on finite ordinary JSON certificates
// with valid sort maps, in the numeric fragment checked by read.mjs. Changing
// the question does not change a submitted proof or its original authority.
import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { checksProof } from "../../../packages/core/src/logic/certificate.ts";
import { uniform } from "./cases.mjs";

function* nodes(c) {
  yield c;
  if (c.kind === "split") {
    yield* nodes(c.low);
    yield* nodes(c.high);
  }
}

export function names(c) {
  const all = new Set();
  for (const n of nodes(c)) {
    for (const row of [n.sorts, n.expr, ...n.constraints.map((r) => r.sum)]) {
      for (const key of Object.keys(row ?? {})) {
        all.add(key);
      }
    }
  }
  return Array.from(all).sort();
}
export function replay(cert) {
  const keys = names(cert);
  return (ints) =>
    checksProof(
      uniform(
        cert,
        Object.fromEntries(
          keys.map((k) => [k, ints.includes(k) ? "integer" : "real"])
        )
      )
    );
}
export function minimum(universe, accept) {
  if (!accept(universe)) {
    return null;
  }
  return universe.filter((x) => !accept(universe.filter((y) => x !== y)));
}
export function* contexts(names) {
  if (names.length === 0) {
    yield [];
    return;
  }
  const [first, ...rest] = names;
  for (const xs of contexts(rest)) {
    yield xs;
    yield [first, ...xs];
  }
}
// Additions and singleton withdrawals refer to the projected question.
// Root assumptions are inputs. A missing assumption is not permission to
// claim that the question was proved under its original assumptions.
export function changes(need, granted) {
  if (need === null) {
    return { missing: null, withdrawals: [] };
  }
  const missing = need.filter((k) => !granted.includes(k));
  return { missing, withdrawals: missing.length ? [] : need };
}

// Preorder positions skip the root. A position distinguishes an erased
// declaration from a leaf that never carried a map. Preserve even conflicting
// child maps so that unpacking cannot silently turn a forgery into a repair.
export function pack(cert) {
  const copy = structuredClone(cert),
    indexes = [];
  let i = -1;
  for (const n of nodes(copy)) {
    if (
      ++i &&
      Object.hasOwn(n, "sorts") &&
      isDeepStrictEqual(n.sorts, copy.sorts)
    ) {
      indexes.push(i);
      invariant.ok(Reflect.deleteProperty(n, "sorts"));
    }
  }
  return [copy, indexes];
}
export function unpack([tree, indexes]) {
  const copy = structuredClone(tree);
  let i = -1,
    j = 0;
  for (const n of nodes(copy)) {
    if (++i === indexes[j]) {
      invariant.ok(
        i > 0 && Object.hasOwn(copy, "sorts") && !Object.hasOwn(n, "sorts")
      );
      n.sorts = structuredClone(copy.sorts);
      ++j;
    }
  }
  invariant.equal(j, indexes.length);
  return copy;
}
export function wire(cert) {
  const coded = pack(cert);
  const restored = unpack(JSON.parse(JSON.stringify(coded)));
  invariant.deepEqual(restored, cert);
  invariant.equal(checksProof(restored), checksProof(cert));
  const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
  return { before: bytes(cert), after: bytes(coded), erased: coded[1].length };
}
