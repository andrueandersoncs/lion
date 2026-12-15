// The first workload reuses measured native decisions from the pinned permission
// trial. Its replay checks those measurements against fresh Lion calls.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createSession, evalLionSync, safeStdlib } from "@lionlang/core";
import { runIncomplete } from "@lionlang/core/effect";
import { Effect } from "effect";
export const path = ".lion/proofs/permission/transcript.jsonl";
export async function permissions() {
  const [, ...traces] = (await Bun.file(path).text())
    .trimEnd()
    .split("\n")
    .map(JSON.parse);
  return {
    name: "permissions",
    fields: ["start", "end", "sameRows", "sameEdits", "write"],
    targets: ["reuseProof", "reusePlan"],
    rows: traces.map(({ mode, from, to, bit, actual, editsEqual }) => {
      deepStrictEqual(actual.direct, actual.library);
      return {
        id: [mode, from, bit].join("/"),
        features: [
          from,
          to,
          actual.direct.rows,
          editsEqual,
          mode !== "untouched",
        ],
        answers: [actual.direct.proof, actual.direct.plan],
      };
    }),
  };
}
export function grants() {
  const ids = ["alice", "bob", "carol", "dan"];
  const atom = (id) => ["grant", "user", id],
    claim = ["allowed", "user"];
  const request = [
    "quote",
    {
      goal: ["not", claim],
      actions: ids.map((id) => ({ id, cost: 1, edit: ["retract", atom(id)] })),
      preserve: [],
      budget: 128,
    },
  ];
  const rows = [];
  for (let mask = 1; mask < 16; mask++) {
    const sources = ids.filter((_, i) => mask & (1 << i));
    const db = createSession();
    const value = db.evalSync([
      "begin",
      ["relation", "grant", ["name", "by"]],
      ["relation", "allowed", ["name"]],
      ["rule", ["allowed", "?x"], ["grant", "?x", "?by"]],
      ["fact", ...sources.map(atom)],
      {
        result: ["find", "?x", ["allowed", "?x"]],
        why: ["why", claim],
        plan: ["plan/make-true", request],
      },
    ]);
    const { result, why, plan } = value;
    strictEqual(plan.status, "optimal");
    strictEqual(db.evalSync(["plan/verify?", request, ["quote", plan]]), true);
    const edits = plan.witness.steps.map((s) => s.action.id).sort();
    deepStrictEqual(edits, sources);
    strictEqual(plan.cost, sources.length);
    // Only the given grant varies in the selected explanation.
    const reason = why.because[0].fact[2];
    deepStrictEqual(why, {
      fact: claim,
      rule: ["rule", ["allowed", "?x"], ["grant", "?x", "?by"]],
      because: [{ fact: atom(reason), given: true }],
    });
    rows.push({
      id: sources.join("+"),
      features: [result, reason, sources.length, sources],
      answers: [plan.cost, edits],
    });
  }
  return {
    name: "grants",
    fields: ["rows", "reason", "count", "sources"],
    targets: ["cost", "edits"],
    rows,
  };
}
export function holes() {
  const rows = [];
  for (const base of [[], ["a"], ["b"], ["a", "b"]]) {
    const read = ["find", "?x", ["member", "?x"]];
    const prove = (x) => ["proof/prove", ["=", ["array/length", x], 1]];
    const program = (fill) => [
      "begin",
      ["relation", "member", ["id"]],
      ["fact", ...base.map((x) => ["member", x]), ["member", fill]],
      ["define", "ids", read],
      { preview: "ids", named: prove("ids"), inline: prove(read) },
    ];
    const partial = Effect.runSync(
      runIncomplete(program(["func/hole", "memberId"]), safeStdlib)
    );
    strictEqual(partial.complete, false);
    const { preview, named } = partial.partialResult;
    deepStrictEqual(preview, base);
    for (const fills of [["a"], ["b"], ["a", "b"]]) {
      const outcomes = fills.map((fill) => {
        const { named: bound, inline } = evalLionSync(program(fill));
        strictEqual(bound.proved, inline.proved);
        strictEqual(bound.proved, new Set([...base, fill]).size === 1);
        return inline.proved;
      });
      rows.push({
        id: `${base.join("") || "empty"}/${fills.join("")}`,
        features: [base, preview.length, named.proved, fills],
        answers: [outcomes.every(Boolean), outcomes.some(Boolean)],
      });
    }
  }
  return {
    name: "holes",
    fields: ["base", "previewSize", "namedProof", "fills"],
    targets: ["certain", "possible"],
    rows,
  };
}

// No interleaving edit. The original instance and a second database have
// identical ground facts, rules, permission, selected proof and best edits.
export function transfer() {
  const atom = (s) => ["source", "user", s],
    claim = ["can_access", "user"];
  const ids = ["group", "A", "B", "C"],
    req = [
      "quote",
      {
        goal: ["not", claim],
        actions: ids.map((id) => ({
          id,
          cost: 1,
          edit: ["retract", atom(id)],
        })),
        preserve: [],
        budget: 128,
      },
    ];
  const states = ["issuer", "other"].map((id) => {
    const db = createSession();
    const { rows, proof, plan, grants } = db.evalSync([
      "begin",
      ["relation", "source", ["id", "name"]],
      ["relation", "can_access", ["id"]],
      ...[["group", "A"], ["group", "B"], ["C"]].map((parts) => [
        "rule",
        ["can_access", "?x"],
        ...parts.map((x) => ["source", "?x", x]),
      ]),
      ["fact", ...ids.map(atom)],
      {
        rows: ["find", "?x", ["can_access", "?x"]],
        grants: ["find", "?g", ["source", "user", "?g"]],
        proof: ["proof/prove", claim],
        plan: ["plan/make-true", req],
      },
    ]);
    const eligible = (p) => db.evalSync(["plan/verify?", req, ["quote", p]]);
    strictEqual(plan.status, "optimal");
    strictEqual(eligible(plan), true);
    return {
      id,
      eligible,
      plan,
      mask: ids.reduce(
        (mask, x, i) => (grants.includes(x) ? mask | (1 << i) : mask),
        0
      ),
      read: { rows, proof, edits: plan.witness.steps.map((s) => s.action.id) },
    };
  });
  deepStrictEqual(states[0].read, states[1].read);
  return states.map((s) => ({
    id: s.id,
    features: [states[0].mask, s.mask, true, true, false],
    answers: [s.eligible(states[0].plan)],
  }));
}
