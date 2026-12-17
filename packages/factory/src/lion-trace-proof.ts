/**
 * Kernel-checked `invSafe` trace conformance proof certificates built directly on
 * `@lionlang/core`'s `checkSafety`, `verifyProof`, `canonicalSortedJson`, and `sha256Hex`.
 */

import {
  canonicalSortedJson,
  checkSafety,
  type FinSys,
  type ProofCert,
  type ProofClaim,
  sha256Hex,
  verifyProof,
} from "@lionlang/core";

export interface TraceProofCertificate {
  readonly cert: { readonly inv: readonly string[]; readonly tag: "inv" };
  readonly kind: "trace";
  readonly matchedActions: readonly string[];
  readonly revision: string;
  readonly spec: {
    readonly trace: readonly ["quote", readonly unknown[]];
  };
  readonly stateDigests: readonly string[];
  readonly steps: number;
}

const buildTraceFinSys = (
  stateDigests: readonly string[]
): { readonly prop: ReadonlySet<string>; readonly sys: FinSys } => {
  const step = new Map<string, Set<string>>();
  for (let i = 0; i < stateDigests.length; i += 1) {
    const cur = stateDigests[i] as string;
    const next = stateDigests[i + 1] ?? cur;
    step.set(cur, new Set([next]));
  }
  const sys: FinSys = {
    init: new Set(stateDigests.length > 0 ? [stateDigests[0] as string] : []),
    states: stateDigests,
    step,
  };
  return { prop: new Set(stateDigests), sys };
};

/** Constructs a kernel-checked `invSafe` proof certificate binding every concrete trace step. */
export const buildTraceProof = (params: {
  readonly concrete: readonly {
    readonly action?: string;
    readonly state: unknown;
  }[];
  readonly matchedActions: readonly string[];
  readonly revision: string;
}): TraceProofCertificate | null => {
  if (params.concrete.length < 2) {
    return null;
  }
  const stateDigests = params.concrete.map((entry, idx) =>
    sha256Hex(
      canonicalSortedJson({
        action: idx === 0 ? null : (entry.action ?? null),
        index: idx,
        revision: params.revision,
        state: entry.state,
      })
    )
  );
  const { sys, prop } = buildTraceFinSys(stateDigests);
  const checked = checkSafety(sys, prop);
  if (checked.status !== "safe") {
    return null;
  }
  const claim: ProofClaim = { prop, sys, tag: "invSafe" };
  if (checked.cert.tag !== "inv" || !verifyProof(checked.cert, claim).ok) {
    return null;
  }
  return {
    cert: { inv: [...checked.cert.inv], tag: "inv" },
    kind: "trace",
    matchedActions: [...params.matchedActions],
    revision: params.revision,
    spec: { trace: ["quote", params.concrete] },
    stateDigests,
    steps: params.matchedActions.length,
  };
};

/** Independently replays a `TraceProofCertificate` through `@lionlang/core`'s `verifyProof`. */
export const verifyTraceProof = (proof: unknown): boolean => {
  if (typeof proof !== "object" || proof === null || Array.isArray(proof)) {
    return false;
  }
  const p = proof as Partial<TraceProofCertificate>;
  if (
    p.kind !== "trace" ||
    typeof p.revision !== "string" ||
    !Array.isArray(p.matchedActions) ||
    !Array.isArray(p.stateDigests) ||
    !p.spec ||
    !Array.isArray(p.spec.trace) ||
    p.spec.trace[0] !== "quote" ||
    !Array.isArray(p.spec.trace[1]) ||
    !p.cert ||
    p.cert.tag !== "inv" ||
    !Array.isArray(p.cert.inv) ||
    !p.cert.inv.every((x) => typeof x === "string")
  ) {
    return false;
  }
  const concrete = p.spec.trace[1] as readonly {
    readonly action?: string;
    readonly state?: unknown;
  }[];
  if (
    concrete.length < 2 ||
    concrete.length !== p.stateDigests.length ||
    p.matchedActions.length !== concrete.length - 1 ||
    p.steps !== p.matchedActions.length
  ) {
    return false;
  }
  for (let i = 0; i < concrete.length; i += 1) {
    const entry = concrete[i];
    if (i > 0 && entry?.action !== p.matchedActions[i - 1]) {
      return false;
    }
    const expectedDigest = sha256Hex(
      canonicalSortedJson({
        action: i === 0 ? null : (entry?.action ?? null),
        index: i,
        revision: p.revision,
        state: entry?.state,
      })
    );
    if (expectedDigest !== p.stateDigests[i]) {
      return false;
    }
  }
  const { sys, prop } = buildTraceFinSys(p.stateDigests);
  const claim: ProofClaim = { prop, sys, tag: "invSafe" };
  const cert: ProofCert = { inv: new Set(p.cert.inv), tag: "inv" };
  return verifyProof(cert, claim).ok;
};
