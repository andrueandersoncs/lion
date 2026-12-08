/**
 * Stage-0 pure statement, binding, control-flow, and block-body emitter
 * (zero I/O, zero spec self-dependency; acyclic helper for `extract-ts-core.ts`,
 * mirroring `specs/lion-compiler.lion.json`).
 */

import {
  type CompileEnv,
  coerceReturnExpr,
  emitCompoundAssign,
  inferExprType,
  STATEMENT_FORMS,
  STATEMENT_ONLY_FORMS,
  stripOuterParens,
} from "./extract-ts-barrel.ts";

export type ExprCompiler = (expr: unknown, env: CompileEnv) => string;

export interface TailTarget {
  readonly name: string;
  readonly params: readonly string[];
}

export interface StmtEmitter {
  readonly emitBlockBody: (
    forms: readonly unknown[],
    env: CompileEnv,
    indent: string,
    tailTarget?: TailTarget
  ) => string;
  readonly emitCondStatements: (
    clauses: readonly unknown[],
    env: CompileEnv,
    indent: string,
    tailTarget?: TailTarget
  ) => string;
  readonly emitStatementReturn: (
    expr: unknown,
    env: CompileEnv,
    indent: string,
    tailTarget?: TailTarget
  ) => string;
  readonly emitStmt: (
    form: unknown,
    env: CompileEnv,
    indent: string,
    tailTarget?: TailTarget
  ) => string;
  readonly emitStmtOrBlockBody: (
    body: unknown,
    env: CompileEnv,
    indent: string
  ) => string | undefined;
}

const RECV_REGEX = /^[A-Za-z_$](?:[A-Za-z0-9_$.[\]]|\?\.)*$/;

export const wrapRecv = (expr: string): string =>
  RECV_REGEX.test(expr) ? expr : `(${expr})`;

const isStatementForm = (expr: unknown): boolean =>
  Array.isArray(expr) &&
  typeof expr[0] === "string" &&
  STATEMENT_FORMS.has(expr[0]);

const isMergeableCondRhs = (rhs: unknown): boolean =>
  rhs === false || rhs === true || rhs === null;

const flushNegRun = (neg: readonly string[], out: string[]): void => {
  if (neg.length === 1) {
    out.push(neg[0] as string);
  } else if (neg.length >= 2) {
    const inner = neg
      .map((t) => stripOuterParens(stripOuterParens(t.slice(1))))
      .join(" && ");
    out.push(`!(${inner})`);
  }
};

const joinMergedCond = (tests: readonly string[]): string => {
  if (tests.length === 1) {
    return stripOuterParens(tests[0] as string);
  }
  const out: string[] = [];
  let neg: string[] = [];
  for (const t of tests) {
    if (t.startsWith("!")) {
      neg.push(t);
    } else {
      flushNegRun(neg, out);
      neg = [];
      out.push(t);
    }
  }
  flushNegRun(neg, out);
  return out.join(" || ");
};

const isExplicitStmtForm = (form: unknown): boolean =>
  Array.isArray(form) &&
  typeof form[0] === "string" &&
  (STATEMENT_FORMS.has(form[0]) || STATEMENT_ONLY_FORMS.has(form[0])) &&
  form[0] !== "define" &&
  form[0] !== "let";

const isBindingForm = (form: unknown): form is readonly unknown[] =>
  Array.isArray(form) &&
  (((form[0] === "define" || form[0] === "let") &&
    typeof form[1] === "string" &&
    (form.length === 3 || form.length === 4)) ||
    (form[0] === "let-decl" &&
      typeof form[1] === "string" &&
      form.length === 3) ||
    ((form[0] === "define-destr" || form[0] === "let-destr") &&
      typeof form[1] === "string" &&
      Array.isArray(form[2]) &&
      (form.length === 4 || form.length === 5)));

const isLambdaExpr = (form: unknown): boolean =>
  Array.isArray(form) &&
  (form[0] === "lambda" || form[0] === "ts/async-lambda");

const isFnStmtBody = (form: unknown): boolean =>
  isStatementForm(form) || isExplicitStmtForm(form) || isBindingForm(form);

const addStringLocals = (
  items: readonly unknown[],
  locals: Set<string>
): void => {
  for (const item of items) {
    if (typeof item === "string") {
      locals.add(item);
    }
  }
};

const emitBindingLine = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  blockLocals: Set<string>,
  blockParamTypes: Record<string, string>,
  blockEnv: CompileEnv,
  indent: string
): string => {
  if (form[0] === "let-decl") {
    const name = String(form[1]);
    const ty = String(form[2]);
    blockLocals.add(name);
    blockParamTypes[name] = ty;
    return `${indent}let ${name}: ${ty};`;
  }
  if (form[0] === "define-destr" || form[0] === "let-destr") {
    const kw = form[0] === "let-destr" ? "let" : "const";
    const pat = String(form[1]);
    const locals = form[2] as readonly unknown[];
    const tyAnn = form.length === 5 ? `: ${String(form[4])}` : "";
    const line = `${indent}${kw} ${pat}${tyAnn} = ${stripOuterParens(compileExpr(form[3], blockEnv))};`;
    addStringLocals(locals, blockLocals);
    return line;
  }
  const kw = form[0] === "let" ? "let" : "const";
  const name = String(form[1]);
  const tyAnn = form.length === 4 ? `: ${String(form[3])}` : "";
  const rhsEnv = isLambdaExpr(form[2])
    ? { ...blockEnv, locals: new Set([...blockEnv.locals, name]) }
    : blockEnv;
  const line = `${indent}${kw} ${name}${tyAnn} = ${stripOuterParens(compileExpr(form[2], rhsEnv))};`;
  blockLocals.add(name);
  blockParamTypes[name] =
    form.length === 4
      ? String(form[3])
      : (inferExprType(form[2], blockEnv) ?? "unknown");
  return line;
};

const emitReturnStmt = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string
): string => {
  if (form.length < 2) {
    return `${indent}return;`;
  }
  const val = form[1];
  if (Array.isArray(val) && val[0] === "yield*" && val.length === 2) {
    return `${indent}return yield* ${stripOuterParens(compileExpr(val[1], env))};`;
  }
  const valTs = coerceReturnExpr(
    val,
    stripOuterParens(compileExpr(val, env)),
    env
  );
  return `${indent}return ${valTs};`;
};

const emitForUpdate = (
  compileExpr: ExprCompiler,
  upd: unknown,
  env: CompileEnv
): string => {
  if (upd === null || upd === undefined) {
    return "";
  }
  if (Array.isArray(upd) && upd[0] === "set!" && upd.length === 3) {
    return emitCompoundAssign(
      String(upd[1]),
      stripOuterParens(compileExpr(upd[2], env))
    ).slice(0, -1);
  }
  if (Array.isArray(upd) && upd[0] === "assign" && upd.length === 4) {
    return `${stripOuterParens(compileExpr(upd[1], env))} ${String(upd[2])} ${stripOuterParens(compileExpr(upd[3], env))}`;
  }
  return stripOuterParens(compileExpr(upd, env));
};

const emitForInit = (
  compileExpr: ExprCompiler,
  initForm: unknown,
  env: CompileEnv,
  loopLocals: Set<string>
): string => {
  if (
    Array.isArray(initForm) &&
    initForm[0] === "let" &&
    initForm.length >= 3
  ) {
    const name = String(initForm[1]);
    const tyAnn = initForm.length === 4 ? `: ${String(initForm[3])}` : "";
    loopLocals.add(name);
    return `let ${name}${tyAnn} = ${stripOuterParens(compileExpr(initForm[2], env))}`;
  }
  if (
    Array.isArray(initForm) &&
    initForm[0] === "let-destr" &&
    initForm.length >= 4 &&
    Array.isArray(initForm[2])
  ) {
    const pat = String(initForm[1]);
    const tyAnn = initForm.length === 5 ? `: ${String(initForm[4])}` : "";
    addStringLocals(initForm[2] as readonly unknown[], loopLocals);
    return `let ${pat}${tyAnn} = ${stripOuterParens(compileExpr(initForm[3], env))}`;
  }
  if (initForm !== null && initForm !== undefined) {
    return stripOuterParens(compileExpr(initForm, env));
  }
  return "";
};

const parseForOfBinding = (
  binding: unknown,
  loopLocals: Set<string>
): string => {
  if (Array.isArray(binding) && binding[0] === "destr" && binding.length >= 3) {
    addStringLocals(binding[2] as readonly unknown[], loopLocals);
    return String(binding[1]);
  }
  if (Array.isArray(binding)) {
    addStringLocals(binding, loopLocals);
    return `[${binding.map((n) => String(n)).join(", ")}]`;
  }
  const name = String(binding);
  loopLocals.add(name);
  return name;
};

const emitSetStmt = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string
): string | undefined => {
  const target = form[1];
  const valTs = stripOuterParens(compileExpr(form[2], env));
  if (typeof target === "string") {
    return `${indent}${emitCompoundAssign(target, valTs)}`;
  }
  if (!Array.isArray(target) || target.length !== 3) {
    return undefined;
  }
  if (target[0] === ".") {
    return `${indent}${wrapRecv(compileExpr(target[1], env))}.${String(target[2])} = ${valTs};`;
  }
  if (target[0] === "index") {
    return `${indent}${wrapRecv(compileExpr(target[1], env))}[${compileExpr(target[2], env)}] = ${valTs};`;
  }
  return undefined;
};

const emitAssignStmt = (
  compileExpr: ExprCompiler,
  head: string,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string
): string | undefined => {
  if (head === "set!" && form.length === 3) {
    return emitSetStmt(compileExpr, form, env, indent);
  }
  if (head === "set-prop!" && form.length === 4) {
    return `${indent}${wrapRecv(compileExpr(form[1], env))}.${String(form[2])} = ${stripOuterParens(compileExpr(form[3], env))};`;
  }
  if (head === "set-index!" && form.length === 4) {
    return `${indent}${wrapRecv(compileExpr(form[1], env))}[${compileExpr(form[2], env)}] = ${stripOuterParens(compileExpr(form[3], env))};`;
  }
  if (head === "assign" && form.length === 4) {
    return `${indent}${stripOuterParens(compileExpr(form[1], env))} ${String(form[2])} ${stripOuterParens(compileExpr(form[3], env))};`;
  }
  return undefined;
};

const emitTailCallStep = (
  compileExpr: ExprCompiler,
  expr: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget: TailTarget
): string => {
  const argExprs = expr
    .slice(1)
    .map((a) => stripOuterParens(compileExpr(a, env)));
  const changed = tailTarget.params
    .map((p, i) => ({ expr: argExprs[i] ?? p, param: p }))
    .filter(({ expr: e, param: p }) => e !== p);
  if (changed.length === 1) {
    const only = changed[0] as {
      readonly expr: string;
      readonly param: string;
    };
    const addPrefix = `${only.param} + `;
    const subPrefix = `${only.param} - `;
    let assign = `${only.param} = ${only.expr};`;
    if (only.expr.startsWith(addPrefix)) {
      assign = `${only.param} += ${only.expr.slice(addPrefix.length)};`;
    } else if (only.expr.startsWith(subPrefix)) {
      assign = `${only.param} -= ${only.expr.slice(subPrefix.length)};`;
    }
    return `${indent}${assign}\n${indent}continue;`;
  }
  const lhs = changed.map(({ param: p }) => p).join(", ");
  const rhs = changed.map(({ expr: e }) => e).join(", ");
  return `${indent}[${lhs}] = [${rhs}];\n${indent}continue;`;
};

const emitStatementReturnWith = (
  compileExpr: ExprCompiler,
  expr: unknown,
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  if (Array.isArray(expr) && expr[0] === "begin" && expr.length >= 2) {
    return emitBlockBodyWith(
      compileExpr,
      expr.slice(1),
      env,
      indent,
      tailTarget
    );
  }
  if (Array.isArray(expr) && expr[0] === "cond" && expr.length >= 3) {
    return emitCondStatementsWith(
      compileExpr,
      expr.slice(1),
      env,
      indent,
      tailTarget
    );
  }
  if (
    tailTarget !== undefined &&
    Array.isArray(expr) &&
    expr[0] === tailTarget.name &&
    expr.length - 1 === tailTarget.params.length
  ) {
    return emitTailCallStep(compileExpr, expr, env, indent, tailTarget);
  }
  const valueTs = coerceReturnExpr(
    expr,
    stripOuterParens(compileExpr(expr, env)),
    env
  );
  return `${indent}return ${valueTs};`;
};

const emitCondStatementsWith = (
  compileExpr: ExprCompiler,
  clauses: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const lines: string[] = [];
  let i = 0;
  while (i < clauses.length) {
    const clause = clauses[i];
    if (!Array.isArray(clause) || clause.length !== 2) {
      throw new Error(`Unsupported cond clause: ${JSON.stringify(clause)}`);
    }
    if (clause[0] === "else") {
      lines.push(
        emitStatementReturnWith(compileExpr, clause[1], env, indent, tailTarget)
      );
      i += 1;
      continue;
    }
    const tests: string[] = [compileExpr(clause[0], env)];
    let j = i + 1;
    while (j < clauses.length && isMergeableCondRhs(clause[1])) {
      const next = clauses[j];
      if (
        !Array.isArray(next) ||
        next.length !== 2 ||
        next[0] === "else" ||
        next[1] !== clause[1]
      ) {
        break;
      }
      tests.push(compileExpr(next[0], env));
      j += 1;
    }
    lines.push(`${indent}if (${joinMergedCond(tests)}) {`);
    lines.push(
      emitStatementReturnWith(
        compileExpr,
        clause[1],
        env,
        `${indent}  `,
        tailTarget
      )
    );
    lines.push(`${indent}}`);
    i = j;
  }
  return lines.join("\n");
};

const unwrapBlockForms = (forms: readonly unknown[]): readonly unknown[] => {
  let cur = forms;
  while (
    cur.length === 1 &&
    Array.isArray(cur[0]) &&
    (cur[0][0] === "block" || cur[0][0] === "begin")
  ) {
    cur = cur[0].slice(1);
  }
  return cur;
};

const emitStmtBlockWith = (
  compileExpr: ExprCompiler,
  form: unknown,
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  if (Array.isArray(form) && (form[0] === "begin" || form[0] === "block")) {
    return emitStmtSequenceWith(
      compileExpr,
      unwrapBlockForms(form.slice(1)),
      env,
      indent,
      tailTarget
    );
  }
  return emitStmtWith(compileExpr, form, env, indent, tailTarget);
};

const emitStmtSequenceWith = (
  compileExpr: ExprCompiler,
  forms: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const stmts: string[] = [];
  const blockLocals = new Set(env.locals);
  const blockParamTypes: Record<string, string> = { ...(env.paramTypes ?? {}) };
  const blockEnv: CompileEnv = {
    ...env,
    locals: blockLocals,
    paramTypes: blockParamTypes,
  };
  for (const form of forms) {
    if (isBindingForm(form)) {
      stmts.push(
        emitBindingLine(
          compileExpr,
          form,
          blockLocals,
          blockParamTypes,
          blockEnv,
          indent
        )
      );
    } else {
      stmts.push(emitStmtWith(compileExpr, form, blockEnv, indent, tailTarget));
    }
  }
  return stmts.join("\n");
};

const emitIfStmtWith = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const condTs = stripOuterParens(compileExpr(form[1], env));
  const thenTs = emitStmtBlockWith(
    compileExpr,
    form[2],
    env,
    `${indent}  `,
    tailTarget
  );
  if (form.length === 4) {
    const elseForm = form[3];
    if (
      Array.isArray(elseForm) &&
      elseForm[0] === "if" &&
      (elseForm.length === 3 || elseForm.length === 4)
    ) {
      const elseIfTs = emitIfStmtWith(
        compileExpr,
        elseForm,
        env,
        indent,
        tailTarget
      ).slice(indent.length);
      return `${indent}if (${condTs}) {\n${thenTs}\n${indent}} else ${elseIfTs}`;
    }
    const elseTs = emitStmtBlockWith(
      compileExpr,
      elseForm,
      env,
      `${indent}  `,
      tailTarget
    );
    return `${indent}if (${condTs}) {\n${thenTs}\n${indent}} else {\n${elseTs}\n${indent}}`;
  }
  return `${indent}if (${condTs}) {\n${thenTs}\n${indent}}`;
};

const emitForOfStmtWith = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const loopLocals = new Set(env.locals);
  const bindTs = parseForOfBinding(form[1], loopLocals);
  const iterTs = stripOuterParens(compileExpr(form[2], env));
  const loopEnv: CompileEnv = { ...env, locals: loopLocals };
  const bodyTs = emitStmtSequenceWith(
    compileExpr,
    unwrapBlockForms(form.slice(3)),
    loopEnv,
    `${indent}  `,
    tailTarget
  );
  const loopKw = form[0] === "for-await" ? "for await" : "for";
  return `${indent}${loopKw} (const ${bindTs} of ${iterTs}) {\n${bodyTs}\n${indent}}`;
};

const emitForRangeStmtWith = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const idxVar = String(form[1]);
  const startTs = stripOuterParens(compileExpr(form[2], env));
  const endTs = stripOuterParens(compileExpr(form[3], env));
  const loopLocals = new Set(env.locals);
  loopLocals.add(idxVar);
  const loopEnv: CompileEnv = { ...env, locals: loopLocals };
  const bodyTs = emitStmtSequenceWith(
    compileExpr,
    unwrapBlockForms(form.slice(4)),
    loopEnv,
    `${indent}  `,
    tailTarget
  );
  return `${indent}for (let ${idxVar} = ${startTs}; ${idxVar} < ${endTs}; ${idxVar} += 1) {\n${bodyTs}\n${indent}}`;
};

const emitTryStmtWith = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const tryTs = emitStmtBlockWith(
    compileExpr,
    form[1],
    env,
    `${indent}  `,
    tailTarget
  );
  const errVar = String(form[2]);
  const catchLocals = new Set(env.locals);
  if (errVar.length > 0) {
    catchLocals.add(errVar);
  }
  const catchEnv: CompileEnv = { ...env, locals: catchLocals };
  const catchTs = emitStmtBlockWith(
    compileExpr,
    form[3],
    catchEnv,
    `${indent}  `,
    tailTarget
  );
  const catchHeader = errVar.length > 0 ? `catch (${errVar})` : "catch";
  const finPart =
    form.length === 5
      ? ` finally {\n${emitStmtBlockWith(compileExpr, form[4], env, `${indent}  `, tailTarget)}\n${indent}}`
      : "";
  return `${indent}try {\n${tryTs}\n${indent}} ${catchHeader} {\n${catchTs}\n${indent}}${finPart}`;
};

const emitForStmtWith = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const loopLocals = new Set(env.locals);
  const initTs = emitForInit(compileExpr, form[1], env, loopLocals);
  const loopEnv: CompileEnv = { ...env, locals: loopLocals };
  const condTs =
    form[2] === null || form[2] === undefined
      ? ""
      : stripOuterParens(compileExpr(form[2], loopEnv));
  const updTs = emitForUpdate(compileExpr, form[3], loopEnv);
  const bodyTs = emitStmtSequenceWith(
    compileExpr,
    unwrapBlockForms(form.slice(4)),
    loopEnv,
    `${indent}  `,
    tailTarget
  );
  return `${indent}for (${initTs}; ${condTs}; ${updTs}) {\n${bodyTs}\n${indent}}`;
};

const emitSwitchStmtWith = (
  compileExpr: ExprCompiler,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const discTs = stripOuterParens(compileExpr(form[1], env));
  const innerIndent = `${indent}  `;
  const bodyIndent = `${indent}    `;
  const clauseLines: string[] = [];
  for (const clause of form.slice(2)) {
    if (!Array.isArray(clause) || clause.length < 2) {
      continue;
    }
    if (clause[0] === "default") {
      clauseLines.push(`${innerIndent}default:`);
      clauseLines.push(
        emitStmtSequenceWith(
          compileExpr,
          clause.slice(1),
          env,
          bodyIndent,
          tailTarget
        )
      );
    } else if (clause[0] === "case" && Array.isArray(clause[1])) {
      for (const val of clause[1]) {
        clauseLines.push(
          `${innerIndent}case ${stripOuterParens(compileExpr(val, env))}:`
        );
      }
      clauseLines.push(
        emitStmtSequenceWith(
          compileExpr,
          clause.slice(2),
          env,
          bodyIndent,
          tailTarget
        )
      );
    }
  }
  return `${indent}switch (${discTs}) {\n${clauseLines.join("\n")}\n${indent}}`;
};

const emitControlStmtWith = (
  compileExpr: ExprCompiler,
  head: string,
  form: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  if (head === "if" && (form.length === 3 || form.length === 4)) {
    return emitIfStmtWith(compileExpr, form, env, indent, tailTarget);
  }
  if (head === "while" && form.length >= 3) {
    const condTs = stripOuterParens(compileExpr(form[1], env));
    const bodyTs = emitStmtSequenceWith(
      compileExpr,
      unwrapBlockForms(form.slice(2)),
      env,
      `${indent}  `,
      tailTarget
    );
    return `${indent}while (${condTs}) {\n${bodyTs}\n${indent}}`;
  }
  if (head === "for" && form.length >= 5) {
    return emitForStmtWith(compileExpr, form, env, indent, tailTarget);
  }
  if ((head === "for-of" || head === "for-await") && form.length >= 4) {
    return emitForOfStmtWith(compileExpr, form, env, indent, tailTarget);
  }
  if (head === "for-range" && form.length >= 5) {
    return emitForRangeStmtWith(compileExpr, form, env, indent, tailTarget);
  }
  if (head === "switch" && form.length >= 3) {
    return emitSwitchStmtWith(compileExpr, form, env, indent, tailTarget);
  }
  if (head === "try" && (form.length === 4 || form.length === 5)) {
    return emitTryStmtWith(compileExpr, form, env, indent, tailTarget);
  }
  if (head === "try-finally" && form.length === 3) {
    return `${indent}try {\n${emitStmtBlockWith(compileExpr, form[1], env, `${indent}  `, tailTarget)}\n${indent}} finally {\n${emitStmtBlockWith(compileExpr, form[2], env, `${indent}  `, tailTarget)}\n${indent}}`;
  }
  return `${indent}${stripOuterParens(compileExpr(form, env))};`;
};

const emitStmtWith = (
  compileExpr: ExprCompiler,
  form: unknown,
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  if (!Array.isArray(form) || typeof form[0] !== "string") {
    return `${indent}${stripOuterParens(compileExpr(form, env))};`;
  }
  const head = form[0];
  const assigned = emitAssignStmt(compileExpr, head, form, env, indent);
  if (assigned !== undefined) {
    return assigned;
  }
  if (head === "block" || head === "begin") {
    return `${indent}{\n${emitStmtSequenceWith(compileExpr, unwrapBlockForms(form.slice(1)), env, `${indent}  `, tailTarget)}\n${indent}}`;
  }
  if (head === "stmt" && form.length === 2) {
    return `${indent}${stripOuterParens(compileExpr(form[1], env))};`;
  }
  if (head === "return") {
    return emitReturnStmt(compileExpr, form, env, indent);
  }
  if (head === "throw" && form.length === 2) {
    return `${indent}throw ${stripOuterParens(compileExpr(form[1], env))};`;
  }
  if (head === "continue" || head === "break") {
    return `${indent}${head};`;
  }
  return emitControlStmtWith(compileExpr, head, form, env, indent, tailTarget);
};

const emitBlockBodyWith = (
  compileExpr: ExprCompiler,
  forms: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: TailTarget
): string => {
  const stmts: string[] = [];
  const blockLocals = new Set(env.locals);
  const blockParamTypes: Record<string, string> = { ...(env.paramTypes ?? {}) };
  const blockEnv: CompileEnv = {
    ...env,
    locals: blockLocals,
    paramTypes: blockParamTypes,
  };
  for (let i = 0; i < forms.length - 1; i += 1) {
    const form = forms[i];
    if (isBindingForm(form)) {
      stmts.push(
        emitBindingLine(
          compileExpr,
          form,
          blockLocals,
          blockParamTypes,
          blockEnv,
          indent
        )
      );
    } else {
      stmts.push(emitStmtWith(compileExpr, form, blockEnv, indent, tailTarget));
    }
  }
  const last = forms.at(-1);
  if (isBindingForm(last)) {
    stmts.push(
      emitBindingLine(
        compileExpr,
        last,
        blockLocals,
        blockParamTypes,
        blockEnv,
        indent
      )
    );
  } else if (isExplicitStmtForm(last) || env.returnType === "void") {
    stmts.push(emitStmtWith(compileExpr, last, blockEnv, indent, tailTarget));
  } else {
    stmts.push(
      emitStatementReturnWith(compileExpr, last, blockEnv, indent, tailTarget)
    );
  }
  return stmts.join("\n");
};

const emitStmtOrBlockBodyWith = (
  compileExpr: ExprCompiler,
  body: unknown,
  env: CompileEnv,
  indent: string
): string | undefined => {
  if (Array.isArray(body) && body[0] === "begin") {
    return body.length >= 2
      ? emitBlockBodyWith(compileExpr, body.slice(1), env, indent)
      : "";
  }
  if (Array.isArray(body) && body[0] === "block") {
    return body.length >= 2
      ? emitStmtSequenceWith(
          compileExpr,
          unwrapBlockForms(body.slice(1)),
          env,
          indent
        )
      : "";
  }
  if (isFnStmtBody(body)) {
    return emitBlockBodyWith(compileExpr, [body], env, indent);
  }
  return undefined;
};

/** Creates the acyclic Stage-0 statement/block-body emitter bound to `compileExpr`. */
export const createStmtEmitter = (compileExpr: ExprCompiler): StmtEmitter => ({
  emitBlockBody: (forms, env, indent, tailTarget) =>
    emitBlockBodyWith(compileExpr, forms, env, indent, tailTarget),
  emitCondStatements: (clauses, env, indent, tailTarget) =>
    emitCondStatementsWith(compileExpr, clauses, env, indent, tailTarget),
  emitStatementReturn: (expr, env, indent, tailTarget) =>
    emitStatementReturnWith(compileExpr, expr, env, indent, tailTarget),
  emitStmt: (form, env, indent, tailTarget) =>
    emitStmtWith(compileExpr, form, env, indent, tailTarget),
  emitStmtOrBlockBody: (body, env, indent) =>
    emitStmtOrBlockBodyWith(compileExpr, body, env, indent),
});
