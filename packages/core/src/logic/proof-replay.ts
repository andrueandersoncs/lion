/** Fresh, bounded replay of relation derivations and portable evidence. */
import { type LogicDatabase, relationDeclarationForm } from "@/logic/database";
import type { Model } from "@/logic/model";
import { isExistentialUnknown, isRuleHeader } from "@/logic/proof-kernel";
import {
  isGroundValue,
  isPlainObject,
  LogicValue,
  mentioned,
  type RelationInfo,
  sameValue,
  Unknown,
  valueKey,
} from "@/logic/terms";
import { isSpecialFormName } from "@/schemas/evaluation";

// Installed by the standard library to keep the checker independent of its host.
let runReplay:
  | ((program: unknown, database?: LogicDatabase) => unknown)
  | undefined;
export const installReplay = (
  evaluate: (program: unknown, database?: LogicDatabase) => unknown
) => {
  if (!runReplay) {
    runReplay = evaluate;
  }
};
export const replay = (program: unknown, database?: LogicDatabase): unknown => {
  try {
    return isGroundValue(program) ? runReplay?.(program, database) : undefined;
  } catch {
    return undefined;
  }
};

// Keep exact numeric values intact. An existential in a transported proof
// is the declarative "some" form, while live explanations hold Unknowns.
// Only solver names and induction labels may carry fresh binder IDs.
const portable = (value: unknown) => {
  // Use one bijection per proof. Distinct variables must never collapse.
  const ids = new Map<string, number>();
  const alpha = (key: string) => {
    // The last EUF suffix identifies an application, independently of the binder.
    const suffix = key.startsWith("euf$")
      ? (key.match(/#\d+$/)?.[0] ?? "")
      : "";
    const name = key.slice(0, key.length - suffix.length);
    return (
      name.replace(/#\d+/g, (token) => {
        if (!ids.has(token)) {
          ids.set(token, ids.size);
        }
        return `#${ids.get(token)}`;
      }) + suffix
    );
  };
  const walk = (v: unknown, solver = false, keys = false): unknown => {
    if (v instanceof Unknown || v instanceof LogicValue) {
      return v.toJSON();
    }
    if (Array.isArray(v)) {
      return v.map((x) => walk(x, solver));
    }
    if (!isPlainObject(v)) {
      return v;
    }
    const out = Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => {
        const label =
          solver && (k === "case" || k === "target") && typeof x === "string";
        const nested =
          solver || (v === value && (k === "certificate" || k === "induction"));
        return [
          keys ? alpha(k) : k,
          label
            ? alpha(x)
            : walk(x, nested, solver && ["sum", "sorts", "expr"].includes(k)),
        ];
      });
    return Object.fromEntries(out);
  };
  return walk(value);
};
export const sameEvidence = (left: unknown, right: unknown) =>
  sameValue(portable(left), portable(right));

// Reopen a rendered recursive closure for the induction engine. Replay
// must emit the same closed term, including its body and captured arguments.
const reopen = (term: unknown, definitions: Map<string, unknown>): unknown => {
  if (!Array.isArray(term) || term[0] === "quote") {
    return term;
  }
  const head = term[0];
  if (!Array.isArray(head) || head[0] !== "lambda" || !Array.isArray(head[1])) {
    return term.map((x) => reopen(x, definitions));
  }
  const args = new Map(head[1].map((name, i) => [name, term[i + 1]]));
  for (const [name, closure] of args) {
    const body = closure?.[0]?.[2];
    const def = body?.[1];
    const fn = def?.[2];
    if (
      typeof name === "string" &&
      body?.[0] === "begin" &&
      def?.[0] === "define" &&
      def[1] === name &&
      fn?.[0] === "lambda" &&
      Array.isArray(fn[1]) &&
      sameValue(head[2], fn[2])
    ) {
      definitions.set(name, def);
      return [name, ...fn[1].map((p: string) => args.get(p))];
    }
  }
  return term;
};
export const refutationProgram = (node: Record<string, unknown>) => {
  const definitions = new Map<string, unknown>();
  const goal =
    "induction" in node ? reopen(node.absent, definitions) : node.absent;
  return ["begin", ...definitions.values(), ["proof/prove", ["not", goal]]];
};

export const isValidSamePremise = (pair: unknown): boolean => {
  if (!Array.isArray(pair) || pair.length !== 2) {
    return false;
  }
  const a = pair[0];
  const b = pair[1];
  return (
    sameValue(a, b) ||
    a instanceof Unknown ||
    b instanceof Unknown ||
    isExistentialUnknown(a) ||
    isExistentialUnknown(b)
  );
};
export const isSolverResult = (proof: Record<string, unknown>) =>
  proof.satisfiable === false &&
  isPlainObject(proof.proof) &&
  (proof.proof.kind === "dpll-t" || proof.proof.kind === "rup");
export const isLiveGoal = (
  db: LogicDatabase,
  goal: unknown[],
  node: Record<string, unknown>
) =>
  typeof goal[0] === "string" &&
  (db.relations.has(goal[0]) ||
    (db.relations.size > 0 &&
      Array.isArray(node.because) &&
      ["exists", "and", "or"].includes(goal[0])));
// A chase equality can depend on rows outside the visible derivation.
// Include the relevant rules, keys and base rows for portable replay.
export const withChase = (model: Model, tree: unknown): unknown => {
  if (
    !(
      isPlainObject(tree) &&
      Array.isArray(tree.fact) &&
      Array.isArray(tree.because) &&
      tree.because.some((p) => isPlainObject(p) && "same" in p)
    )
  ) {
    return tree;
  }
  const names = new Set<string>([tree.fact[0]]);
  const relations = new Map<string, RelationInfo>();
  for (const name of names) {
    for (const rule of model.rules) {
      if (rule.head.relation.name !== name) {
        continue;
      }
      for (const rel of [rule.head.relation, ...rule.body.flatMap(mentioned)]) {
        names.add(rel.name);
        relations.set(rel.name, rel);
      }
    }
  }
  const chase: unknown[] = [...relations.values()].map((r) =>
    relationDeclarationForm(r)
  );
  const sources = new Map(
    model.rules
      .filter((r) => names.has(r.head.relation.name))
      .map((r) => [valueKey(r.source), r.source])
  );
  chase.push(...sources.values());
  for (const name of names) {
    for (const row of model.facts.get(name)?.values() ?? []) {
      chase.push(["fact", [name, ...row.map((x) => ["quote", x])]]);
    }
  }
  return { ...tree, chase };
};

export const conclusion = (node: Record<string, unknown>, goal: unknown[]) =>
  "absent" in node
    ? ["not", goal]
    : [goal[0], ...goal.slice(1).map((x) => ["quote", x])];
/** Replay from the stated assumptions only. No access to the caller's live database. */
export const verifyTree = (node: Record<string, unknown>): boolean => {
  if (
    Array.isArray(node.fact) &&
    node.rule &&
    !isRuleHeader(node.rule, node.fact[0])
  ) {
    return false;
  }
  const relations = new Map<string, unknown[]>(),
    rules = new Map<string, unknown[]>(),
    facts: unknown[][] = [];
  const declare = (atom: unknown) => {
    if (
      !Array.isArray(atom) ||
      typeof atom[0] !== "string" ||
      isSpecialFormName(atom[0]) ||
      atom[0].includes("/")
    ) {
      return;
    }
    relations.set(atom[0], [
      "relation",
      atom[0],
      atom.slice(1).map((_, i) => `c${i}`),
    ]);
  };
  const collect = (part: unknown): void => {
    if (Array.isArray(part)) {
      for (const child of part) {
        collect(child);
      }
      return;
    }
    if (!isPlainObject(part)) {
      return;
    }
    declare(part.fact);
    if (
      !("certificate" in part || "exhaustion" in part || "induction" in part)
    ) {
      declare(part.absent);
    }
    if (Array.isArray(part.rule) && part.rule[0] === "rule") {
      rules.set(JSON.stringify(part.rule), part.rule);
      const declareGoal = (term: unknown): void => {
        if (!Array.isArray(term)) {
          return;
        }
        if (
          ["and", "or", "not", "implies", "exists", "forall"].includes(term[0])
        ) {
          for (const sub of term.slice(
            term[0] === "exists" || term[0] === "forall" ? 2 : 1
          )) {
            declareGoal(sub);
          }
        } else {
          declare(term);
        }
      };
      for (const term of part.rule.slice(1)) {
        declareGoal(term);
      }
    }
    if (part.given === true && Array.isArray(part.fact)) {
      facts.push([
        part.fact[0],
        ...part.fact.slice(1).map((value) => ["quote", value]),
      ]);
    }
    collect(part.because);
    collect(part.matches);
    collect(part.but);
  };
  collect(node);
  if (!(rules.size || leaf(node))) {
    return false;
  }
  const goal = node.fact ?? node.absent;
  if (!Array.isArray(goal)) {
    return false;
  }
  const query = conclusion(node, goal);
  const program = node.chase ?? [
    ...relations.values(),
    ...rules.values(),
    ...(facts.length ? [["fact", ...facts]] : []),
  ];
  if (!allowedProgram(program)) {
    return false;
  }
  const res = replay(["begin", ...program, ["proof/prove", query]]);
  const result =
    isPlainObject(res) && res.proved === true ? res.proof : undefined;
  return sameEvidence(result, node);
};

const leaf = (node: Record<string, unknown>) =>
  node.closedWorld === true || node.given === true;
const allowedProgram = (program: unknown): program is unknown[] =>
  Array.isArray(program) &&
  program.every(
    (form) =>
      Array.isArray(form) && ["rule", "fact", "relation"].includes(form[0])
  );
