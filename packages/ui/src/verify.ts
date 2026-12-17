/**
 * Formal UI/UX Verification Engine (`@lionlang/ui/verify`) built directly on
 * `@lionlang/core`'s unified 5-in-1 kernel (`DatalogEngine`, `solveSmt`,
 * `solveLIA`, `checkFairLiveness`, `verifyProof`) and WebCrypto Ed25519 envelopes.
 */

import {
  createKernel,
  DatalogEngine,
  type DatalogRule,
  defaultEnv,
  isDataVal,
  type JsonExpr,
  KernelState,
  makeHostFn,
  ok,
  type RuntimeVal,
  runEval,
  valFromJson,
  valToJson,
  vStr,
} from "@lionlang/core";
import { makeUiKernelBindings } from "./bindings.ts";
import { CRAFT_DATALOG_RULES, CRAFT_RELATION_DECLS } from "./craft-rules.ts";
import {
  addRules,
  anyCols,
  assertRawFacts,
  c,
  declareRelations,
  neg,
  pos,
  queryRel,
  type RawFact,
  rule,
  v,
  whyUiTree,
} from "./datalog-helpers.ts";
import {
  createProofEnvelope,
  generateSigningKeyPair,
  type ProofEnvelope,
} from "./proof-envelope.ts";
import { isUiNode, type UiNode } from "./types.ts";
import { VDOM_DATALOG_RULES, VDOM_RELATION_DECLS } from "./vdom-verify.ts";
import {
  verifyInteractionFlow,
  verifySymbolicLayout,
} from "./verify-formal.ts";
import {
  computeHardPass,
  isFlowBundleAllProved,
  isRubricScorePassing,
} from "./verify-kernel.ts";
import {
  DEFAULT_LION_UI_BUDGETS,
  DEFAULT_LION_UI_DESIGN,
  DEFAULT_LION_UI_MOTION,
  DEFAULT_LION_UI_TOKENS,
  lowerSpecToFacts,
  UI_UX_DATALOG_RULES,
  UI_UX_RELATION_DECLS,
} from "./verify-rules.ts";
import type {
  EmpiricalRubricReport,
  FlowProofBundle,
  RubricEvaluator,
  RubricJudgment,
  SoftRubricSpec,
  SymbolicLayoutProof,
  UiUxSpec,
  UiUxVerificationResult,
  UxViolation,
  VerifiedUiProgramResult,
  VerifyUiProgramOptions,
  VerifyUiTreeOptions,
  VerifyUiUxOptions,
  WaivedViolationRecord,
} from "./verify-types.ts";

export type {
  ColorStrategy,
  ConcentricRadiiSpec,
  CraftBudgetsSpec,
  DesignIntentSpec,
  FontTokensSpec,
  LineHeightTokensSpec,
  MotionKind,
  MotionSpec,
  MotionTransitionSpec,
  RuleWaiverSpec,
  SurfaceMode,
} from "./craft-rules.ts";
export {
  createProofEnvelope,
  generateSigningKeyPair,
  type ProofEnvelope,
  type ProofEnvelopeVerification,
  type SigningKeyPair,
  verifyProofEnvelope,
} from "./proof-envelope.ts";
export {
  contrastRatio,
  DEFAULT_LION_UI_BUDGETS,
  DEFAULT_LION_UI_DESIGN,
  DEFAULT_LION_UI_MOTION,
  DEFAULT_LION_UI_TOKENS,
  parseHexColor,
  relativeLuminance,
  requiredWcagRatio,
} from "./verify-defaults.ts";
export {
  synthesizeResponsiveLayout,
  verifyGridCellFitSmt,
} from "./verify-formal.ts";
export {
  type StylesheetVerificationResult,
  verifyUiStylesheet,
} from "./verify-stylesheet.ts";
export type * from "./verify-types.ts";

let baseUiUxShell: DatalogEngine | undefined;

const getBaseUiUxDatalogShell = (): DatalogEngine => {
  if (baseUiUxShell === undefined) {
    const db = new DatalogEngine();
    declareRelations(db, [
      ...UI_UX_RELATION_DECLS,
      ...CRAFT_RELATION_DECLS,
      ...VDOM_RELATION_DECLS,
    ]);
    addRules(db, [
      ...UI_UX_DATALOG_RULES,
      ...CRAFT_DATALOG_RULES,
      ...VDOM_DATALOG_RULES,
    ]);
    baseUiUxShell = db;
  }
  return baseUiUxShell.clone();
};

const isDatalogRuleObj = (x: unknown): x is DatalogRule =>
  typeof x === "object" &&
  x !== null &&
  !Array.isArray(x) &&
  typeof (x as { id?: unknown }).id === "string" &&
  Array.isArray((x as { body?: unknown }).body);

const applyCustomRules = (
  db: DatalogEngine,
  customRules: readonly unknown[]
): void => {
  if (customRules.length === 0) {
    return;
  }
  const env = defaultEnv();
  const state = new KernelState({ db });
  for (const raw of customRules) {
    if (isDatalogRuleObj(raw)) {
      db.addRule(raw);
    } else {
      const res = runEval(raw as JsonExpr, env, state);
      if (res.tag !== "ok") {
        throw new Error(
          res.tag === "err"
            ? res.error
            : `Failed to evaluate custom rule (${res.tag})`
        );
      }
    }
  }
};

const questionFormForRubric = (rubric: SoftRubricSpec): JsonExpr => {
  if (rubric.kind === "noul") {
    return [
      "typesafe/noul",
      ["quote", rubric.instructions],
      ["quote", rubric.criteria as JsonExpr],
    ];
  }
  if (rubric.kind === "choice") {
    return [
      "typesafe/choice",
      ["quote", rubric.instructions],
      ["quote", rubric.criteria as JsonExpr],
    ];
  }
  return [
    "typesafe/score",
    ["quote", rubric.instructions],
    ["quote", rubric.criteria as JsonExpr],
  ];
};

const extractNumericJudgment = (
  raw: Record<string, unknown> | number | boolean,
  targetValue: string | boolean | undefined
): { readonly rationale: string; readonly score: number } => {
  if (typeof raw === "number") {
    return { rationale: "Evaluated via TypeSafe System One", score: raw };
  }
  if (typeof raw === "boolean") {
    return {
      rationale: "Evaluated via TypeSafe System One",
      score: raw ? 1 : 0,
    };
  }
  const rationale =
    typeof raw?.reasoning === "string"
      ? raw.reasoning
      : "Evaluated via TypeSafe System One";
  if (!raw || typeof raw !== "object") {
    return { rationale, score: 0 };
  }
  const numeric = raw.score ?? raw.probability ?? raw.confidence;
  if (typeof numeric === "number") {
    return { rationale, score: numeric };
  }
  const matched =
    targetValue === undefined ? raw.value === true : raw.value === targetValue;
  return { rationale, score: matched ? 1 : 0 };
};

const liftBindings = (
  raw: Readonly<Record<string, unknown>>
): Record<string, RuntimeVal> => {
  const out: Record<string, RuntimeVal> = {};
  for (const [k, value] of Object.entries(raw)) {
    if (typeof value === "function") {
      out[k] = makeHostFn(k, (args) => {
        const jsArgs = args.map((a) => (isDataVal(a) ? valToJson(a) : null));
        return ok(
          valFromJson((value as (...a: unknown[]) => unknown)(...jsArgs))
        );
      });
    } else if (
      typeof value === "object" &&
      value !== null &&
      "tag" in value &&
      ((value as { tag: unknown }).tag === "host" ||
        (value as { tag: unknown }).tag === "closure" ||
        (value as { tag: unknown }).tag === "prim")
    ) {
      out[k] = value as RuntimeVal;
    } else {
      out[k] = valFromJson(value ?? null);
    }
  }
  return out;
};

export const createTypeSafeRubricEvaluator = (
  typeSafeBindings: Readonly<Record<string, unknown>>
): RubricEvaluator => {
  const bindings = liftBindings(typeSafeBindings);
  return (spec, rubric) => {
    const kernel = createKernel({ bindings });
    const stateSummary = JSON.stringify({
      description: spec.description ?? "",
      id: spec.id,
      title: spec.title,
      views: spec.views.map((vw) => ({
        id: vw.id,
        title: vw.title,
        tree: vw.tree,
      })),
    });
    const out = kernel.eval([
      "typesafe/system-one",
      {
        questions: { judge: questionFormForRubric(rubric) },
        state: ["quote", stateSummary],
      },
    ]);
    if (out.tag !== "ok" || !isDataVal(out.value)) {
      throw new Error(
        out.tag === "err"
          ? out.error
          : `TypeSafe evaluation failed (${out.tag})`
      );
    }
    const response = valToJson(out.value) as Record<string, unknown>;
    const answers = (response.answers ?? response) as Record<string, unknown>;
    const raw = answers.judge as Record<string, unknown> | number | boolean;
    const { rationale, score } = extractNumericJudgment(
      raw,
      rubric.targetValue
    );
    return {
      id: rubric.id,
      passed: isRubricScorePassing(score, rubric.threshold),
      rationale,
      score,
      threshold: rubric.threshold,
    };
  };
};

const evaluateSoftRubrics = async (
  spec: UiUxSpec,
  evaluator: RubricEvaluator
): Promise<EmpiricalRubricReport> => {
  const rubrics = spec.rubrics ?? [];
  const judgments: RubricJudgment[] = [];
  for (const rubric of rubrics) {
    judgments.push(await evaluator(spec, rubric));
  }
  const db = new DatalogEngine();
  declareRelations(db, [
    ["rubric_judgment", anyCols(5)],
    ["rubric_failed", anyCols(1)],
    ["any_rubric_failed", []],
    ["soft_pass", []],
  ]);
  addRules(db, [
    rule(
      "rubric/failed",
      "rubric_failed",
      [v("?id")],
      pos("rubric_judgment", v("?id"), v("?_"), v("?_"), c(0), v("?_"))
    ),
    rule(
      "rubric/any-failed",
      "any_rubric_failed",
      [],
      pos("rubric_failed", v("?_"))
    ),
    rule("rubric/soft-pass", "soft_pass", [], neg("any_rubric_failed")),
  ]);
  const facts: RawFact[] = judgments.map((j) => [
    "rubric_judgment",
    j.id,
    j.score,
    j.threshold,
    j.passed ? 1 : 0,
    j.rationale,
  ]);
  assertRawFacts(db, facts);
  const snap = db.evaluateWFS();
  const passed = db.truthOf("soft_pass", [], snap).lo;
  const whyTree = whyUiTree(db, "soft_pass", [], snap);

  // Single-point-of-failure counterfactual sensitivity via DatalogEngine.clone()
  const criticalFacts: unknown[] = [];
  for (const j of judgments) {
    const altDb = db.clone();
    altDb.retractFact("rubric_judgment", [
      vStr(j.id),
      valFromJson(j.score),
      valFromJson(j.threshold),
      valFromJson(j.passed ? 1 : 0),
      vStr(j.rationale),
    ]);
    altDb.assertFact("rubric_judgment", [
      vStr(j.id),
      valFromJson(j.score),
      valFromJson(j.threshold),
      valFromJson(j.passed ? 0 : 1),
      vStr(j.rationale),
    ]);
    const altPassed = altDb.truthOf("soft_pass", []).lo;
    if (altPassed !== passed) {
      criticalFacts.push({
        flipsOutcome: true,
        id: j.id,
        originalPassed: j.passed,
      });
    }
  }
  return {
    judgments,
    layer: "empirical",
    passed,
    sensitivity: {
      baseline: passed,
      criticalFacts,
      singlePointOfFailure: criticalFacts.length > 0,
    },
    why: whyTree,
  };
};

const isFlowBundleProved = (
  flowProof: FlowProofBundle | undefined
): boolean => {
  if (!flowProof) {
    return true;
  }
  const failedLiveness = flowProof.liveness.filter(
    (item) => !item.proved
  ).length;
  return isFlowBundleAllProved(
    flowProof.invariant !== undefined,
    flowProof.invariant?.proved === true,
    flowProof.bmc !== undefined,
    flowProof.bmc?.proved === true,
    failedLiveness
  );
};

const pickPrimaryProofCertificate = (
  layoutProof: SymbolicLayoutProof | undefined,
  flowProof: FlowProofBundle | undefined
): unknown | undefined => {
  if (layoutProof?.proved && layoutProof.certificate !== undefined) {
    return layoutProof.certificate;
  }
  if (flowProof?.invariant?.proved) {
    return flowProof.invariant.certificate;
  }
  return undefined;
};

export const verifyUiUx = async (
  spec: UiUxSpec,
  options: VerifyUiUxOptions = {}
): Promise<UiUxVerificationResult> => {
  const db = getBaseUiUxDatalogShell();
  const { contrastChecks, facts, unverifiedBoundaries } =
    lowerSpecToFacts(spec);
  assertRawFacts(db, facts);
  applyCustomRules(db, spec.customRules ?? []);

  const snap = db.evaluateWFS();
  const rawViolations = queryRel(
    db,
    "ux_violation",
    ["?rule", "?viewId", "?nodeId", "?message"],
    snap
  );
  const violations: UxViolation[] = rawViolations.map((row) => {
    const r = String(row.rule ?? "");
    const vw = String(row.viewId ?? "");
    const node = String(row.nodeId ?? "");
    const msg = String(row.message ?? "");
    return {
      message: msg,
      nodeId: node,
      rule: r,
      viewId: vw,
      why: whyUiTree(db, "ux_violation", [r, vw, node, msg], snap),
    };
  });

  const waivedRows = queryRel(
    db,
    "waived_violation",
    ["?rule", "?viewId", "?nodeId", "?reason"],
    snap
  );
  const waivedViolations: WaivedViolationRecord[] = waivedRows.map((row) => ({
    nodeId: String(row.nodeId ?? ""),
    reason: String(row.reason ?? ""),
    rule: String(row.rule ?? ""),
    viewId: String(row.viewId ?? ""),
  }));

  const layoutProof =
    spec.layout === undefined
      ? undefined
      : verifySymbolicLayout(spec.layout, spec.tokens.minTouchTarget);
  const flowProof =
    spec.flow === undefined ? undefined : verifyInteractionFlow(spec.flow);
  const layoutOk = layoutProof === undefined || layoutProof.proved;
  const flowOk = isFlowBundleProved(flowProof);
  const hardPassed = computeHardPass(violations.length, layoutOk, flowOk);

  const empirical =
    (spec.rubrics?.length ?? 0) > 0 && options.rubricEvaluator
      ? await evaluateSoftRubrics(spec, options.rubricEvaluator)
      : undefined;

  let envelope: ProofEnvelope | undefined;
  if (options.sign || options.keyPair !== undefined) {
    const keyPair = options.keyPair ?? (await generateSigningKeyPair());
    const primaryProof = pickPrimaryProofCertificate(layoutProof, flowProof);
    envelope = await createProofEnvelope({
      database: db,
      issuer: options.issuer ?? "@lionlang/ui/verify",
      keyPair,
      meta: {
        hardPassed,
        specId: spec.id,
        unverifiedBoundaries: unverifiedBoundaries.length,
        violationCount: violations.length,
      },
      ...(primaryProof === undefined ? {} : { proof: primaryProof }),
      query: ["verifyUiUx", spec.id],
      result: {
        flowPassed: flowOk,
        hardPassed,
        layoutPassed: layoutOk,
        violationCount: violations.length,
      },
    });
  }

  return {
    contrastChecks,
    ...(empirical === undefined ? {} : { empirical }),
    ...(envelope === undefined ? {} : { envelope }),
    ...(flowProof === undefined ? {} : { flow: flowProof }),
    hardPassed,
    ...(layoutProof === undefined ? {} : { layout: layoutProof }),
    specId: spec.id,
    unverifiedBoundaries,
    violations,
    ...(waivedViolations.length > 0 ? { waivedViolations } : {}),
  };
};

export const uiTreeToSpec = (
  tree: UiNode,
  options: VerifyUiTreeOptions = {}
): UiUxSpec => ({
  budgets: { ...DEFAULT_LION_UI_BUDGETS, ...options.budgets },
  ...(options.customRules ? { customRules: options.customRules } : {}),
  design: options.design ?? DEFAULT_LION_UI_DESIGN,
  id: options.id ?? "lion-ui",
  motion: options.motion ?? DEFAULT_LION_UI_MOTION,
  title: options.title ?? "Lion UI",
  tokens: options.tokens ?? DEFAULT_LION_UI_TOKENS,
  views: [
    { id: options.viewId ?? "main", title: options.title ?? "Main", tree },
  ],
  ...(options.waivers ? { waivers: options.waivers } : {}),
});

export const verifyUiTree = (
  tree: UiNode,
  options: VerifyUiTreeOptions = {}
): Promise<UiUxVerificationResult> =>
  verifyUiUx(uiTreeToSpec(tree, options), options);

export const verifyUiProgram = async (
  program: unknown,
  options: VerifyUiProgramOptions = {}
): Promise<VerifiedUiProgramResult> => {
  const parsed: JsonExpr =
    typeof program === "string"
      ? (JSON.parse(program) as JsonExpr)
      : (program as JsonExpr);
  const kernel = createKernel({
    bindings: {
      ...makeUiKernelBindings(),
      ...(options.environment ? liftBindings(options.environment) : {}),
    },
  });
  const initial = kernel.eval(parsed);
  if (initial.tag !== "ok") {
    throw new Error(
      initial.tag === "err"
        ? initial.error
        : `Program evaluation did not complete (${initial.tag})`
    );
  }
  let val = initial.value;
  if (val.tag === "closure") {
    kernel.env.set("__view__", val);
    const rendered = kernel.eval(["__view__"]);
    if (rendered.tag !== "ok") {
      throw new Error(
        rendered.tag === "err"
          ? rendered.error
          : `View evaluation did not complete (${rendered.tag})`
      );
    }
    val = rendered.value;
  }
  const jsVal = isDataVal(val) ? valToJson(val) : null;
  if (!isUiNode(jsVal)) {
    throw new Error(
      'Program did not evaluate to a Lion UiNode (return a ui/* node or a zero-arg ["fn", [], ...] view).'
    );
  }
  const verification = await verifyUiTree(jsVal, options);
  return { tree: jsVal, verification };
};
