// Each string is one conjunction in field order. '?' imposes no constraint.
// Only independent Boolean fields are legal in this experiment.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
export const vectors = (n, alphabet = "01") =>
  n === 0
    ? [""]
    : vectors(n - 1, alphabet).flatMap((p) => [...alphabet].map((c) => p + c));
export const bits = (s) => [...s].map((c) => (c === "?" ? null : c === "1"));
const replace = (s, i, v) => s.slice(0, i) + v + s.slice(i + 1);
export const cost = (items) =>
  items.reduce((n, { when }) => n + when.replaceAll("?", "").length, 0);
export const implies = (given, need) =>
  [...need].every((c, i) => c === "?" || given[i] === c);
export const fits = (a, b) =>
  [...a].every((v, i) => v === "?" || b[i] === "?" || v === b[i]);
export const sorted = (values) =>
  [...new Set(values)].sort((a, b) =>
    JSON.stringify(a).localeCompare(JSON.stringify(b), "en")
  );
export function probe(fields, reader, known) {
  let seen = "?".repeat(fields.length),
    tests = 0;
  const missing = {};
  try {
    const value = reader((name) => {
      const i = fields.indexOf(name);
      ok(i >= 0, name);
      tests++;
      if (known[i] === "?") {
        missing.index = i;
        throw missing;
      }
      seen = replace(seen, i, known[i]);
      return known[i] === "1";
    });
    ok(
      value === null || ["string", "boolean", "number"].includes(typeof value)
    );
    return { value, when: seen, tests };
  } catch (e) {
    if (e !== missing) {
      throw e;
    }
    return { wait: missing.index, tests };
  }
}
// Explore both possible readings when the program first needs a field.
// Re-execute from the start. Only the test adapters use this interface.
export function trace(fields, reader) {
  const paths = [];
  let work = 0;
  function walk(s) {
    const r = probe(fields, reader, s);
    work += r.tests;
    if ("wait" in r) {
      for (const c of "01") {
        walk(replace(s, r.wait, c));
      }
    } else {
      equal(r.when, s);
      paths.push({ when: s, value: r.value });
    }
  }
  walk("?".repeat(fields.length));
  return { paths, work };
}
// A consensus drops the only disagreement and keeps all other constraints.
// If there are two disagreements, one split cannot discharge the other.
function combine(left, right) {
  let conflict = false,
    s = "";
  for (let i = 0; i < left.length; i++) {
    const a = left[i],
      b = right[i];
    if (a === b || b === "?") {
      s += a;
    } else if (a === "?") {
      s += b;
    } else if (conflict) {
      return null;
    } else {
      s += "?";
      conflict = true;
    }
  }
  return conflict ? s : null;
}
function insert(terms, key) {
  if (terms.some((term) => implies(key, term))) {
    return false;
  }
  for (let i = terms.length - 1; i >= 0; i--) {
    if (implies(terms[i], key)) {
      terms.splice(i, 1);
    }
  }
  terms.push(key);
  return true;
}
export function close(paths) {
  const result = [];
  let pairs = 0;
  for (const value of sorted(paths.map((p) => p.value))) {
    const terms = [];
    for (const p of paths) {
      if (p.value === value) {
        insert(terms, p.when);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      const snapshot = terms.slice();
      for (let i = 0; i < snapshot.length; i++) {
        for (let j = 0; j < i; j++) {
          pairs++;
          const c = combine(snapshot[i], snapshot[j]);
          if (c !== null && insert(terms, c)) {
            changed = true;
          }
        }
      }
    }
    for (const when of terms.sort()) {
      result.push({ when, value });
    }
  }
  return { terms: result, pairs };
}
// Independent enrollment check. An absent full input, duplicate, extra,
// or disagreement with any trace invalidates the whole cover.
export function enrolled(n, records, paths) {
  const universe = new Set(vectors(n));
  if (
    !paths.length ||
    paths.some((p) => p.when.length !== n || /[^01?]/.test(p.when))
  ) {
    return false;
  }
  for (const { id, value } of records) {
    if (!universe.delete(id)) {
      return false;
    }
    const matches = paths.filter((p) => implies(id, p.when));
    if (!matches.length || matches.some((p) => p.value !== value)) {
      return false;
    }
  }
  return universe.size === 0;
}
export function observe(paths, given, compatible) {
  const found = [];
  let tests = 0;
  for (const { when, value } of paths) {
    let accepted = true;
    for (let i = 0; i < when.length; i++) {
      if (when[i] === "?") {
        continue;
      }
      tests++;
      if (when[i] !== given[i] && !(compatible && given[i] === "?")) {
        accepted = false;
        break;
      }
    }
    if (accepted) {
      found.push(value);
    }
  }
  return { values: sorted(found), tests };
}
export const verdict = (values, old) =>
  values.length
    ? values.includes(old)
      ? values.length === 1
        ? "yes"
        : "unknown"
      : "no"
    : "unknown";
