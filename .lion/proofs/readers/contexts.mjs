import { deepStrictEqual as equal, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";

const quote = (x) => ["quote", x];
const valid = (p, atom) => ["proof/valid?", p, quote(atom)];
const [, data, ...transitions] = readFileSync(
  new URL("../derivations/context.jsonl", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const { base, goal, optional, proofs, readings } = data;
const pin = ["pin", "same"],
  has = (mask, i) => !!(mask & (2 ** i));
const question = (x) => ["array/at", ["find", quote(x), pin], 0];
export function replayCases(core) {
  const sessions = Array.from({ length: 16 }, (_, w) => {
    const s = core.createSession();
    s.evalSync([
      "begin",
      ...base,
      ["fact", pin, ...optional.filter((_, i) => has(w, i))],
    ]);
    return s;
  });
  let accepted = 0,
    rejected = 0,
    indirect = 0,
    total = 0;
  for (const { from, to } of transitions) {
    const steps = optional.flatMap((atom, i) =>
      has(from, i) === has(to, i)
        ? []
        : [[has(to, i) ? "fact" : "retract", atom]]
    );
    if (!steps.length) {
      steps.push(["fact", pin]);
    }
    const s = sessions[from];
    for (const [j, p] of proofs.entries()) {
      const expected = readings[j][to];
      const test = (x) => s.evalSync(["assuming", ...steps, valid(x, goal)]);
      strictEqual(sessions[to].evalSync(valid(quote(p), goal)), expected);
      const actual = test(quote(p));
      if (expected !== actual) {
        if (actual) {
          accepted++;
        } else {
          rejected++;
        }
      }
      if (test(question(p)) !== expected) {
        indirect++;
      }
      total++;
    }
    equal(
      s.evalSync(["find", "?v", ["source", "user", "?v"]]),
      optional
        .filter((_, i) => has(from, i))
        .map((f) => f[2])
        .sort()
    );
  }
  return { total, accepted, rejected, indirect };
}
const badge = ["badge", "alice"],
  permission = ["allowed", "alice"];
const yes = ["fact", badge],
  no = ["retract", badge];
const start = [
  "begin",
  ["relation", "badge", ["id"]],
  ["relation", "allowed", ["id"]],
  ["rule", ["allowed", "?u"], ["badge", "?u"]],
  ["relation", "pin", ["id"]],
  ["fact", pin],
  yes,
];
const call = (db, x) => db.evalSync(x);
const invoke = (fn) => {
  try {
    return fn();
  } catch (e) {
    return { error: e._tag ?? e.name };
  }
};
export function contextCases(core) {
  const cases = [];
  const record = (name, test, expected, work) =>
    cases.push({ name, test, expected, actual: invoke(work) });
  const s = core.createSession();
  call(s, start);
  const proof = call(s, ["proof/prove", permission]);
  const old = valid(quote(proof), permission);
  const live = valid(question(proof), permission);
  const under = (x) => ["assuming", no, x];
  const constant = ["db/pull", quote("badge"), "alice", quote(["id"])];
  const queries = [
    ["proof/valid?", old, live, false, true],
    [
      "db/pull",
      constant,
      ["db/pull", quote("badge"), question("alice"), quote(["id"])],
      null,
      { id: "alice" },
    ],
    ["pure", ["number/add", 1, 2], ["number/add", question(1), 2], 3, 3],
  ];
  const forms = [
    ["value", (x) => x, (v) => v],
    ["find", (x) => ["find", x, pin], (v) => [v]],
    ["query", (x) => ["query", ["=", "?v", x]], (v) => [{ v }]],
    ["record", (x) => ({ field: x }), (v) => ({ field: v })],
    ["nested", (x) => ["assuming", ["fact", pin], x], (v) => v],
    ["lambda", (x) => [["lambda", ["arg"], "arg"], x], (v) => v],
  ];
  for (const [name, concrete, waiting, value, initial] of queries) {
    equal(call(s, concrete), initial);
    equal(call(s, waiting), initial);
    for (const [form, wrap, view] of forms) {
      for (const [kind, x] of [
        ["constant", concrete],
        ["live", waiting],
      ]) {
        record(name, `${kind} in ${form}`, view(value), () =>
          call(s, under(wrap(x)))
        );
      }
    }
  }
  const restored = (x) => {
    const db = core.createSession();
    call(db, call(s, x));
    return call(db, ["query", permission]).length === 1;
  };
  record("snapshot", "reload assumed removal", false, () =>
    restored(under(["snapshot"]))
  );
  record("snapshot", "reload live snapshot", true, () =>
    restored(["snapshot"])
  );
  record("snapshot", "add in inner copy", true, () =>
    restored(under(["assuming", yes, ["snapshot"]]))
  );
  record("proof/valid?", "leak after previews", true, () => call(s, old));
  for (const [key, expr] of [
    ["constant proof", old],
    ["bound proof", valid("?p", permission)],
    ["quoted pull", constant],
    ["bound pull", ["db/pull", quote("badge"), "?id", quote(["id"])]],
  ]) {
    // Test one rule per database. A second opaque rule can change upkeep.
    const isProof = key.endsWith("proof"),
      name = isProof ? "proof/valid?" : "db/pull";
    const definition = [
      ["relation", "stored", ["id", "cert"]],
      ["fact", ["stored", "alice", quote(proof)]],
      ["relation", "observed", ["id", "v"]],
      ["rule", ["observed", "?id", expr], ["stored", "?id", "?p"]],
    ];
    const read = ["find", "?v", ["observed", "alice", "?v"]];
    const db = core.createSession();
    call(db, [...start, ...definition]);
    for (const [i, edit] of [null, no, yes, no].entries()) {
      if (edit) {
        call(db, edit);
      }
      const expected = call(db, isProof ? old : constant);
      const cold = core.createSession();
      call(cold, [...start, ...(i % 2 ? [no] : []), ...definition]);
      const label = i === 0 ? "initial" : `write ${i}`;
      record(name, `${key} cold ${label}`, [expected], () => call(cold, read));
      record(name, `${key} warm ${label}`, [expected], () => call(db, read));
    }
  }
  ok(cases.length);
  return cases;
}
