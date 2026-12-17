/**
 * Pure TypeScript specification and result interfaces for `@lionlang/ui/verify`.
 */

import type {
  ConcentricRadiiSpec,
  CraftBudgetsSpec,
  DesignIntentSpec,
  FontTokensSpec,
  LineHeightTokensSpec,
  MotionSpec,
  RuleWaiverSpec,
} from "./craft-rules.ts";
import type { ProofEnvelope, SigningKeyPair } from "./proof-envelope.ts";
import type { UiNode } from "./types.ts";

export type WcagLevel = "AA" | "AAA";

export interface ContrastPairSpec {
  readonly bg: string;
  readonly fg: string;
  readonly id?: string;
  readonly largeText?: boolean;
  readonly level?: WcagLevel;
}

export interface DesignTokensSpec {
  readonly colors: Readonly<Record<string, string>>;
  readonly contrastPairs: readonly ContrastPairSpec[];
  readonly fonts?: FontTokensSpec;
  readonly lineHeight?: LineHeightTokensSpec;
  readonly minTouchTarget: number;
  readonly radii?: ConcentricRadiiSpec;
  readonly spacingBase: number;
  readonly spacingScale?: readonly number[];
  readonly themes?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly typeScale: Readonly<Record<string, number>>;
  readonly zLayers?: Readonly<Record<string, number>>;
}

export interface ResponsiveLayoutSpec {
  readonly breakpoint?: number;
  readonly columns: number;
  readonly gap: number;
  readonly maxContentWidth?: number;
  readonly minColumnWidth: number;
  readonly padding: number;
  readonly smtConstraints?: readonly unknown[];
  readonly touchTargetHeight?: number;
  readonly touchTargetWidth?: number;
  readonly viewportMax: number;
  readonly viewportMin: number;
}

export interface FlowLivenessSpec {
  readonly actions?: readonly string[];
  readonly init: unknown;
  readonly invariant?: unknown;
  readonly name: string;
  readonly p: unknown;
  readonly q: unknown;
  readonly sf?: readonly string[];
  readonly step: unknown;
  readonly wf?: readonly string[];
}

export interface TransitionDescriptor {
  readonly destructive?: boolean;
  readonly guard: Readonly<Record<string, number | boolean | string>>;
  readonly label?: string;
  readonly name: string;
  readonly requiresConfirm?: boolean;
  readonly update: Readonly<
    Record<
      string,
      | number
      | boolean
      | string
      | { readonly op: "add" | "sub"; readonly value: number }
    >
  >;
}

export interface InteractionFlowSpec {
  readonly actionProperty?: unknown;
  readonly actions: Readonly<Record<string, unknown>>;
  readonly bmcDepth?: number;
  readonly bmcProperty?: unknown;
  readonly deadlockFree?: boolean;
  readonly init: unknown;
  readonly initialValues?: Readonly<Record<string, number | boolean | string>>;
  readonly invariants: Readonly<Record<string, unknown>>;
  readonly k?: number;
  readonly liveness?: readonly FlowLivenessSpec[];
  readonly stateSchema?: Readonly<Record<string, "bool" | "enum" | "int">>;
  readonly strengthen?: boolean;
  readonly transitionDescriptors?: readonly TransitionDescriptor[];
  readonly vars: readonly string[];
}

export interface UiViewSpec {
  readonly id: string;
  readonly navDepth?: number;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly title: string;
  readonly tree: UiNode;
}

export interface UxBudgetsSpec extends CraftBudgetsSpec {
  readonly gridMinTrackPx?: number;
  readonly maxNavDepth?: number;
  readonly maxNavItems?: number;
  readonly maxPrimaryCtas?: number;
  readonly maxSimultaneousDialogs?: number;
  readonly minBodyFontSize?: number;
  readonly minGridContainerWidth?: number;
  readonly minTouchTarget?: number;
  readonly requireConfirmDestructive?: boolean;
  readonly rigidGrid?: boolean;
  readonly spacingBase?: number;
}

export interface SoftRubricSpec {
  readonly criteria: unknown;
  readonly id: string;
  readonly instructions: string;
  readonly kind: "choice" | "noul" | "score";
  readonly layer: "empirical";
  readonly targetValue?: string | boolean;
  readonly threshold: number;
}

export interface UiUxSpec {
  readonly budgets?: UxBudgetsSpec;
  readonly customRules?: readonly unknown[];
  readonly description?: string;
  readonly design?: DesignIntentSpec;
  readonly flow?: InteractionFlowSpec;
  readonly id: string;
  readonly layout?: ResponsiveLayoutSpec;
  readonly motion?: MotionSpec;
  readonly rubrics?: readonly SoftRubricSpec[];
  readonly title: string;
  readonly tokens: DesignTokensSpec;
  readonly views: readonly UiViewSpec[];
  readonly waivers?: readonly RuleWaiverSpec[];
}

export interface UxViolation {
  readonly message: string;
  readonly nodeId: string;
  readonly rule: string;
  readonly viewId: string;
  readonly why: unknown;
}

export interface UnverifiedBoundary {
  readonly nodeId: string;
  readonly reason: string;
  readonly viewId: string;
}

export interface ContrastCheckRecord {
  readonly bg: string;
  readonly bgHex: string;
  readonly fg: string;
  readonly fgHex: string;
  readonly id: string;
  readonly passes: boolean;
  readonly ratio: number;
  readonly requiredRatio: number;
}

export interface SymbolicLayoutProof {
  readonly certificate: unknown;
  readonly counterexample?: unknown;
  readonly kernelValid: boolean;
  readonly proved: boolean;
  readonly query: unknown;
}

export interface FlowProofBundle {
  readonly bmc?: {
    readonly certificate: unknown;
    readonly counterexample?: unknown;
    readonly depth: number;
    readonly kernelValid: boolean;
    readonly proved: boolean;
  };
  readonly invariant?: {
    readonly certificate: unknown;
    readonly counterexample?: unknown;
    readonly failedAction?: string;
    readonly failedInvariant?: string;
    readonly kernelValid: boolean;
    readonly phase?: string;
    readonly proved: boolean;
  };
  readonly liveness: readonly {
    readonly certificate: unknown;
    readonly counterexample?: unknown;
    readonly kernelValid: boolean;
    readonly name: string;
    readonly proved: boolean;
  }[];
}

export interface RubricJudgment {
  readonly id: string;
  readonly passed: boolean;
  readonly rationale: string;
  readonly score: number;
  readonly threshold: number;
}

export interface EmpiricalRubricReport {
  readonly judgments: readonly RubricJudgment[];
  readonly layer: "empirical";
  readonly passed: boolean;
  readonly sensitivity: unknown;
  readonly why: unknown;
}

export interface WaivedViolationRecord {
  readonly nodeId: string;
  readonly reason: string;
  readonly rule: string;
  readonly viewId: string;
}

export interface UiUxVerificationResult {
  readonly contrastChecks: readonly ContrastCheckRecord[];
  readonly empirical?: EmpiricalRubricReport;
  readonly envelope?: ProofEnvelope;
  readonly flow?: FlowProofBundle;
  readonly hardPassed: boolean;
  readonly layout?: SymbolicLayoutProof;
  readonly specId: string;
  readonly unverifiedBoundaries: readonly UnverifiedBoundary[];
  readonly violations: readonly UxViolation[];
  readonly waivedViolations?: readonly WaivedViolationRecord[];
}

export type RubricEvaluator = (
  spec: UiUxSpec,
  rubric: SoftRubricSpec
) => Promise<RubricJudgment> | RubricJudgment;

export interface VerifyUiUxOptions {
  readonly issuer?: string;
  readonly keyPair?: SigningKeyPair;
  readonly rubricEvaluator?: RubricEvaluator;
  readonly sign?: boolean;
}

export interface GridCellFitSmtSpec {
  readonly cardPaddingPx?: number;
  readonly charWidthPx?: number;
  readonly columns: number;
  readonly gap: number;
  readonly longestTokenChars: number;
  readonly minTrackPx?: number;
  readonly viewportMax: number;
  readonly viewportMin: number;
}

export interface LayoutSynthesisRequirements {
  readonly columns: number;
  readonly minColumnWidth: number;
  readonly minGap: number;
  readonly minPadding: number;
  readonly spacingBase: number;
  readonly viewportMax: number;
  readonly viewportMin: number;
}

export interface SynthesizedLayoutResult {
  readonly certificate: unknown;
  readonly kernelValid: boolean;
  readonly layout?: ResponsiveLayoutSpec;
  readonly optimalBreakpoint?: number;
  readonly proved: boolean;
}

export interface VerifyUiTreeOptions extends VerifyUiUxOptions {
  readonly budgets?: UxBudgetsSpec;
  readonly customRules?: readonly unknown[];
  readonly design?: DesignIntentSpec;
  readonly id?: string;
  readonly motion?: MotionSpec;
  readonly title?: string;
  readonly tokens?: DesignTokensSpec;
  readonly viewId?: string;
  readonly waivers?: readonly RuleWaiverSpec[];
}

export interface VerifiedUiProgramResult {
  readonly tree: UiNode;
  readonly verification: UiUxVerificationResult;
}

export interface VerifyUiProgramOptions extends VerifyUiTreeOptions {
  readonly environment?: Readonly<Record<string, unknown>>;
}
