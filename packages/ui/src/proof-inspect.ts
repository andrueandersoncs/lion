/**
 * Shared DOM-free proof certificate classification, lemma/substep extraction, and badge/status summary used by @lionlang/ui, @lionlang/repl, and @lionlang/site-runtime.
 */

import { isRecord } from "./types.ts";

export interface ProofLemmaSummary {
  readonly clause: readonly number[];
  readonly detail: string;
  readonly index: number;
  readonly kind: string;
  readonly valid: boolean;
}

export interface ProofSubstepSummary {
  readonly kind: string;
  readonly label: string;
  readonly valid: boolean;
}

export interface ProofInspection {
  readonly depth?: number | undefined;
  readonly k?: number | undefined;
  readonly kernelValid?: boolean | undefined;
  readonly kind: string;
  readonly lemmas: readonly ProofLemmaSummary[];
  readonly model?: Readonly<Record<string, unknown>> | undefined;
  readonly phase?: string | undefined;
  readonly rupClauses?: number | undefined;
  readonly rupSteps?: number | undefined;
  readonly substeps: readonly ProofSubstepSummary[];
  readonly trace: readonly unknown[];
  readonly verdict: "counterexample" | "proved" | "satisfiable" | "unsat";
}

export const PROOF_CERTIFICATE_KINDS: ReadonlySet<string> = new Set([
  "array-axiom",
  "bmc",
  "cases",
  "congruence",
  "dpll-t",
  "inductive-invariant",
  "induction",
  "k-induction",
  "lemma",
  "linear",
  "liveness",
  "refinement",
  "rewrite",
  "rewrite-eq",
  "rup",
  "sos",
  "split",
  "trivial",
]);

/** Pure helper mapping explicit kind string or certificate structural flags to a canonical proof kind label. */
export const classifyProofKindTag = (
  explicitKind: string,
  hasFarkasFields: boolean,
  hasSplitFields: boolean
): string => {
  if (explicitKind !== "") {
    return explicitKind;
  }
  if (hasFarkasFields) {
    return "farkas";
  }
  if (hasSplitFields) {
    return "split";
  }
  return "certificate";
};

/** Determines the canonical certificate kind label for an arbitrary proof object. */
export const proofKindOf = (proof: unknown): string => {
  if (isRecord(proof)) {
    const explicitKind = typeof proof.kind === "string" ? proof.kind : "";
    const hasFarkas =
      "weights" in proof || "constraints" in proof || "multipliers" in proof;
    const hasSplit = "left" in proof && "right" in proof;
    return classifyProofKindTag(explicitKind, hasFarkas, hasSplit);
  }
  return "certificate";
};

/** Formats a concise human-readable explanation for a single theory lemma or sub-certificate. */
export const summarizeLemmaDetail = (cert: unknown): string => {
  if (!isRecord(cert)) {
    return String(cert);
  }
  const kind = proofKindOf(cert);
  if (kind === "array-axiom") {
    return `${String(cert.rule)} · ${String(cert.readOp)}(${String(cert.writeOp)})`;
  }
  if (kind === "congruence" && Array.isArray(cert.disequality)) {
    return `${String(cert.disequality[0])} = ${String(cert.disequality[1])}`;
  }
  if (kind === "sos") {
    const terms = Array.isArray(cert.monomials) ? cert.monomials.length : 0;
    return `sum-of-squares (${terms} even monomials)`;
  }
  if (kind === "linear" || kind === "farkas") {
    return "Farkas linear contradiction";
  }
  if (kind === "split" || kind === "cases") {
    return "branch-and-bound split proof";
  }
  return kind;
};

/** Classifies a proof result record into a [label, tone] badge tuple for UI rendering. */
export const classifyProofBadge = (
  data: Readonly<Record<string, unknown>> | null,
  validProp: unknown = undefined
): readonly [label: string, tone: string] => {
  if (validProp === true) {
    return ["kernel verified", "is-ok"];
  }
  if (data?.kind === "optimize") {
    if (data.status === "optimal") {
      return validProp === false
        ? ["tampered", "is-error"]
        : ["optimal certified", "is-ok"];
    }
    const statusText =
      typeof data.status === "string" ? data.status : "optimize";
    return [statusText, "is-warn"];
  }
  if (data?.holds === true || data?.refines === true) {
    return ["proved", "is-ok"];
  }
  if (data?.holds === false || data?.refines === false) {
    return ["counterexample", "is-error"];
  }
  if (data?.satisfiable === false) {
    return ["unsat · proved", "is-ok"];
  }
  if (data?.satisfiable === true && !("min" in data)) {
    return ["sat · counterexample", "is-error"];
  }
  if (data?.proved === true) {
    return ["proved", "is-ok"];
  }
  if (data?.proved === false) {
    return ["refuted", "is-error"];
  }
  if (data !== null && "min" in data && "max" in data) {
    return validProp === false
      ? ["bound failed", "is-error"]
      : ["exact bounds", "is-ok"];
  }
  return ["unchecked", "is-muted"];
};

/** Summarizes a proof certificate record into { ok, text } for Markdown and static summaries. */
export const summarizeProofStatus = (
  data: unknown
): { readonly ok: boolean; readonly text: string } => {
  if (!isRecord(data)) {
    return { ok: false, text: "unknown" };
  }
  if (data.proved === true || data.holds === true || data.refines === true) {
    return { ok: true, text: "verified" };
  }
  if (data.status === "unsat") {
    return { ok: true, text: "unsat (verified)" };
  }
  if (data.proved === false || data.holds === false || data.refines === false) {
    return { ok: false, text: "refuted" };
  }
  const fallback = data.kind ?? data.status ?? "certificate";
  const text = typeof fallback === "string" ? fallback : "certificate";
  return { ok: true, text: text || "certificate" };
};

const extractDpllTLemmas = (
  proof: unknown,
  checkCert: (cert: unknown) => boolean
): readonly ProofLemmaSummary[] => {
  if (
    !(isRecord(proof) && proof.kind === "dpll-t" && Array.isArray(proof.lemmas))
  ) {
    return [];
  }
  return proof.lemmas.map((entry, index) => {
    const rec = isRecord(entry) ? entry : {};
    const clause = (
      Array.isArray(rec.clause)
        ? rec.clause.filter((n) => typeof n === "number")
        : []
    ) as readonly number[];
    const cert = rec.certificate;
    return {
      clause,
      detail: summarizeLemmaDetail(cert),
      index,
      kind: proofKindOf(cert),
      valid: checkCert(cert),
    };
  });
};

const extractSubsteps = (
  proof: unknown,
  checkCert: (cert: unknown) => boolean
): readonly ProofSubstepSummary[] => {
  if (!isRecord(proof)) {
    return [];
  }
  const mkStep = (label: string, cert: unknown) => ({
    kind: proofKindOf(cert),
    label,
    valid: checkCert(cert),
  });
  if (proof.kind === "inductive-invariant") {
    const steps = [
      mkStep("Initiation", proof.initiation),
      mkStep("Consecution (1-step)", proof.consecution),
    ];
    if (proof.safety !== undefined) {
      steps.push(mkStep("Safety", proof.safety));
    }
    return steps;
  }
  if (proof.kind === "k-induction" && Array.isArray(proof.base)) {
    const steps = proof.base
      .filter(isRecord)
      .map((item) => mkStep(`Base s${String(item.depth ?? "?")}`, item.proof));
    steps.push(
      mkStep(`Consecution (${String(proof.k)}-step)`, proof.consecution)
    );
    if (proof.safety !== undefined) {
      steps.push(mkStep("Safety", proof.safety));
    }
    return steps;
  }
  if (proof.kind === "bmc" && Array.isArray(proof.steps)) {
    return proof.steps
      .filter(isRecord)
      .map((item) => mkStep(`Depth ${String(item.depth ?? "?")}`, item.proof));
  }
  return [];
};

/** Inspects an evaluation result containing a Lion proof certificate or counterexample, optionally verifying certificates via verifyCert. */
export const inspectProofCertificate = (
  value: unknown,
  verifyCert: ((cert: unknown) => boolean) | undefined = undefined
): ProofInspection | null => {
  if (!isRecord(value)) {
    return null;
  }
  const checkCert =
    verifyCert === undefined ? (_cert: unknown) => true : verifyCert;
  const hasDirectProof =
    typeof value.kind === "string" && PROOF_CERTIFICATE_KINDS.has(value.kind);
  const hasEnvelope =
    "proved" in value ||
    "holds" in value ||
    "satisfiable" in value ||
    "proof" in value;
  if (!(hasDirectProof || hasEnvelope)) {
    return null;
  }
  const proofObj = hasDirectProof ? value : value.proof;
  const hasProof = isRecord(proofObj);
  const kind = hasProof
    ? proofKindOf(proofObj)
    : typeof value.kind === "string"
      ? value.kind
      : Array.isArray(value.trace)
        ? "bmc"
        : "satisfiable" in value
          ? "smt"
          : "proof";
  const kernelValid =
    hasProof && verifyCert !== undefined ? verifyCert(proofObj) : undefined;
  let verdict = "proved" as ProofInspection["verdict"];
  if (value.proved === false || value.holds === false) {
    verdict = "counterexample";
  }
  if (value.satisfiable === true) {
    verdict = "satisfiable";
  }
  if (value.satisfiable === false) {
    verdict = "unsat";
  }
  const trace = Array.isArray(value.trace)
    ? value.trace
    : Array.isArray(value.counterexample)
      ? value.counterexample
      : [];
  const model = isRecord(value.model)
    ? value.model
    : isRecord(value.counterexample)
      ? value.counterexample
      : undefined;
  const rup =
    hasProof && isRecord(proofObj.rup)
      ? proofObj.rup
      : hasProof && proofObj.kind === "rup"
        ? proofObj
        : undefined;
  const rupSteps =
    rup && Array.isArray(rup.proof)
      ? rup.proof.length
      : rup && Array.isArray(rup.steps)
        ? rup.steps.length
        : undefined;
  const rupClauses =
    rup && Array.isArray(rup.clauses) ? rup.clauses.length : undefined;
  return {
    depth: typeof value.depth === "number" ? value.depth : undefined,
    k:
      hasProof && typeof proofObj.k === "number"
        ? proofObj.k
        : typeof value.k === "number"
          ? value.k
          : undefined,
    kernelValid,
    kind,
    lemmas: extractDpllTLemmas(proofObj, checkCert),
    model,
    phase: typeof value.phase === "string" ? value.phase : undefined,
    rupClauses,
    rupSteps,
    substeps: extractSubsteps(proofObj, checkCert),
    trace,
    verdict,
  };
};
