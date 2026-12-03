/**
 * Zero-dependency lexical-binding-aware extractor for `repo/*` probe calls and
 * glob base-directory normalization shared by `at-risk.ts` and modular policy
 * extensions (`probe-path-existence.ts`).
 */

export interface StaticProbeCall {
  readonly arg: string | undefined;
  readonly op: string;
}

const HAS_GLOB = /[*?]/;
const LEADING_DOT_SLASH = /^\.\//;

/**
 * Strips any glob suffix from a `repo/files` pattern, returning its static base
 * directory (or `"."` when the first segment is a wildcard).
 */
export const probeGlobBaseDir = (pattern: string): string => {
  const cleaned = pattern.replace(LEADING_DOT_SLASH, "");
  if (!HAS_GLOB.test(cleaned)) {
    return cleaned.length === 0 ? "." : cleaned;
  }
  const base: string[] = [];
  for (const part of cleaned.split("/")) {
    if (HAS_GLOB.test(part)) {
      break;
    }
    base.push(part);
  }
  return base.length === 0 ? "." : base.join("/");
};

const staticPathArg = (
  term: unknown,
  bound: ReadonlySet<string>
): string | undefined => {
  if (
    Array.isArray(term) &&
    term.length === 2 &&
    term[0] === "quote" &&
    typeof term[1] === "string"
  ) {
    return term[1];
  }
  if (typeof term === "string" && !bound.has(term) && !term.startsWith("?")) {
    return term;
  }
  return undefined;
};

const addBoundParams = (
  params: unknown,
  bound: ReadonlySet<string>
): Set<string> => {
  const next = new Set(bound);
  if (typeof params === "string") {
    next.add(params);
  } else if (Array.isArray(params)) {
    for (const p of params) {
      if (typeof p === "string") {
        next.add(p);
      }
    }
  }
  return next;
};

const defineNameOf = (target: unknown): string | undefined => {
  if (typeof target === "string") {
    return target;
  }
  if (Array.isArray(target) && typeof target[0] === "string") {
    return target[0];
  }
  return undefined;
};

const visitLet = (
  form: readonly unknown[],
  bound: ReadonlySet<string>,
  sequential: boolean,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): void => {
  const bindings = form[1];
  const next = new Set(bound);
  if (Array.isArray(bindings)) {
    for (const pair of bindings) {
      if (Array.isArray(pair) && pair.length >= 2) {
        visit(pair[1], sequential ? next : bound);
        if (typeof pair[0] === "string") {
          next.add(pair[0]);
        }
      }
    }
  }
  for (const bodyForm of form.slice(2)) {
    visit(bodyForm, next);
  }
};

const visitBegin = (
  forms: readonly unknown[],
  bound: ReadonlySet<string>,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): void => {
  const next = new Set(bound);
  for (const form of forms) {
    visit(form, next);
    if (Array.isArray(form) && form[0] === "define") {
      const name = defineNameOf(form[1]);
      if (name !== undefined) {
        next.add(name);
      }
    }
  }
};

const visitSpecial = (
  term: readonly unknown[],
  bound: ReadonlySet<string>,
  visit: (node: unknown, env: ReadonlySet<string>) => void
): boolean => {
  const head = term[0];
  if (head === "quote") {
    return true;
  }
  if (head === "lambda") {
    const inner = addBoundParams(term[1], bound);
    for (const bodyForm of term.slice(2)) {
      visit(bodyForm, inner);
    }
    return true;
  }
  if (head === "let" || head === "let*") {
    visitLet(term, bound, head === "let*", visit);
    return true;
  }
  if (head === "begin") {
    visitBegin(term.slice(1), bound, visit);
    return true;
  }
  if (head === "define") {
    const inner = Array.isArray(term[1])
      ? addBoundParams(term[1].slice(1), bound)
      : bound;
    for (const bodyForm of term.slice(2)) {
      visit(bodyForm, inner);
    }
    return true;
  }
  return false;
};

/**
 * Extracts every call whose head is in `ops` while tracking lexical bindings
 * (`lambda`, `define`, `let`, `let*`, and `?var` logic variables). Bound
 * variable arguments yield `arg: undefined` (dynamic).
 */
export const extractStaticProbeCalls = (
  program: unknown,
  ops: ReadonlySet<string>
): readonly StaticProbeCall[] => {
  const calls: StaticProbeCall[] = [];
  const visit = (term: unknown, bound: ReadonlySet<string>): void => {
    if (!Array.isArray(term)) {
      if (typeof term === "object" && term !== null) {
        for (const value of Object.values(term)) {
          visit(value, bound);
        }
      }
      return;
    }
    if (visitSpecial(term, bound, visit)) {
      return;
    }
    const head = term[0];
    if (typeof head === "string" && ops.has(head)) {
      calls.push({ arg: staticPathArg(term[1], bound), op: head });
    }
    for (const child of term) {
      visit(child, bound);
    }
  };
  visit(program, new Set());
  return calls;
};
