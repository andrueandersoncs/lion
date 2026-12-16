import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { observations } from "./cases.mjs";
import { interpret } from "./lion.mjs";

const results = new Map();
const hash = createHash("sha256");
const study = {
  total: 0,
  one: 0,
  nested: 0,
  missing: 0,
  early: 0,
  late: 0,
  scope: 0,
  stage: 0,
  changedRows: 0,
  leaks: 0,
  distinct: 0,
};
for (const { program, actual, id, nested, left, right } of observations()) {
  const computed = interpret(program);
  hash.update(JSON.stringify([program, actual, computed]));
  invariant.ok(!results.has(id));
  results.set(id, actual);
  study.total++;
  if (!(left.length + right.length)) {
    study.missing++;
  }
  if (!isDeepStrictEqual(actual, computed)) {
    if (study.distinct < 2) {
      console.error(JSON.stringify({ id, actual, computed }));
    }
    study.distinct++;
    if (nested) {
      study.nested++;
    } else {
      study.one++;
    }
  }
  if (!isDeepStrictEqual(interpret(program, { early: true }), actual)) {
    study.early++;
  }
  if (!isDeepStrictEqual(interpret(program, { late: true }), actual)) {
    study.late++;
  }
  const { before, preview, after } = actual;
  if (
    !before ||
    preview.grant ||
    !after ||
    (nested && (!preview.inner.grant || preview.restored))
  ) {
    study.leaks++;
  }
}
for (const [id, { preview: v }] of results) {
  const [a, b, f] = id.split("/");
  const peer = (i) => results.get([a, b, Number(f) ^ i].join("/")).preview;
  if (!(Number(f) & 1)) {
    const other = peer(1);
    if (!isDeepStrictEqual(v.values, other.values)) {
      study.scope++;
    }
    if (!isDeepStrictEqual(v.rows, other.rows)) {
      study.changedRows++;
    }
  }
  if (!(Number(f) & 2) && v.valid !== peer(2).valid) {
    study.stage++;
  }
}
console.log(JSON.stringify({ ...study, sha256: hash.digest("hex") }));
