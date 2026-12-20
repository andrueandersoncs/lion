/**
 * Exact-decimal JSON helpers and 3-valued/4-valued Belnap WFS goal evaluation
 * for the standalone counterfactual planner (`why-planner.ts`).
 */

import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  type Bel,
  type BodyGoal,
  belAnd,
  belNot,
  belOr,
  buildNegOracle,
  type DatalogEngine,
  decodeWire,
  type GroundAtom,
  type LogicArg,
  matchBody,
  parseRational,
  type RelGoal,
  ratEq,
  ratFromNumber,
  type Val,
  type WfsSnapshot,
} from "@lionlang/core";

const JSON_NUM_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

/**
 * Parses JSON text while preserving any numeric literal that loses precision
 * as an IEEE-754 float (e.g. `1.00000000000000000001`) as an exact canonical
 * Lion `["rat", "<raw>"]` S-expression so an exact decimal never collapses to an integer.
 */
export const parseJsonExact = <T = unknown>(text: string): T => {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i] as string;
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) {
        out += text[i + 1] as string;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      const m = JSON_NUM_RE.exec(text.slice(i));
      if (m) {
        const raw = m[0];
        const exact = parseRational(raw);
        const num = Number(raw);
        const exactAsJs =
          Number.isFinite(num) &&
          (!Number.isInteger(num) || Number.isSafeInteger(num)) &&
          ratEq(exact, ratFromNumber(num));
        out += exactAsJs ? raw : `["rat",${JSON.stringify(raw)}]`;
        i += raw.length;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return JSON.parse(out) as T;
};

export const writeJsonExact = (value: unknown, space?: number): string =>
  JSON.stringify(value, null, space);

export const unwrapAtomArg = (raw: unknown): Val => {
  if (
    Array.isArray(raw) &&
    raw[0] === "rat" &&
    typeof raw[1] === "string" &&
    raw.length === 2
  ) {
    try {
      return { tag: "rat", value: parseRational(raw[1]) };
    } catch {
      return decodeWire(raw);
    }
  }
  return decodeWire(raw ?? null);
};

const isVarToken = (x: unknown): x is string =>
  typeof x === "string" && x.startsWith("?");

const collectGoalVars = (node: unknown, out: Set<string>): void => {
  if (typeof node === "string") {
    if (node.startsWith("?") && node !== "?_") {
      out.add(node);
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectGoalVars(item, out);
    }
  }
};

const allocFreshVar = (
  used: Set<string>,
  counter: { next: number }
): string => {
  let name = `?__w${counter.next}`;
  counter.next += 1;
  while (used.has(name)) {
    name = `?__w${counter.next}`;
    counter.next += 1;
  }
  used.add(name);
  return name;
};

const parseGoalAtom = (
  atom: readonly unknown[],
  used: Set<string>,
  counter: { next: number },
  env?: ReadonlyMap<string, Val>
): RelGoal => {
  const rel = atom[0] as string;
  const args: LogicArg[] = atom.slice(1).map((a) => {
    if (isVarToken(a)) {
      if (a === "?_") {
        return { name: allocFreshVar(used, counter), tag: "var" };
      }
      const bound = env?.get(a);
      return bound === undefined
        ? { name: a, tag: "var" }
        : { tag: "val", value: bound };
    }
    return { tag: "val", value: unwrapAtomArg(a) };
  });
  return { args, rel };
};

const collectAtoms = (
  keys: ReadonlySet<string>,
  snap: WfsSnapshot
): GroundAtom[] => {
  const atoms: GroundAtom[] = [];
  for (const k of keys) {
    const a = snap.atomsByKey.get(k);
    if (a !== undefined) {
      atoms.push(a);
    }
  }
  return atoms;
};

const isSimpleRelAtom = (sub: unknown): boolean =>
  Array.isArray(sub) &&
  typeof sub[0] === "string" &&
  sub[0] !== "and" &&
  sub[0] !== "or" &&
  sub[0] !== "not";

const mergeEnv = (
  base: ReadonlyMap<string, Val> | undefined,
  extra: ReadonlyMap<string, Val>
): ReadonlyMap<string, Val> => {
  if (base === undefined || base.size === 0) {
    return extra;
  }
  const merged = new Map(base);
  for (const [k, v] of extra) {
    merged.set(k, v);
  }
  return merged;
};

const flattenAndArgs = (args: readonly unknown[], out: unknown[]): void => {
  for (const sub of args) {
    if (Array.isArray(sub) && sub[0] === "and") {
      flattenAndArgs(sub.slice(1), out);
    } else {
      out.push(sub);
    }
  }
};

const evalGoalBelInner = (
  db: DatalogEngine,
  atom: readonly unknown[],
  snap: WfsSnapshot,
  used: Set<string>,
  counter: { next: number },
  env?: ReadonlyMap<string, Val>
): Bel => {
  if (atom.length === 0 || typeof atom[0] !== "string") {
    return BEL_F;
  }
  const rel = atom[0];
  const rawArgs = atom.slice(1);
  if (rel === "and") {
    const flatArgs: unknown[] = [];
    flattenAndArgs(rawArgs, flatArgs);
    if (flatArgs.length === 0) {
      return BEL_T;
    }
    const orIdx = flatArgs.findIndex(
      (sub) => Array.isArray(sub) && sub[0] === "or"
    );
    if (orIdx >= 0) {
      const orNode = flatArgs[orIdx] as readonly unknown[];
      let acc = BEL_F;
      for (const branch of orNode.slice(1)) {
        if (!Array.isArray(branch)) {
          continue;
        }
        const expanded = [
          "and",
          ...flatArgs.slice(0, orIdx),
          branch,
          ...flatArgs.slice(orIdx + 1),
        ];
        acc = belOr(
          acc,
          evalGoalBelInner(db, expanded, snap, used, counter, env)
        );
      }
      return acc;
    }
    const posVars = new Set<string>();
    const posGoals: BodyGoal[] = [];
    const negCandidates: (readonly unknown[])[] = [];
    const otherGoals: (readonly unknown[])[] = [];
    for (const sub of flatArgs) {
      if (!Array.isArray(sub) || typeof sub[0] !== "string") {
        return BEL_F;
      }
      if (isSimpleRelAtom(sub)) {
        const g = parseGoalAtom(sub, used, counter, env);
        for (const a of g.args) {
          if (a.tag === "var") {
            posVars.add(a.name);
          }
        }
        posGoals.push({ goal: g, tag: "pos" });
      } else if (
        sub[0] === "not" &&
        sub.length === 2 &&
        isSimpleRelAtom(sub[1])
      ) {
        negCandidates.push(sub);
      } else {
        otherGoals.push(sub);
      }
    }
    const conjGoals: BodyGoal[] = [...posGoals];
    for (const negSub of negCandidates) {
      const inner = negSub[1] as readonly unknown[];
      const innerArgs = inner.slice(1);
      const allBoundByPos =
        innerArgs.every((a) => a !== "?_") &&
        innerArgs.every((a) => !isVarToken(a) || posVars.has(a) || env?.has(a));
      if (allBoundByPos) {
        conjGoals.push({
          goal: parseGoalAtom(inner, used, counter, env),
          tag: "neg",
        });
      } else {
        otherGoals.push(negSub);
      }
    }

    if (conjGoals.length === 0) {
      let acc = BEL_T;
      for (const sub of otherGoals) {
        acc = belAnd(acc, evalGoalBelInner(db, sub, snap, used, counter, env));
      }
      return acc;
    }

    const hiCong = snap.hiCong ?? snap.cong;
    const loAtoms = collectAtoms(snap.loKeys, snap);
    const loMatch = matchBody(
      conjGoals,
      loAtoms,
      snap.hiKeys,
      snap.cong,
      db.valToTerm,
      undefined,
      buildNegOracle(snap.hiKeys, snap.atomsByKey, hiCong)
    );
    for (const st of loMatch.states) {
      const nextEnv = mergeEnv(env, st.env);
      let allTrue = true;
      for (const sub of otherGoals) {
        const b = evalGoalBelInner(db, sub, snap, used, counter, nextEnv);
        if (!(b.lo && b.hi)) {
          allTrue = false;
          break;
        }
      }
      if (allTrue) {
        return BEL_T;
      }
    }

    const hiAtoms = collectAtoms(snap.hiKeys, snap);
    const hiMatch = matchBody(
      conjGoals,
      hiAtoms,
      snap.loKeys,
      hiCong,
      db.valToTerm,
      undefined,
      buildNegOracle(snap.loKeys, snap.atomsByKey, snap.cong)
    );
    for (const st of hiMatch.states) {
      const nextEnv = mergeEnv(env, st.env);
      let allPossible = true;
      for (const sub of otherGoals) {
        const b = evalGoalBelInner(db, sub, snap, used, counter, nextEnv);
        if (!b.hi) {
          allPossible = false;
          break;
        }
      }
      if (allPossible) {
        return BEL_U;
      }
    }
    return BEL_F;
  }
  if (rel === "or") {
    let acc = BEL_F;
    for (const sub of rawArgs) {
      if (Array.isArray(sub)) {
        acc = belOr(acc, evalGoalBelInner(db, sub, snap, used, counter, env));
      }
    }
    return acc;
  }
  if (rel === "not") {
    const inner = rawArgs[0];
    return rawArgs.length === 1 && Array.isArray(inner)
      ? belNot(evalGoalBelInner(db, inner, snap, used, counter, env))
      : BEL_F;
  }
  const goal = parseGoalAtom(atom, used, counter, env);
  if (goal.args.every((a) => a.tag === "val")) {
    return db.truthOf(
      rel,
      goal.args.map((a) => (a as Extract<LogicArg, { tag: "val" }>).value),
      snap
    );
  }
  if (db.query(goal, snap).length > 0) {
    return BEL_T;
  }
  const hiAtoms = collectAtoms(snap.hiKeys, snap);
  const hiMatch = matchBody(
    [{ goal, tag: "pos" }],
    hiAtoms,
    snap.loKeys,
    snap.hiCong ?? snap.cong,
    db.valToTerm,
    undefined,
    buildNegOracle(snap.loKeys, snap.atomsByKey, snap.cong)
  );
  return hiMatch.states.length > 0 ? BEL_U : BEL_F;
};

/** Evaluates a planner goal atom (`rel`, `and`, `or`, `not`) under full 4-valued WFS/Belnap semantics. */
export const evalGoalBel = (
  db: DatalogEngine,
  atom: readonly unknown[],
  snap: WfsSnapshot
): Bel => {
  if (snap.inconsistent) {
    return BEL_C;
  }
  if (!snap.converged || snap.steering !== undefined) {
    return BEL_U;
  }
  const used = new Set<string>();
  collectGoalVars(atom, used);
  return evalGoalBelInner(db, atom, snap, used, { next: 0 });
};

/** Returns true iff `atom` is definitely certified true (`BEL_T`) under 3-valued/4-valued WFS. */
export const holdsGoalAtom = (
  db: DatalogEngine,
  atom: readonly unknown[],
  snap: WfsSnapshot
): boolean => {
  const bel = evalGoalBel(db, atom, snap);
  return bel.lo && bel.hi;
};
