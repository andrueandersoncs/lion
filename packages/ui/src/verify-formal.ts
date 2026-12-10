/**
 * SMT layout verification, responsive layout synthesis, and interaction flow invariant/BMC/liveness verification extracted from ui/verify.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { verifyProof } from "@lionlang/core/logic/proof";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import type {
  FlowLivenessSpec,
  FlowProofBundle,
  GridCellFitSmtSpec,
  InteractionFlowSpec,
  LayoutSynthesisRequirements,
  ResponsiveLayoutSpec,
  SymbolicLayoutProof,
  SynthesizedLayoutResult,
} from "./verify.ts";
import { gridRowRequiredWidth } from "./verify-kernel.ts";

export const verifyGridCellFitSmt = (
  spec: GridCellFitSmtSpec
): Effect.Effect<SymbolicLayoutProof, unknown> =>
  Effect.gen(function* () {
    const charW = spec.charWidthPx ?? 13;
    const padPx = spec.cardPaddingPx ?? 36;
    const requiredPx = Math.ceil(spec.longestTokenChars * charW) + padPx;
    const minTrackPx = spec.minTrackPx ?? 0;
    const cols = Math.max(1, Math.trunc(spec.columns));
    const totalGap = (cols - 1) * spec.gap;
    const badClause =
      minTrackPx > 0
        ? [
            "or",
            ["<", "w", requiredPx],
            [
              "and",
              [">=", "w", minTrackPx],
              ["<", minTrackPx, requiredPx],
              ["<", ["-", "w", totalGap], cols * requiredPx],
            ],
          ]
        : ["<", ["-", "w", totalGap], cols * requiredPx];
    const formula = [
      "and",
      [">=", "w", spec.viewportMin],
      ["<=", "w", spec.viewportMax],
      badClause,
    ];
    const query = [
      "proof/smt",
      { formula: ["quote", formula], sorts: ["quote", { w: "real" }] },
    ];
    const smtResult = (yield* run(query, { ...stdlib })) as Record<
      string,
      unknown
    >;
    const proved = smtResult.satisfiable === false;
    const certificate = smtResult.proof ?? null;
    const kernelValid = proved ? verifyProof(certificate) : false;
    return {
      certificate,
      ...(smtResult.model === undefined
        ? {}
        : { counterexample: smtResult.model }),
      kernelValid,
      proved: proved && kernelValid,
      query,
    };
  });

export const verifySymbolicLayout = (
  layout: ResponsiveLayoutSpec,
  minTouchTarget: number,
  env: Record<string, unknown>
): Effect.Effect<SymbolicLayoutProof, unknown> =>
  Effect.gen(function* () {
    const touchW = layout.touchTargetWidth ?? minTouchTarget;
    const touchH = layout.touchTargetHeight ?? minTouchTarget;
    const breakpoint =
      layout.columns > 1
        ? (layout.breakpoint ?? layout.viewportMin)
        : layout.viewportMax;
    const badClauses = [
      [
        "and",
        [">=", "w", layout.viewportMin],
        ["<=", "w", breakpoint],
        ["<", ["-", "w", 2 * layout.padding], layout.minColumnWidth],
      ],
      ["<", touchW, minTouchTarget],
      ["<", touchH, minTouchTarget],
    ] as unknown[];
    if (layout.columns > 1) {
      badClauses.push([
        "and",
        [">=", "w", breakpoint],
        ["<=", "w", layout.viewportMax],
        [
          "<",
          [
            "-",
            ["-", "w", 2 * layout.padding],
            (layout.columns - 1) * layout.gap,
          ],
          layout.columns * layout.minColumnWidth,
        ],
      ]);
    }
    const formula = [
      "and",
      [">=", "w", layout.viewportMin],
      ["<=", "w", layout.viewportMax],
      ...(layout.smtConstraints ?? []),
      ["or", ...badClauses],
    ];
    const query = [
      "proof/smt",
      { formula: ["quote", formula], sorts: ["quote", { w: "real" }] },
    ];
    const smtResult = (yield* run(query, env)) as Record<string, unknown>;
    const proved = smtResult.satisfiable === false;
    const certificate = smtResult.proof ?? null;
    const kernelValid = proved ? verifyProof(certificate) : false;
    return {
      certificate,
      ...(smtResult.model === undefined
        ? {}
        : { counterexample: smtResult.model }),
      kernelValid,
      proved: proved && kernelValid,
      query,
    };
  });

export const synthesizeResponsiveLayout = (
  req: LayoutSynthesisRequirements
): Effect.Effect<SynthesizedLayoutResult, unknown> =>
  Effect.gen(function* () {
    const base = Math.max(1, Math.trunc(req.spacingBase));
    const padding = Math.ceil(req.minPadding / base) * base;
    const gap = Math.ceil(req.minGap / base) * base;
    const neededMultiColWidth =
      2 * padding + gridRowRequiredWidth(req.columns, req.minColumnWidth, gap);
    const env = { ...stdlib };
    const program = [
      "proof/optimize",
      "min",
      "?bp",
      [
        "and",
        ["schema/fits?", "?bp", "value/integer?"],
        ["number/greaterThanOrEqualTo", "?bp", req.viewportMin],
        ["number/lessThanOrEqualTo", "?bp", req.viewportMax],
        ["number/greaterThanOrEqualTo", "?bp", neededMultiColWidth],
      ],
    ];
    const opt = (yield* run(program, env)) as Record<string, unknown>;
    if (opt.status !== "optimal" && opt.optimal === undefined) {
      return { certificate: opt, kernelValid: false, proved: false };
    }
    const bp = Number(opt.value ?? opt.optimal);
    const kernelValid = verifyProof(opt);
    return {
      certificate: opt,
      kernelValid,
      layout: {
        breakpoint: bp,
        columns: req.columns,
        gap,
        minColumnWidth: req.minColumnWidth,
        padding,
        viewportMax: req.viewportMax,
        viewportMin: req.viewportMin,
      },
      optimalBreakpoint: bp,
      proved: kernelValid && Number.isFinite(bp),
    };
  });

const verifyFlowInvariant = (
  flow: InteractionFlowSpec,
  varsSchema: Readonly<Record<string, string>>,
  env: Record<string, unknown>
): Effect.Effect<NonNullable<FlowProofBundle["invariant"]>, unknown> =>
  Effect.gen(function* () {
    const invSpec = {
      actions: flow.actions,
      init: flow.init,
      invariant: flow.invariants,
      vars: varsSchema,
      ...(flow.actionProperty === undefined
        ? {}
        : { actionProperty: flow.actionProperty }),
      ...(flow.deadlockFree === undefined
        ? {}
        : { deadlockFree: flow.deadlockFree }),
      ...(flow.strengthen === undefined ? {} : { strengthen: flow.strengthen }),
      ...(flow.k === undefined ? {} : { k: flow.k }),
    };
    const invRes = (yield* run(["proof/invariant", invSpec], env)) as Record<
      string,
      unknown
    >;
    const invProved = invRes.proved === true;
    const invCert = invRes.proof ?? invRes;
    const invKernelValid = invProved ? verifyProof(invCert) : false;
    return {
      certificate: invCert,
      ...(invRes.counterexample === undefined
        ? {}
        : { counterexample: invRes.counterexample }),
      ...(typeof invRes.failedAction === "string"
        ? { failedAction: invRes.failedAction }
        : {}),
      ...(typeof invRes.failedInvariant === "string"
        ? { failedInvariant: invRes.failedInvariant }
        : {}),
      kernelValid: invKernelValid,
      ...(typeof invRes.phase === "string" ? { phase: invRes.phase } : {}),
      proved: invProved && invKernelValid,
    };
  });

const runSingleBmcCheck = (
  flow: InteractionFlowSpec,
  varsSchema: Readonly<Record<string, string>>,
  depth: number,
  propFn: unknown,
  env: Record<string, unknown>
): Effect.Effect<NonNullable<FlowProofBundle["bmc"]>, unknown> =>
  Effect.gen(function* () {
    const bmcSpec = {
      actions: flow.actions,
      bound: depth,
      init: flow.init,
      property: propFn,
      vars: varsSchema,
      ...(flow.actionProperty === undefined
        ? {}
        : { actionProperty: flow.actionProperty }),
    };
    const bmcExit = yield* Effect.exit(run(["proof/bmc", bmcSpec], env));
    if (bmcExit._tag === "Failure") {
      return {
        certificate: { error: String(bmcExit.cause), kind: "bmc-limit" },
        depth,
        kernelValid: false,
        proved: false,
      };
    }
    const bmcRes = bmcExit.value as Record<string, unknown>;
    const bmcProved = bmcRes.proved === true;
    const bmcCert = bmcRes.proof ?? bmcRes;
    const bmcKernelValid = bmcProved ? verifyProof(bmcCert) : false;
    return {
      certificate: bmcCert,
      ...(bmcRes.counterexample === undefined
        ? {}
        : { counterexample: bmcRes.counterexample }),
      depth,
      kernelValid: bmcKernelValid,
      proved: bmcProved && bmcKernelValid,
    };
  });

const verifyFlowBmc = (
  flow: InteractionFlowSpec,
  varsSchema: Readonly<Record<string, string>>,
  depth: number,
  env: Record<string, unknown>
): Effect.Effect<NonNullable<FlowProofBundle["bmc"]>, unknown> =>
  Effect.gen(function* () {
    const properties =
      flow.bmcProperty === undefined
        ? Object.values(flow.invariants)
        : [flow.bmcProperty];
    let last = {
      certificate: null,
      depth,
      kernelValid: true,
      proved: true,
    } as NonNullable<FlowProofBundle["bmc"]>;
    for (const propFn of properties) {
      last = yield* runSingleBmcCheck(flow, varsSchema, depth, propFn, env);
      if (!last.proved) {
        return last;
      }
    }
    return last;
  });

const verifySingleLiveness = (
  live: FlowLivenessSpec,
  env: Record<string, unknown>
): Effect.Effect<FlowProofBundle["liveness"][number], unknown> =>
  Effect.gen(function* () {
    const liveSpec = {
      init: live.init,
      p: live.p,
      q: live.q,
      step: live.step,
      ...(live.actions === undefined
        ? {}
        : { actions: ["quote", [...live.actions]] }),
      ...(live.invariant === undefined ? {} : { invariant: live.invariant }),
      ...(live.wf === undefined ? {} : { wf: ["quote", [...live.wf]] }),
      ...(live.sf === undefined ? {} : { sf: ["quote", [...live.sf]] }),
    };
    const liveRes = (yield* run(["proof/liveness", liveSpec], env)) as Record<
      string,
      unknown
    >;
    const liveProved = liveRes.proved === true && liveRes.holds === true;
    const liveKernelValid = liveProved ? verifyProof(liveRes) : false;
    return {
      certificate: liveRes,
      ...(liveRes.counterexample === undefined
        ? {}
        : { counterexample: liveRes.counterexample }),
      kernelValid: liveKernelValid,
      name: live.name,
      proved: liveProved && liveKernelValid,
    };
  });

export const verifyInteractionFlow = (
  flow: InteractionFlowSpec,
  env: Record<string, unknown>
): Effect.Effect<FlowProofBundle, unknown> =>
  Effect.gen(function* () {
    const varsSchema = {} as Record<string, string>;
    for (const v of flow.vars) {
      varsSchema[v] = "value/integer?";
    }
    const invariantEntry = yield* verifyFlowInvariant(flow, varsSchema, env);
    const bmcEntry =
      flow.bmcDepth !== undefined && flow.bmcDepth > 0
        ? yield* verifyFlowBmc(flow, varsSchema, flow.bmcDepth, env)
        : undefined;
    const livenessResults = [] as FlowProofBundle["liveness"][number][];
    for (const live of flow.liveness ?? []) {
      livenessResults.push(yield* verifySingleLiveness(live, env));
    }
    return {
      ...(bmcEntry === undefined ? {} : { bmc: bmcEntry }),
      invariant: invariantEntry,
      liveness: livenessResults,
    };
  });
