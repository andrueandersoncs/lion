import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { extractProofInspection, PROOF_DEMO_PRESETS } from "../proof-inspector";

describe("proof-inspector", () => {
  it("extracts and independently kernel-verifies all built-in proof demo presets", async () => {
    const byId = new Map(PROOF_DEMO_PRESETS.map((p) => [p.id, p]));

    const smtOut = await Effect.runPromise(
      run(JSON.parse(byId.get("dpllt-arrays")?.source ?? "null"), stdlib)
    );
    const smtInsp = extractProofInspection(smtOut);
    expect(smtInsp).not.toBeNull();
    expect(smtInsp?.verdict).toBe("unsat");
    expect(smtInsp?.kind).toBe("dpll-t");
    expect(smtInsp?.kernelValid).toBe(true);
    expect((smtInsp?.lemmas.length ?? 0) > 0).toBe(true);
    expect(smtInsp?.lemmas.every((l) => l.valid)).toBe(true);

    const kindOut = await Effect.runPromise(
      run(
        JSON.parse(byId.get("k-induction-pipeline")?.source ?? "null"),
        stdlib
      )
    );
    const kindInsp = extractProofInspection(kindOut);
    expect(kindInsp?.verdict).toBe("proved");
    expect(kindInsp?.kind).toBe("k-induction");
    expect(kindInsp?.k).toBe(2);
    expect(kindInsp?.kernelValid).toBe(true);
    expect(kindInsp?.substeps.length).toBe(3);
    expect(kindInsp?.substeps.every((s) => s.valid)).toBe(true);

    const bmcOut = await Effect.runPromise(
      run(JSON.parse(byId.get("bmc-counterexample")?.source ?? "null"), stdlib)
    );
    const bmcInsp = extractProofInspection(bmcOut);
    expect(bmcInsp?.verdict).toBe("counterexample");
    expect(bmcInsp?.depth).toBe(2);
    expect(bmcInsp?.trace.length).toBe(3);
  });

  it("ignores non-proof plain values and flags tampered certificates as invalid", () => {
    expect(extractProofInspection(42)).toBeNull();
    expect(extractProofInspection({ hello: "world" })).toBeNull();
    const tampered = extractProofInspection({
      proof: {
        kind: "dpll-t",
        lemmas: [],
        rup: { clauses: [[1]], kind: "rup", proof: [[1]] },
      },
      proved: true,
      satisfiable: false,
    });
    expect(tampered?.kernelValid).toBe(false);
  });
});
