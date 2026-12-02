import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join as joinPath, resolve as resolvePath } from "node:path";
import {
  analyze,
  flattenAnalysis,
  pathToPointer,
} from "@lionlang/core/analysis/analyze";
import { extractHoles, lint } from "@lionlang/core/analysis/lint";
import { makeEnvironment } from "@lionlang/core/evaluation/environment";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson, writeJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  createReleaseCertificate,
  fnvHash,
  verifyFunction,
  verifyReleaseCertificate,
} from "@lionlang/core/logic/verify";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { LionEnvironmentService } from "@lionlang/core/services/evaluation";
import { Effect } from "effect";

const parseJsonSync = (raw: string): unknown => Effect.runSync(readJson(raw));

export type DefKind =
  | "define"
  | "relation"
  | "schema"
  | "rule"
  | "invariant"
  | "fact"
  | "expression";

export interface AstDefinition {
  readonly codeHash: string;
  readonly deps: readonly string[];
  readonly form: unknown;
  readonly holes: ReturnType<typeof extractHoles>;
  readonly index: number;
  readonly interfaceForm: unknown;
  readonly interfaceHash: string;
  readonly kind: DefKind;
  readonly name: string;
  readonly pointer: string;
}

export interface SearchHit {
  readonly file: string;
  readonly kind: string;
  readonly location: string;
  readonly name: string;
  readonly pointer: string;
  readonly summary: string;
}

export interface MergeResult {
  readonly conflicts: readonly {
    readonly id: string;
    readonly pointer: string;
  }[];
  readonly merged: unknown;
  readonly ok: boolean;
}

const sha8 = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 8);

const stripDocs = (node: unknown): unknown => {
  if (Array.isArray(node)) {
    return node.map(stripDocs);
  }
  if (node !== null && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === "doc" || k === "description") {
        continue;
      }
      out[k] = stripDocs(v);
    }
    return out;
  }
  return node;
};

const summarizeInterface = (form: unknown): unknown => {
  if (!Array.isArray(form) || form.length === 0) {
    return form;
  }
  const head = form[0];
  if (head === "define" && form.length >= 3) {
    const rhs = form[2];
    if (Array.isArray(rhs) && rhs[0] === "lambda") {
      return [
        "define",
        form[1],
        rhs.length >= 4
          ? ["lambda", rhs[1], "...", rhs[3]]
          : ["lambda", rhs[1], "..."],
      ];
    }
    return ["define", form[1], "..."];
  }
  if (head === "rule" && form.length >= 2) {
    return ["rule", form[1], "..."];
  }
  return form;
};

const hideProofNodes = (
  node: unknown
): { readonly hidden: number; readonly value: unknown } => {
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return { hidden: 0, value: node };
    }
    if (typeof node[0] === "string" && node[0].startsWith("proof/")) {
      return { hidden: 1, value: ["proof/hidden", node[0]] };
    }
    let hidden = 0;
    const mapped = node.map((item) => {
      const sub = hideProofNodes(item);
      hidden += sub.hidden;
      return sub.value;
    });
    return { hidden, value: mapped };
  }
  if (node !== null && typeof node === "object") {
    let hidden = 0;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      const sub = hideProofNodes(v);
      hidden += sub.hidden;
      out[k] = sub.value;
    }
    return { hidden, value: out };
  }
  return { hidden: 0, value: node };
};

const collectLambdaSymbols = (
  node: readonly unknown[],
  out: Set<string>,
  bound: ReadonlySet<string>
): void => {
  const nextBound = new Set(bound);
  const params = node[1];
  if (typeof params === "string") {
    nextBound.add(params);
  } else if (Array.isArray(params)) {
    for (const p of params) {
      if (typeof p === "string") {
        nextBound.add(p);
      } else if (Array.isArray(p) && typeof p[0] === "string") {
        nextBound.add(p[0]);
        if (p.length >= 2) {
          collectSymbols(p[1], out, bound);
        }
      }
    }
  }
  collectSymbols(node[2], out, nextBound);
  if (node.length >= 4) {
    collectSymbols(node[3], out, bound);
  }
};

const collectArraySymbols = (
  node: readonly unknown[],
  out: Set<string>,
  bound: ReadonlySet<string>
): void => {
  if (node.length === 0 || node[0] === "quote") {
    return;
  }
  if (node[0] === "lambda" && node.length >= 3) {
    collectLambdaSymbols(node, out, bound);
    return;
  }
  for (let i = 0; i < node.length; i += 1) {
    const item = node[i];
    if (i === 0 && typeof item === "string") {
      out.add(item);
    } else {
      collectSymbols(item, out, bound);
    }
  }
};

const collectSymbols = (
  node: unknown,
  out: Set<string>,
  bound: ReadonlySet<string>
): void => {
  if (typeof node === "string") {
    if (!(node.startsWith("?") || bound.has(node))) {
      out.add(node);
    }
    return;
  }
  if (Array.isArray(node)) {
    collectArraySymbols(node, out, bound);
    return;
  }
  if (node !== null && typeof node === "object") {
    for (const v of Object.values(node)) {
      collectSymbols(v, out, bound);
    }
  }
};

const classifyForm = (
  form: unknown,
  index: number
): { readonly kind: DefKind; readonly name: string } => {
  if (!Array.isArray(form) || typeof form[0] !== "string") {
    return { kind: "expression", name: `expr_${index}` };
  }
  const head = form[0];
  if (
    (head === "define" || head === "relation" || head === "schema") &&
    typeof form[1] === "string"
  ) {
    return { kind: head, name: form[1] };
  }
  if (
    head === "rule" &&
    Array.isArray(form[1]) &&
    typeof form[1][0] === "string"
  ) {
    return { kind: "rule", name: `rule:${form[1][0]}#${index}` };
  }
  if (head === "invariant" || head === "fact") {
    return { kind: head, name: `${head}#${index}` };
  }
  return { kind: "expression", name: `expr_${index}` };
};

export const extractDefinitions = (
  program: unknown
): readonly AstDefinition[] => {
  const forms: readonly {
    readonly form: unknown;
    readonly index: number;
    readonly pointer: string;
  }[] =
    Array.isArray(program) && program[0] === "begin"
      ? program.slice(1).map((form, i) => ({
          form,
          index: i + 1,
          pointer: `/${i + 1}`,
        }))
      : [{ form: program, index: 0, pointer: "" }];

  const knownNames = new Set<string>();
  const prelim = forms.map(({ form, index, pointer }) => {
    const { kind, name } = classifyForm(form, index);
    knownNames.add(name);
    return { form, index, kind, name, pointer };
  });

  return prelim.map(({ form, index, kind, name, pointer }) => {
    const syms = new Set<string>();
    collectSymbols(form, syms, new Set([name]));
    const deps = [...syms]
      .filter((s) => knownNames.has(s) && s !== name)
      .sort();
    const interfaceForm = summarizeInterface(form);
    const codeHash = sha8(stripDocs(form));
    const interfaceHash = sha8(stripDocs(interfaceForm));
    const holes = extractHoles(form);
    return {
      codeHash,
      deps,
      form,
      holes,
      index,
      interfaceForm,
      interfaceHash,
      kind,
      name,
      pointer,
    };
  });
};

const addSliceMatches = (
  defs: readonly AstDefinition[],
  byName: ReadonlyMap<string, AstDefinition>,
  target: string,
  picked: Set<AstDefinition>
): void => {
  const focus = byName.get(target);
  if (!focus) {
    return;
  }
  picked.add(focus);
  for (const dep of focus.deps) {
    const d = byName.get(dep);
    if (d) {
      picked.add(d);
    }
  }
  for (const candidate of defs) {
    if (candidate.deps.includes(target)) {
      picked.add(candidate);
    }
  }
};

const matchSelector = (
  defs: readonly AstDefinition[],
  selector?: string
): readonly AstDefinition[] => {
  if (!selector || selector.trim() === "") {
    return defs;
  }
  const parts = selector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const picked = new Set<AstDefinition>();
  const byName = new Map(defs.map((d) => [d.name, d]));
  for (const part of parts) {
    if (part.startsWith("slice:")) {
      addSliceMatches(defs, byName, part.slice("slice:".length), picked);
    } else if (part.endsWith("*")) {
      const prefix = part.slice(0, -1);
      for (const d of defs) {
        if (d.name.startsWith(prefix)) {
          picked.add(d);
        }
      }
    } else {
      const exact = byName.get(part);
      if (exact) {
        picked.add(exact);
      }
    }
  }
  return defs.filter((d) => picked.has(d));
};

export const viewProgram = (
  program: unknown,
  options: {
    readonly level: 0 | 1 | 2;
    readonly proofs?: boolean | undefined;
    readonly select?: string | undefined;
  }
): string => {
  const defs = matchSelector(extractDefinitions(program), options.select);
  if (options.level === 0) {
    return defs
      .map(
        (d) =>
          `${d.kind.padEnd(10)} ${d.name}  @${d.codeHash}#${d.pointer || "/"}  deps=[${d.deps.join(", ")}]  holes=${d.holes.length}`
      )
      .join("\n");
  }
  if (options.level === 1) {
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
    options.proofs ? d.form : hideProofNodes(d.form).value
  );
  return JSON.stringify(
    rendered.length === 1 ? rendered[0] : ["begin", ...rendered],
    null,
    2
  );
};

export const findDefinitions = (
  files: readonly string[],
  query: string,
  kindFilter?: string
): readonly SearchHit[] => {
  const hits: SearchHit[] = [];
  const isGlob = query.includes("*");
  const regex = isGlob
    ? new RegExp(
        `^${query.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
        "i"
      )
    : undefined;
  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    const prog = parseJsonSync(raw);
    for (const def of extractDefinitions(prog)) {
      if (kindFilter && def.kind !== kindFilter) {
        continue;
      }
      const matched = regex
        ? regex.test(def.name)
        : def.name.toLowerCase().includes(query.toLowerCase());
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
  }
  return hits;
};

const walkReferences = (
  node: unknown,
  path: readonly (string | number)[],
  file: string,
  def: AstDefinition,
  targetName: string,
  hits: SearchHit[]
): void => {
  if (typeof node === "string") {
    if (node === targetName) {
      const ptr = pathToPointer(path);
      hits.push({
        file,
        kind:
          def.name === targetName && path.length <= 2
            ? "definition"
            : "reference",
        location: `${def.name}@${def.codeHash}#${ptr || "/"}`,
        name: def.name,
        pointer: ptr,
        summary: JSON.stringify(def.interfaceForm),
      });
    }
    return;
  }
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return;
    }
    for (let i = 0; i < node.length; i += 1) {
      walkReferences(node[i], [...path, i], file, def, targetName, hits);
    }
    return;
  }
  if (node !== null && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      walkReferences(v, [...path, k], file, def, targetName, hits);
    }
  }
};

export const findReferences = (
  files: readonly string[],
  targetName: string
): readonly SearchHit[] => {
  const hits: SearchHit[] = [];
  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    const prog = parseJsonSync(raw);
    for (const def of extractDefinitions(prog)) {
      walkReferences(
        def.form,
        def.index > 0 ? [def.index] : [],
        file,
        def,
        targetName,
        hits
      );
    }
  }
  return hits;
};

const reattachHiddenProofs = (oldForm: unknown, newForm: unknown): unknown => {
  if (
    Array.isArray(oldForm) &&
    oldForm[0] === "begin" &&
    Array.isArray(newForm) &&
    newForm[0] === "begin"
  ) {
    const oldProofs = oldForm
      .slice(1)
      .filter(
        (x) =>
          Array.isArray(x) &&
          typeof x[0] === "string" &&
          x[0].startsWith("proof/")
      );
    const hasNewProofs = newForm
      .slice(1)
      .some(
        (x) =>
          Array.isArray(x) &&
          typeof x[0] === "string" &&
          x[0].startsWith("proof/")
      );
    if (oldProofs.length > 0 && !hasNewProofs) {
      return ["begin", ...newForm.slice(1), ...oldProofs];
    }
  }
  return newForm;
};

const arityOfDefine = (form: unknown): number | undefined => {
  if (
    Array.isArray(form) &&
    form[0] === "define" &&
    Array.isArray(form[2]) &&
    form[2][0] === "lambda" &&
    Array.isArray(form[2][1])
  ) {
    return form[2][1].length;
  }
  return undefined;
};

const convertBrokenCallsToPendingHoles = (
  node: unknown,
  fnName: string,
  expectedArity: number,
  counter: { n: number }
): unknown => {
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return node;
    }
    if (node[0] === fnName && node.length - 1 !== expectedArity) {
      counter.n += 1;
      return [
        "func/hole",
        `pending_${counter.n}`,
        null,
        [
          "quote",
          {
            was: node,
            why: `call to ${fnName}: expects ${expectedArity} argument(s), got ${node.length - 1}`,
          },
        ],
      ];
    }
    return node.map((item) =>
      convertBrokenCallsToPendingHoles(item, fnName, expectedArity, counter)
    );
  }
  if (node !== null && typeof node === "object") {
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        convertBrokenCallsToPendingHoles(v, fnName, expectedArity, counter),
      ])
    );
  }
  return node;
};

const inferredFormName = (form: unknown): string | undefined => {
  if (!Array.isArray(form)) {
    return undefined;
  }
  const head = form[0];
  if (
    (head === "define" || head === "relation" || head === "schema") &&
    typeof form[1] === "string"
  ) {
    return form[1];
  }
  return undefined;
};

const applyFormUpdate = (
  forms: unknown[],
  defs: readonly AstDefinition[],
  incomingForm: unknown,
  options: {
    readonly name?: string | undefined;
    readonly pending?: boolean | undefined;
    readonly proofs?: boolean | undefined;
  }
): number => {
  const targetName = options.name ?? inferredFormName(incomingForm);
  const idx = targetName ? defs.findIndex((d) => d.name === targetName) : -1;
  if (idx < 0) {
    forms.push(incomingForm);
    return 0;
  }
  const oldForm = forms[idx];
  const mergedForm = options.proofs
    ? incomingForm
    : reattachHiddenProofs(oldForm, incomingForm);
  forms[idx] = mergedForm;
  const oldArity = arityOfDefine(oldForm);
  const newArity = arityOfDefine(mergedForm);
  if (
    !(
      options.pending &&
      targetName &&
      oldArity !== undefined &&
      newArity !== undefined &&
      oldArity !== newArity
    )
  ) {
    return 0;
  }
  const counter = { n: 0 };
  for (let i = 0; i < forms.length; i += 1) {
    if (i !== idx) {
      forms[i] = convertBrokenCallsToPendingHoles(
        forms[i],
        targetName,
        newArity,
        counter
      );
    }
  }
  return counter.n;
};

const saveRejectedEdit = (workDir: string, incomingForm: unknown): string => {
  const rejDir = joinPath(workDir, ".lion", "rejected");
  mkdirSync(rejDir, { recursive: true });
  let seq = 1;
  while (existsSync(joinPath(rejDir, `edit-${seq}.json`))) {
    seq += 1;
  }
  const rejectedPath = joinPath(rejDir, `edit-${seq}.json`);
  writeFileSync(rejectedPath, `${writeJson(incomingForm)}\n`, "utf8");
  return rejectedPath;
};

export const checkedEdit = (
  filePath: string,
  incomingForm: unknown,
  options: {
    readonly cwd?: string | undefined;
    readonly name?: string | undefined;
    readonly pending?: boolean | undefined;
    readonly proofs?: boolean | undefined;
    readonly remove?: string | undefined;
  }
): Effect.Effect<{
  readonly errors: readonly string[];
  readonly ok: boolean;
  readonly pendingHoles: number;
  readonly rejectedPath?: string;
  readonly written?: string;
}> =>
  Effect.gen(function* () {
    const absFile = resolvePath(filePath);
    const workDir = options.cwd ? resolvePath(options.cwd) : dirname(absFile);
    const originalRaw = readFileSync(absFile, "utf8");
    const original = parseJsonSync(originalRaw);
    const forms: unknown[] =
      Array.isArray(original) && original[0] === "begin"
        ? [...original.slice(1)]
        : [original];
    const defs = extractDefinitions(original);
    let pendingHoles = 0;

    if (options.remove) {
      const idx = defs.findIndex((d) => d.name === options.remove);
      if (idx === -1) {
        return {
          errors: [`Definition "${options.remove}" not found.`],
          ok: false,
          pendingHoles: 0,
        };
      }
      forms.splice(idx, 1);
    } else {
      pendingHoles = applyFormUpdate(forms, defs, incomingForm, options);
    }

    const candidate: LionExpressionType = (
      forms.length === 1 ? forms[0] : ["begin", ...forms]
    ) as LionExpressionType;
    const hardErrors = flattenAnalysis(analyze(candidate, stdlib))
      .filter((n) => n.diagnostic !== undefined)
      .map((n) => `${n.pointer || "/"}: ${n.diagnostic}`);
    const lintWarnings = yield* lint(candidate);

    if (hardErrors.length > 0) {
      return {
        errors: hardErrors,
        ok: false,
        pendingHoles: 0,
        rejectedPath: saveRejectedEdit(workDir, incomingForm),
      };
    }

    if (pendingHoles > 0) {
      const lionDir = joinPath(workDir, ".lion");
      mkdirSync(lionDir, { recursive: true });
      writeFileSync(
        joinPath(lionDir, "pending.json"),
        JSON.stringify(
          { backup: originalRaw, file: absFile, pendingHoles },
          null,
          2
        ),
        "utf8"
      );
    }

    const writtenText = `${JSON.stringify(candidate, null, 2)}\n`;
    writeFileSync(absFile, writtenText, "utf8");
    return {
      errors: lintWarnings.map((w) => `warning ${w.at}: ${w.warning}`),
      ok: true,
      pendingHoles,
      written: absFile,
    };
  });

export const finalizePendingEdit = (
  workDir: string,
  action: "done" | "abort"
): { readonly message: string; readonly ok: boolean } => {
  const pendingPath = joinPath(resolvePath(workDir), ".lion", "pending.json");
  if (!existsSync(pendingPath)) {
    return { message: "No pending change in progress.", ok: false };
  }
  const state = JSON.parse(readFileSync(pendingPath, "utf8")) as {
    readonly backup: string;
    readonly file: string;
  };
  if (action === "abort") {
    writeFileSync(state.file, state.backup, "utf8");
    writeFileSync(pendingPath, "", "utf8");
    return {
      message: `Aborted pending change and restored ${state.file}.`,
      ok: true,
    };
  }
  const current = parseJsonSync(readFileSync(state.file, "utf8"));
  const remaining = extractHoles(current).filter((h) => h.kind === "pending");
  if (remaining.length > 0) {
    return {
      message: `Cannot finalize: ${remaining.length} pending hole(s) remain (${remaining.map((h) => h.name).join(", ")}).`,
      ok: false,
    };
  }
  return { message: `Finalized pending change in ${state.file}.`, ok: true };
};

const renameLambda = (
  program: readonly unknown[],
  oldName: string,
  newName: string,
  shadowed: ReadonlySet<string>
): unknown[] => {
  const nextShadow = new Set(shadowed);
  const params = program[1];
  let mappedParams: unknown = params;
  if (typeof params === "string") {
    nextShadow.add(params);
  } else if (Array.isArray(params)) {
    mappedParams = params.map((p) => {
      if (typeof p === "string") {
        nextShadow.add(p);
        return p;
      }
      if (Array.isArray(p) && typeof p[0] === "string") {
        nextShadow.add(p[0]);
        return p.length >= 2
          ? [p[0], renameSymbol(p[1], oldName, newName, shadowed)]
          : p;
      }
      return p;
    });
  }
  const mappedBody = renameSymbol(program[2], oldName, newName, nextShadow);
  return program.length >= 4
    ? [
        "lambda",
        mappedParams,
        mappedBody,
        renameSymbol(program[3], oldName, newName, shadowed),
      ]
    : ["lambda", mappedParams, mappedBody];
};

export const renameSymbol = (
  program: unknown,
  oldName: string,
  newName: string,
  shadowed: ReadonlySet<string> = new Set()
): unknown => {
  if (typeof program === "string") {
    return program === oldName && !shadowed.has(oldName) ? newName : program;
  }
  if (Array.isArray(program)) {
    if (program.length === 0 || program[0] === "quote") {
      return program;
    }
    if (program[0] === "lambda" && program.length >= 3) {
      return renameLambda(program, oldName, newName, shadowed);
    }
    return program.map((item) =>
      renameSymbol(item, oldName, newName, shadowed)
    );
  }
  if (program !== null && typeof program === "object") {
    return Object.fromEntries(
      Object.entries(program).map(([k, v]) => [
        k,
        renameSymbol(v, oldName, newName, shadowed),
      ])
    );
  }
  return program;
};

export const moveDefinition = (
  srcProgram: unknown,
  name: string,
  dstProgram: unknown
): { readonly dst: unknown; readonly ok: boolean; readonly src: unknown } => {
  const srcForms =
    Array.isArray(srcProgram) && srcProgram[0] === "begin"
      ? [...srcProgram.slice(1)]
      : [srcProgram];
  const defs = extractDefinitions(srcProgram);
  const idx = defs.findIndex((d) => d.name === name);
  if (idx === -1) {
    return { dst: dstProgram, ok: false, src: srcProgram };
  }
  const [moved] = srcForms.splice(idx, 1);
  const dstForms =
    Array.isArray(dstProgram) && dstProgram[0] === "begin"
      ? [...dstProgram.slice(1)]
      : [dstProgram];
  dstForms.push(moved);
  return {
    dst: dstForms.length === 1 ? dstForms[0] : ["begin", ...dstForms],
    ok: true,
    src: srcForms.length === 1 ? srcForms[0] : ["begin", ...srcForms],
  };
};

const deepEq = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const isBeginForm = (v: unknown): v is readonly unknown[] =>
  Array.isArray(v) && v[0] === "begin";

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const mergeBeginForms = (
  b: readonly unknown[],
  o: readonly unknown[],
  t: readonly unknown[],
  path: readonly (string | number)[],
  mergeNode: (
    bv: unknown,
    ov: unknown,
    tv: unknown,
    p: readonly (string | number)[]
  ) => unknown
): unknown[] => {
  const bMap = new Map(extractDefinitions(b).map((d) => [d.name, d.form]));
  const oDefs = extractDefinitions(o);
  const tDefs = extractDefinitions(t);
  const oMap = new Map(oDefs.map((d) => [d.name, d.form]));
  const tMap = new Map(tDefs.map((d) => [d.name, d.form]));
  const order = [...new Set([...oDefs, ...tDefs].map((d) => d.name))];
  const mergedForms: unknown[] = [];
  for (const [i, name] of order.entries()) {
    const bf = bMap.get(name);
    const of = oMap.get(name);
    const tf = tMap.get(name);
    if (of === undefined && tf !== undefined) {
      if (bf === undefined || !deepEq(bf, tf)) {
        mergedForms.push(tf);
      }
    } else if (tf === undefined && of !== undefined) {
      if (bf === undefined || !deepEq(bf, of)) {
        mergedForms.push(of);
      }
    } else {
      mergedForms.push(mergeNode(bf, of, tf, [...path, i + 1]));
    }
  }
  return ["begin", ...mergedForms];
};

export const mergeJsonAst = (
  base: unknown,
  ours: unknown,
  theirs: unknown
): MergeResult => {
  const conflicts: { readonly id: string; readonly pointer: string }[] = [];
  let seq = 0;

  const mergeNode = (
    b: unknown,
    o: unknown,
    t: unknown,
    path: readonly (string | number)[]
  ): unknown => {
    if (deepEq(o, t)) {
      return o;
    }
    if (deepEq(b, o)) {
      return t;
    }
    if (deepEq(b, t)) {
      return o;
    }
    if (isBeginForm(b) && isBeginForm(o) && isBeginForm(t)) {
      return mergeBeginForms(b, o, t, path, mergeNode);
    }
    if (
      Array.isArray(b) &&
      Array.isArray(o) &&
      Array.isArray(t) &&
      b.length === o.length &&
      b.length === t.length
    ) {
      return b.map((bv, i) => mergeNode(bv, o[i], t[i], [...path, i]));
    }
    if (isPlainRecord(b) && isPlainRecord(o) && isPlainRecord(t)) {
      const keys = new Set([
        ...Object.keys(b),
        ...Object.keys(o),
        ...Object.keys(t),
      ]);
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        out[k] = mergeNode(b[k], o[k], t[k], [...path, k]);
      }
      return out;
    }
    seq += 1;
    const id = `conflict_${seq}`;
    conflicts.push({ id, pointer: pathToPointer(path) });
    return ["func/hole", id, null, ["quote", { base: b, ours: o, theirs: t }]];
  };

  const merged = mergeNode(base, ours, theirs, []);
  return { conflicts, merged, ok: conflicts.length === 0 };
};

const verifySingleDef = (
  def: AstDefinition,
  db: LogicDatabase
): Effect.Effect<Record<string, unknown>> =>
  Effect.gen(function* () {
    if (def.holes.length > 0) {
      const verifiedRes = yield* Effect.result(
        verifyFunction(db, { hasHole: true, name: def.name }).pipe(
          Effect.provideService(LionEnvironmentService, makeEnvironment(stdlib))
        )
      );
      const res =
        verifiedRes._tag === "Success"
          ? verifiedRes.success
          : {
              meetsRequireProven: false,
              name: def.name,
              verdict: "incomplete",
            };
      return {
        ...res,
        codeHash: def.codeHash,
        interfaceHash: def.interfaceHash,
      };
    }
    const isProof =
      Array.isArray(def.form) &&
      typeof def.form[0] === "string" &&
      def.form[0].startsWith("proof/");
    if (!isProof) {
      return {
        codeHash: def.codeHash,
        interfaceHash: def.interfaceHash,
        meetsRequireProven: true,
        name: def.name,
        verdict: "proven",
      };
    }
    const evalRes = yield* Effect.result(
      run(def.form as LionExpressionType, stdlib, { database: db })
    );
    const val =
      evalRes._tag === "Success" && isPlainRecord(evalRes.success)
        ? evalRes.success
        : undefined;
    const proved = val?.proved === true;
    return {
      codeHash: def.codeHash,
      interfaceHash: def.interfaceHash,
      meetsRequireProven: proved,
      name: def.name,
      proof: evalRes._tag === "Success" ? evalRes.success : null,
      unsatCore: val?.contradicting ?? [],
      verdict: proved ? "proven" : "failed",
    };
  });

export const verifyProgramFile = (
  filePath: string,
  options: {
    readonly cacheDir?: string | undefined;
    readonly certifyOut?: string | undefined;
    readonly crossCheck?: number | undefined;
    readonly requireProven?: boolean | undefined;
  }
): Effect.Effect<{
  readonly cacheHits: number;
  readonly certificatePath?: string;
  readonly entries: readonly Record<string, unknown>[];
  readonly ok: boolean;
}> =>
  Effect.gen(function* () {
    const raw = readFileSync(filePath, "utf8");
    const program = parseJsonSync(raw) as LionExpressionType;
    const defs = extractDefinitions(program);
    const db = new LogicDatabase();
    const entries: Record<string, unknown>[] = [];
    let cacheHits = 0;

    const cachePath = options.cacheDir
      ? joinPath(resolvePath(options.cacheDir), "verdicts.json")
      : undefined;
    const cache: Record<string, Record<string, unknown>> = cachePath &&
    existsSync(cachePath)
      ? (JSON.parse(readFileSync(cachePath, "utf8")) as Record<
          string,
          Record<string, unknown>
        >)
      : {};

    for (const def of defs) {
      const cacheKey = `${def.name}:${def.codeHash}:${def.interfaceHash}`;
      if (cache[cacheKey]) {
        cacheHits += 1;
        entries.push({ ...cache[cacheKey], cached: true });
      } else {
        const rec = yield* verifySingleDef(def, db);
        cache[cacheKey] = rec;
        entries.push(rec);
      }
    }

    if (cachePath) {
      mkdirSync(dirname(cachePath), { recursive: true });
      writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
    }

    let certificatePath: string | undefined;
    if (options.certifyOut) {
      const cert = createReleaseCertificate(
        raw,
        entries.map((e) => ({
          codeHash: String(e.codeHash),
          interfaceHash: String(e.interfaceHash),
          name: String(e.name),
          proof: e.proof,
          ...(Array.isArray(e.unsatCore) ? { unsatCore: e.unsatCore } : {}),
          verdict: String(e.verdict),
        }))
      );
      certificatePath = resolvePath(options.certifyOut);
      mkdirSync(dirname(certificatePath), { recursive: true });
      writeFileSync(
        certificatePath,
        `${JSON.stringify(cert, null, 2)}\n`,
        "utf8"
      );
    }

    const ok = options.requireProven
      ? entries.every((e) => e.meetsRequireProven === true)
      : entries.every((e) => e.verdict !== "failed");

    return {
      cacheHits,
      ...(certificatePath ? { certificatePath } : {}),
      entries,
      ok,
    };
  });

export const checkCertificateFile = (
  certPath: string,
  artifactPath?: string
): {
  readonly checked: number;
  readonly failures: readonly string[];
  readonly valid: boolean;
} => {
  const cert = JSON.parse(readFileSync(certPath, "utf8"));
  const artifact = artifactPath
    ? readFileSync(artifactPath, "utf8")
    : undefined;
  return verifyReleaseCertificate(cert, artifact);
};

export const STDLIB_COSTS: Readonly<Record<string, string>> = {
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
  "proof/laws":
    "Cost: O(L) solver checks over L algebraic laws + kernel verification.",
  "proof/prove":
    "Cost: O(c) linear/omega proof search; exponential worst case on splits.",
  "proof/sensitivity": "Cost: O(d) over derivations for min-cut resilience.",
  "proof/smt":
    "Cost: Bounded deterministically by rlimit (default 2,000,000 units).",
  "proof/valid?": "Cost: O(|cert|) linear zero-solver kernel replay.",
  "proof/verify":
    "Cost: Solver attempt + O(k) deterministic fuzz/cross-check runs.",
  "string/concat": "Cost: O(n) total characters.",
  "string/includes": "Cost: O(n * m) worst case, O(n) typical.",
  "string/length": "Cost: O(1) UTF-16 code-unit length.",
  "string/matches?":
    "Cost: O(n) guarded against catastrophic nested-quantifier ReDoS.",
  "string/startsWith": "Cost: O(m) prefix length.",
  "time/add": "Cost: O(1) exact integer millisecond arithmetic.",
  "time/diff": "Cost: O(1) exact millisecond difference.",
  "time/parse": "Cost: O(1) fixed ISO-8601 UTC parse.",
  "time/virtual-clock":
    "Cost: O(1) schedule, O(t) advanceNext over t pending timers.",
};

export const lookupDoc = (
  topic: string | undefined,
  repoRoot: string
): string => {
  if (!topic) {
    return [
      "Lion Offline Docs — use `lion doc <topic>` (e.g. `lion doc array/map`, `lion doc proof/verify`, `lion doc lambda`).",
      "",
      "Documented stdlib functions with measured Cost clauses:",
      ...Object.entries(STDLIB_COSTS).map(([k, v]) => `  ${k.padEnd(22)} ${v}`),
    ].join("\n");
  }
  const directCost = STDLIB_COSTS[topic];
  const fullPath = joinPath(repoRoot, "docs", "llms-full.txt");
  const lines: string[] = [];
  if (directCost) {
    lines.push(`# ${topic}`, "", directCost);
  }
  if (existsSync(fullPath)) {
    const full = readFileSync(fullPath, "utf8");
    const heading = new RegExp(
      `^###?\\s+\`?${topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\`?\\b`,
      "im"
    );
    const match = heading.exec(full);
    if (match) {
      const snippet =
        full.slice(match.index, match.index + 1600).split("\n## ")[0] ?? "";
      lines.push("", snippet.trim());
    }
  }
  if (lines.length === 0) {
    const matches = Object.keys(STDLIB_COSTS).filter((k) =>
      k.toLowerCase().includes(topic.toLowerCase())
    );
    if (matches.length > 0) {
      return matches.map((m) => `${m}: ${STDLIB_COSTS[m]}`).join("\n");
    }
    return `No offline documentation entry found for "${topic}". Try \`lion doc\` to list topics.`;
  }
  return lines.join("\n").trim();
};

export const installSkills = (options: {
  readonly dir?: string | undefined;
  readonly force?: boolean | undefined;
  readonly repoRoot: string;
}): readonly {
  readonly destination: string;
  readonly skill: string;
  readonly status: "installed" | "skipped-modified" | "up-to-date";
}[] => {
  const targets = options.dir
    ? [resolvePath(options.dir)]
    : [
        joinPath(homedir(), ".agents", "skills"),
        joinPath(homedir(), ".claude", "skills"),
        joinPath(homedir(), ".codex", "skills"),
      ].filter((d) => existsSync(dirname(d)));
  const skills = ["lion-research", "lion-reasoning"];
  const results: {
    readonly destination: string;
    readonly skill: string;
    readonly status: "installed" | "skipped-modified" | "up-to-date";
  }[] = [];
  for (const base of targets) {
    for (const skill of skills) {
      const src = joinPath(options.repoRoot, "skills", skill, "SKILL.md");
      if (!existsSync(src)) {
        continue;
      }
      const srcText = readFileSync(src, "utf8");
      const dst = joinPath(base, skill, "SKILL.md");
      if (existsSync(dst)) {
        const cur = readFileSync(dst, "utf8");
        if (cur === srcText) {
          results.push({ destination: dst, skill, status: "up-to-date" });
          continue;
        }
        if (!options.force) {
          results.push({ destination: dst, skill, status: "skipped-modified" });
          continue;
        }
      }
      mkdirSync(dirname(dst), { recursive: true });
      writeFileSync(dst, srcText, "utf8");
      results.push({ destination: dst, skill, status: "installed" });
    }
  }
  return results;
};

export const contentHashForLive = (text: string): string => fnvHash(text);
