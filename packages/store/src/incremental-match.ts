/**
 * Semi-naive positive Datalog body matcher and index helpers for `IncrementalDatalogView`
 * (`packages/store/src/incremental.ts`).
 */

import {
  atomKey,
  type BodyGoal,
  containsHole,
  type DatalogRule,
  type GroundAtom,
  type RelGoal,
  resolveArg,
  type Val,
  valEq,
  valKey,
} from "@lionlang/core";

export interface PosIdx {
  readonly byRel: Map<string, GroundAtom[]>;
  readonly byRelArg: Map<string, GroundAtom[]>;
}

export interface PosMatch {
  readonly env: Map<string, Val>;
  readonly posKeys: readonly string[];
}

export interface PosMatchResult {
  readonly matches: readonly PosMatch[];
  readonly unschedulable: boolean;
}

interface InternalMatch {
  readonly env: Map<string, Val>;
  readonly posSlots: ReadonlyMap<number, string>;
}

export const hasOpaqueVal = (v: Val): boolean =>
  containsHole(v) ||
  v.tag === "unknown" ||
  (v.tag === "arr" && v.items.some(hasOpaqueVal)) ||
  (v.tag === "adt" && v.args.some(hasOpaqueVal)) ||
  (v.tag === "obj" && v.fields.some(([, fv]) => hasOpaqueVal(fv)));

export const isPurePositiveRules = (rules: readonly DatalogRule[]): boolean =>
  rules.every(
    (r) =>
      r.egdEq === undefined &&
      !r.existsVars?.length &&
      Boolean(
        r.head?.args.every((a) => a.tag === "var" || !hasOpaqueVal(a.value))
      ) &&
      r.body.every(
        (g) =>
          (g.tag === "pos" &&
            g.goal.args.every(
              (a) => a.tag === "var" || !hasOpaqueVal(a.value)
            )) ||
          (g.tag === "eq" &&
            (g.left.tag === "var" || !hasOpaqueVal(g.left.value)) &&
            (g.right.tag === "var" || !hasOpaqueVal(g.right.value)))
      )
  );

export const pushList = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
  const list = m.get(k);
  if (list === undefined) {
    m.set(k, [v]);
  } else {
    list.push(v);
  }
};

export const addAtomIdx = (idx: PosIdx, a: GroundAtom): void => {
  pushList(idx.byRel, a.rel, a);
  for (let i = 0; i < a.args.length; i += 1) {
    pushList(idx.byRelArg, `${a.rel}#${i}=${valKey(a.args[i] as Val)}`, a);
  }
};

const lookupCandidates = (
  goal: RelGoal,
  env: ReadonlyMap<string, Val>,
  idx: PosIdx
): readonly GroundAtom[] => {
  let best: readonly GroundAtom[] | undefined;
  for (let i = 0; i < goal.args.length; i += 1) {
    const resolved = resolveArg(
      goal.args[i] as (typeof goal.args)[number],
      env
    );
    if (resolved !== undefined) {
      const bucket =
        idx.byRelArg.get(`${goal.rel}#${i}=${valKey(resolved)}`) ?? [];
      if (best === undefined || bucket.length < best.length) {
        best = bucket;
      }
      if (best.length === 0) {
        return best;
      }
    }
  }
  return best ?? idx.byRel.get(goal.rel) ?? [];
};

const matchPosGoalOnStates = (
  goalIdx: number,
  goal: RelGoal,
  states: readonly InternalMatch[],
  candidatesFor: (env: ReadonlyMap<string, Val>) => readonly GroundAtom[]
): InternalMatch[] => {
  const next: InternalMatch[] = [];
  for (const st of states) {
    for (const atom of candidatesFor(st.env)) {
      if (atom.rel !== goal.rel || atom.args.length !== goal.args.length) {
        continue;
      }
      const env2 = new Map(st.env);
      let okMatch = true;
      for (let i = 0; i < goal.args.length; i += 1) {
        const arg = goal.args[i] as (typeof goal.args)[number];
        const av = atom.args[i] as Val;
        if (arg.tag === "val") {
          if (!valEq(arg.value, av)) {
            okMatch = false;
            break;
          }
        } else {
          const cur = env2.get(arg.name);
          if (cur === undefined) {
            env2.set(arg.name, av);
          } else if (!valEq(cur, av)) {
            okMatch = false;
            break;
          }
        }
      }
      if (okMatch) {
        const slots = new Map(st.posSlots);
        slots.set(goalIdx, atomKey(atom.rel, atom.args));
        next.push({ env: env2, posSlots: slots });
      }
    }
  }
  return next;
};

const matchEqGoalOnStates = (
  goal: Extract<BodyGoal, { readonly tag: "eq" }>,
  states: readonly InternalMatch[]
): { readonly matched: InternalMatch[]; readonly ready: boolean } => {
  const ready =
    states.length === 0 ||
    goal.left.tag === "val" ||
    goal.right.tag === "val" ||
    states.every(
      (s) =>
        s.env.has((goal.left as { readonly name: string }).name) ||
        s.env.has((goal.right as { readonly name: string }).name)
    );
  if (!ready) {
    return { matched: [], ready: false };
  }
  const out: InternalMatch[] = [];
  for (const st of states) {
    const lv = resolveArg(goal.left, st.env);
    const rv = resolveArg(goal.right, st.env);
    if (lv !== undefined && rv !== undefined) {
      if (valEq(lv, rv)) {
        out.push(st);
      }
    } else if (lv !== undefined && goal.right.tag === "var") {
      const env2 = new Map(st.env);
      env2.set(goal.right.name, lv);
      out.push({ env: env2, posSlots: st.posSlots });
    } else if (rv !== undefined && goal.left.tag === "var") {
      const env2 = new Map(st.env);
      env2.set(goal.left.name, rv);
      out.push({ env: env2, posSlots: st.posSlots });
    }
  }
  return { matched: out, ready: true };
};

const matchPositiveBody = (
  body: readonly BodyGoal[],
  idx: PosIdx,
  seedGoalIdx?: number,
  seedAtoms?: readonly GroundAtom[]
): PosMatchResult => {
  let states: InternalMatch[] = [{ env: new Map(), posSlots: new Map() }];
  const remaining: { readonly goal: BodyGoal; readonly origIdx: number }[] = [];
  if (seedGoalIdx !== undefined && seedAtoms !== undefined) {
    const seedGoal = body[seedGoalIdx];
    if (seedGoal?.tag !== "pos") {
      return { matches: [], unschedulable: false };
    }
    states = matchPosGoalOnStates(
      seedGoalIdx,
      seedGoal.goal,
      states,
      () => seedAtoms
    );
    if (states.length === 0) {
      return { matches: [], unschedulable: false };
    }
    for (let i = 0; i < body.length; i += 1) {
      if (i !== seedGoalIdx) {
        remaining.push({ goal: body[i] as BodyGoal, origIdx: i });
      }
    }
  } else {
    for (let i = 0; i < body.length; i += 1) {
      remaining.push({ goal: body[i] as BodyGoal, origIdx: i });
    }
  }

  let pending = remaining;
  while (pending.length > 0 && states.length > 0) {
    const deferred: { readonly goal: BodyGoal; readonly origIdx: number }[] =
      [];
    let progressed = false;
    for (const item of pending) {
      const g = item.goal;
      if (g.tag === "pos") {
        states = matchPosGoalOnStates(item.origIdx, g.goal, states, (env) =>
          lookupCandidates(g.goal, env, idx)
        );
        progressed = true;
      } else if (g.tag === "eq") {
        const eqRes = matchEqGoalOnStates(g, states);
        if (eqRes.ready) {
          states = eqRes.matched;
          progressed = true;
        } else {
          deferred.push(item);
        }
      }
      if (states.length === 0) {
        return { matches: [], unschedulable: false };
      }
    }
    if (!progressed) {
      return { matches: [], unschedulable: true };
    }
    pending = deferred;
  }

  const posIndices = body
    .map((g, i) => (g.tag === "pos" ? i : -1))
    .filter((i) => i >= 0);
  return {
    matches: states.map((st) => ({
      env: st.env,
      posKeys: posIndices.map((i) => st.posSlots.get(i) as string),
    })),
    unschedulable: false,
  };
};

export const matchPositiveRule = (
  body: readonly BodyGoal[],
  idx: PosIdx,
  deltaByRel?: ReadonlyMap<string, readonly GroundAtom[]>
): PosMatchResult => {
  if (deltaByRel === undefined) {
    return matchPositiveBody(body, idx);
  }
  const all: PosMatch[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const g = body[i] as BodyGoal;
    if (g.tag !== "pos") {
      continue;
    }
    const seed = deltaByRel.get(g.goal.rel);
    if (seed !== undefined && seed.length > 0) {
      const res = matchPositiveBody(body, idx, i, seed);
      if (res.unschedulable) {
        return { matches: [], unschedulable: true };
      }
      all.push(...res.matches);
    }
  }
  return { matches: all, unschedulable: false };
};
