/**
 * Proof-Gated Correct-by-Construction UI Compilers (`@lionlang/ui/compile`).
 *
 * Compiles a pure-JSON `UiUxSpec` into production UI code **only after**
 * Lion's formal verifier (`verifyUiUx`) passes every hard obligation and every
 * proof certificate checks out under `verifyProof`.
 *
 * Two backends share one verified IR:
 * 1. `compileToReact`: zero-Lion-runtime React TSX + TypeScript state-machine
 *    reducer + token-driven responsive CSS with defensive overflow/touch-target
 *    and ARIA/focus-management contracts by construction.
 * 2. `compileToHtml`: standalone zero-dependency HTML/CSS/JS (mode `"static"`)
 *    or live Lion-runtime interactive artifact via `@lionlang/ui/artifact`
 *    (mode `"lion-runtime"`).
 */
import { buildPublicArtifactHtml } from "./artifact.ts";
import { compileCss as compileCssImpl } from "./compile-css.ts";
import { compileNodeToJsx } from "./compile-jsx.ts";
import { escapeHtml, escapeScriptJson, vnodeToHtml } from "./html.ts";
import { lowerUiToVNode } from "./lower-ui.ts";
import {
  applySkillsToSpec,
  type HardSkillConstraints,
  type UiUxSkill,
} from "./skills.ts";
import type { UiNode } from "./types.ts";
import {
  type InteractionFlowSpec,
  type TransitionDescriptor,
  type UiUxSpec,
  type UiUxVerificationResult,
  type VerifyUiUxOptions,
  verifyUiUx,
} from "./verify.ts";

// ---------------------------------------------------------------------------
// Error & options types
// ---------------------------------------------------------------------------

export class VerificationGateError extends Error {
  readonly _tag = "VerificationGateError";
  readonly verification: UiUxVerificationResult;

  constructor(verification: UiUxVerificationResult) {
    const reasons = [
      ...verification.violations.map(
        (v) => `[${v.rule}] ${v.viewId}/${v.nodeId}: ${v.message}`
      ),
      ...(verification.layout && !verification.layout.proved
        ? ["[layout/smt] Symbolic responsive layout proof failed."]
        : []),
      ...(verification.flow?.invariant && !verification.flow.invariant.proved
        ? [
            `[flow/invariant] Inductive invariant failed (${verification.flow.invariant.phase ?? "unknown"}${verification.flow.invariant.failedAction ? ` on action ${verification.flow.invariant.failedAction}` : ""}).`,
          ]
        : []),
      ...(verification.flow?.bmc && !verification.flow.bmc.proved
        ? ["[flow/bmc] Bounded model check found a counterexample."]
        : []),
      ...(verification.flow?.liveness
        .filter((l) => !l.proved)
        .map((l) => `[flow/liveness] Liveness "${l.name}" failed.`) ?? []),
    ];
    super(
      `Proof gate rejected spec "${verification.specId}": ${reasons.join(" | ") || "verification failed"}`
    );
    this.name = "VerificationGateError";
    this.verification = verification;
  }
}

export interface CompileOptions extends VerifyUiUxOptions {
  /** Component identifier for React output (defaults to PascalCase of `spec.id`). */
  readonly componentName?: string;
  readonly extraHard?: HardSkillConstraints;
  readonly skills?: readonly UiUxSkill[];
}

export interface CompiledReactOutput {
  readonly componentName: string;
  readonly css: string;
  readonly manifestJson: string;
  readonly tsx: string;
  readonly verification: UiUxVerificationResult;
}

export interface CompileHtmlOptions extends CompileOptions {
  readonly inlineRuntimeJs?: string;
  readonly mode?: "lion-runtime" | "static";
  readonly runtimeScriptUrl?: string;
  readonly theme?: "dark" | "light";
}

export interface CompiledHtmlOutput {
  readonly css: string;
  readonly html: string;
  readonly manifestJson: string;
  readonly mode: "lion-runtime" | "static";
  readonly verification: UiUxVerificationResult;
}

// ---------------------------------------------------------------------------
// Helpers: escaping, naming, safe URLs
// ---------------------------------------------------------------------------

const IDENT_SPLIT_RE = /[^a-zA-Z0-9]+/;
const STARTS_WITH_LETTER_RE = /^[A-Za-z]/;

const toPascalCase = (raw: string): string => {
  const parts = raw
    .split(IDENT_SPLIT_RE)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  const joined = parts.join("");
  return joined && STARTS_WITH_LETTER_RE.test(joined)
    ? joined
    : `VerifiedUi${joined}`;
};

export const compileCss = compileCssImpl;

// ---------------------------------------------------------------------------
// State-machine reducer compilation (TypeScript for React + JS for static HTML)
// ---------------------------------------------------------------------------

const defaultInitialValues = (
  flow: InteractionFlowSpec
): Record<string, number | boolean | string> => {
  const out: Record<string, number | boolean | string> = {};
  for (const v of flow.vars) {
    if (flow.initialValues && v in flow.initialValues) {
      out[v] = flow.initialValues[v] as number | boolean | string;
    } else if (flow.stateSchema?.[v] === "bool") {
      out[v] = false;
    } else if (flow.stateSchema?.[v] === "enum") {
      out[v] = "idle";
    } else {
      out[v] = 0;
    }
  }
  return out;
};

const tsTypeForVar = (
  name: string,
  flow: InteractionFlowSpec,
  initial: Record<string, number | boolean | string>
): string => {
  const kind = flow.stateSchema?.[name];
  if (kind === "bool" || typeof initial[name] === "boolean") {
    return "boolean";
  }
  if (kind === "enum" || typeof initial[name] === "string") {
    return "string";
  }
  return "number";
};

const emitGuardExpr = (
  guard: Readonly<Record<string, number | boolean | string>>
): string => {
  const parts = Object.entries(guard).map(
    ([k, v]) => `state.${k} === ${JSON.stringify(v)}`
  );
  return parts.length === 0 ? "true" : parts.join(" && ");
};

const emitUpdateFields = (update: TransitionDescriptor["update"]): string =>
  Object.entries(update)
    .map(([k, v]) => {
      if (typeof v === "object" && v !== null && "op" in v) {
        const op = v.op === "add" ? "+" : "-";
        return `        ${k}: Number(state.${k}) ${op} ${v.value},`;
      }
      return `        ${k}: ${JSON.stringify(v)},`;
    })
    .join("\n");

const compileStateMachineTs = (flow: InteractionFlowSpec): string => {
  const initial = defaultInitialValues(flow);
  const stateFields = flow.vars
    .map((v) => `  readonly ${v}: ${tsTypeForVar(v, flow, initial)};`)
    .join("\n");
  const actionNames =
    flow.transitionDescriptors && flow.transitionDescriptors.length > 0
      ? flow.transitionDescriptors.map((t) => t.name)
      : Object.keys(flow.actions);
  const actionUnion =
    actionNames.length > 0
      ? actionNames
          .map((name) => `  | { readonly type: ${JSON.stringify(name)} }`)
          .join("\n")
      : `  | { readonly type: "noop" }`;

  const cases = (flow.transitionDescriptors ?? [])
    .map(
      (t) => `    case ${JSON.stringify(t.name)}: {
      if (!(${emitGuardExpr(t.guard)})) {
        return state;
      }
      return {
        ...state,
${emitUpdateFields(t.update)}
      };
    }`
    )
    .join("\n");

  return `export interface State {
${stateFields}
}

export type Action =
${actionUnion};

export const initialState: State = ${JSON.stringify(initial, null, 2)};

export function reducer(state: State, action: Action): State {
  switch (action.type) {
${cases}
    default:
      return state;
  }
}`;
};

// ---------------------------------------------------------------------------
// Unified Static HTML compilation via lowerUiToVNode + vnodeToHtml (all UI_KINDS)
// ---------------------------------------------------------------------------

const STATIC_UX_CLASSES: Readonly<Partial<Record<string, string>>> = {
  alert: "ux-card",
  button: "ux-button",
  card: "ux-card",
  dialog: "ux-dialog",
  field: "ux-field",
  form: "ux-form",
  grid: "ux-grid",
  heading: "ux-heading-2",
  input: "ux-input",
  island: "ux-island",
  link: "ux-link",
  metric: "ux-card",
  nav: "ux-nav",
  number: "ux-input",
  row: "ux-row",
  section: "ux-section",
  stack: "ux-stack",
  text: "ux-text",
  textarea: "ux-input",
};

const compileNodeToStaticHtml = (node: UiNode): string =>
  vnodeToHtml(lowerUiToVNode(node, { classes: STATIC_UX_CLASSES }));

// ---------------------------------------------------------------------------
// Proof-Gated Public Compilers
// ---------------------------------------------------------------------------

/**
 * Verifies `spec` (with optional composed skills) inside Lion and compiles it
 * into zero-Lion-runtime React TSX + CSS + proof manifest.
 * Fails with `VerificationGateError` if any hard formal obligation fails.
 */
export const compileToReact = async (
  spec: UiUxSpec,
  options: CompileOptions = {}
): Promise<CompiledReactOutput> => {
  const effectiveSpec =
    options.skills && options.skills.length > 0
      ? applySkillsToSpec(spec, options.skills, options.extraHard)
      : spec;
  const verification = await verifyUiUx(effectiveSpec, options);
  if (!verification.hardPassed) {
    throw new VerificationGateError(verification);
  }

  const componentName = options.componentName ?? toPascalCase(effectiveSpec.id);
  const css = compileCss(effectiveSpec);
  const hasFlow = effectiveSpec.flow !== undefined;
  const stateMachineBlock = effectiveSpec.flow
    ? compileStateMachineTs(effectiveSpec.flow)
    : "";

  const viewsJsx = effectiveSpec.views
    .map(
      (view) =>
        `    <section data-view-id=${JSON.stringify(view.id)} className="ux-stack">\n${compileNodeToJsx(view.tree, hasFlow, "      ")}\n    </section>`
    )
    .join("\n");

  const tsx = `/**
 * Auto-generated by @lionlang/ui/compile from verified Lion UiUxSpec "${effectiveSpec.id}".
 * Hard formal verification: PASSED (kernel-checked via verifyProof).
 */
import React${hasFlow ? ", { useReducer }" : ""} from "react";

${stateMachineBlock}

export function ${componentName}() {
${hasFlow ? "  const [state, dispatch] = useReducer(reducer, initialState);\n" : ""}  return (
    <main className="ux-root" data-spec-id=${JSON.stringify(effectiveSpec.id)}${hasFlow ? " data-state={JSON.stringify(state)}" : ""}>
${viewsJsx}
    </main>
  );
}
`;

  const manifestJson = JSON.stringify(
    {
      componentName,
      envelope: verification.envelope ?? null,
      hardPassed: verification.hardPassed,
      specId: effectiveSpec.id,
      unverifiedBoundaries: verification.unverifiedBoundaries,
    },
    null,
    2
  );

  return {
    componentName,
    css,
    manifestJson,
    tsx,
    verification,
  };
};

const buildRuntimeLionProgram = (
  spec: UiUxSpec,
  verification: UiUxVerificationResult
): unknown => {
  const firstView = spec.views[0];
  return [
    "begin",
    [
      "ui/stack",
      { gap: ["quote", "lg"] },
      [
        "ui/hero",
        {
          eyebrow: ["quote", "Verified Lion UI/UX Spec"],
          subtitle: [
            "quote",
            spec.description ??
              `Formally verified UI specification (${spec.id})`,
          ],
          title: ["quote", spec.title],
        },
      ],
      ...(firstView ? [["quote", firstView.tree]] : []),
      [
        "ui/proof",
        { title: ["quote", "Formal Verification Certificate"] },
        [
          "quote",
          {
            hardPassed: verification.hardPassed,
            kind: "ui-ux-verification",
            layoutProved: verification.layout?.proved ?? true,
            proved: verification.hardPassed,
            specId: spec.id,
            unverifiedBoundaries: verification.unverifiedBoundaries,
            violations: verification.violations.length,
          },
        ],
      ],
    ],
  ];
};

const buildStaticFlowScript = (
  flow: InteractionFlowSpec | undefined
): string => {
  if (!flow) {
    return "";
  }
  const initial = defaultInitialValues(flow);
  const transitions = flow.transitionDescriptors ?? [];
  return `<script>
(function () {
  var state = ${escapeScriptJson(initial)};
  var transitions = ${escapeScriptJson(transitions)};
  function dispatch(type) {
    for (var i = 0; i < transitions.length; i++) {
      var t = transitions[i];
      if (t.name !== type) continue;
      var ok = true;
      for (var k in t.guard) {
        if (state[k] !== t.guard[k]) { ok = false; break; }
      }
      if (!ok) return state;
      var next = Object.assign({}, state);
      for (var u in t.update) {
        var upd = t.update[u];
        if (upd && typeof upd === "object" && upd.op) {
          next[u] = upd.op === "add" ? Number(state[u]) + upd.value : Number(state[u]) - upd.value;
        } else {
          next[u] = upd;
        }
      }
      state = next;
      document.documentElement.dataset.uxState = JSON.stringify(state);
      return state;
    }
    return state;
  }
  document.documentElement.dataset.uxState = JSON.stringify(state);
  document.addEventListener("click", function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest("[data-ux-action]") : null;
    if (target) dispatch(target.getAttribute("data-ux-action"));
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      var closeBtn = document.querySelector(".lion-ui-dialog-close[data-ux-action], .ux-dialog-close[data-ux-action]");
      if (closeBtn) dispatch(closeBtn.getAttribute("data-ux-action"));
    }
  });
  window.__lionUxDispatch = dispatch;
  window.__lionUxState = function () { return state; };
})();
</script>`;
};

const renderLionRuntimeArtifactHtml = (
  effectiveSpec: UiUxSpec,
  verification: UiUxVerificationResult,
  css: string,
  options: CompileHtmlOptions
): string =>
  buildPublicArtifactHtml({
    css,
    ...(effectiveSpec.description === undefined
      ? {}
      : { description: effectiveSpec.description }),
    ...(options.inlineRuntimeJs === undefined
      ? {}
      : { inlineRuntimeJs: options.inlineRuntimeJs }),
    program: buildRuntimeLionProgram(effectiveSpec, verification),
    ...(options.runtimeScriptUrl === undefined
      ? {}
      : { runtimeScriptUrl: options.runtimeScriptUrl }),
    ...(options.theme === undefined ? {} : { theme: options.theme }),
    title: effectiveSpec.title,
  });

/**
 * Verifies `spec` inside Lion and compiles it into either:
 * - `mode: "static"` (default): self-contained zero-dependency HTML + CSS + vanilla JS reducer
 * - `mode: "lion-runtime"`: live interactive `@lionlang/ui/artifact` HTML document
 *
 * Fails with `VerificationGateError` if any hard formal obligation fails.
 */
export const compileToHtml = async (
  spec: UiUxSpec,
  options: CompileHtmlOptions = {}
): Promise<CompiledHtmlOutput> => {
  const effectiveSpec =
    options.skills && options.skills.length > 0
      ? applySkillsToSpec(spec, options.skills, options.extraHard)
      : spec;
  const verification = await verifyUiUx(effectiveSpec, options);
  if (!verification.hardPassed) {
    throw new VerificationGateError(verification);
  }

  const mode = options.mode ?? "static";
  const css = compileCss(effectiveSpec);
  const manifestJson = JSON.stringify(
    {
      envelope: verification.envelope ?? null,
      hardPassed: verification.hardPassed,
      mode,
      specId: effectiveSpec.id,
      unverifiedBoundaries: verification.unverifiedBoundaries,
    },
    null,
    2
  );

  if (mode === "lion-runtime") {
    return {
      css,
      html: renderLionRuntimeArtifactHtml(
        effectiveSpec,
        verification,
        css,
        options
      ),
      manifestJson,
      mode,
      verification,
    };
  }

  const bodyHtml = effectiveSpec.views
    .map(
      (view) =>
        `<section data-view-id="${escapeHtml(view.id)}" class="ux-stack">${compileNodeToStaticHtml(view.tree)}</section>`
    )
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(effectiveSpec.title)}</title>
  <style>${css}</style>
</head>
<body>
  <main class="ux-root" data-spec-id="${escapeHtml(effectiveSpec.id)}">
${bodyHtml}
  </main>
  ${buildStaticFlowScript(effectiveSpec.flow)}
</body>
</html>
`;

  return {
    css,
    html,
    manifestJson,
    mode,
    verification,
  };
};
