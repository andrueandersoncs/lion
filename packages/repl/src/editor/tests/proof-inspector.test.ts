import {
  createKernel,
  isDataVal,
  type JsonExpr,
  valToJson,
} from "@lionlang/core";
import { describe, expect, it } from "vitest";
import { extractProofInspection, PROOF_DEMO_PRESETS } from "../proof-inspector";

const evalPreset = (source: string) => {
  const kernel = createKernel();
  const outcome = kernel.eval(JSON.parse(source) as JsonExpr);
  if (outcome.tag !== "ok" || !isDataVal(outcome.value)) {
    throw new Error(`Preset failed: ${JSON.stringify(outcome)}`);
  }
  return { kernel, value: valToJson(outcome.value) };
};

describe("proof-inspector", () => {
  it("extracts and independently De Bruijn kernel-verifies all built-in 5-in-1 proof demo presets", () => {
    const byId = new Map(PROOF_DEMO_PRESETS.map((p) => [p.id, p]));

    const sat = evalPreset(byId.get("sat-cdcl-rup")?.source ?? "null");
    const satInsp = extractProofInspection(sat.value, sat.kernel.state);
    expect(satInsp).not.toBeNull();
    expect(satInsp?.verdict).toBe("unsat");
    expect(satInsp?.kind).toBe("rup");
    expect(satInsp?.kernelValid).toBe(true);
    expect((satInsp?.rupClauses ?? 0) >= 4).toBe(true);
    expect((satInsp?.rupSteps ?? 0) >= 1).toBe(true);

    const lia = evalPreset(byId.get("lia-farkas-split")?.source ?? "null");
    const liaInsp = extractProofInspection(lia.value, lia.kernel.state);
    expect(liaInsp).not.toBeNull();
    expect(liaInsp?.verdict).toBe("unsat");
    expect(liaInsp?.kind).toBe("lia");
    expect(liaInsp?.kernelValid).toBe(true);
    expect((liaInsp?.substeps.length ?? 0) >= 3).toBe(true);
    expect(liaInsp?.substeps.every((s) => s.valid)).toBe(true);

    const safety = evalPreset(
      byId.get("safety-counterexample")?.source ?? "null"
    );
    const safetyInsp = extractProofInspection(
      safety.value,
      safety.kernel.state
    );
    expect(safetyInsp).not.toBeNull();
    expect(safetyInsp?.verdict).toBe("counterexample");
    expect(safetyInsp?.depth).toBe(4);
    expect(safetyInsp?.trace.length).toBe(4);

    const wfs = evalPreset(byId.get("wfs-datalog-cert")?.source ?? "null");
    const wfsInsp = extractProofInspection(wfs.value, wfs.kernel.state);
    expect(wfsInsp).not.toBeNull();
    expect(wfsInsp?.verdict).toBe("proved");
    expect(wfsInsp?.kind).toBe("wfs");
    expect(wfsInsp?.kernelValid).toBe(true);
  });

  it("ignores non-proof plain values and flags tampered certificates as invalid via verifyProof", () => {
    expect(extractProofInspection(42)).toBeNull();
    expect(extractProofInspection({ hello: "world" })).toBeNull();
    const tampered = extractProofInspection({
      cert: { steps: [], tag: "rup" },
      claim: { cnf: [[{ pos: true, v: 1 }]], tag: "rupUnsat" },
    });
    expect(tampered).not.toBeNull();
    expect(tampered?.kernelValid).toBe(false);
  });
});
