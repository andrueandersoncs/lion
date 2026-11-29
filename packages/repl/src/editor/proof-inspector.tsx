import { verifyProof } from "@lionlang/core/logic/proof";
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XCircleIcon,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const PROOF_KINDS = new Set([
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

export const PROOF_DEMO_PRESETS: readonly ProofDemoPreset[] = [
  {
    description:
      "QF_AUFLIA arrays + Nelson-Oppen equality sharing with kernel-checked DPLL(T) proof",
    id: "dpllt-arrays",
    label: "DPLL(T) Arrays + Nelson-Oppen",
    source: `${JSON.stringify(
      [
        "proof/smt",
        [
          "quote",
          [
            "and",
            ["=", "b", ["store", "a", "i", 10]],
            ["<=", "i", "j"],
            ["<=", "j", "i"],
            ["<", ["select", "b", "j"], 10],
          ],
        ],
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Automated k-induction (k=2) on a 2-stage pipeline that fails 1-induction",
    id: "k-induction-pipeline",
    label: "k-Induction Pipeline (k=2)",
    source: `${JSON.stringify(
      [
        "proof/invariant",
        {
          init: [
            "lambda",
            ["s"],
            [
              "and",
              ["=", ["object/get", "s", "a"], 0],
              ["=", ["object/get", "s", "b"], 0],
            ],
          ],
          invariant: [
            "lambda",
            ["s"],
            ["number/greaterThanOrEqualTo", ["object/get", "s", "b"], 0],
          ],
          k: 3,
          next: [
            "lambda",
            ["s", "s2"],
            [
              "and",
              ["=", ["object/get", "s2", "a"], 1],
              ["=", ["object/get", "s2", "b"], ["object/get", "s", "a"]],
            ],
          ],
          vars: { a: "value/integer?", b: "value/integer?" },
        },
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Symbolic BMC discovering a concrete 3-step counterexample trace (s0 → s1 → s2)",
    id: "bmc-counterexample",
    label: "BMC Counterexample Trace",
    source: `${JSON.stringify(
      [
        "proof/bmc",
        {
          depth: 4,
          init: [
            "lambda",
            ["s"],
            [
              "and",
              ["=", ["object/get", "s", "count"], 0],
              ["=", ["object/get", "s", "limit"], 2],
            ],
          ],
          next: [
            "lambda",
            ["s", "s2"],
            [
              "and",
              [
                "=",
                ["object/get", "s2", "count"],
                ["number/add", ["object/get", "s", "count"], 1],
              ],
              [
                "=",
                ["object/get", "s2", "limit"],
                ["object/get", "s", "limit"],
              ],
            ],
          ],
          property: [
            "lambda",
            ["s"],
            [
              "number/lessThan",
              ["object/get", "s", "count"],
              ["object/get", "s", "limit"],
            ],
          ],
          vars: { count: "value/integer?", limit: "value/integer?" },
        },
      ],
      null,
      2
    )}\n`,
  },
];

const proofKindOf = (proof: unknown): string => {
  if (isRecord(proof)) {
    if (typeof proof.kind === "string") {
      return proof.kind;
    }
    if (
      "weights" in proof ||
      "constraints" in proof ||
      "multipliers" in proof
    ) {
      return "farkas";
    }
    if ("left" in proof && "right" in proof) {
      return "split";
    }
  }
  return "certificate";
};

const summarizeLemmaDetail = (cert: unknown): string => {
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

const extractDpllTLemmas = (proof: unknown): readonly ProofLemmaSummary[] => {
  if (
    !(isRecord(proof) && proof.kind === "dpll-t" && Array.isArray(proof.lemmas))
  ) {
    return [];
  }
  return proof.lemmas.map((entry, index) => {
    const rec = isRecord(entry) ? entry : {};
    const clause = Array.isArray(rec.clause)
      ? rec.clause.filter((n): n is number => typeof n === "number")
      : [];
    const cert = rec.certificate;
    return {
      clause,
      detail: summarizeLemmaDetail(cert),
      index,
      kind: proofKindOf(cert),
      valid: verifyProof(cert),
    };
  });
};

const makeSubstep = (label: string, proof: unknown): ProofSubstepSummary => ({
  kind: proofKindOf(proof),
  label,
  valid: verifyProof(proof),
});

const extractSubsteps = (proof: unknown): readonly ProofSubstepSummary[] => {
  if (!isRecord(proof)) {
    return [];
  }
  if (proof.kind === "inductive-invariant") {
    const steps = [
      makeSubstep("Initiation", proof.initiation),
      makeSubstep("Consecution (1-step)", proof.consecution),
    ];
    if (proof.safety !== undefined) {
      steps.push(makeSubstep("Safety", proof.safety));
    }
    return steps;
  }
  if (proof.kind === "k-induction" && Array.isArray(proof.base)) {
    const steps = proof.base
      .filter(isRecord)
      .map((item) =>
        makeSubstep(`Base s${String(item.depth ?? "?")}`, item.proof)
      );
    steps.push(
      makeSubstep(`Consecution (${String(proof.k)}-step)`, proof.consecution)
    );
    if (proof.safety !== undefined) {
      steps.push(makeSubstep("Safety", proof.safety));
    }
    return steps;
  }
  if (proof.kind === "bmc" && Array.isArray(proof.steps)) {
    return proof.steps
      .filter(isRecord)
      .map((item) =>
        makeSubstep(`Depth ${String(item.depth ?? "?")}`, item.proof)
      );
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
    if (Array.isArray(ce.states)) {
      return ce.states;
    }
    if ("from" in ce && "to" in ce) {
      return [ce.from, ce.to];
    }
    if (Array.isArray(ce.prefix) || Array.isArray(ce.cycle)) {
      const prefix = Array.isArray(ce.prefix) ? ce.prefix : [];
      const cycle = Array.isArray(ce.cycle) ? ce.cycle : [];
      return [...prefix, ...cycle];
    }
    return [ce];
  }
  return [];
};

const resolveVerdict = (
  result: Record<string, unknown>
): ProofInspection["verdict"] => {
  if (result.satisfiable === true) {
    return "satisfiable";
  }
  if (result.satisfiable === false) {
    return "unsat";
  }
  return result.proved === true ? "proved" : "counterexample";
};

const extractRupStats = (
  proofObj: unknown
): { readonly rupClauses?: number; readonly rupSteps?: number } => {
  if (!(isRecord(proofObj) && isRecord(proofObj.rup))) {
    return {};
  }
  return {
    ...(Array.isArray(proofObj.rup.clauses)
      ? { rupClauses: proofObj.rup.clauses.length }
      : {}),
    ...(Array.isArray(proofObj.rup.proof)
      ? { rupSteps: proofObj.rup.proof.length }
      : {}),
  };
};

/**
 * Recognizes results from `proof/smt`, `proof/invariant`, `proof/bmc`,
 * `proof/liveness`, `proof/prove`, `proof/sat`, `proof/simp`, `proof/refines`,
 * or standalone certificates and summarizes them with an independent
 * `verifyProof` check.
 */
export const extractProofInspection = (
  result: unknown
): ProofInspection | null => {
  if (!isRecord(result)) {
    return null;
  }
  const isStandaloneCert =
    typeof result.kind === "string" && PROOF_KINDS.has(result.kind);
  const isProofOutcome =
    typeof result.proved === "boolean" ||
    typeof result.satisfiable === "boolean";
  if (!(isStandaloneCert || isProofOutcome)) {
    return null;
  }
  const proofObj = isStandaloneCert ? result : result.proof;
  const hasProof = proofObj !== undefined;
  const model = isRecord(result.model) ? result.model : undefined;
  return {
    ...(typeof result.depth === "number" ? { depth: result.depth } : {}),
    ...(typeof result.k === "number" ? { k: result.k } : {}),
    ...(hasProof ? { kernelValid: verifyProof(proofObj) } : {}),
    kind: hasProof ? proofKindOf(proofObj) : "smt-model",
    lemmas: extractDpllTLemmas(proofObj),
    ...(model === undefined ? {} : { model }),
    ...(typeof result.phase === "string" ? { phase: result.phase } : {}),
    ...extractRupStats(proofObj),
    substeps: extractSubsteps(proofObj),
    trace: extractTrace(result),
    verdict: isStandaloneCert ? "proved" : resolveVerdict(result),
  };
};

const formatCell = (value: unknown): string => {
  if (value === undefined) {
    return "—";
  }
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
};

function CounterexampleTraceViewer({
  trace,
}: {
  readonly trace: readonly unknown[];
}) {
  const [step, setStep] = useState(0);
  const bounded = Math.min(step, Math.max(0, trace.length - 1));
  const current = trace[bounded];
  const prev = bounded > 0 ? trace[bounded - 1] : undefined;
  const entries: readonly (readonly [string, unknown])[] = isRecord(current)
    ? Object.entries(current)
    : [["state", current]];
  const stepTabs = trace.map((state, stepIndex) => ({
    id: `${stepIndex}:${formatCell(state)}`,
    stepIndex,
  }));

  return (
    <section
      aria-label="Counterexample trace explorer"
      className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-xs uppercase tracking-wide">
            Counterexample Trace
          </span>
          <Badge variant="outline">
            Step {bounded} of {trace.length - 1}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button
            aria-label="Previous trace step"
            disabled={bounded === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            size="icon-sm"
            type="button"
            variant="outline"
          >
            <ChevronLeftIcon className="size-3.5" />
          </Button>
          {stepTabs.map((tab) => (
            <Button
              key={tab.id}
              onClick={() => setStep(tab.stepIndex)}
              size="sm"
              type="button"
              variant={tab.stepIndex === bounded ? "default" : "outline"}
            >
              s{tab.stepIndex}
            </Button>
          ))}
          <Button
            aria-label="Next trace step"
            disabled={bounded >= trace.length - 1}
            onClick={() => setStep((s) => Math.min(trace.length - 1, s + 1))}
            size="icon-sm"
            type="button"
            variant="outline"
          >
            <ChevronRightIcon className="size-3.5" />
          </Button>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {entries.map(([field, val]) => {
          const prevVal = isRecord(prev) ? prev[field] : undefined;
          const changed =
            bounded > 0 && JSON.stringify(prevVal) !== JSON.stringify(val);
          return (
            <div
              className={`rounded border px-2.5 py-1.5 font-mono text-xs ${
                changed
                  ? "border-amber-500/60 bg-amber-500/10"
                  : "bg-background"
              }`}
              key={field}
            >
              <dt className="text-[11px] text-muted-foreground">{field}</dt>
              <dd className="font-semibold">
                {formatCell(val)}
                {changed ? (
                  <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                    (was {formatCell(prevVal)})
                  </span>
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function verdictBadgeProps(verdict: ProofInspection["verdict"]): {
  readonly className: string;
  readonly label: string;
} {
  if (verdict === "proved" || verdict === "unsat") {
    return {
      className:
        "border-emerald-600/40 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300",
      label: verdict === "unsat" ? "UNSAT · PROVED" : "PROVED",
    };
  }
  if (verdict === "satisfiable") {
    return {
      className:
        "border-sky-600/40 bg-sky-600/15 text-sky-700 dark:text-sky-300",
      label: "SATISFIABLE",
    };
  }
  return {
    className:
      "border-rose-600/40 bg-rose-600/15 text-rose-700 dark:text-rose-300",
    label: "COUNTEREXAMPLE FOUND",
  };
}

export function ProofResultView({
  inspection,
  raw,
}: {
  readonly inspection: ProofInspection;
  readonly raw: string;
}) {
  const verdictUi = verdictBadgeProps(inspection.verdict);
  return (
    <section
      aria-label="Proof and SMT inspector"
      className="flex flex-col gap-3"
      data-testid="proof-inspector"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={verdictUi.className} variant="outline">
          {inspection.verdict === "counterexample" ? (
            <ShieldAlertIcon className="mr-1 size-3.5" />
          ) : (
            <ShieldCheckIcon className="mr-1 size-3.5" />
          )}
          {verdictUi.label}
        </Badge>
        <Badge variant="secondary">{inspection.kind}</Badge>
        {inspection.k === undefined ? null : (
          <Badge variant="outline">k = {inspection.k}</Badge>
        )}
        {inspection.depth === undefined ? null : (
          <Badge variant="outline">depth = {inspection.depth}</Badge>
        )}
        {inspection.phase === undefined ? null : (
          <Badge variant="outline">phase: {inspection.phase}</Badge>
        )}
        {inspection.kernelValid === undefined ? null : (
          <Badge
            className={
              inspection.kernelValid
                ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300"
                : "border-rose-600/40 bg-rose-600/10 text-rose-700 dark:text-rose-300"
            }
            data-testid="kernel-verify-badge"
            variant="outline"
          >
            {inspection.kernelValid ? (
              <CheckCircle2Icon className="mr-1 size-3.5" />
            ) : (
              <XCircleIcon className="mr-1 size-3.5" />
            )}
            {inspection.kernelValid
              ? "Kernel Verified (proof/valid?)"
              : "Invalid Certificate"}
          </Badge>
        )}
      </div>

      {inspection.substeps.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <h4 className="font-semibold text-xs uppercase tracking-wide">
            Verification Obligations
          </h4>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {inspection.substeps.map((sub) => (
              <div
                className="flex items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5 text-xs"
                key={sub.label}
              >
                <span className="font-medium">{sub.label}</span>
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary">{sub.kind}</Badge>
                  {sub.valid ? (
                    <CheckCircle2Icon className="size-3.5 text-emerald-600" />
                  ) : (
                    <XCircleIcon className="size-3.5 text-rose-600" />
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {inspection.lemmas.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-semibold text-xs uppercase tracking-wide">
              DPLL(T) Learned Theory Lemmas ({inspection.lemmas.length})
            </h4>
            {inspection.rupClauses === undefined ? null : (
              <Badge variant="outline">
                RUP: {inspection.rupClauses} clauses →{" "}
                {inspection.rupSteps ?? 0} steps → □
              </Badge>
            )}
          </div>
          <ul className="flex flex-col gap-1">
            {inspection.lemmas.map((lemma) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5 text-xs"
                key={`lemma-${lemma.index}`}
              >
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{lemma.kind}</Badge>
                  <span>{lemma.detail}</span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                  <span>[{lemma.clause.join(", ")}]</span>
                  {lemma.valid ? (
                    <CheckCircle2Icon className="size-3.5 text-emerald-600" />
                  ) : (
                    <XCircleIcon className="size-3.5 text-rose-600" />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {inspection.model === undefined ? null : (
        <section className="flex flex-col gap-1.5">
          <h4 className="flex items-center gap-1.5 font-semibold text-xs uppercase tracking-wide">
            <SparklesIcon className="size-3.5" />
            Satisfying Model
          </h4>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {Object.entries(inspection.model).map(([k, v]) => (
              <div
                className="rounded border bg-background px-2.5 py-1.5 font-mono text-xs"
                key={k}
              >
                <dt className="text-[11px] text-muted-foreground">{k}</dt>
                <dd className="font-semibold">{formatCell(v)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {inspection.trace.length > 0 ? (
        <CounterexampleTraceViewer
          key={JSON.stringify(inspection.trace)}
          trace={inspection.trace}
        />
      ) : null}

      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">
          Raw certificate JSON
        </summary>
        <pre className="result-code mt-2">{raw}</pre>
      </details>
    </section>
  );
}
