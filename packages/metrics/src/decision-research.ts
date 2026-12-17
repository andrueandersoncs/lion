/**
 * Pure Lion JSON database fact indexer and research-reference verifier
 * for `factory/project.json` `research_refs`.
 */

export interface DecisionResearchRef {
  readonly database: string;
  readonly id: string;
  readonly relation: string;
}

const RESEARCH_PLACEHOLDER_RE = /^\s*(none|n\/a|todo|tbd|-)\s*$/i;

const isValidResearchRef = (ref: DecisionResearchRef | undefined): boolean => {
  if (
    typeof ref?.database !== "string" ||
    typeof ref?.relation !== "string" ||
    typeof ref?.id !== "string"
  ) {
    return false;
  }
  const db = ref.database.trim();
  const rel = ref.relation.trim();
  const id = ref.id.trim();
  if (
    db.length === 0 ||
    db.startsWith("/") ||
    db.includes("..") ||
    !db.endsWith(".json")
  ) {
    return false;
  }
  return (
    rel.length >= 2 &&
    !RESEARCH_PLACEHOLDER_RE.test(rel) &&
    id.length >= 2 &&
    !RESEARCH_PLACEHOLDER_RE.test(id)
  );
};

/** Validates structural requirements on a decision record's `research_refs` list. */
export const validateResearchRefs = (
  recordId: string,
  refs: readonly DecisionResearchRef[] | undefined,
  issues: { readonly id: string; readonly message: string }[]
): void => {
  if (!Array.isArray(refs) || refs.length === 0) {
    issues.push({
      id: recordId,
      message:
        "research_refs must reference at least one research finding in a project Lion database",
    });
    return;
  }
  for (let i = 0; i < refs.length; i += 1) {
    if (!isValidResearchRef(refs[i])) {
      issues.push({
        id: recordId,
        message: `research_refs[${i}] must specify a repo-relative .json Lion database, relation, and finding id`,
      });
    }
  }
};

export interface LionDatabaseResearchIndex {
  readonly declaredRelations: ReadonlySet<string>;
  readonly factIdsByRelation: ReadonlyMap<string, ReadonlySet<string>>;
}

const unwrapQuoteString = (node: unknown): string | null => {
  if (typeof node === "string") {
    return node;
  }
  if (
    Array.isArray(node) &&
    node.length === 2 &&
    node[0] === "quote" &&
    typeof node[1] === "string"
  ) {
    return node[1];
  }
  return null;
};

const indexFactAtom = (
  atom: unknown,
  factIdsByRelation: Map<string, Set<string>>
): void => {
  if (!Array.isArray(atom) || atom.length < 2) {
    return;
  }
  const rel = unwrapQuoteString(atom[0]);
  const id = unwrapQuoteString(atom[1]);
  if (rel === null || id === null || rel.length === 0 || id.length === 0) {
    return;
  }
  let bucket = factIdsByRelation.get(rel);
  if (bucket === undefined) {
    bucket = new Set<string>();
    factIdsByRelation.set(rel, bucket);
  }
  bucket.add(id);
};

const collectLionDbForms = (
  form: unknown,
  declaredRelations: Set<string>,
  factIdsByRelation: Map<string, Set<string>>
): void => {
  if (!Array.isArray(form) || form.length === 0) {
    return;
  }
  const head = form[0];
  if (head === "begin") {
    for (let i = 1; i < form.length; i += 1) {
      collectLionDbForms(form[i], declaredRelations, factIdsByRelation);
    }
    return;
  }
  if (head === "rel" || head === "relation") {
    const relName = unwrapQuoteString(form[1]);
    if (relName !== null && relName.length > 0) {
      declaredRelations.add(relName);
    }
    return;
  }
  if (head === "fact") {
    if (typeof form[1] === "string") {
      indexFactAtom(form.slice(1), factIdsByRelation);
      return;
    }
    for (let i = 1; i < form.length; i += 1) {
      indexFactAtom(form[i], factIdsByRelation);
    }
  }
};

/** Indexes declared relations and asserted ground fact IDs from a Lion JSON database AST. */
export const indexLionDatabaseFacts = (
  ast: unknown
): LionDatabaseResearchIndex | null => {
  if (!Array.isArray(ast) || ast[0] !== "begin") {
    return null;
  }
  const declaredRelations = new Set<string>();
  const factIdsByRelation = new Map<string, Set<string>>();
  collectLionDbForms(ast, declaredRelations, factIdsByRelation);
  if (declaredRelations.size === 0 && factIdsByRelation.size === 0) {
    return null;
  }
  return { declaredRelations, factIdsByRelation };
};

/** Verifies a single `DecisionResearchRef` exists inside a parsed Lion database index. */
export const verifyResearchRefInIndex = (
  ref: DecisionResearchRef,
  index: LionDatabaseResearchIndex
): string | null => {
  if (!index.declaredRelations.has(ref.relation)) {
    return `relation "${ref.relation}" is not declared in ${ref.database}`;
  }
  const ids = index.factIdsByRelation.get(ref.relation);
  if (ids === undefined || !ids.has(ref.id)) {
    return `finding "${ref.id}" not found in relation "${ref.relation}" of ${ref.database}`;
  }
  return null;
};
