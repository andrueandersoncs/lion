/** Structural checks shared by extraction, policy and authoring tools. */
const GROUNDING_ALIAS_RE = /\s+as\s+/;

const REFLEXIVE_EQ_OPS: ReadonlySet<string> = new Set([
  "=",
  "value/equals?",
  "number/equals?",
  "string/equals?",
]);

/** Collects callable function names and bare constant names belonging to a spec or its imports. */
export const collectSpecGroundingSymbols = (spec: {
  readonly constants?: readonly { readonly name: string }[];
  readonly functions?: readonly { readonly name: string }[];
  readonly imports?: readonly {
    readonly lionAliases?: Readonly<Record<string, string>>;
    readonly names?: readonly string[];
  }[];
}): {
  readonly consts: ReadonlySet<string>;
  readonly fns: ReadonlySet<string>;
} => {
  const fns = new Set<string>();
  const consts = new Set<string>();
  for (const fn of spec.functions ?? []) {
    fns.add(fn.name);
  }
  for (const c of spec.constants ?? []) {
    consts.add(c.name);
  }
  for (const imp of spec.imports ?? []) {
    for (const alias of Object.keys(imp.lionAliases ?? {})) {
      fns.add(alias);
    }
    for (const raw of imp.names ?? []) {
      if (typeof raw === "string") {
        const parts = raw.split(GROUNDING_ALIAS_RE);
        const local = (parts.at(-1) ?? raw).trim();
        if (local.length > 0) {
          fns.add(local);
        }
      }
    }
  }
  return { consts, fns };
};

/** True when a Lion theorem AST invokes at least one spec/imported function in AST operator position `[fn, ...]` or references a spec constant as an unquoted identifier (skipping `quote` subtrees). */
export const specTheoremCallsAnySymbol = (
  node: unknown,
  fns: ReadonlySet<string>,
  consts: ReadonlySet<string>
): boolean => {
  if (typeof node === "string") {
    return consts.has(node);
  }
  if (Array.isArray(node)) {
    if (node.length === 0 || node[0] === "quote") {
      return false;
    }
    if (typeof node[0] === "string" && fns.has(node[0])) {
      return true;
    }
    return node.some(
      (child, idx) =>
        (idx > 0 || Array.isArray(child)) &&
        specTheoremCallsAnySymbol(child, fns, consts)
    );
  }
  if (typeof node === "object" && node !== null) {
    return Object.values(node).some((val) =>
      specTheoremCallsAnySymbol(val, fns, consts)
    );
  }
  return false;
};

/** True when a theorem AST asserts a pre-evaluation syntactic reflexivity tautology (`["=", X, X]`) as its negated/consequent conclusion. */
export const hasSyntacticReflexiveTautology = (node: unknown): boolean => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "quote") {
    return false;
  }
  const head = node[0];
  if (
    typeof head === "string" &&
    REFLEXIVE_EQ_OPS.has(head) &&
    node.length === 3
  ) {
    return JSON.stringify(node[1]) === JSON.stringify(node[2]);
  }
  if (head === "not" && node.length === 2) {
    return hasSyntacticReflexiveTautology(node[1]);
  }
  if (head === "forall" && node.length === 3) {
    return hasSyntacticReflexiveTautology(node[2]);
  }
  if (head === "implies" && node.length === 3) {
    return (
      JSON.stringify(node[1]) === JSON.stringify(node[2]) ||
      hasSyntacticReflexiveTautology(node[2])
    );
  }
  if (head === "exists" && node.length === 3) {
    return hasSyntacticReflexiveTautology(node[2]);
  }
  if (head === "and" && node.length > 1) {
    const parts = node.slice(1);
    const negs = parts.filter(
      (p) => Array.isArray(p) && p[0] === "not" && p.length === 2
    );
    if (negs.length > 0) {
      return negs.every(hasSyntacticReflexiveTautology);
    }
  }
  return false;
};
