import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync as evaluate, verifyProof } from "@/index";
import { sameEvidence } from "@/logic/proof-replay";
import {
  createReleaseCertificate,
  verifyReleaseCertificate,
} from "@/logic/verify";

it.prop(
  "binds proof polarity and every rule binding to the same ground tuple",
  { n: Schema.Int },
  ({ n }) => {
    for (const key of ["certificate", "induction"]) {
      const absent = ["=", n, n],
        forged = { absent, [key]: { kind: "trivial", value: true } };
      expect(verifyProof(forged, ["not", absent])).toBe(false);
      expect(verifyProof({ ...forged, same: [n, n] }, ["not", absent])).toBe(
        false
      );
      expect(
        evaluate([
          "proof/valid?",
          ["quote", forged],
          ["quote", ["not", absent]],
        ])
      ).toBe(false);
    }
    for (const key of ["sum", "sorts", "expr"]) {
      const row = (k: string) => ({
        fact: ["ready", { [key]: { [k]: n } }],
        given: true,
      });
      expect(sameEvidence(row("x#1"), row("x#2"))).toBe(false);
    }
    const fact = ["ready", n];
    for (const data of [
      ["x", n],
      "number/add",
      { field: ["number/add", 1, n] },
    ]) {
      const goal = ["ready", ["quote", data]];
      const proof = evaluate([
        "begin",
        ["relation", "ready", ["key"]],
        ["fact", goal],
        ["proof/prove", goal],
      ]);
      expect(verifyProof(proof)).toBe(true);
      expect(
        evaluate([
          "begin",
          ["relation", "ready", ["key"]],
          ["fact", goal],
          ["proof/valid?", ["quote", proof]],
        ])
      ).toBe(true);
    }
    const given = { fact, given: true };
    for (const key of ["fact", "absent"]) {
      expect(
        evaluate([
          "begin",
          ["relation", "ready", ["k"]],
          ["fact", fact],
          [
            "proof/valid?",
            ["quote", { proved: true, proof: given, [key]: ["other", n] }],
          ],
        ])
      ).toBe(false);
    }
    for (const kind of ["trace", "unknown"]) {
      const mixed = { kind, proved: true, proof: given };
      expect(verifyProof(mixed, fact)).toBe(false);
      expect(
        evaluate([
          "begin",
          ["relation", "ready", ["k"]],
          ["fact", fact],
          ["proof/valid?", ["quote", mixed], ["quote", fact]],
        ])
      ).toBe(false);
    }
    for (const offered of [
      given,
      { proof: given, proved: true, facts: [] },
      [given],
      { kind: "cases", cases: [given] },
    ]) {
      expect(
        evaluate([
          "begin",
          ["relation", "ready", ["key"]],
          ["proof/valid?", ["quote", offered]],
        ])
      ).toBe(false);
    }
    const program = [
      "begin",
      ["relation", "ready", ["key"]],
      ["relation", "stage", ["key", "state"]],
      ["rule", ["ready", "?k"], ["stage", "?k", "approved"]],
      ["fact", ["stage", n, "pending"], ["stage", "other", "approved"]],
    ];
    const no = evaluate([...program, ["proof/prove", ["not", fact]]]);
    expect(verifyProof(no, fact)).toBe(false);
    expect(verifyProof(no, ["not", fact])).toBe(true);
    const pos = evaluate([...program, ["proof/prove", ["ready", "other"]]]) as {
      proof: Record<string, unknown>;
    };
    expect(verifyProof(pos, ["ready", "other"])).toBe(true);
    for (const because of [
      pos.proof.because,
      [],
      [{ check: ["number/lessThan", n, n] }],
    ]) {
      expect(verifyProof({ ...pos.proof, fact, because }, fact)).toBe(false);
    }
    const absent = evaluate([
      "begin",
      ["relation", "ready", ["key"]],
      ["proof/prove", ["not", fact]],
    ]);
    expect(verifyProof(absent, ["not", fact])).toBe(true);
  },
  { arbitrary: { runs: 7 } }
);

it.prop(
  "replays finite domains and named actions, rejecting empty summaries and changed transitions",
  { n: Schema.Int },
  ({ n }) => {
    const target = [
      "exists",
      ["?i"],
      ["and", ["in", "?i", ["quote", [1, 2, 3]]], ["=", "?i", 4]],
    ];
    const proof = (
      evaluate(["proof/prove", ["not", target]]) as {
        proof: { exhaustion: unknown };
      }
    ).proof;
    expect(verifyProof(proof)).toBe(true);
    expect(verifyProof(proof.exhaustion)).toBe(false);
    expect(
      verifyProof({
        ...proof,
        absent: [
          "exists",
          ["?i"],
          ["and", ["in", "?i", ["quote", [1, 2, 4]]], ["=", "?i", 4]],
        ],
      })
    ).toBe(false);
    const spec = {
      trace: ["quote", [{ state: n }, { state: n, action: "keep" }]],
      init: ["lambda", ["a"], ["=", "a", n]],
      actions: { keep: ["lambda", ["a", "b"], ["=", "a", "b"]] },
    };
    for (const invalid of [
      ["proof/prove", { ...spec, mode: false }],
      ["proof/prove", spec, { ignored: true }],
      [
        "proof/prove",
        { ...spec, trace: ["quote", [{ state: n }, { state: n, action: 0 }]] },
      ],
    ]) {
      expect(() => evaluate(invalid)).toThrow();
    }
    const record = evaluate(["proof/prove", spec]) as {
      proof: Record<string, unknown>;
    };
    const original = JSON.parse(JSON.stringify(record.proof));
    expect(verifyProof(original)).toBe(true);
    expect(verifyProof({ ...original, matchedActions: ["wrong"] })).toBe(false);
    expect(
      verifyProof({
        kind: "trace",
        proved: true,
        length: 2,
        abstractSteps: 1,
        stutteringSteps: 0,
        matchedActions: ["nonexistent"],
      })
    ).toBe(false);
    expect(
      evaluate([
        "proof/prove",
        {
          ...spec,
          trace: ["quote", [{ state: n }, { state: n, action: "unknown" }]],
        },
      ])
    ).toMatchObject({ proved: false });
  },
  { arbitrary: { runs: 4 } }
);

it.prop(
  "requires distinct, supported, replayable release entries",
  { n: Schema.Int },
  ({ n }) => {
    const text = String(n);
    const base = {
      name: "check",
      codeHash: "x",
      interfaceHash: "y",
      verdict: "proven",
    };
    const good = { ...base, proof: evaluate(["proof/prove", ["=", n, n]]) };
    const check = (entries: Parameters<typeof createReleaseCertificate>[1]) =>
      verifyReleaseCertificate(createReleaseCertificate(text, entries), text);
    for (const inputs of [
      [],
      [base],
      [{ ...base, proof: null }],
      [{ ...good, verdict: "failed" }],
      [good, good],
    ]) {
      expect(check(inputs).valid).toBe(false);
    }
    const complete = createReleaseCertificate(text, [good]);
    expect(
      verifyReleaseCertificate({ ...complete, hashAlgorithm: "bogus" }, text)
        .valid
    ).toBe(false);
    expect(
      verifyReleaseCertificate({ ...complete, artifactHash: "" }).valid
    ).toBe(false);
    expect(check([good])).toMatchObject({ valid: true, checked: 1 });
  },
  { arbitrary: { runs: 4 } }
);
