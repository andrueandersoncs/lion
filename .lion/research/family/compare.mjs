import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { UnsupportedFamily } from "../../../packages/core/src/modules/planning/families.ts";
import { lineage } from "../../../packages/core/src/modules/planning/lineage.ts";
import { createPlanner } from "../../../packages/core/src/modules/planning/make-true.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import { prepareWorld } from "../../../packages/core/src/modules/planning/world.ts";
import { controls, imports, scale, seeded, seedTruth } from "./cases.mjs";
import { link } from "./link.mjs";
import { lift } from "./model.mjs";

const runtime = runtimeFor(() => safeStdlib);
const original = createPlanner(runtime);
function attempt(f) {
  let charged = 0;
  const charge = (n) => {
    charged += n;
  };
  try {
    return { ...f(charge), charged };
  } catch (e) {
    if (!(e instanceof UnsupportedFamily)) {
      throw e;
    }
    return { charged, unsupported: true };
  }
}
function build(p) {
  const { database, probeName } = prepareWorld(runtime, p).symbolic();
  const old = attempt((charge) => ({
    model: lineage({ ...runtime, charge }, p, database, probeName),
  }));
  const fresh = attempt((charge) => lift(p, database, probeName, charge));
  return { old, fresh };
}
function assignment(p, old, fresh, independent) {
  const count = 2 ** p.actions.length;
  const mismatch = [];
  const evaluate = ({ model: { bits, d, safe, goal } }, i) => {
    const state = new Set(bits.filter((_, j) => (i >>> j) & 1));
    return [d.contains(safe, state), d.contains(goal, state)];
  };
  if (!(fresh.model && old.model)) {
    return { checked: 0, mismatch };
  }
  invariant.equal(old.model.bits.length, p.actions.length);
  invariant.deepEqual(fresh.model.bits, old.model.bits);
  invariant.deepEqual(fresh.model.costs, old.model.costs);
  for (let i = 0; i < count; i++) {
    const a = evaluate(old, i),
      b = evaluate(fresh, i);
    if (independent) {
      const { safe, goal } = seedTruth(p, i);
      invariant.deepEqual(a, [safe, goal]);
    }
    if (!same(a, b)) {
      mismatch.push({ i, a, b });
    }
  }
  return { checked: count, mismatch };
}
export async function compare(kind) {
  const create = await link();
  const candidate = create(runtime);
  const inputs =
    kind === "seed"
      ? seeded()
      : kind === "scale"
        ? { ...scale(), imports: imports() }
        : controls();
  const results = {},
    digest = createHash("sha256");
  for (const [name, p] of Object.entries(inputs)) {
    const { old, fresh } = build(p);
    const check =
      kind === "scale" ? {} : assignment(p, old, fresh, kind === "seed");
    const a = original.makeTrue(p),
      b = candidate.makeTrue(p);
    const baseline = original.verifyChange(p, a);
    const other = candidate.verifyChange(p, a);
    const live = original.verifyChange(p, b);
    const self = candidate.verifyChange(p, b);
    const damaged = structuredClone(b);
    damaged.cost = damaged.cost === 1 ? 2 : 1;
    const bad = candidate.verifyChange(p, damaged);
    const stale = candidate.verifyChange(
      { ...p, revision: `${p.revision}-changed` },
      b
    );
    const equal = same(a, b);
    const compact = (x) => ({
      status: x.status,
      cost: x.cost,
      path: x.witness?.steps.map((s) => s.action.id) ?? null,
      cuts: !!x.coverage?.cuts,
      visits: x.visits.length,
    });
    results[name] = {
      ...check,
      equal,
      old: old.charged,
      next: fresh.charged,
      models: [!!old.model, !!fresh.model],
      atoms: fresh.atoms,
      clauses: fresh.clauses,
      baseline,
      other,
      live,
      self,
      bad,
      stale,
      result: compact(b),
    };
    if (kind === "seed") {
      const ref = original.exhaustive(p);
      invariant.notEqual(ref.status, "incomplete");
      results[name].ordered =
        ref.cost === b.cost &&
        ref.status === b.status &&
        same(ref.witness, b.witness);
    }
    if (!equal) {
      results[name].reference = compact(a);
    }
    digest.update(JSON.stringify([p, a, b]));
  }
  return { results, digest: digest.digest("hex") };
}
if (import.meta.main) {
  console.log(JSON.stringify(await compare(process.argv[2])));
}
