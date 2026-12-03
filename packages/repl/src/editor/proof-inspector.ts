// Generated from specs/repl/proof-inspector.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Kernel-verified proof extraction and @lionlang/ui Proof Inspector view for @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { verifyProof } from "@lionlang/core/logic/proof";
import type { UiChild, UiNode, UiProps } from "@lionlang/ui/types";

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
  readonly depth?: number;
  readonly k?: number;
  readonly kernelValid?: boolean;
  readonly kind: string;
  readonly lemmas: readonly ProofLemmaSummary[];
  readonly model?: Readonly<Record<string, unknown>>;
  readonly phase?: string;
  readonly rupClauses?: number;
  readonly rupSteps?: number;
  readonly substeps: readonly ProofSubstepSummary[];
  readonly trace: readonly unknown[];
  readonly verdict: "counterexample" | "proved" | "satisfiable" | "unsat";
}

export interface ProofDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

const PROOF_KINDS = new Set(["array-axiom", "bmc", "cases", "congruence", "dpll-t", "inductive-invariant", "induction", "k-induction", "lemma", "linear", "liveness", "refinement", "rewrite", "rewrite-eq", "rup", "sos", "split", "trivial"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  (((typeof value) === "object") && (value !== null)) && !(Array.isArray(value));

const ui = (kind: UiNode["$ui"], props: UiProps, ...children: readonly (UiChild | null | undefined | false)[]): UiNode =>
  ({ "$ui": kind, "children": children.filter(((c): c is UiChild => ((c !== null) && (c !== undefined)) && (c !== false))), props });

const proofKindOf = (proof: unknown): string => {
  if (isRecord(proof)) {
    {
      if ((typeof proof.kind) === "string") {
        return proof.kind;
      }
      if ((("weights" in proof) || ("constraints" in proof)) || ("multipliers" in proof)) {
        return "farkas";
      }
      if (("left" in proof) && ("right" in proof)) {
        return "split";
      }
    }
  }
  return "certificate";
};

const summarizeLemmaDetail = (cert: unknown): string => {
  if (!(isRecord(cert))) {
    return String(cert);
  }
  const kind = proofKindOf(cert);
  if (kind === "array-axiom") {
    return `${String(cert.rule)} · ${String(cert.readOp)}(${String(cert.writeOp)})`;
  }
  if ((kind === "congruence") && Array.isArray(cert.disequality)) {
    return `${String(cert.disequality[0])} = ${String(cert.disequality[1])}`;
  }
  if (kind === "sos") {
    {
      const terms = Array.isArray(cert.monomials) ? cert.monomials.length : 0;
      return `sum-of-squares (${terms} even monomials)`;
    }
  }
  if ((kind === "linear") || (kind === "farkas")) {
    return "Farkas linear contradiction";
  }
  if ((kind === "split") || (kind === "cases")) {
    return "branch-and-bound split proof";
  }
  return kind;
};

const extractDpllTLemmas = (proof: unknown): readonly ProofLemmaSummary[] => {
  if (!(((isRecord(proof) && (proof.kind === "dpll-t")) && Array.isArray(proof.lemmas)))) {
    return [];
  }
  return proof.lemmas.map(((entry, index) => {
  const rec = isRecord(entry) ? entry : {  };
  const clause = Array.isArray(rec.clause) ? rec.clause.filter(((n): n is number => (typeof n) === "number")) : [];
  const cert = rec.certificate;
  return { clause, "detail": summarizeLemmaDetail(cert), index, "kind": proofKindOf(cert), "valid": verifyProof(cert) };
}));
};

const makeSubstep = (label: string, proof: unknown): ProofSubstepSummary =>
  ({ "kind": proofKindOf(proof), label, "valid": verifyProof(proof) });

const extractSubsteps = (proof: unknown): readonly ProofSubstepSummary[] => {
  if (!(isRecord(proof))) {
    return [];
  }
  if (proof.kind === "inductive-invariant") {
    {
      const steps = [makeSubstep("Initiation", proof.initiation), makeSubstep("Consecution (1-step)", proof.consecution)];
      if (proof.safety !== undefined) {
        steps.push(makeSubstep("Safety", proof.safety));
      }
      return steps;
    }
  }
  if ((proof.kind === "k-induction") && Array.isArray(proof.base)) {
    {
      const steps = (proof.base.filter(isRecord)).map(((item) => makeSubstep(`Base s${String((item.depth ?? "?"))}`, item.proof)));
      steps.push(makeSubstep(`Consecution (${String(proof.k)}-step)`, proof.consecution));
      if (proof.safety !== undefined) {
        steps.push(makeSubstep("Safety", proof.safety));
      }
      return steps;
    }
  }
  if ((proof.kind === "bmc") && Array.isArray(proof.steps)) {
    return (proof.steps.filter(isRecord)).map(((item) => makeSubstep(`Depth ${String((item.depth ?? "?"))}`, item.proof)));
  }
  return [];
};

const extractTrace = (result: Record<string, unknown>): readonly unknown[] => {
  if (Array.isArray(result.trace)) {
    return result.trace;
  }
  const ce = result.counterexample;
  if (Array.isArray(ce)) {
    return ce;
  }
  if (isRecord(ce)) {
    {
      if (Array.isArray(ce.states)) {
        return ce.states;
      }
      if (("from" in ce) && ("to" in ce)) {
        return [ce.from, ce.to];
      }
      if (Array.isArray(ce.prefix) || Array.isArray(ce.cycle)) {
        {
          const prefix = Array.isArray(ce.prefix) ? ce.prefix : [];
          const cycle = Array.isArray(ce.cycle) ? ce.cycle : [];
          return [...(prefix), ...(cycle)];
        }
      }
      return [ce];
    }
  }
  return [];
};

const resolveVerdict = (result: Record<string, unknown>): ProofInspection["verdict"] => {
  if (result.satisfiable === true) {
    return "satisfiable";
  }
  if (result.satisfiable === false) {
    return "unsat";
  }
  return result.proved === true ? "proved" : "counterexample";
};

const extractRupStats = (proofObj: unknown): { readonly rupClauses?: number; readonly rupSteps?: number } => {
  if (!((isRecord(proofObj) && isRecord(proofObj.rup)))) {
    return {  };
  }
  return { ...((Array.isArray(proofObj.rup.clauses) ? { "rupClauses": proofObj.rup.clauses.length } : {  })), ...((Array.isArray(proofObj.rup.proof) ? { "rupSteps": proofObj.rup.proof.length } : {  })) };
};

export const extractProofInspection = (value: unknown): ProofInspection | null => {
  if (!(isRecord(value))) {
    return null;
  }
  const hasProved = (typeof value.proved) === "boolean";
  const hasSat = (typeof value.satisfiable) === "boolean";
  const hasProofField = ("proof" in value) && (value.proof !== undefined);
  const isDirectProof = ((typeof value.kind) === "string") && PROOF_KINDS.has(value.kind);
  if (!((((hasProved || hasSat) || hasProofField) || isDirectProof))) {
    return null;
  }
  const proofObj = hasProofField ? value.proof : (isDirectProof ? value : null);
  const verdict = resolveVerdict(value);
  const kernelValid = proofObj === null ? undefined : verifyProof(proofObj);
  const kind = proofObj === null ? ((typeof value.phase) === "string" ? value.phase : verdict) : proofKindOf(proofObj);
  const model = isRecord(value.model) ? value.model : undefined;
  const trace = extractTrace(value);
  const lemmas = extractDpllTLemmas(proofObj);
  const substeps = extractSubsteps(proofObj);
  const rupStats = extractRupStats(proofObj);
  return { ...(((typeof value.depth) === "number" ? { "depth": value.depth } : {  })), ...(((typeof value.k) === "number" ? { "k": value.k } : {  })), ...((kernelValid === undefined ? {  } : { kernelValid })), kind, lemmas, ...((model === undefined ? {  } : { model })), ...(((typeof value.phase) === "string" ? { "phase": value.phase } : {  })), ...(rupStats), substeps, trace, verdict };
};

const formatCell = (value: unknown): string => {
  if ((typeof value) === "string") {
    return value;
  }
  if (((typeof value) === "number") || ((typeof value) === "boolean")) {
    return String(value);
  }
  return JSON.stringify(value);
};

export const buildProofResultUi = (inspection: ProofInspection, raw: string, traceStep = 0): UiNode => {
  const verdictTone = (inspection.verdict === "proved") || (inspection.verdict === "unsat") ? "ok" : (inspection.verdict === "counterexample" ? "error" : "accent");
  const clampedStep = inspection.trace.length > 0 ? Math.max(0, Math.min((inspection.trace.length - 1), traceStep)) : 0;
  const currentTraceState = inspection.trace[clampedStep];
  const headerBadges: UiNode[] = [ui("badge", { "id": "proof-verdict", "tone": verdictTone }, inspection.verdict.toUpperCase()), ui("badge", { "id": "proof-kind", "tone": "muted" }, inspection.kind)];
  if (inspection.kernelValid !== undefined) {
    headerBadges.push(ui("badge", { "id": "proof-kernel-valid", "tone": (inspection.kernelValid ? "ok" : "error") }, (inspection.kernelValid ? "kernel valid" : "kernel INVALID")));
  }
  if (inspection.k !== undefined) {
    headerBadges.push(ui("badge", { "id": "proof-k", "tone": "accent" }, `k = ${inspection.k}`));
  }
  if (inspection.depth !== undefined) {
    headerBadges.push(ui("badge", { "id": "proof-depth", "tone": "muted" }, `depth = ${inspection.depth}`));
  }
  const children: UiNode[] = [ui("row", { "gap": "sm", "id": "proof-badges" }, ...(headerBadges))];
  if ((inspection.rupClauses !== undefined) || (inspection.rupSteps !== undefined)) {
    children.push(ui("kv", { "columns": 2, "id": "proof-rup-stats", "items": [{ "label": "CNF Clauses", "mono": true, "value": String((inspection.rupClauses ?? 0)) }, { "label": "RUP Steps", "mono": true, "value": String((inspection.rupSteps ?? 0)) }] }));
  }
  if (inspection.lemmas.length > 0) {
    children.push(ui("table", { "columns": [{ "key": "index", "label": "#" }, { "key": "kind", "label": "Theory" }, { "key": "detail", "label": "Lemma" }, { "key": "status", "label": "Kernel" }], "id": "proof-lemmas-table", "rowKey": "index", "rows": inspection.lemmas.map(((lemma) => ({ "detail": lemma.detail, "index": String((lemma.index + 1)), "kind": lemma.kind, "status": (lemma.valid ? "valid" : "invalid") }))), "title": `Theory Lemmas (${inspection.lemmas.length})` }));
  }
  if (inspection.substeps.length > 0) {
    children.push(ui("table", { "columns": [{ "key": "label", "label": "Step" }, { "key": "kind", "label": "Certificate" }, { "key": "status", "label": "Kernel" }], "id": "proof-substeps-table", "rowKey": "label", "rows": inspection.substeps.map(((sub) => ({ "kind": sub.kind, "label": sub.label, "status": (sub.valid ? "valid" : "invalid") }))), "title": `Induction / BMC Sub-Proofs (${inspection.substeps.length})` }));
  }
  if (inspection.model && ((Object.keys(inspection.model)).length > 0)) {
    children.push(ui("kv", { "columns": 2, "id": "proof-model-kv", "items": (Object.entries(inspection.model)).map((([k, v]) => ({ "label": k, "mono": true, "value": formatCell(v) }))), "title": "Model Assignment" }));
  }
  if (inspection.trace.length > 0) {
    {
      const stateEntries = isRecord(currentTraceState) ? Object.entries(currentTraceState) : [["state", currentTraceState]];
      children.push(ui("card", { "id": "proof-trace-card", "subtitle": `Step s${clampedStep} of ${inspection.trace.length - 1}`, "title": "Counterexample Trace", "tone": "error" }, ui("row", { "gap": "sm", "id": "proof-trace-controls" }, ui("button", { "action": { "step": Math.max(0, (clampedStep - 1)), "type": "proof-trace-step" }, "disabled": (clampedStep <= 0), "id": "proof-trace-prev", "label": "Previous state", "variant": "ghost" }), ui("button", { "action": { "step": Math.min((inspection.trace.length - 1), (clampedStep + 1)), "type": "proof-trace-step" }, "disabled": (clampedStep >= (inspection.trace.length - 1)), "id": "proof-trace-next", "label": "Next state", "variant": "ghost" })), ui("kv", { "columns": 2, "id": "proof-trace-kv", "items": stateEntries.map((([k, v]) => ({ "label": k, "mono": true, "value": formatCell(v) }))) })));
    }
  }
  children.push(ui("accordion", { "id": "proof-raw-json", "open": false, "title": "Raw JSON" }, ui("code", { "className": "result-code", "id": "proof-raw-code" }, raw)));
  return ui("stack", { "gap": "sm", "id": "proof-inspector-root" }, ...(children));
};

export const PROOF_DEMO_PRESETS: readonly ProofDemoPreset[] = [{ "description": "QF_AUFLIA arrays + Nelson-Oppen equality sharing with kernel-checked DPLL(T) proof", "id": "dpllt-arrays", "label": "DPLL(T) Arrays + Nelson-Oppen", "source": `${JSON.stringify(["proof/smt", ["quote", ["and", ["=", "b", ["store", "a", "i", 10]], ["<=", "i", "j"], ["<=", "j", "i"], ["<", ["select", "b", "j"], 10]]]], null, 2)}\n` }, { "description": "Automated k-induction (k=2) on a 2-stage pipeline that fails 1-induction", "id": "k-induction-pipeline", "label": "k-Induction Pipeline (k=2)", "source": `${JSON.stringify(["proof/invariant", { "init": ["lambda", ["s"], ["and", ["=", ["object/get", "s", "a"], 0], ["=", ["object/get", "s", "b"], 0]]], "invariant": ["lambda", ["s"], ["number/greaterThanOrEqualTo", ["object/get", "s", "b"], 0]], "k": 3, "next": ["lambda", ["s", "s2"], ["and", ["=", ["object/get", "s2", "a"], 1], ["=", ["object/get", "s2", "b"], ["object/get", "s", "a"]]]], "vars": { "a": "value/integer?", "b": "value/integer?" } }], null, 2)}\n` }, { "description": "Symbolic BMC discovering a concrete 3-step counterexample trace (s0 → s1 → s2)", "id": "bmc-counterexample", "label": "BMC Counterexample Trace", "source": `${JSON.stringify(["proof/bmc", { "depth": 4, "init": ["lambda", ["s"], ["and", ["=", ["object/get", "s", "count"], 0], ["=", ["object/get", "s", "limit"], 2]]], "next": ["lambda", ["s", "s2"], ["and", ["=", ["object/get", "s2", "count"], ["number/add", ["object/get", "s", "count"], 1]], ["=", ["object/get", "s2", "limit"], ["object/get", "s", "limit"]]]], "property": ["lambda", ["s"], ["number/lessThan", ["object/get", "s", "count"], ["object/get", "s", "limit"]]], "vars": { "count": "value/integer?", "limit": "value/integer?" } }], null, 2)}\n` }];
