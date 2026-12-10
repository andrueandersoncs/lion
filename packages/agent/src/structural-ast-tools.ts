/**
 * WorkspaceAdapter-confined structural Lion AST tools for @lionlang/agent (lion-view, lion-edit, lion-rename, lion-refs, lion-find, lion-holes, lion-move, lion-doc) powered by @lionlang/core analysis/lint/incomplete-eval and structural-ast-kernel.
 */

import {
  analyze,
  flattenAnalysis,
  pathToPointer,
} from "@lionlang/core/analysis/analyze";
import { extractHoles, lint } from "@lionlang/core/analysis/lint";
import { mapLionAst, walkLionAst } from "@lionlang/core/evaluation/ast-walk";
import { runIncomplete } from "@lionlang/core/evaluation/incomplete";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { sha256Utf8 } from "@lionlang/core/modules/lib/encoding";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";
import type { WorkspaceAdapter } from "./runtime-tools.ts";
import {
  clampViewDisclosureLevel,
  decideCheckedEditCommit,
  decideLionEditTool,
  decidePendingEditAction,
  decideStructuralToolClass,
  type EditToolRoute,
  type PendingEditDecision,
  type StructuralToolClass,
} from "./structural-ast-kernel.ts";

export interface StructuralAstDefinition {
  readonly codeHash: string;
  readonly deps: readonly string[];
  readonly form: unknown;
  readonly holes: ReturnType<typeof extractHoles>;
  readonly index: number;
  readonly interfaceForm: unknown;
  readonly interfaceHash: string;
  readonly kind: StructuralDefKind;
  readonly name: string;
  readonly pointer: string;
}

export interface StructuralSearchHit {
  readonly file: string;
  readonly kind: string;
  readonly location: string;
  readonly name: string;
  readonly pointer: string;
  readonly summary: string;
}

export interface StructuralEditResult {
  readonly errors: readonly string[];
  readonly ok: boolean;
  readonly path: string;
  readonly pendingHoles: number;
  readonly recommendedTool: EditToolRoute;
  readonly toolClass: StructuralToolClass;
  readonly warnings: readonly string[];
}

export type StructuralDefKind =
  | "define"
  | "relation"
  | "schema"
  | "rule"
  | "invariant"
  | "fact"
  | "expression";

export const AGENT_STDLIB_COSTS: Readonly<Record<string, string>> = {
  "array/concat": "Cost: O(n + m) time and space (allocates combined array).",
  "array/filter": "Cost: O(n) time and space.",
  "array/flatMap": "Cost: O(n + m) time and space.",
  "array/group-by": "Cost: O(n) average time and space.",
  "array/head": "Cost: O(1) time and space.",
  "array/includes?": "Cost: O(n) linear scan.",
  "array/length": "Cost: O(1) time and space.",
  "array/make": "Cost: O(n) time and space.",
  "array/map": "Cost: O(n) time and space.",
  "array/reduce": "Cost: O(n) time, O(1) extra space.",
  "array/sort": "Cost: O(n log n) time, O(n) space.",
  "func/catch": "Cost: O(1) handler installation.",
  "func/hole": "Cost: O(1) static hole marker (fails if evaluated).",
  "func/mock":
    "Cost: O(m) setup over m methods, O(1) dispatch (testMode only).",
  "graph/cycles": "Cost: O(V + E) Tarjan SCC traversal.",
  "graph/dominators": "Cost: O(V * (V + E)) iterative dominator fixpoint.",
  "graph/influence": "Cost: O(V + E) weighted path propagation.",
  "graph/pageRank": "Cost: O(k * (V + E)) over k power iterations.",
  "graph/shortestPath": "Cost: O((V + E) log V) Dijkstra shortest path.",
  "number/add":
    "Cost: O(1) for machine integers, O(d) for d-digit exact rationals.",
  "number/divide": "Cost: O(d^2) exact GCD-normalized rational division.",
  "number/multiply": "Cost: O(d^2) exact rational multiplication.",
  "object/get": "Cost: O(1) average property lookup.",
  "object/has?": "Cost: O(1) average own-property check.",
  "object/keys": "Cost: O(k) over k keys.",
  "object/set": "Cost: O(k) shallow copy preserving immutability.",
  "proof/bounds":
    "Cost: O(c^2) linear projection / branch-and-bound over constraints.",
  "proof/calc": "Cost: O(s) step-by-step chain checking across s steps.",
  "proof/invariant":
    "Cost: Inductive SMT discharge over init and next transitions.",
  "proof/bmc": "Cost: Bounded SMT unrolling up to bound k.",
  "proof/liveness":
    "Cost: Explicit-state SCC liveness check under wf/sf fairness.",
  "proof/refines":
    "Cost: Stuttering simulation check over concrete reachable states.",
  "proof/prove":
    "Cost: O(c) linear/omega proof search; exponential worst case on splits.",
  "proof/sensitivity": "Cost: O(d) over derivations for min-cut resilience.",
  "proof/smt":
    "Cost: Bounded deterministically by rlimit (default 2,000,000 units).",
  "proof/valid?": "Cost: O(|cert|) linear zero-solver kernel replay.",
  "string/concat": "Cost: O(n) total characters.",
  "string/includes": "Cost: O(n * m) worst case, O(n) typical.",
  "string/length": "Cost: O(1) UTF-16 code-unit length.",
  "string/matches?":
    "Cost: O(n) guarded against catastrophic nested-quantifier ReDoS.",
  "string/startsWith": "Cost: O(m) prefix length.",
  "time/add": "Cost: O(1) exact integer millisecond arithmetic.",
  "time/diff": "Cost: O(1) exact millisecond difference.",
  "time/parse": "Cost: O(1) fixed ISO-8601 UTC parse.",
};

const parseLionProgramSync = (raw: string): unknown =>
  Effect.runSync(readJson(raw));

const sha8 = (value: unknown): string =>
  sha256Utf8(JSON.stringify(value)).slice(0, 8);

const isProofAstForm = (x: unknown): boolean =>
  Array.isArray(x) &&
  typeof x[0] === "string" &&
  (x[0] as string).startsWith("proof/");

const stripDocFields = (node: unknown): unknown => {
  if (Array.isArray(node)) {
    return node.map(stripDocFields);
  }
  if (node !== null && typeof node === "object") {
    const out = {} as Record<string, unknown>;
    for (const pair of Object.entries(node as Record<string, unknown>)) {
      const k = pair[0];
      if (k === "doc" || k === "description") {
        continue;
      }
      out[k] = stripDocFields(pair[1]);
    }
    return out;
  }
  return node;
};

const summarizeAstInterface = (form: unknown): unknown => {
  if (!Array.isArray(form) || form.length === 0) {
    return form;
  }
  const head = form[0];
  if (head === "define" && form.length >= 3) {
    const rhs = form[2];
    if (Array.isArray(rhs) && rhs[0] === "lambda") {
      return rhs.length >= 4
        ? ["define", form[1], ["lambda", rhs[1], "...", rhs[3]]]
        : ["define", form[1], ["lambda", rhs[1], "..."]];
    }
    return ["define", form[1], "..."];
  }
  if (head === "rule" && form.length >= 2) {
    return ["rule", form[1], "..."];
  }
  return form;
};

const hideProofAstNodes = (node: unknown): unknown =>
  mapLionAst(
    node,
    (cur) =>
      isProofAstForm(cur)
        ? {
            handled: true,
            value: ["proof/hidden", (cur as readonly unknown[])[0]],
          }
        : undefined,
    { trackScope: false }
  );

const collectAstSymbols = (
  node: unknown,
  out: Set<string>,
  bound: ReadonlySet<string>
): void =>
  walkLionAst(
    node,
    (cur, ctx) => {
      if (typeof cur === "string") {
        if (
          !((cur as string).startsWith("?") || ctx.bound.has(cur as string))
        ) {
          out.add(cur as string);
        }
        return;
      }
      if (
        Array.isArray(cur) &&
        cur.length > 0 &&
        typeof cur[0] === "string" &&
        cur[0] !== "quote" &&
        cur[0] !== "lambda"
      ) {
        out.add(cur[0] as string);
      }
    },
    { bound }
  );

const classifyAstForm = (
  form: unknown,
  index: number
): { readonly kind: StructuralDefKind; readonly name: string } => {
  if (!Array.isArray(form) || typeof form[0] !== "string") {
    return { kind: "expression", name: `expr_${index}` };
  }
  const head = form[0] as string;
  if (
    (head === "define" || head === "relation" || head === "schema") &&
    typeof form[1] === "string"
  ) {
    return { kind: head as StructuralDefKind, name: form[1] as string };
  }
  if (
    head === "rule" &&
    Array.isArray(form[1]) &&
    typeof (form[1] as readonly unknown[])[0] === "string"
  ) {
    return {
      kind: "rule",
      name: `rule:${(form[1] as readonly unknown[])[0] as string}#${index}`,
    };
  }
  if (head === "invariant" || head === "fact") {
    return { kind: head as StructuralDefKind, name: `${head}#${index}` };
  }
  return { kind: "expression", name: `expr_${index}` };
};

/** Extracts top-level Lion definitions with content/interface SHA-8 hashes, dependency lists, JSON pointers, and typed holes. */
export const extractStructuralDefinitions = (
  program: unknown
): readonly StructuralAstDefinition[] => {
  const forms =
    Array.isArray(program) && program[0] === "begin"
      ? program
          .slice(1)
          .map((form, i) => ({ form, index: i + 1, pointer: `/${i + 1}` }))
      : [{ form: program, index: 0, pointer: "" }];
  const knownNames = new Set<string>();
  const prelim = forms.map((item) => {
    const cls = classifyAstForm(item.form, item.index);
    knownNames.add(cls.name);
    return {
      form: item.form,
      index: item.index,
      kind: cls.kind,
      name: cls.name,
      pointer: item.pointer,
    };
  });
  return prelim.map((entry) => {
    const syms = new Set<string>();
    collectAstSymbols(entry.form, syms, new Set([entry.name]));
    const deps = [...syms]
      .filter((s) => knownNames.has(s) && s !== entry.name)
      .sort();
    const interfaceForm = summarizeAstInterface(entry.form);
    return {
      codeHash: sha8(stripDocFields(entry.form)),
      deps,
      form: entry.form,
      holes: extractHoles(entry.form),
      index: entry.index,
      interfaceForm,
      interfaceHash: sha8(stripDocFields(interfaceForm)),
      kind: entry.kind,
      name: entry.name,
      pointer: entry.pointer,
    };
  });
};

const addSliceMatches = (
  defs: readonly StructuralAstDefinition[],
  byName: ReadonlyMap<string, StructuralAstDefinition>,
  target: string,
  picked: Set<StructuralAstDefinition>
): void => {
  const focus = byName.get(target);
  if (focus === undefined) {
    return;
  }
  picked.add(focus);
  for (const dep of focus.deps) {
    const d = byName.get(dep);
    if (d !== undefined) {
      picked.add(d);
    }
  }
  for (const cand of defs) {
    if (cand.deps.includes(target)) {
      picked.add(cand);
    }
  }
};

const matchAstSelector = (
  defs: readonly StructuralAstDefinition[],
  selector?: string
): readonly StructuralAstDefinition[] => {
  if (selector === undefined || selector.trim() === "") {
    return defs;
  }
  const parts = selector
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const picked = new Set<StructuralAstDefinition>();
  const byName = new Map(defs.map((d) => [d.name, d]));
  for (const part of parts) {
    if (part.startsWith("slice:")) {
      addSliceMatches(defs, byName, part.slice(6), picked);
    } else if (part.endsWith("*")) {
      const prefix = part.slice(0, -1);
      for (const d of defs) {
        if (d.name.startsWith(prefix)) {
          picked.add(d);
        }
      }
    } else {
      const exact = byName.get(part);
      if (exact !== undefined) {
        picked.add(exact);
      }
    }
  }
  return defs.filter((d) => picked.has(d));
};

/** Renders a Lion JSON program at disclosure level 0 (outline map), 1 (interfaces), or 2 (source) with optional selector and proof visibility. */
export const renderLionView = (
  program: unknown,
  level: number,
  proofs: boolean,
  select?: string
): string => {
  const clamped = clampViewDisclosureLevel(level);
  const defs = matchAstSelector(extractStructuralDefinitions(program), select);
  if (clamped === 0) {
    return defs
      .map(
        (d) =>
          `${d.kind.padEnd(10)} ${d.name}  @${d.codeHash}#${d.pointer || "/"}  deps=[${d.deps.join(", ")}]  holes=${d.holes.length}`
      )
      .join("\n");
  }
  if (clamped === 1) {
    return JSON.stringify(
      defs.map((d) => ({
        hash: d.interfaceHash,
        interface: d.interfaceForm,
        kind: d.kind,
        name: d.name,
        pointer: d.pointer,
      })),
      null,
      2
    );
  }
  const rendered = defs.map((d) =>
    proofs ? d.form : hideProofAstNodes(d.form)
  );
  return JSON.stringify(
    rendered.length === 1 ? rendered[0] : ["begin", ...rendered],
    null,
    2
  );
};

const reattachHiddenProofForms = (
  oldForm: unknown,
  newForm: unknown
): unknown => {
  if (
    !(
      Array.isArray(oldForm) &&
      oldForm[0] === "begin" &&
      Array.isArray(newForm) &&
      newForm[0] === "begin"
    )
  ) {
    return newForm;
  }
  const oldProofs = oldForm.slice(1).filter(isProofAstForm);
  const hasNewProofs = newForm.slice(1).some(isProofAstForm);
  if (oldProofs.length > 0 && !hasNewProofs) {
    return ["begin", ...newForm.slice(1), ...oldProofs];
  }
  return newForm;
};

const defineLambdaArity = (form: unknown): number | undefined => {
  if (
    Array.isArray(form) &&
    form[0] === "define" &&
    Array.isArray(form[2]) &&
    (form[2] as readonly unknown[])[0] === "lambda" &&
    Array.isArray((form[2] as readonly unknown[])[1])
  ) {
    return ((form[2] as readonly unknown[])[1] as readonly unknown[]).length;
  }
  return undefined;
};

const convertBrokenArityCalls = (
  node: unknown,
  fnName: string,
  expectedArity: number,
  counter: number[]
): unknown =>
  mapLionAst(
    node,
    (cur) => {
      if (
        Array.isArray(cur) &&
        cur[0] === fnName &&
        cur.length - 1 !== expectedArity
      ) {
        const nextCount = (counter[0] ?? 0) + 1;
        counter[0] = nextCount;
        return {
          handled: true,
          value: [
            "func/hole",
            `pending_${nextCount}`,
            null,
            [
              "quote",
              {
                was: cur,
                why: `call to ${fnName}: expects ${expectedArity} argument(s), got ${cur.length - 1}`,
              },
            ],
          ],
        };
      }
      return undefined;
    },
    { trackScope: false }
  );

const inferTopLevelFormName = (form: unknown): string | undefined => {
  if (!Array.isArray(form)) {
    return undefined;
  }
  const head = form[0];
  if (
    (head === "define" || head === "relation" || head === "schema") &&
    typeof form[1] === "string"
  ) {
    return form[1] as string;
  }
  return undefined;
};

const applyStructuralFormUpdate = (
  forms: unknown[],
  defs: readonly StructuralAstDefinition[],
  incomingForm: unknown,
  targetNameOpt: string | undefined,
  replaceProofs: boolean,
  convertPending: boolean
): number => {
  const targetName = targetNameOpt ?? inferTopLevelFormName(incomingForm);
  const idx =
    targetName !== undefined && targetName.length > 0
      ? defs.findIndex((d) => d.name === targetName)
      : -1;
  if (idx < 0) {
    forms.push(incomingForm);
    return 0;
  }
  const oldForm = forms[idx];
  const mergedForm = replaceProofs
    ? incomingForm
    : reattachHiddenProofForms(oldForm, incomingForm);
  forms[idx] = mergedForm;
  const oldArity = defineLambdaArity(oldForm);
  const newArity = defineLambdaArity(mergedForm);
  if (
    !(
      convertPending &&
      targetName !== undefined &&
      oldArity !== undefined &&
      newArity !== undefined &&
      oldArity !== newArity
    )
  ) {
    return 0;
  }
  const counter = [0] as number[];
  for (let i = 0; i < forms.length; i += 1) {
    if (i !== idx) {
      forms[i] = convertBrokenArityCalls(
        forms[i],
        targetName,
        newArity,
        counter
      );
    }
  }
  return counter[0] ?? 0;
};

const renameLambdaAst = (
  program: readonly unknown[],
  oldName: string,
  newName: string,
  shadowed: ReadonlySet<string>
): unknown[] => {
  const nextShadow = new Set<string>(shadowed);
  const params = program[1];
  let mappedParams = params as unknown;
  if (typeof params === "string") {
    nextShadow.add(params as string);
  } else if (Array.isArray(params)) {
    mappedParams = params.map((p) => {
      if (typeof p === "string") {
        nextShadow.add(p as string);
        return p;
      }
      if (Array.isArray(p) && typeof p[0] === "string") {
        nextShadow.add(p[0] as string);
        return p.length >= 2
          ? [p[0], renameSymbolInAst(p[1], oldName, newName, shadowed)]
          : p;
      }
      return p;
    });
  }
  const mappedBody = renameSymbolInAst(
    program[2],
    oldName,
    newName,
    nextShadow
  );
  if (program.length >= 4) {
    return [
      "lambda",
      mappedParams,
      mappedBody,
      renameSymbolInAst(program[3], oldName, newName, shadowed),
    ];
  }
  return ["lambda", mappedParams, mappedBody];
};

/** Capture-avoiding semantic symbol renamer across Lion JSON AST forms preserving quotes and lambda shadowing. */
export const renameSymbolInAst = (
  program: unknown,
  oldName: string,
  newName: string,
  shadowed?: ReadonlySet<string>
): unknown => {
  const seenShadow = shadowed ?? new Set<string>();
  if (typeof program === "string") {
    return program === oldName && !seenShadow.has(oldName) ? newName : program;
  }
  if (Array.isArray(program)) {
    if (program.length === 0 || program[0] === "quote") {
      return program;
    }
    if (program[0] === "lambda" && program.length >= 3) {
      return renameLambdaAst(program, oldName, newName, seenShadow);
    }
    return program.map((item) =>
      renameSymbolInAst(item, oldName, newName, seenShadow)
    );
  }
  if (program !== null && typeof program === "object") {
    return Object.fromEntries(
      Object.entries(program as Record<string, unknown>).map((pair) => [
        pair[0],
        renameSymbolInAst(pair[1], oldName, newName, seenShadow),
      ])
    );
  }
  return program;
};

const resolveWorkspaceTargetFiles = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<readonly string[], Error> => {
  if (Array.isArray(args.paths)) {
    return Effect.succeed(
      (args.paths as readonly unknown[])
        .map((p) => String(p))
        .filter((s) => s.length > 0)
    );
  }
  if (typeof args.path === "string" && (args.path as string).length > 0) {
    return Effect.succeed([args.path as string]);
  }
  if (workspace.globFiles === undefined) {
    return Effect.fail(
      new Error("Provide path or paths (workspace.globFiles is unavailable).")
    );
  }
  const pat =
    typeof args.pattern === "string" ? (args.pattern as string) : "**/*.json";
  return workspace.globFiles(pat, ".", 100);
};

/** Executes the workspace-confined lion-view progressive AST disclosure tool. */
export const runLionViewTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<unknown, Error> =>
  Effect.flatMap(workspace.readFile(String(args.path ?? "")), (raw) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const filePath = String(args.path ?? "");
        const prog = parseLionProgramSync(raw);
        const isBegin = Array.isArray(prog) && prog[0] === "begin";
        const lvl = typeof args.level === "number" ? (args.level as number) : 0;
        const sel =
          typeof args.select === "string" ? (args.select as string) : undefined;
        return {
          level: clampViewDisclosureLevel(lvl),
          path: filePath,
          recommendedTool: decideLionEditTool(filePath, isBegin),
          view: renderLionView(prog, lvl, args.proofs === true, sel),
        };
      },
    })
  );

/** Executes the atomic, fail-closed workspace-confined lion-edit structural AST mutation tool. */
export const runLionEditTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<StructuralEditResult, Error> => {
  if (workspace.writeFile === undefined) {
    return Effect.fail(new Error("lion-edit requires workspace.writeFile."));
  }
  const writeFn = workspace.writeFile;
  const filePath = String(args.path ?? "");
  return Effect.gen(function* () {
    const raw = yield* workspace.readFile(filePath);
    const original = yield* Effect.try({
      catch: (e) => new Error(String(e)),
      try: () => parseLionProgramSync(raw),
    });
    const isBegin = Array.isArray(original) && original[0] === "begin";
    const forms = (
      isBegin ? [...(original as readonly unknown[]).slice(1)] : [original]
    ) as unknown[];
    const defs = extractStructuralDefinitions(original);
    const removeName =
      typeof args.remove === "string" && (args.remove as string).length > 0
        ? (args.remove as string)
        : undefined;
    let pendingHoles = 0;
    let removeMissing = false;
    if (removeName === undefined) {
      const formText = String(args.formJson ?? "");
      const incoming = yield* Effect.try({
        catch: (e) => new Error(`Invalid formJson: ${String(e)}`),
        try: () => parseLionProgramSync(formText),
      });
      const targetName =
        typeof args.name === "string" ? (args.name as string) : undefined;
      pendingHoles = applyStructuralFormUpdate(
        forms,
        defs,
        incoming,
        targetName,
        args.proofs === true,
        args.pending === true
      );
    } else {
      const rmIdx = defs.findIndex((d) => d.name === removeName);
      if (rmIdx === -1) {
        removeMissing = true;
      } else {
        forms.splice(rmIdx, 1);
      }
    }
    const candidate = (
      forms.length === 1 ? forms[0] : ["begin", ...forms]
    ) as LionExpressionType;
    const hardErrors = removeMissing
      ? [`Definition "${removeName ?? ""}" not found.`]
      : flattenAnalysis(analyze(candidate, stdlib))
          .filter((n) => n.diagnostic !== undefined)
          .map((n) => `${n.pointer || "/"}: ${n.diagnostic}`);
    const lintWarnings = yield* lint(candidate);
    const decision = decideCheckedEditCommit(hardErrors.length, removeMissing);
    const recommendedTool = decideLionEditTool(filePath, isBegin);
    const toolClass = decideStructuralToolClass("lion-edit");
    if (decision === "reject") {
      return {
        errors: hardErrors,
        ok: false,
        path: filePath,
        pendingHoles: 0,
        recommendedTool,
        toolClass,
        warnings: [],
      };
    }
    yield* writeFn(filePath, `${JSON.stringify(candidate, null, 2)}\n`);
    return {
      errors: [],
      ok: true,
      path: filePath,
      pendingHoles,
      recommendedTool,
      toolClass,
      warnings: lintWarnings.map((w) => `warning ${w.at}: ${w.warning}`),
    };
  });
};

/** Executes capture-avoiding semantic symbol rename across a workspace Lion JSON program after static verification. */
export const runLionRenameTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<unknown, Error> => {
  if (workspace.writeFile === undefined) {
    return Effect.fail(new Error("lion-rename requires workspace.writeFile."));
  }
  const writeFn = workspace.writeFile;
  const filePath = String(args.path ?? "");
  const oldName = String(args.oldName ?? "");
  const newName = String(args.newName ?? "");
  if (oldName.length === 0 || newName.length === 0) {
    return Effect.fail(
      new Error("lion-rename requires non-empty oldName and newName.")
    );
  }
  return Effect.gen(function* () {
    const raw = yield* workspace.readFile(filePath);
    const prog = yield* Effect.try({
      catch: (e) => new Error(String(e)),
      try: () => parseLionProgramSync(raw),
    });
    const updated = renameSymbolInAst(
      prog,
      oldName,
      newName
    ) as LionExpressionType;
    const hardErrors = flattenAnalysis(analyze(updated, stdlib))
      .filter((n) => n.diagnostic !== undefined)
      .map((n) => `${n.pointer || "/"}: ${n.diagnostic}`);
    if (decideCheckedEditCommit(hardErrors.length, false) === "reject") {
      return {
        errors: hardErrors,
        from: oldName,
        ok: false,
        path: filePath,
        to: newName,
      };
    }
    yield* writeFn(filePath, `${JSON.stringify(updated, null, 2)}\n`);
    return { errors: [], from: oldName, ok: true, path: filePath, to: newName };
  });
};

/** Finds all semantic definitions and references to a symbol across workspace Lion JSON files with hash-stamped AST pointers. */
export const runLionRefsTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<readonly StructuralSearchHit[], Error> => {
  const targetName = String(args.name ?? "");
  return Effect.gen(function* () {
    const files = yield* resolveWorkspaceTargetFiles(workspace, args);
    const hits = [] as StructuralSearchHit[];
    for (const file of files) {
      const readRes = yield* Effect.result(workspace.readFile(file));
      if (readRes._tag !== "Success") {
        continue;
      }
      try {
        const prog = parseLionProgramSync(readRes.success);
        for (const def of extractStructuralDefinitions(prog)) {
          walkLionAst(
            def.form,
            (cur, ctx) => {
              if (typeof cur === "string" && cur === targetName) {
                const fullPath = [
                  ...(def.index > 0 ? [def.index] : []),
                  ...ctx.path,
                ];
                const ptr = pathToPointer(fullPath);
                hits.push({
                  file,
                  kind:
                    def.name === targetName && fullPath.length <= 2
                      ? "definition"
                      : "reference",
                  location: `${def.name}@${def.codeHash}#${ptr || "/"}`,
                  name: def.name,
                  pointer: ptr,
                  summary: JSON.stringify(def.interfaceForm),
                });
              }
            },
            { trackPath: true, trackScope: false }
          );
        }
      } catch (_parseErr) {}
    }
    return hits;
  });
};

/** Semantically searches top-level Lion definitions across workspace JSON files by substring or glob pattern and optional kind. */
export const runLionFindTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<readonly StructuralSearchHit[], Error> => {
  const query = String(args.query ?? "");
  const kindFilter =
    typeof args.kind === "string" && (args.kind as string).length > 0
      ? (args.kind as string)
      : undefined;
  const queryLower = query.toLowerCase();
  const isGlob = query.includes("*");
  const matcher = isGlob
    ? new RegExp(
        `^${(query.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).replace(/\*/g, ".*")}$`,
        "i"
      )
    : undefined;
  return Effect.gen(function* () {
    const files = yield* resolveWorkspaceTargetFiles(workspace, args);
    const hits = [] as StructuralSearchHit[];
    for (const file of files) {
      const readRes = yield* Effect.result(workspace.readFile(file));
      if (readRes._tag !== "Success") {
        continue;
      }
      try {
        const prog = parseLionProgramSync(readRes.success);
        for (const def of extractStructuralDefinitions(prog)) {
          if (kindFilter !== undefined && def.kind !== kindFilter) {
            continue;
          }
          const matched =
            matcher === undefined
              ? def.name.toLowerCase().includes(queryLower)
              : matcher.test(def.name);
          if (matched) {
            hits.push({
              file,
              kind: def.kind,
              location: `${def.name}@${def.codeHash}#${def.pointer || "/"}`,
              name: def.name,
              pointer: def.pointer,
              summary: JSON.stringify(def.interfaceForm),
            });
          }
        }
      } catch (_parseErr) {}
    }
    return hits;
  });
};

/** Lists all unfilled typed, pending, and merge-conflict func/hole expressions in a workspace Lion JSON file, optionally evaluating live incomplete membranes. */
export const runLionHolesTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<unknown, Error> => {
  const filePath = String(args.path ?? "");
  return Effect.gen(function* () {
    const raw = yield* workspace.readFile(filePath);
    const prog = yield* Effect.try({
      catch: (e) => new Error(String(e)),
      try: () => parseLionProgramSync(raw) as LionExpressionType,
    });
    const staticHoles = extractHoles(prog);
    const pendingCount = staticHoles.filter((h) => h.kind === "pending").length;
    const doneDecision = decidePendingEditAction(
      "done",
      pendingCount > 0,
      pendingCount
    ) as PendingEditDecision;
    if (args.live === true) {
      const liveReport = yield* runIncomplete(prog, stdlib);
      return {
        canFinalizePending: doneDecision === "done",
        holes: staticHoles,
        live: liveReport,
        path: filePath,
        pendingCount,
      };
    }
    return {
      canFinalizePending: doneDecision === "done",
      holes: staticHoles,
      path: filePath,
      pendingCount,
    };
  });
};

/** Atomically moves a named top-level Lion definition from srcPath to dstPath after checking both resulting programs with @lionlang/core analyze. */
export const runLionMoveTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<unknown, Error> => {
  if (workspace.writeFile === undefined) {
    return Effect.fail(new Error("lion-move requires workspace.writeFile."));
  }
  const writeFn = workspace.writeFile;
  const srcPath = String(args.srcPath ?? "");
  const dstPath = String(args.dstPath ?? "");
  const defName = String(args.name ?? "");
  return Effect.gen(function* () {
    const srcRaw = yield* workspace.readFile(srcPath);
    const dstRaw = yield* workspace.readFile(dstPath);
    const srcProg = yield* Effect.try({
      catch: (e) => new Error(String(e)),
      try: () => parseLionProgramSync(srcRaw),
    });
    const dstProg = yield* Effect.try({
      catch: (e) => new Error(String(e)),
      try: () => parseLionProgramSync(dstRaw),
    });
    const srcForms = (
      Array.isArray(srcProg) && srcProg[0] === "begin"
        ? [...(srcProg as readonly unknown[]).slice(1)]
        : [srcProg]
    ) as unknown[];
    const defs = extractStructuralDefinitions(srcProg);
    const idx = defs.findIndex((d) => d.name === defName);
    if (decideCheckedEditCommit(0, idx === -1) === "reject") {
      return {
        dstPath,
        errors: [`Definition "${defName}" not found in ${srcPath}`],
        moved: defName,
        ok: false,
        srcPath,
      };
    }
    const moved = srcForms.splice(idx, 1)[0];
    const dstForms = (
      Array.isArray(dstProg) && dstProg[0] === "begin"
        ? [...(dstProg as readonly unknown[]).slice(1)]
        : [dstProg]
    ) as unknown[];
    dstForms.push(moved);
    const nextSrc = (
      srcForms.length === 1 ? srcForms[0] : ["begin", ...srcForms]
    ) as LionExpressionType;
    const nextDst = (
      dstForms.length === 1 ? dstForms[0] : ["begin", ...dstForms]
    ) as LionExpressionType;
    const dstErrors = flattenAnalysis(analyze(nextDst, stdlib))
      .filter((n) => n.diagnostic !== undefined)
      .map((n) => `${n.pointer || "/"}: ${n.diagnostic}`);
    if (decideCheckedEditCommit(dstErrors.length, false) === "reject") {
      return { dstPath, errors: dstErrors, moved: defName, ok: false, srcPath };
    }
    yield* writeFn(srcPath, `${JSON.stringify(nextSrc, null, 2)}\n`);
    yield* writeFn(dstPath, `${JSON.stringify(nextDst, null, 2)}\n`);
    return { dstPath, errors: [], moved: defName, ok: true, srcPath };
  });
};

/** Looks up offline Lion documentation and measured stdlib Big-O Cost annotations (plus workspace docs/llms-full.txt sections when present). */
export const runLionDocTool = (
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<string, Error> => {
  const topic =
    typeof args.topic === "string" && (args.topic as string).trim().length > 0
      ? (args.topic as string).trim()
      : undefined;
  if (topic === undefined) {
    return Effect.succeed(
      [
        "Lion Offline Docs — use lion-doc with a topic (e.g. array/map, proof/prove, proof/invariant).",
        "",
        "Documented stdlib functions with measured Cost clauses:",
        ...Object.entries(AGENT_STDLIB_COSTS).map(
          (pair) => `  ${pair[0].padEnd(22)} ${pair[1]}`
        ),
      ].join("\n")
    );
  }
  return Effect.gen(function* () {
    const lines = [] as string[];
    const directCost = AGENT_STDLIB_COSTS[topic];
    if (directCost !== undefined) {
      lines.push(`# ${topic}`, "", directCost);
    }
    const fullRes = yield* Effect.result(
      workspace.readFile("docs/llms-full.txt")
    );
    if (fullRes._tag === "Success") {
      const escaped = topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const headingRe = new RegExp(`^###?\\s+\`?${escaped}\`?\\b`, "im");
      const match = headingRe.exec(fullRes.success);
      if (match !== null) {
        const snippet =
          fullRes.success
            .slice(match.index, match.index + 1600)
            .split("\n## ")[0] ?? "";
        lines.push("", snippet.trim());
      }
    }
    if (lines.length === 0) {
      const topicLower = topic.toLowerCase();
      const matches = Object.keys(AGENT_STDLIB_COSTS).filter((k) =>
        k.toLowerCase().includes(topicLower)
      );
      if (matches.length > 0) {
        return matches.map((m) => `${m}: ${AGENT_STDLIB_COSTS[m]}`).join("\n");
      }
      return `No offline documentation entry found for "${topic}". Call lion-doc with topic=null to list topics.`;
    }
    return lines.join("\n").trim();
  });
};

/** Unified dispatcher for all 8 workspace-confined structural Lion AST tools in @lionlang/agent. */
export const runStructuralAstTool = (
  toolName: string,
  workspace: WorkspaceAdapter,
  args: Readonly<Record<string, unknown>>,
  capAndSpillOutput: (tool: string, value: unknown) => unknown
): Effect.Effect<unknown, Error> => {
  const toolClass = decideStructuralToolClass(toolName);
  if (toolClass === "unknown") {
    return Effect.fail(
      new Error(`Unknown structural Lion tool "${toolName}".`)
    );
  }
  switch (toolName) {
    case "lion-view":
      return Effect.map(runLionViewTool(workspace, args), (out) =>
        capAndSpillOutput("lion-view", out)
      );
    case "lion-edit":
      return Effect.map(runLionEditTool(workspace, args), (out) =>
        capAndSpillOutput("lion-edit", out)
      );
    case "lion-rename":
      return Effect.map(runLionRenameTool(workspace, args), (out) =>
        capAndSpillOutput("lion-rename", out)
      );
    case "lion-refs":
      return Effect.map(runLionRefsTool(workspace, args), (out) =>
        capAndSpillOutput("lion-refs", out)
      );
    case "lion-find":
      return Effect.map(runLionFindTool(workspace, args), (out) =>
        capAndSpillOutput("lion-find", out)
      );
    case "lion-holes":
      return Effect.map(runLionHolesTool(workspace, args), (out) =>
        capAndSpillOutput("lion-holes", out)
      );
    case "lion-move":
      return Effect.map(runLionMoveTool(workspace, args), (out) =>
        capAndSpillOutput("lion-move", out)
      );
    case "lion-doc":
      return Effect.map(runLionDocTool(workspace, args), (out) =>
        capAndSpillOutput("lion-doc", out)
      );
    default:
      return Effect.fail(
        new Error(`Unknown structural Lion tool "${toolName}".`)
      );
  }
};
