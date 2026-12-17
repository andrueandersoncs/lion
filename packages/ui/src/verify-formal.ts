/**
 * SMT layout verification and optimal responsive breakpoint synthesis built
 * directly on `@lionlang/core`'s `solveSmt`, `solveLIA`, and `verifyProof`.
 */

import {
  type LinIneq,
  type ProofCert,
  type ProofClaim,
  RAT_NEG_ONE,
  RAT_ONE,
  rat,
  solveLIA,
  verifyProof,
} from "@lionlang/core";
import { solveFormulaSmt } from "./smt-parse.ts";
import { gridRowRequiredWidth } from "./verify-kernel.ts";
import type {
  GridCellFitSmtSpec,
  LayoutSynthesisRequirements,
  ResponsiveLayoutSpec,
  SymbolicLayoutProof,
  SynthesizedLayoutResult,
} from "./verify-types.ts";

export { verifyInteractionFlow } from "./verify-flow.ts";

export const verifyGridCellFitSmt = (
  spec: GridCellFitSmtSpec
): SymbolicLayoutProof => {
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
  const res = solveFormulaSmt(formula, ["w"], "real");
  if (res.status === "unsat") {
    return {
      certificate: { cert: res.cert, claim: res.claim },
      kernelValid: res.kernelValid,
      proved: res.kernelValid,
      query: formula,
    };
  }
  return {
    certificate: null,
    ...(res.status === "sat" ? { counterexample: res.model } : {}),
    kernelValid: false,
    proved: false,
    query: formula,
  };
};

export const verifySymbolicLayout = (
  layout: ResponsiveLayoutSpec,
  minTouchTarget: number
): SymbolicLayoutProof => {
  const touchW = layout.touchTargetWidth ?? minTouchTarget;
  const touchH = layout.touchTargetHeight ?? minTouchTarget;
  const breakpoint =
    layout.columns > 1
      ? (layout.breakpoint ?? layout.viewportMin)
      : layout.viewportMax;
  const badClauses: unknown[] = [
    [
      "and",
      [">=", "w", layout.viewportMin],
      ["<=", "w", breakpoint],
      ["<", ["-", "w", 2 * layout.padding], layout.minColumnWidth],
    ],
    ["<", touchW, minTouchTarget],
    ["<", touchH, minTouchTarget],
  ];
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
  const res = solveFormulaSmt(formula, ["w"], "real");
  if (res.status === "unsat") {
    return {
      certificate: { cert: res.cert, claim: res.claim },
      kernelValid: res.kernelValid,
      proved: res.kernelValid,
      query: formula,
    };
  }
  return {
    certificate: null,
    ...(res.status === "sat" ? { counterexample: res.model } : {}),
    kernelValid: false,
    proved: false,
    query: formula,
  };
};

export const synthesizeResponsiveLayout = (
  req: LayoutSynthesisRequirements
): SynthesizedLayoutResult => {
  const base = Math.max(1, Math.trunc(req.spacingBase));
  const padding = Math.ceil(req.minPadding / base) * base;
  const gap = Math.ceil(req.minGap / base) * base;
  const neededMultiColWidth =
    2 * padding + gridRowRequiredWidth(req.columns, req.minColumnWidth, gap);
  const constraints: LinIneq[] = [
    { coeffs: [RAT_NEG_ONE], rhs: rat(-Math.ceil(req.viewportMin)) },
    { coeffs: [RAT_ONE], rhs: rat(Math.floor(req.viewportMax)) },
    { coeffs: [RAT_NEG_ONE], rhs: rat(-Math.ceil(neededMultiColWidth)) },
  ];
  const feasible = solveLIA(constraints);
  if (feasible.status !== "sat") {
    return {
      certificate: { status: "infeasible" },
      kernelValid: false,
      proved: false,
    };
  }
  const bp = Math.max(
    Math.ceil(req.viewportMin),
    Math.ceil(neededMultiColWidth)
  );
  // Optimality duality proof: prove no integer bp <= bp - 1 satisfies all constraints.
  const dualSys: LinIneq[] = [
    { coeffs: [RAT_ONE], rhs: rat(bp - 1) },
    ...constraints,
  ];
  const dual = solveLIA(dualSys);
  if (dual.status !== "unsat") {
    return {
      certificate: { status: "unproved" },
      kernelValid: false,
      proved: false,
    };
  }
  const cert: ProofCert = { cert: dual.cert, tag: "farkasSplit" };
  const claim: ProofClaim = { domain: "int", sys: dualSys, tag: "linUnsat" };
  const verdict = verifyProof(cert, claim);
  return {
    certificate: {
      cert,
      claim,
      direction: "min",
      inclusive: true,
      kind: "optimize",
      optimal: bp,
      status: "optimal",
      witness: { bp },
    },
    kernelValid: verdict.ok,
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
    proved: verdict.ok && Number.isFinite(bp),
  };
};
